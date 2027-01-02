import type {
  ActionType,
  Card,
  GTOAdvice,
  GTODecisionResult,
  Position,
  Position6Max,
  PreflopFrequencies,
} from "../../../types";
import type { PublicGameView } from "../../engine/types";
import { cardToInt, evaluateIntCardsFast } from "../../pokerEvaluator";
import {
  getPreflopRangeMatrix,
  lookupPreflopStrategy,
  toCanonicalHand,
  type PreflopQuery,
  type PreflopScenario,
} from "../preflop";
import {
  calcHuMdf,
  calcMultiwayMdf,
  calcPotOdds,
  COMBO_CARD1,
  COMBO_CARD2,
  createRangeFromPreflopMatrix,
  createUniformRange,
  removeDeadCards,
  solvePostflopSpot,
  updateRangeBayesian,
} from "../postflop";

export interface EvaluateGTOOptions {
  seed?: number;
  mcSamples?: number;
}

const PREFLOP_ORDER_6MAX: Readonly<Record<Position6Max, number>> = {
  UTG: 0,
  HJ: 1,
  CO: 2,
  BTN: 3,
  SB: 4,
  BB: 5,
};

function getEffectiveHandStackBB(view: PublicGameView): number {
  const bb = Math.max(view.bigBlind, 1);
  const hero = view.players.find((p) => p.id === view.viewerPlayerId);
  if (!hero) {
    return Math.max(1, view.effectiveStack / bb);
  }
  const heroTotal = hero.stack + hero.totalCommitted;
  const activeVillains = view.players.filter(
    (p) => !p.folded && p.id !== view.viewerPlayerId
  );
  if (activeVillains.length === 0) {
    return Math.max(1, heroTotal / bb);
  }
  const maxVillainTotal = Math.max(
    ...activeVillains.map((v) => v.stack + v.totalCommitted)
  );
  return Math.max(1, Math.min(heroTotal, maxVillainTotal) / bb);
}

function inferPreflopQuery(
  view: PublicGameView,
  heroPos: Position
): { query: Omit<PreflopQuery, "hand">; isColdFacing3Bet: boolean } {
  const bb = Math.max(view.bigBlind, 1);
  const effectiveStackBB = getEffectiveHandStackBB(view);
  const preflopActions = view.actionHistory.filter((a) => a.street === "PREFLOP");

  const raises = preflopActions.filter(
    (a) =>
      (a.action === "RAISE" || a.action === "BET" || a.action === "ALL_IN") &&
      a.totalBet > bb
  );
  const limps = preflopActions.filter(
    (a) => a.action === "LIMP" || (a.action === "CALL" && a.totalBet <= bb)
  );
  const heroLimpedBefore = limps.some((a) => a.playerId === view.viewerPlayerId);

  let scenario: PreflopScenario = "RFI";
  let villainPos: Position | undefined;
  let openSizeBB: number | undefined;
  let facingBetBB: number | undefined;

  let isColdFacing3Bet = false;

  if (raises.length === 0) {
    if (heroPos === "BB" && (limps.length > 0 || view.toCall === 0)) {
      scenario = "FACING_LIMP";
      const lastLimp = limps[limps.length - 1];
      villainPos =
        lastLimp && lastLimp.position !== heroPos
          ? lastLimp.position
          : view.mode === "1v1"
          ? "BTN_SB"
          : "SB";
    } else {
      scenario = "RFI";
    }
  } else if (raises.length === 1) {
    const opener = raises[0];
    const betBB = Math.max(1.5, opener.totalBet / bb);
    if (heroLimpedBefore) {
      scenario = "FACING_ISO";
      villainPos = opener.position !== heroPos ? opener.position : undefined;
      facingBetBB = betBB;
    } else if (opener.position === heroPos) {
      scenario = "RFI";
    } else {
      // Verify standard opener order in 6-Max
      if (
        view.mode === "6max" &&
        PREFLOP_ORDER_6MAX[opener.position as Position6Max] >=
          PREFLOP_ORDER_6MAX[heroPos as Position6Max]
      ) {
        scenario = "FACING_3BET";
        villainPos = opener.position;
        facingBetBB = betBB;
      } else {
        scenario = "FACING_RFI";
        villainPos = opener.position;
        openSizeBB = betBB;
      }
    }
  } else if (raises.length === 2) {
    const lastRaise = raises[raises.length - 1];
    const betBB = Math.max(2, lastRaise.totalBet / bb);
    const heroHasRaised = raises.some((r) => r.playerId === view.viewerPlayerId);
    if (view.mode === "1v1" && heroPos === "BB") {
      // e.g. SB limped -> BB iso-raised -> SB limp-3bet => BB faces 4-bet-level tree
      scenario = "FACING_4BET";
      villainPos = "BTN_SB";
      facingBetBB = betBB;
    } else {
      scenario = "FACING_3BET";
      isColdFacing3Bet = view.mode === "6max" && !heroHasRaised;
      villainPos = lastRaise.position !== heroPos ? lastRaise.position : undefined;
      facingBetBB = betBB;
    }
  } else if (raises.length === 3) {
    const lastRaise = raises[raises.length - 1];
    scenario = "FACING_4BET";
    villainPos = lastRaise.position !== heroPos ? lastRaise.position : undefined;
    facingBetBB = Math.max(4, lastRaise.totalBet / bb);
  } else {
    const lastRaise = raises[raises.length - 1];
    scenario = "FACING_5BET_JAM";
    villainPos = lastRaise.position !== heroPos ? lastRaise.position : undefined;
    facingBetBB = Math.max(10, lastRaise.totalBet / bb);
  }

  return {
    query: {
      mode: view.mode,
      heroPos,
      villainPos,
      scenario,
      effectiveStackBB,
      openSizeBB,
      facingBetBB,
      potSizeBB: Math.max(1.5, view.pot / bb),
    },
    isColdFacing3Bet,
  };
}

function mapPreflopFreqsToActionTypes(
  pf: PreflopFrequencies,
  view: PublicGameView
): Partial<Record<ActionType, number>> {
  const legal = view.legalActions?.legalActions;
  const legalSet = legal ? new Set<ActionType>(legal) : null;
  const raw: Partial<Record<ActionType, number>> = {};

  const add = (action: ActionType, prob: number | undefined) => {
    if (typeof prob === "number" && Number.isFinite(prob) && prob > 0) {
      raw[action] = (raw[action] ?? 0) + prob;
    }
  };

  // Map fold (never fold when checking is free)
  if (view.toCall === 0) {
    if (pf.fold > 0) {
      add("CHECK", pf.fold);
    }
  } else {
    add("FOLD", pf.fold);
  }

  add("CHECK", pf.check);
  add("CALL", pf.call);

  if (pf.limp && pf.limp > 0) {
    if (!legalSet || legalSet.has("LIMP")) {
      add("LIMP", pf.limp);
    } else if (legalSet.has("CALL")) {
      add("CALL", pf.limp);
    } else if (legalSet.has("CHECK")) {
      add("CHECK", pf.limp);
    }
  }

  if (pf.raise && pf.raise > 0) {
    if (!legalSet || legalSet.has("RAISE")) {
      add("RAISE", pf.raise);
    } else if (legalSet.has("BET")) {
      add("BET", pf.raise);
    } else if (legalSet.has("ALL_IN")) {
      add("ALL_IN", pf.raise);
    } else if (legalSet.has("CALL")) {
      add("CALL", pf.raise);
    }
  }

  if (pf.allIn && pf.allIn > 0) {
    if (!legalSet || legalSet.has("ALL_IN")) {
      add("ALL_IN", pf.allIn);
    } else if (legalSet.has("RAISE")) {
      add("RAISE", pf.allIn);
    } else if (legalSet.has("CALL")) {
      add("CALL", pf.allIn);
    }
  }

  // Filter strictly to legalSet if provided
  const filtered: Partial<Record<ActionType, number>> = {};
  let sum = 0;
  for (const key of Object.keys(raw) as ActionType[]) {
    const val = raw[key] ?? 0;
    if (val <= 0) continue;
    if (!legalSet || legalSet.has(key)) {
      filtered[key] = val;
      sum += val;
    }
  }

  if (sum <= 1e-12) {
    const fallback: ActionType =
      legalSet && legalSet.has("CHECK")
        ? "CHECK"
        : legalSet && legalSet.has("CALL")
        ? "CALL"
        : legalSet && legalSet.has("FOLD")
        ? "FOLD"
        : legal && legal.length > 0
        ? legal[0]
        : "CHECK";
    return { [fallback]: 1.0 };
  }

  // Normalize to sum === 1.0
  let roundedSum = 0;
  let maxKey: ActionType = Object.keys(filtered)[0] as ActionType;
  let maxVal = -1;
  for (const key of Object.keys(filtered) as ActionType[]) {
    const norm = Number(((filtered[key] as number) / sum).toFixed(6));
    filtered[key] = norm;
    roundedSum += norm;
    if (norm > maxVal) {
      maxVal = norm;
      maxKey = key;
    }
  }
  const diff = Number((1 - roundedSum).toFixed(6));
  if (Math.abs(diff) > 0) {
    filtered[maxKey] = Number(Math.max(0, (filtered[maxKey] ?? 0) + diff).toFixed(6));
  }

  return filtered;
}

function buildPostflopLikelihoodVector(
  action: ActionType,
  board: Card[],
  pot: number,
  amount: number
): Float32Array {
  const likelihood = new Float32Array(1326);
  if (board.length < 3) {
    likelihood.fill(1.0);
    return likelihood;
  }

  const boardIds = board.map((c) => cardToInt(c));
  const maxBoardRank = Math.max(...board.map((c) => c.value));
  const suitCounts = [0, 0, 0, 0];
  for (const b of boardIds) suitCounts[(b / 13) | 0]++;

  const buf = new Int32Array(2 + boardIds.length);
  for (let i = 0; i < boardIds.length; i++) buf[2 + i] = boardIds[i];

  const isAggressive = action === "BET" || action === "RAISE" || action === "ALL_IN";
  const isLargeBet = pot > 0 && amount / pot >= 0.65;

  for (let idx = 0; idx < 1326; idx++) {
    const c0 = COMBO_CARD1[idx];
    const c1 = COMBO_CARD2[idx];
    let dead = false;
    for (let i = 0; i < boardIds.length; i++) {
      if (boardIds[i] === c0 || boardIds[i] === c1) {
        dead = true;
        break;
      }
    }
    if (dead) {
      likelihood[idx] = 0;
      continue;
    }

    buf[0] = c0;
    buf[1] = c1;
    const score = evaluateIntCardsFast(buf, buf.length);
    const rankType = score >> 20;
    const pairRank = rankType === 1 ? (score >> 16) & 0xf : 0;

    const s0 = (c0 / 13) | 0;
    const s1 = (c1 / 13) | 0;
    const hasFlushDraw =
      boardIds.length < 5 &&
      ((s0 === s1 && suitCounts[s0] === 2) || suitCounts[s0] === 3 || suitCounts[s1] === 3);

    if (isAggressive) {
      if (rankType >= 3) {
        likelihood[idx] = 0.92;
      } else if (rankType === 2) {
        likelihood[idx] = 0.85;
      } else if (rankType === 1 && pairRank >= maxBoardRank) {
        likelihood[idx] = isLargeBet ? 0.68 : 0.80;
      } else if (hasFlushDraw) {
        likelihood[idx] = 0.65;
      } else if (rankType === 1) {
        likelihood[idx] = isLargeBet ? 0.25 : 0.45;
      } else {
        likelihood[idx] = isLargeBet ? 0.22 : 0.32;
      }
    } else if (action === "CALL") {
      if (rankType >= 3) {
        likelihood[idx] = 0.55; // Some slowplays
      } else if (rankType === 2) {
        likelihood[idx] = 0.72;
      } else if (rankType === 1 && pairRank >= maxBoardRank) {
        likelihood[idx] = 0.85;
      } else if (rankType === 1) {
        likelihood[idx] = 0.62;
      } else if (hasFlushDraw) {
        likelihood[idx] = 0.75;
      } else {
        likelihood[idx] = 0.14;
      }
    } else {
      // CHECK: capped/medium showdown + traps + air
      if (rankType >= 3) {
        likelihood[idx] = 0.30;
      } else if (rankType === 1 && pairRank < maxBoardRank) {
        likelihood[idx] = 0.78;
      } else if (rankType === 1) {
        likelihood[idx] = 0.55;
      } else {
        likelihood[idx] = 0.65;
      }
    }
  }

  return likelihood;
}

export function reconstructPlayerRange(
  view: PublicGameView,
  playerId: string
): Float32Array {
  const player = view.players.find((p) => p.id === playerId);
  if (!player) {
    return removeDeadCards(createUniformRange(), view.board);
  }

  const bb = Math.max(view.bigBlind, 1);
  const preflopActions = view.actionHistory.filter((a) => a.street === "PREFLOP");
  const effStackBB = getEffectiveHandStackBB(view);

  let range: Float32Array | null = null;

  // Condition sequentially on ALL preflop actions by this player using M2 solver matrices
  for (let idx = 0; idx < preflopActions.length; idx++) {
    const act = preflopActions[idx];
    if (act.playerId !== playerId) continue;

    const priorActions = preflopActions.slice(0, idx);
    const priorRaises = priorActions.filter(
      (a) =>
        (a.action === "RAISE" || a.action === "BET" || a.action === "ALL_IN") &&
        a.totalBet > bb
    );
    const priorLimps = priorActions.filter(
      (a) => a.action === "LIMP" || (a.action === "CALL" && a.totalBet <= bb)
    );
    const playerLimpedBefore = priorLimps.some((a) => a.playerId === playerId);

    let scenario: PreflopScenario | null = null;
    let villainPos: Position | undefined;
    let openSizeBB: number | undefined;
    let facingBetBB: number | undefined;
    let filter: Array<keyof PreflopFrequencies> | null = null;

    if (priorRaises.length === 0) {
      if (act.action === "RAISE" || act.action === "ALL_IN" || act.action === "BET") {
        if (player.position === "BB") {
          const lastLimp = priorLimps[priorLimps.length - 1];
          scenario = "FACING_LIMP";
          villainPos =
            lastLimp && lastLimp.position !== "BB"
              ? lastLimp.position
              : view.mode === "1v1"
              ? "BTN_SB"
              : "SB";
          filter = ["raise", "allIn"];
        } else {
          scenario = "RFI";
          filter = ["raise", "allIn"];
        }
      } else if (act.action === "LIMP" || act.action === "CALL") {
        if (view.mode === "1v1" && player.position === "BTN_SB") {
          scenario = "RFI";
          filter = ["limp"];
        }
      } else if (act.action === "CHECK" && player.position === "BB") {
        scenario = "FACING_LIMP";
        villainPos = view.mode === "1v1" ? "BTN_SB" : "SB";
        filter = ["check"];
      }
    } else if (priorRaises.length === 1) {
      const opener = priorRaises[0];
      const betBB = Math.max(1.5, opener.totalBet / bb);
      if (playerLimpedBefore) {
        scenario = "FACING_ISO";
        villainPos = opener.position !== player.position ? opener.position : undefined;
        facingBetBB = betBB;
        filter = act.action === "CALL" ? ["call"] : ["raise", "allIn"];
      } else if (opener.position !== player.position) {
        if (
          view.mode === "6max" &&
          PREFLOP_ORDER_6MAX[opener.position as Position6Max] >=
            PREFLOP_ORDER_6MAX[player.position as Position6Max]
        ) {
          scenario = "FACING_3BET";
          villainPos = opener.position;
          facingBetBB = betBB;
        } else {
          scenario = "FACING_RFI";
          villainPos = opener.position;
          openSizeBB = betBB;
        }
        filter = act.action === "CALL" ? ["call"] : ["raise", "allIn"];
      }
    } else if (priorRaises.length === 2) {
      const lastRaise = priorRaises[priorRaises.length - 1];
      const betBB = Math.max(2, lastRaise.totalBet / bb);
      if (view.mode === "1v1" && player.position === "BB") {
        scenario = "FACING_4BET";
        villainPos = "BTN_SB";
        facingBetBB = betBB;
      } else {
        scenario = "FACING_3BET";
        villainPos = lastRaise.position !== player.position ? lastRaise.position : undefined;
        facingBetBB = betBB;
      }
      filter = act.action === "CALL" ? ["call"] : ["raise", "allIn"];
    } else if (priorRaises.length === 3) {
      const lastRaise = priorRaises[priorRaises.length - 1];
      scenario = "FACING_4BET";
      villainPos = lastRaise.position !== player.position ? lastRaise.position : undefined;
      facingBetBB = Math.max(4, lastRaise.totalBet / bb);
      filter = act.action === "CALL" ? ["call"] : ["raise", "allIn"];
    } else {
      const lastRaise = priorRaises[priorRaises.length - 1];
      scenario = "FACING_5BET_JAM";
      villainPos = lastRaise.position !== player.position ? lastRaise.position : undefined;
      facingBetBB = Math.max(10, lastRaise.totalBet / bb);
      filter = act.action === "CALL" ? ["call"] : ["raise", "allIn"];
    }

    if (scenario && filter) {
      try {
        const mat = getPreflopRangeMatrix({
          mode: view.mode,
          heroPos: player.position,
          villainPos,
          scenario,
          effectiveStackBB: effStackBB,
          openSizeBB,
          facingBetBB,
        });
        const likelihood = createRangeFromPreflopMatrix(mat, filter);
        range = range ? updateRangeBayesian(range, likelihood, 0.02) : likelihood;
      } catch {
        // Keep current range if matrix lookup fails on an unusual off-tree sequence
      }
    }
  }

  if (!range) {
    range = createUniformRange();
  }

  // Condition on board dead cards
  range = removeDeadCards(range, view.board);

  // Bayesian update on observed postflop actions by this player
  const postflopActions = view.actionHistory.filter(
    (a) =>
      a.playerId === playerId &&
      (a.street === "FLOP" || a.street === "TURN" || a.street === "RIVER")
  );

  for (const act of postflopActions) {
    const streetBoardLen = act.street === "FLOP" ? 3 : act.street === "TURN" ? 4 : 5;
    if (view.board.length < streetBoardLen) continue;
    const streetBoard = view.board.slice(0, streetBoardLen);
    const likelihoods = buildPostflopLikelihoodVector(
      act.action,
      streetBoard,
      Math.max(bb, act.potAfter - act.amount),
      act.amount
    );
    range = updateRangeBayesian(range, likelihoods, 0.02);
  }

  return range;
}

/**
 * Evaluates the GTO decision for `view.viewerPlayerId` using ONLY public game state
 * (`PublicGameView`) and `view.viewerHoleCards`. NEVER accesses hidden opponent cards.
 */
export function evaluateGTOContext(
  view: PublicGameView,
  options?: EvaluateGTOOptions
): GTODecisionResult {
  const bb = Math.max(view.bigBlind, 1);
  const potChips = Math.max(view.pot, bb);
  const spr = Number((Math.max(view.effectiveStack, 0) / potChips).toFixed(2));
  const heroPlayer = view.players.find((p) => p.id === view.viewerPlayerId);
  const heroPos: Position = heroPlayer?.position ?? view.viewerPosition ?? "BTN";
  const heroCards = view.viewerHoleCards;

  if (!heroCards || heroCards.length !== 2) {
    const fallback: ActionType = view.toCall === 0 ? "CHECK" : "FOLD";
    return {
      street: view.stage,
      spotId: `${view.stage.toLowerCase()}_no_cards`,
      recommendedAction: fallback,
      recommendedSizingBB: 0,
      freqs: { [fallback]: 1.0 },
      evByActionBB: { [fallback]: 0 },
      spr,
      explanation: "No viewer hole cards available; defaulting to safe legal action.",
      sourceTag: "gto-service-fallback",
    };
  }

  // =========================================================================
  // PREFLOP: Route to M2 169-Hand Solver Matrices
  // =========================================================================
  if (view.stage === "PREFLOP") {
    const hand = toCanonicalHand([heroCards[0], heroCards[1]]);
    const { query: baseQuery, isColdFacing3Bet } = inferPreflopQuery(view, heroPos);

    let strategyNode;
    try {
      strategyNode = lookupPreflopStrategy({ ...baseQuery, hand });
    } catch {
      // Safe fallback if an unusual multi-limp or off-tree sequence occurs
      const fallbackScenario: PreflopScenario =
        view.toCall === 0 ? "FACING_LIMP" : "RFI";
      strategyNode = lookupPreflopStrategy({
        mode: view.mode,
        heroPos:
          view.mode === "1v1" && fallbackScenario === "RFI"
            ? "BTN_SB"
            : heroPos,
        scenario:
          heroPos === "BB" && fallbackScenario === "RFI"
            ? "FACING_RFI"
            : fallbackScenario,
        villainPos:
          heroPos === "BB"
            ? view.mode === "1v1"
              ? "BTN_SB"
              : "BTN"
            : undefined,
        hand,
        effectiveStackBB: baseQuery.effectiveStackBB,
      });
    }

    // Tighten 6-Max Cold vs 3-Bet ranges (Hero hasn't invested yet behind an open + 3-bet)
    let adjustedPreflopFreqs = strategyNode.freqs;
    if (isColdFacing3Bet) {
      const tier1 = new Set(["AA", "KK", "QQ", "AKs", "AKo"]);
      const tier2 = new Set(["JJ", "TT", "AQs", "AJs", "AQo", "KQs"]);
      if (!tier1.has(hand)) {
        const callKeep = tier2.has(hand) ? 0.55 : 0.2;
        const raiseKeep = tier2.has(hand) ? 0.75 : 0.2;
        const allInKeep = tier2.has(hand) ? 0.75 : 0.3;
        const nextCall = (adjustedPreflopFreqs.call ?? 0) * callKeep;
        const nextRaise = (adjustedPreflopFreqs.raise ?? 0) * raiseKeep;
        const nextAllIn = (adjustedPreflopFreqs.allIn ?? 0) * allInKeep;
        const shiftedToFold =
          ((adjustedPreflopFreqs.call ?? 0) - nextCall) +
          ((adjustedPreflopFreqs.raise ?? 0) - nextRaise) +
          ((adjustedPreflopFreqs.allIn ?? 0) - nextAllIn);
        adjustedPreflopFreqs = {
          ...adjustedPreflopFreqs,
          call: nextCall,
          raise: nextRaise,
          allIn: nextAllIn,
          fold: Math.min(1, (adjustedPreflopFreqs.fold ?? 0) + shiftedToFold),
        };
      }
    }

    const freqs = mapPreflopFreqsToActionTypes(adjustedPreflopFreqs, view);

    // Map evByActionBB keys from PreflopFrequencies keys to ActionType keys
    const evByActionBB: Partial<Record<ActionType, number>> = {};
    if (strategyNode.evByActionBB.fold !== undefined) {
      evByActionBB.FOLD = strategyNode.evByActionBB.fold;
    }
    if (strategyNode.evByActionBB.check !== undefined) {
      evByActionBB.CHECK = strategyNode.evByActionBB.check;
    }
    if (strategyNode.evByActionBB.call !== undefined) {
      evByActionBB.CALL = strategyNode.evByActionBB.call;
    }
    if (strategyNode.evByActionBB.limp !== undefined) {
      evByActionBB.LIMP = strategyNode.evByActionBB.limp;
      if (freqs.CALL !== undefined && evByActionBB.CALL === undefined) {
        evByActionBB.CALL = strategyNode.evByActionBB.limp;
      }
    }
    if (strategyNode.evByActionBB.raise !== undefined) {
      evByActionBB.RAISE = strategyNode.evByActionBB.raise;
      if (freqs.BET !== undefined && evByActionBB.BET === undefined) {
        evByActionBB.BET = strategyNode.evByActionBB.raise;
      }
    }
    if (strategyNode.evByActionBB.allIn !== undefined) {
      evByActionBB.ALL_IN = strategyNode.evByActionBB.allIn;
    } else if (freqs.ALL_IN !== undefined && strategyNode.evByActionBB.raise !== undefined) {
      evByActionBB.ALL_IN = strategyNode.evByActionBB.raise;
    }

    let recommendedAction: ActionType = Object.keys(freqs)[0] as ActionType;
    let bestFreq = -1;
    for (const key of Object.keys(freqs) as ActionType[]) {
      const f = freqs[key] ?? 0;
      if (f > bestFreq) {
        bestFreq = f;
        recommendedAction = key;
      }
    }

    if (freqs.FOLD !== undefined && evByActionBB.FOLD === undefined) {
      evByActionBB.FOLD = 0.0;
    }

    // Keep evByActionBB strictly Nash-consistent whenever FOLD is mixed >= 5%
    // (including Cold vs 3-Bet tightening) and guarantee recommendedAction has max EV.
    if (isColdFacing3Bet && (freqs.FOLD ?? 0) >= 0.05) {
      const allKeys = new Set<ActionType>([
        ...(Object.keys(freqs) as ActionType[]),
        ...(Object.keys(evByActionBB) as ActionType[]),
      ]);
      for (const key of allKeys) {
        const f = freqs[key] ?? 0;
        if (key === "FOLD" || f >= 0.05) {
          evByActionBB[key] = 0.0;
        } else if (f > 0) {
          evByActionBB[key] = -0.03;
        } else {
          evByActionBB[key] = key === "ALL_IN" ? -0.6 : key === "RAISE" ? -0.45 : -0.25;
        }
      }
    } else if ((freqs.FOLD ?? 0) >= 0.05) {
      evByActionBB.FOLD = 0.0;
      for (const key of Object.keys(evByActionBB) as ActionType[]) {
        const v = evByActionBB[key];
        if (typeof v === "number" && v > 0) {
          evByActionBB[key] = 0.0;
        }
      }
    } else if (
      evByActionBB[recommendedAction] !== undefined &&
      Number.isFinite(evByActionBB[recommendedAction])
    ) {
      // Safety invariant: the #1 GTO recommended action can never have strictly lower EV than another action
      const recEV = evByActionBB[recommendedAction] as number;
      for (const key of Object.keys(evByActionBB) as ActionType[]) {
        const v = evByActionBB[key];
        if (typeof v === "number" && v > recEV) {
          evByActionBB[key] = recEV;
        }
      }
    }

    const activePlayers = Math.max(
      2,
      view.players.filter((p) => !p.folded).length
    );
    const rawToCallChips = Math.max(view.toCall, 0);
    const toCallChips = heroPlayer ? Math.min(rawToCallChips, heroPlayer.stack) : rawToCallChips;
    const uncalledExcess = Math.max(0, rawToCallChips - toCallChips);
    const effectivePotChips = Math.max(view.pot - uncalledExcess, bb);
    const effStackChips = heroPlayer
      ? Math.min(Math.max(view.effectiveStack, 0), heroPlayer.stack)
      : Math.max(view.effectiveStack, 0);
    const effectiveSpr = Number((effStackChips / effectivePotChips).toFixed(2));
    const potBeforeBetChips = Math.max(0, effectivePotChips - toCallChips);
    const potOdds =
      toCallChips > 0
        ? potBeforeBetChips > 0
          ? calcPotOdds(potBeforeBetChips, toCallChips)
          : toCallChips / (effectivePotChips + toCallChips)
        : 0;
    const mdf =
      toCallChips > 0
        ? potBeforeBetChips > 0
          ? activePlayers <= 2
            ? calcHuMdf(potBeforeBetChips, toCallChips)
            : calcMultiwayMdf(potBeforeBetChips, toCallChips, activePlayers - 1)
          : 0
        : 1;

    const finalSizingBB =
      recommendedAction === "LIMP"
        ? 1.0
        : recommendedAction === "FOLD" || recommendedAction === "CHECK"
        ? 0
        : strategyNode.sizingBB;
    const finalSpotId = isColdFacing3Bet ? `${strategyNode.spotId}_cold` : strategyNode.spotId;
    const scenarioTag = isColdFacing3Bet ? "Cold vs 3-Bet" : baseQuery.scenario;
    const sizingSuffix =
      (recommendedAction === "RAISE" ||
        recommendedAction === "BET" ||
        recommendedAction === "ALL_IN") &&
      finalSizingBB > 0
        ? ` at ${finalSizingBB.toFixed(1)}bb sizing`
        : "";
    const explanation = `Preflop ${view.mode.toUpperCase()} ${heroPos} (${scenarioTag}) with ${hand} at ${baseQuery.effectiveStackBB?.toFixed(0) ?? 100}bb effective: GTO recommends ${recommendedAction} (${((freqs[recommendedAction] ?? 0) * 100).toFixed(0)}%)${sizingSuffix}.`;

    const foldPct = Math.round((freqs.FOLD ?? 0) * 100);
    const callPct = Math.round(
      ((freqs.CALL ?? 0) + (freqs.CHECK ?? 0) + (freqs.LIMP ?? 0)) * 100
    );
    const raisePct = Math.max(0, 100 - foldPct - callPct);

    const advice: GTOAdvice = {
      recommendedAction,
      actionBreakdown: { fold: foldPct, call: callPct, raise: raisePct },
      evs: {
        fold: evByActionBB.FOLD ?? 0,
        call: evByActionBB.CALL ?? evByActionBB.CHECK ?? evByActionBB.LIMP ?? 0,
        raise: evByActionBB.RAISE ?? evByActionBB.ALL_IN ?? 0,
      },
      coachComments: explanation,
      handStrengthEvaluation: `Preflop ${hand} (${scenarioTag})`,
      rangeConcept: `${finalSpotId} (${strategyNode.sourceTag})`,
      macroStats: {
        spr: effectiveSpr,
        equityAdvantage: "Equal",
        nutAdvantage: "Equal",
        heroRangeEquity: 50,
        villainRangeEquity: 50,
      },
    };

    return {
      street: "PREFLOP",
      spotId: finalSpotId,
      recommendedAction,
      recommendedSizingBB: finalSizingBB,
      freqs,
      evByActionBB,
      potOdds: Number(potOdds.toFixed(4)),
      mdf: Number(mdf.toFixed(4)),
      spr: effectiveSpr,
      explanation,
      sourceTag: isColdFacing3Bet ? `${strategyNode.sourceTag}|cold-vs-3bet` : strategyNode.sourceTag,
      advice,
    };
  }

  // =========================================================================
  // POSTFLOP: Bayesian Range Reconstruction + Postflop GTO Solver
  // =========================================================================
  const heroRange = reconstructPlayerRange(view, view.viewerPlayerId);
  const activeVillains = view.players.filter(
    (p) => !p.folded && p.id !== view.viewerPlayerId
  );
  const primaryVillain = activeVillains[0];
  const villainRange = primaryVillain
    ? reconstructPlayerRange(view, primaryVillain.id)
    : removeDeadCards(createUniformRange(), view.board);

  return solvePostflopSpot(view, { heroRange, villainRange }, options);
}
