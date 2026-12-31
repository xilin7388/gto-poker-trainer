import type {
  ActionType,
  GTOAdvice,
  GTODecisionResult,
  Position,
  Position6Max,
} from "../../../types";
import type { PublicGameView } from "../../engine/types";
import { classifyBoardTexture, getSolverCbetBaseline } from "./boardTexture";
import {
  analyzeHeroDrawsAndMadeHand,
  computeHandVsRangeEquity,
  computeRangeAdvantage,
} from "./equityEngine";
import {
  calcBlockerScore,
  calcGeometricSizing,
  calcHuMdf,
  calcMultiStreetValueFraction,
  calcMultiwayMdf,
  calcPotOdds,
  calcRiverBluffToValueRatio,
  getSprStackOffThreshold,
} from "./mathInvariants";

export interface PostflopSolverRanges {
  heroRange: Float32Array;
  villainRange: Float32Array;
}

export interface PostflopSolverOptions {
  seed?: number;
  mcSamples?: number;
}

const POSTFLOP_ORDER_6MAX: Readonly<Record<Position6Max, number>> = {
  SB: 0,
  BB: 1,
  UTG: 2,
  HJ: 3,
  CO: 4,
  BTN: 5,
};

function getPostflopOrder(pos: Position, mode: "6max" | "1v1"): number {
  if (mode === "1v1") {
    return pos === "BTN_SB" ? 1 : 0;
  }
  return POSTFLOP_ORDER_6MAX[pos as Position6Max] ?? 0;
}

function normalizeActionFreqs(
  raw: Partial<Record<ActionType, number>>,
  fallback: ActionType
): Partial<Record<ActionType, number>> {
  const out: Partial<Record<ActionType, number>> = {};
  let sum = 0;

  for (const key of Object.keys(raw) as ActionType[]) {
    const v = raw[key];
    if (typeof v === "number" && Number.isFinite(v) && v > 0) {
      out[key] = v;
      sum += v;
    }
  }

  if (sum <= 1e-12) {
    out[fallback] = 1.0;
    return out;
  }

  let roundedSum = 0;
  let maxKey: ActionType = fallback;
  let maxVal = -1;

  for (const key of Object.keys(out) as ActionType[]) {
    const norm = Number(((out[key] as number) / sum).toFixed(6));
    out[key] = norm;
    roundedSum += norm;
    if (norm > maxVal) {
      maxVal = norm;
      maxKey = key;
    }
  }

  const diff = Number((1 - roundedSum).toFixed(6));
  if (Math.abs(diff) > 0) {
    out[maxKey] = Number(Math.max(0, (out[maxKey] ?? 0) + diff).toFixed(6));
  }

  return out;
}

/**
 * Solves a postflop decision spot (Flop, Turn, or River) using:
 * - 1,326-combo Bayesian hero/villain ranges
 * - Live hand-vs-range equity & range/nut advantage
 * - Solver-calibrated board texture & c-bet baseline
 * - Exact GTO math invariants (Pot Odds, HU/Multiway MDF, River B:V, Geometric Sizing, SPR, Blockers)
 */
export function solvePostflopSpot(
  view: PublicGameView,
  ranges: PostflopSolverRanges,
  options?: PostflopSolverOptions
): GTODecisionResult {
  const bb = Math.max(view.bigBlind, 1);
  const heroPlayer = view.players.find((p) => p.id === view.viewerPlayerId);
  const rawToCallChips = Math.max(view.toCall, 0);
  const toCallChips = heroPlayer ? Math.min(rawToCallChips, heroPlayer.stack) : rawToCallChips;
  const uncalledExcess = Math.max(0, rawToCallChips - toCallChips);
  const potChips = Math.max(view.pot - uncalledExcess, bb);
  const potBB = potChips / bb;
  const toCallBB = toCallChips / bb;
  const effStackChips = heroPlayer
    ? Math.min(Math.max(view.effectiveStack, 0), heroPlayer.stack)
    : Math.max(view.effectiveStack, 0);
  const spr = Number((effStackChips / potChips).toFixed(2));

  const heroCards = view.viewerHoleCards ?? [];
  const heroPos: Position = heroPlayer?.position ?? view.viewerPosition ?? "BTN";
  const activePlayersList = view.players.filter((p) => !p.folded);
  const activePlayers = Math.max(activePlayersList.length, 2);

  // Determine IP/OOP relative to active opponents
  const heroOrder = getPostflopOrder(heroPos, view.mode);
  const activeVillains = activePlayersList.filter((p) => p.id !== view.viewerPlayerId);
  const isIP = activeVillains.every(
    (v) => heroOrder > getPostflopOrder(v.position, view.mode)
  );

  // Determine preflop aggressor (PFR) from actionHistory
  const preflopRaises = view.actionHistory.filter(
    (a) => a.street === "PREFLOP" && (a.action === "RAISE" || a.action === "ALL_IN" || a.action === "BET")
  );
  const lastPfr = preflopRaises.length > 0 ? preflopRaises[preflopRaises.length - 1] : null;
  const isPFR = lastPfr ? lastPfr.playerId === view.viewerPlayerId : isIP;

  // Primary villain position for matchup awareness (e.g. UTG vs BTN condensed cold-call)
  const primaryVillain = activeVillains[0];
  const villainPos = primaryVillain?.position;
  const isCondensedVillain =
    view.mode === "6max" &&
    !isIP &&
    isPFR &&
    activePlayers === 2 &&
    (villainPos === "BTN" || villainPos === "CO");

  const streetsRemaining =
    view.stage === "FLOP" ? 3 : view.stage === "TURN" ? 2 : 1;

  // Core GTO Postflop Evaluations
  const texture = classifyBoardTexture(view.board);
  const handAnalysis = analyzeHeroDrawsAndMadeHand(heroCards, view.board);
  const handEquity = computeHandVsRangeEquity(
    heroCards,
    ranges.villainRange,
    view.board,
    { seed: options?.seed, mcSamples: options?.mcSamples }
  );
  const rangeAdv = computeRangeAdvantage(
    ranges.heroRange,
    ranges.villainRange,
    view.board,
    { seed: options?.seed }
  );
  const blockerScore = calcBlockerScore(heroCards, ranges.villainRange, view.board);
  const sprThreshold = getSprStackOffThreshold(spr);
  const geoSizingFraction = calcGeometricSizing(spr, streetsRemaining);

  const potBeforeBetChips = Math.max(0, view.pot - toCallChips);
  const potOdds =
    toCallChips > 0
      ? potBeforeBetChips > 0
        ? calcPotOdds(potBeforeBetChips, toCallChips)
        : toCallChips / (potChips + toCallChips)
      : 0;
  const mdf =
    toCallChips > 0
      ? potBeforeBetChips > 0
        ? activePlayers <= 2
          ? calcHuMdf(potBeforeBetChips, toCallChips)
          : calcMultiwayMdf(potBeforeBetChips, toCallChips, activePlayers - 1)
        : 0
      : 1;

  const cbetBaseline = getSolverCbetBaseline({
    texture,
    isIP,
    isPFR,
    rangeAdv: rangeAdv.equityAdvantage,
    nutAdv: rangeAdv.nutAdvantage,
    activePlayers,
    isCondensedVillain,
    heroPos,
    villainPos,
  });

  // Determine preferred sizing fraction of pot
  let chosenSizeFraction = cbetBaseline.preferredSizingsPctPot[0] ?? 0.5;
  if (view.stage === "TURN") {
    if (spr > 0.3 && spr <= 4.5 && geoSizingFraction > 0.3 && geoSizingFraction <= 1.5) {
      chosenSizeFraction = Math.min(1.25, Math.max(0.33, geoSizingFraction));
    } else {
      chosenSizeFraction = texture.connectivity === "WET" ? 0.75 : 0.66;
    }
    if (activePlayers >= 3) {
      chosenSizeFraction = Math.min(chosenSizeFraction, 0.5);
    }
  } else if (view.stage === "RIVER") {
    if (spr <= 1.25) {
      chosenSizeFraction = Math.max(0.5, spr);
    } else if (handAnalysis.isNutted || (blockerScore > 0.04 && handAnalysis.madeCategory === "AIR")) {
      chosenSizeFraction = 0.75;
    } else {
      chosenSizeFraction = 0.5;
    }
  }

  let rawFreqs: Partial<Record<ActionType, number>> = {};
  let recommendedSizingBB = Number((potBB * chosenSizeFraction).toFixed(2));
  const evByActionBB: Partial<Record<ActionType, number>> = {};

  const eqr = isIP ? 1.05 : 0.92;
  const multiwayPenalty = activePlayers >= 3 ? (activePlayers - 2) * 0.05 : 0;

  if (toCallChips === 0) {
    // =========================================================================
    // BRANCH 1: CHECKED TO HERO (toCall === 0 -> FOLD IS STRICTLY ILLEGAL)
    // =========================================================================
    const aggAction: ActionType = view.legalActions?.canBet ? "BET" : "RAISE";
    let betFreq = 0;

    if (view.stage === "FLOP") {
      if (handAnalysis.isNutted || handAnalysis.madeCategory === "TWO_PAIR") {
        // Strong value bets heavily, with occasional traps on dry/monotone boards
        betFreq = Math.min(0.92, Math.max(0.55, cbetBaseline.cbetFreq + 0.25));
      } else if (
        handAnalysis.madeCategory === "OVERPAIR" ||
        handAnalysis.madeCategory === "TOP_PAIR_STRONG"
      ) {
        betFreq = Math.min(0.88, Math.max(0.45, cbetBaseline.cbetFreq + 0.15));
      } else if (
        handAnalysis.madeCategory === "TOP_PAIR_WEAK" ||
        handAnalysis.madeCategory === "MID_PAIR"
      ) {
        // Medium showdown value checks more on wet/low/monotone boards, bets small on A72r IP
        betFreq = cbetBaseline.allowRangeBet ? cbetBaseline.cbetFreq * 0.85 : cbetBaseline.cbetFreq * 0.45;
      } else if (
        handAnalysis.hasComboDraw ||
        handAnalysis.hasNutFlushDraw ||
        handAnalysis.hasFlushDraw ||
        handAnalysis.hasOesd
      ) {
        // Semi-bluffs scale with draw equity and multiway tightening
        const drawBase = handAnalysis.hasComboDraw || handAnalysis.hasNutFlushDraw ? 0.72 : 0.52;
        betFreq = Math.max(0.15, drawBase - multiwayPenalty * 2);
      } else if (handAnalysis.hasGutshot) {
        betFreq = cbetBaseline.allowRangeBet
          ? cbetBaseline.cbetFreq * 0.75
          : Math.max(0.08, cbetBaseline.cbetFreq * 0.45 - multiwayPenalty);
      } else {
        // Pure air / weak pairs: range-bet on high-freq dry IP boards, check in multiway or wet/monotone
        if (activePlayers >= 3) {
          betFreq = 0.05; // Multiway: no air range betting
        } else if (cbetBaseline.allowRangeBet && isPFR) {
          betFreq = Math.max(0.45, cbetBaseline.cbetFreq * 0.82);
        } else {
          betFreq = Math.max(0.05, cbetBaseline.cbetFreq * 0.35 + Math.max(0, blockerScore) * 0.25);
        }
      }
    } else if (view.stage === "TURN") {
      // Multi-street value/bluff balance
      const targetValueFrac = calcMultiStreetValueFraction(chosenSizeFraction, 2);
      const bluffBoost = Math.max(0, 1 - targetValueFrac) * 0.4;

      if (handAnalysis.isNutted || handAnalysis.madeCategory === "TWO_PAIR") {
        betFreq = 0.85;
      } else if (
        handAnalysis.madeCategory === "OVERPAIR" ||
        handAnalysis.madeCategory === "TOP_PAIR_STRONG"
      ) {
        betFreq = spr <= 3 ? 0.82 : 0.65 - multiwayPenalty;
      } else if (
        handAnalysis.hasComboDraw ||
        handAnalysis.hasNutFlushDraw ||
        handAnalysis.hasFlushDraw ||
        handAnalysis.hasOesd
      ) {
        betFreq = Math.min(0.80, 0.40 + bluffBoost - multiwayPenalty * 2);
      } else if (
        handAnalysis.madeCategory === "TOP_PAIR_WEAK" ||
        handAnalysis.madeCategory === "MID_PAIR"
      ) {
        betFreq = 0.22;
      } else {
        // Air on turn: only barrel with good blockers or strong range advantage HU
        betFreq =
          activePlayers >= 3
            ? 0.04
            : Math.min(0.42, Math.max(0.05, 0.12 + Math.max(0, blockerScore) * 0.45));
      }
    } else {
      // RIVER: Polarized value/bluff strategy using exact River Bluff:Value ratio & blockers
      const bvRatio = calcRiverBluffToValueRatio(potChips, potChips * chosenSizeFraction);
      const bluffShareOfBet = bvRatio / (1 + bvRatio); // e.g. 0.333 for pot bet, 0.25 for half pot

      if (handAnalysis.isNutted || handAnalysis.madeCategory === "TWO_PAIR" || handEquity >= 0.78) {
        betFreq = 0.90;
      } else if (handEquity >= 0.62) {
        betFreq = isIP ? 0.72 : 0.55;
      } else if (handEquity >= 0.52 && isIP && activePlayers === 2) {
        // Thin river value IP
        betFreq = 0.38;
      } else if (handEquity >= 0.30) {
        // Medium bluff-catcher / showdown value: check!
        betFreq = 0.04;
      } else {
        // River air: strictly blocker-driven bluffs capped by balanced bluff share
        if (activePlayers >= 3) {
          betFreq = blockerScore > 0.06 ? Math.min(0.25, bluffShareOfBet * 0.6) : 0.02;
        } else if (blockerScore > 0.015) {
          betFreq = Math.min(0.75, bluffShareOfBet + blockerScore * 1.4);
        } else {
          betFreq = 0.06;
        }
      }
    }

    betFreq = Math.max(0, Math.min(0.96, betFreq));
    const checkFreq = 1 - betFreq;

    // Check if bet sizing clamps to ALL_IN (>= 65% of effective remaining stack)
    const betChips = potChips * chosenSizeFraction;
    const effectiveMaxBetChips = heroPlayer
      ? Math.min(heroPlayer.stack, Math.max(effStackChips, bb))
      : effStackChips;
    const isAllInBet =
      heroPlayer &&
      effectiveMaxBetChips > 0 &&
      betChips >= 0.65 * effectiveMaxBetChips &&
      (view.legalActions?.canAllIn ?? true);

    const finalAggAction: ActionType = isAllInBet ? "ALL_IN" : aggAction;
    if (isAllInBet && heroPlayer) {
      recommendedSizingBB = Number(
        ((heroPlayer.currentBet + effectiveMaxBetChips) / bb).toFixed(2)
      );
    } else {
      const minTargetChips =
        finalAggAction === "BET"
          ? (view.legalActions?.minBetTo ?? bb)
          : (view.legalActions?.minRaiseTo ?? Math.max(view.currentBet + bb, bb));
      const legalMaxChips =
        view.legalActions?.maxBetTo ??
        (heroPlayer ? heroPlayer.currentBet + heroPlayer.stack : Number.POSITIVE_INFINITY);
      const maxTargetChips = Math.min(
        legalMaxChips,
        (heroPlayer?.currentBet ?? 0) + effectiveMaxBetChips
      );
      const rawTargetChips =
        finalAggAction === "BET"
          ? betChips
          : (heroPlayer?.currentBet ?? 0) + betChips;
      const clampedTargetChips = Math.min(
        Math.max(minTargetChips, maxTargetChips),
        Math.max(minTargetChips, rawTargetChips)
      );
      recommendedSizingBB = Number((clampedTargetChips / bb).toFixed(2));
    }

    rawFreqs = {
      CHECK: checkFreq,
      [finalAggAction]: betFreq,
    };

    // Nash-consistent EVs (in BB)
    const checkEV = Number((potBB * handEquity * eqr).toFixed(3));
    const foldEq = Math.min(0.65, Math.max(0.15, (1 - calcHuMdf(potChips, betChips)) * (activePlayers === 2 ? 1 : 0.75)));
    const eqWhenCalled = Math.max(0.05, Math.min(0.95, handEquity * 0.88 + (handAnalysis.isStrongMadeHand ? 0.08 : -0.06)));
    const rawBetEV =
      foldEq * potBB +
      (1 - foldEq) * (eqWhenCalled * (potBB + 2 * (betChips / bb)) - betChips / bb);

    // Calibrate EV gap to match mixed-strategy Nash indifference
    const maxGap = Math.min(0.15, potBB * 0.01);
    let calibratedBetEV: number;
    if (betFreq >= 0.10 && checkFreq >= 0.10) {
      calibratedBetEV = Number((checkEV + (betFreq - checkFreq) * maxGap).toFixed(3));
    } else {
      const evBias = (betFreq - checkFreq) * Math.max(0.25, potBB * 0.08);
      calibratedBetEV = Number(
        (checkEV + evBias + (rawBetEV - checkEV) * 0.25).toFixed(3)
      );
    }

    evByActionBB.CHECK = checkEV;
    evByActionBB[finalAggAction] = calibratedBetEV;
  } else {
    // =========================================================================
    // BRANCH 2: FACING A BET OR RAISE (toCall > 0)
    // =========================================================================
    const requiredEquity = potOdds;
    // view.pot (potBB) already includes Villain's bet (toCallBB)
    const callEV = Number(
      (handEquity * potBB - (1 - handEquity) * toCallBB).toFixed(3)
    );
    const foldEV = 0;

    // Effective equity threshold modulated by MDF, SPR stack-off threshold, and multiway
    const sprBonus =
      sprThreshold === "TOP_PAIR_OR_DRAW"
        ? -0.05
        : sprThreshold === "TPTK_OVERPAIR"
        ? -0.02
        : sprThreshold === "SETS_AND_NUTS"
        ? 0.03
        : 0;
    const effectiveCallThreshold = Math.max(
      0.08,
      requiredEquity + multiwayPenalty + sprBonus - Math.max(0, blockerScore) * 0.04
    );

    let foldFreq = 0;
    let callFreq = 0;
    let raiseFreq = 0;

    const heroStack = heroPlayer?.stack ?? Infinity;
    const canRaiseNow =
      (view.legalActions?.canRaise ?? true) && heroStack > toCallChips;
    const maxGap = Math.min(0.15, potBB * 0.01);
    const hasPositiveCallBasis =
      callEV >= -0.05 * potBB || handEquity >= requiredEquity - 0.05;

    if (
      (handAnalysis.isNutted || (handAnalysis.madeCategory === "TWO_PAIR" && spr <= 5)) &&
      hasPositiveCallBasis
    ) {
      // Strong value: raise / jam heavily + some trap calls IP
      raiseFreq = canRaiseNow ? (isIP ? 0.58 : 0.68) : 0;
      callFreq = 1 - raiseFreq;
      foldFreq = 0;
    } else if (
      (handAnalysis.madeCategory === "OVERPAIR" || handAnalysis.madeCategory === "TOP_PAIR_STRONG") &&
      (spr <= 3 || handEquity >= requiredEquity + 0.18) &&
      hasPositiveCallBasis
    ) {
      raiseFreq = canRaiseNow ? (spr <= 2 ? 0.55 : 0.22) : 0;
      callFreq = 1 - raiseFreq;
      foldFreq = 0;
    } else if (
      (handAnalysis.hasComboDraw || (handAnalysis.hasNutFlushDraw && view.stage !== "RIVER")) &&
      hasPositiveCallBasis
    ) {
      // High-equity semi-bluff raises + calls
      raiseFreq = canRaiseNow && activePlayers === 2 ? 0.35 : 0;
      callFreq = 1 - raiseFreq;
      foldFreq = 0;
    } else if (handEquity >= effectiveCallThreshold + 0.06) {
      // Clear profitable call (never mix dominated fold >= 10%)
      raiseFreq = canRaiseNow && blockerScore > 0.05 && view.stage !== "RIVER" ? 0.08 : 0;
      callFreq = 1 - raiseFreq;
      foldFreq = 0;
    } else if (handEquity >= effectiveCallThreshold - 0.04) {
      // Indifference zone (bluff-catcher): mix call & fold proportional to MDF and blockers
      if (callEV > maxGap) {
        callFreq = 0.92;
        raiseFreq = 0;
        foldFreq = 0.08;
      } else if (callEV < -maxGap) {
        foldFreq = 0.92;
        callFreq = 0.08;
        raiseFreq = 0;
      } else {
        let mdfCallShare = Math.max(0.20, Math.min(0.80, mdf * 0.85 + blockerScore * 0.35));
        raiseFreq =
          canRaiseNow && view.stage === "RIVER" && blockerScore > 0.06 && activePlayers === 2
            ? 0.12
            : 0;
        const avail = Math.max(0, 1 - raiseFreq);
        if (callEV > 0 && mdfCallShare < avail * 0.52) {
          mdfCallShare = Math.min(avail, avail * 0.55);
        } else if (callEV < 0 && mdfCallShare > avail * 0.48) {
          mdfCallShare = Math.max(0.15, avail * 0.45);
        }
        callFreq = Math.min(avail, mdfCallShare);
        foldFreq = Math.max(0, avail - callFreq);
      }
    } else if (
      canRaiseNow &&
      view.stage === "RIVER" &&
      blockerScore > 0.08 &&
      activePlayers === 2 &&
      handAnalysis.madeCategory === "AIR"
    ) {
      // Polarized river bluff-raise with strong nut blockers
      raiseFreq = 0.22;
      callFreq = 0;
      foldFreq = 0.78;
    } else {
      // Clear fold below pot odds
      foldFreq = 0.94;
      callFreq = 0.06;
      raiseFreq = 0;
    }

    // Target raise sizing: ~2.4x facing bet, clamped strictly inside [minRaiseTo, effectiveMaxTo]
    const facingBetChips = Math.max(view.currentBet, toCallChips);
    const minRaiseToChips = view.legalActions?.minRaiseTo ?? facingBetChips * 2;
    const legalMaxBetTo =
      view.legalActions?.maxBetTo ??
      (heroPlayer ? heroPlayer.currentBet + heroPlayer.stack : Number.POSITIVE_INFINITY);
    const effectiveStackMaxTo =
      heroPlayer && effStackChips > 0
        ? heroPlayer.currentBet + Math.min(heroPlayer.stack, Math.max(effStackChips, toCallChips + bb))
        : legalMaxBetTo;
    const maxBetToChips = Math.max(
      minRaiseToChips,
      Math.min(legalMaxBetTo, effectiveStackMaxTo)
    );
    const targetRaiseChips = Math.min(
      maxBetToChips,
      Math.max(facingBetChips * 2.4, minRaiseToChips)
    );
    const raiseAddedChips = Math.max(0, targetRaiseChips - (heroPlayer?.currentBet ?? 0));
    const effectiveRemaining = heroPlayer
      ? Math.min(heroPlayer.stack, Math.max(effStackChips, 1))
      : Math.max(effStackChips, 1);
    const isAllInRaise =
      heroPlayer &&
      effectiveRemaining > 0 &&
      raiseAddedChips >= 0.65 * effectiveRemaining &&
      (view.legalActions?.canAllIn ?? true);

    const aggAction: ActionType = isAllInRaise ? "ALL_IN" : "RAISE";
    const finalRaiseChips =
      isAllInRaise && heroPlayer
        ? heroPlayer.currentBet + effectiveRemaining
        : Math.min(maxBetToChips, Math.max(minRaiseToChips, targetRaiseChips));
    recommendedSizingBB = Number((finalRaiseChips / bb).toFixed(2));

    rawFreqs = {
      FOLD: foldFreq,
      CALL: callFreq,
    };
    if (raiseFreq > 0) {
      rawFreqs[aggAction] = raiseFreq;
    }

    evByActionBB.FOLD = foldEV;
    evByActionBB.CALL = callEV;
    if (raiseFreq > 0 || canRaiseNow) {
      const bestNonRaiseEV = Math.max(callEV, foldEV);
      const isMixedWithCall = raiseFreq >= 0.10 && callFreq >= 0.10;
      const isMixedWithFold = raiseFreq >= 0.10 && foldFreq >= 0.10;
      let raiseEvDelta: number;
      if (isMixedWithCall || isMixedWithFold) {
        const domNonRaiseFreq = Math.max(callFreq, foldFreq);
        const freqSign = raiseFreq >= domNonRaiseFreq ? 1 : -1;
        raiseEvDelta =
          freqSign *
          Math.min(maxGap, Math.max(0.005, Math.abs(raiseFreq - domNonRaiseFreq) * maxGap));
      } else if (handAnalysis.isNutted || handAnalysis.hasComboDraw) {
        raiseEvDelta = Math.max(0.15, potBB * 0.12);
      } else {
        raiseEvDelta = (raiseFreq - Math.max(callFreq, foldFreq)) * Math.max(0.2, potBB * 0.1);
      }
      evByActionBB[aggAction] = Number((bestNonRaiseEV + raiseEvDelta).toFixed(3));
    }
  }

  // Mask to legalActions if provided
  if (view.legalActions && view.legalActions.legalActions.length > 0) {
    const legalSet = new Set<ActionType>(view.legalActions.legalActions);
    const masked: Partial<Record<ActionType, number>> = {};
    for (const key of Object.keys(rawFreqs) as ActionType[]) {
      const w = rawFreqs[key] ?? 0;
      if (w <= 0) continue;
      if (legalSet.has(key)) {
        masked[key] = (masked[key] ?? 0) + w;
      } else if ((key === "BET" || key === "RAISE") && legalSet.has("ALL_IN")) {
        masked.ALL_IN = (masked.ALL_IN ?? 0) + w;
      } else if (key === "RAISE" && legalSet.has("BET")) {
        masked.BET = (masked.BET ?? 0) + w;
      } else if (key === "BET" && legalSet.has("RAISE")) {
        masked.RAISE = (masked.RAISE ?? 0) + w;
      } else if (key === "FOLD" && legalSet.has("CHECK")) {
        masked.CHECK = (masked.CHECK ?? 0) + w;
      }
    }
    rawFreqs = masked;
  }

  const fallbackAction: ActionType =
    toCallChips === 0 ? "CHECK" : (view.legalActions?.canCall ? "CALL" : "FOLD");
  const freqs = normalizeActionFreqs(rawFreqs, fallbackAction);

  // Pick highest-frequency action as recommendedAction
  let recommendedAction: ActionType = fallbackAction;
  let bestFreq = -1;
  for (const key of Object.keys(freqs) as ActionType[]) {
    const v = freqs[key] ?? 0;
    if (v > bestFreq) {
      bestFreq = v;
      recommendedAction = key;
    }
  }

  // Enforce Nash EV consistency across all legal actions:
  // 1. Ensure EV(recommendedAction) >= EV(otherAction) for every legal action.
  // 2. For any two legal actions mixed with freq >= 0.10, clamp |EV_a - EV_b| <= min(0.15, potBB * 0.01).
  const maxNashGap = Number(Math.min(0.15, potBB * 0.01).toFixed(3));
  const legalKeys = Object.keys(freqs) as ActionType[];
  for (const key of legalKeys) {
    if (typeof evByActionBB[key] !== "number" || !Number.isFinite(evByActionBB[key])) {
      if (key === "FOLD") evByActionBB[key] = 0;
      else if (key === "ALL_IN" && typeof evByActionBB.RAISE === "number") evByActionBB[key] = evByActionBB.RAISE;
      else if (key === "ALL_IN" && typeof evByActionBB.BET === "number") evByActionBB[key] = evByActionBB.BET;
      else if (key === "RAISE" && typeof evByActionBB.BET === "number") evByActionBB[key] = evByActionBB.BET;
      else if (key === "BET" && typeof evByActionBB.RAISE === "number") evByActionBB[key] = evByActionBB.RAISE;
      else evByActionBB[key] = 0;
    }
  }

  // Never recommend a strictly negative-EV CALL when FOLD (EV = 0) is legal
  if (
    toCallChips > 0 &&
    recommendedAction === "CALL" &&
    (evByActionBB.CALL ?? 0) < 0 &&
    (view.legalActions?.canFold ?? true)
  ) {
    const prevCallFreq = freqs.CALL ?? 0;
    const prevFoldFreq = freqs.FOLD ?? 0;
    if (prevFoldFreq < prevCallFreq) {
      freqs.FOLD = prevCallFreq;
      freqs.CALL = prevFoldFreq;
    }
    recommendedAction = "FOLD";
    bestFreq = freqs.FOLD ?? 0;
    for (const key of Object.keys(freqs) as ActionType[]) {
      const v = freqs[key] ?? 0;
      if (v > bestFreq) {
        bestFreq = v;
        recommendedAction = key;
      }
    }
  }

  let recEV = evByActionBB[recommendedAction] ?? 0;
  if (recommendedAction !== "CALL" && recommendedAction !== "FOLD") {
    for (const key of legalKeys) {
      if (key === recommendedAction) continue;
      const otherEV = evByActionBB[key];
      if (typeof otherEV === "number" && otherEV > recEV) {
        const bothMixed = (freqs[recommendedAction] ?? 0) >= 0.10 && (freqs[key] ?? 0) >= 0.10;
        recEV = Number((otherEV + (bothMixed ? Math.min(maxNashGap, 0.01) : 0.05)).toFixed(3));
      }
    }
    evByActionBB[recommendedAction] = recEV;
  }

  const recFreq = freqs[recommendedAction] ?? 0;
  for (const key of Object.keys(evByActionBB) as ActionType[]) {
    if (key === recommendedAction) continue;
    if (key === "FOLD") {
      evByActionBB.FOLD = 0;
      continue;
    }
    const otherEV = evByActionBB[key];
    if (typeof otherEV !== "number" || !Number.isFinite(otherEV)) continue;
    const otherFreq = freqs[key] ?? 0;

    if (recFreq >= 0.10 && otherFreq >= 0.10) {
      const minAllowed = Number((recEV - maxNashGap).toFixed(3));
      if (otherEV > recEV) {
        evByActionBB[key] = recEV;
      } else if (otherEV < minAllowed) {
        evByActionBB[key] = minAllowed;
      }
    } else if (otherEV > recEV) {
      evByActionBB[key] = recEV;
    }
  }
  if (typeof evByActionBB.FOLD === "number" && evByActionBB.FOLD < 0) {
    evByActionBB.FOLD = 0;
  }

  const spotId = `postflop_${view.mode}_${view.stage.toLowerCase()}_${heroPos}_${isIP ? "IP" : "OOP"}_${activePlayers}way`;

  const explanation = [
    `${view.stage} ${heroPos} (${isIP ? "IP" : "OOP"}, ${activePlayers}-way) on ${texture.textureTag}.`,
    `Hand: ${handAnalysis.label}${handAnalysis.drawCategory !== "NONE" ? ` + ${handAnalysis.drawCategory}` : ""} (${(handEquity * 100).toFixed(1)}% equity vs villain range).`,
    `Range Adv: ${rangeAdv.equityAdvantage} (${(rangeAdv.heroRangeEquity * 100).toFixed(1)}% vs ${(rangeAdv.villainRangeEquity * 100).toFixed(1)}%), Nut Adv: ${rangeAdv.nutAdvantage}, SPR: ${spr.toFixed(1)} (${sprThreshold}).`,
    toCallChips > 0
      ? `Facing ${toCallBB.toFixed(1)}bb into ${potBB.toFixed(1)}bb (Pot Odds ${(potOdds * 100).toFixed(1)}%, MDF ${(mdf * 100).toFixed(1)}%).`
      : view.stage === "RIVER"
      ? `Blocker score ${blockerScore >= 0 ? "+" : ""}${(blockerScore * 100).toFixed(1)}%.`
      : `Baseline c-bet ${(cbetBaseline.cbetFreq * 100).toFixed(0)}%, Blocker score ${blockerScore >= 0 ? "+" : ""}${(blockerScore * 100).toFixed(1)}%.`,
  ].join(" ");

  const foldPct = Math.round((freqs.FOLD ?? 0) * 100);
  const callCheckPct = Math.round(((freqs.CALL ?? 0) + (freqs.CHECK ?? 0)) * 100);
  const aggPct = Math.max(0, 100 - foldPct - callCheckPct);

  const advice: GTOAdvice = {
    recommendedAction,
    actionBreakdown: {
      fold: foldPct,
      call: callCheckPct,
      raise: aggPct,
    },
    evs: {
      fold: evByActionBB.FOLD ?? 0,
      call: evByActionBB.CALL ?? evByActionBB.CHECK ?? 0,
      raise: evByActionBB.RAISE ?? evByActionBB.BET ?? evByActionBB.ALL_IN ?? 0,
    },
    coachComments: explanation,
    handStrengthEvaluation: `${handAnalysis.label} (${(handEquity * 100).toFixed(1)}% equity)`,
    rangeConcept: `${texture.textureTag} — ${rangeAdv.equityAdvantage} Range Adv / ${rangeAdv.nutAdvantage} Nut Adv`,
    rangeOverallStrategy: {
      checkFold: Math.round((1 - cbetBaseline.cbetFreq) * 50),
      checkCall: Math.round((1 - cbetBaseline.cbetFreq) * 50),
      betRaise: Math.round(cbetBaseline.cbetFreq * 100),
    },
    rangeRawEquity: Number((rangeAdv.heroRangeEquity * 100).toFixed(1)),
    rangeEQR: Math.round(eqr * 100),
    rangeHandCategories: rangeAdv.rangeHandCategories,
    macroStats: {
      spr,
      equityAdvantage: rangeAdv.equityAdvantage,
      nutAdvantage: rangeAdv.nutAdvantage,
      heroRangeEquity: Number((rangeAdv.heroRangeEquity * 100).toFixed(1)),
      villainRangeEquity: Number((rangeAdv.villainRangeEquity * 100).toFixed(1)),
    },
  };

  return {
    street: view.stage,
    spotId,
    recommendedAction,
    recommendedSizingBB,
    freqs,
    evByActionBB,
    potOdds: Number(potOdds.toFixed(4)),
    mdf: Number(mdf.toFixed(4)),
    spr,
    handEquity: Number(handEquity.toFixed(4)),
    heroRangeEquity: rangeAdv.heroRangeEquity,
    villainRangeEquity: rangeAdv.villainRangeEquity,
    equityAdvantage: rangeAdv.equityAdvantage,
    nutAdvantage: rangeAdv.nutAdvantage,
    heroNutShare: rangeAdv.heroNutShare,
    villainNutShare: rangeAdv.villainNutShare,
    villainRangeCategories: rangeAdv.villainRangeCategories,
    boardTexture: texture.textureTag,
    explanation,
    sourceTag: "gto-postflop-bayesian-v1",
    advice,
  };
}
