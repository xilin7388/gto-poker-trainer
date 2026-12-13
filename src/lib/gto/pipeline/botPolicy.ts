import type {
  ActionType,
  BotActionDecision,
  BotProfile,
} from "../../../types";
import type { PublicGameView } from "../../engine/types";
import { evaluateGTOContext } from "./gtoService";
import { createPrng, hashSeed, sampleCategorical } from "./prng";

export interface BotPolicyOptions {
  seed?: number;
  profile?: BotProfile;
  mcSamples?: number;
}

function applyProfileTilt(
  freqs: Partial<Record<ActionType, number>>,
  profile: BotProfile | undefined
): Partial<Record<ActionType, number>> {
  if (!profile || profile === "GTO") {
    return { ...freqs };
  }

  const tilted: Partial<Record<ActionType, number>> = { ...freqs };
  const mult = (action: ActionType, factor: number) => {
    if (tilted[action] !== undefined) {
      tilted[action] = (tilted[action] as number) * factor;
    }
  };

  switch (profile) {
    case "TIGHT_PASSIVE":
      mult("FOLD", 1.35);
      mult("CALL", 1.1);
      mult("CHECK", 1.25);
      mult("BET", 0.65);
      mult("RAISE", 0.6);
      mult("ALL_IN", 0.7);
      break;
    case "NIT":
      mult("FOLD", 1.7);
      mult("CHECK", 1.3);
      mult("CALL", 0.75);
      mult("BET", 0.6);
      mult("RAISE", 0.55);
      break;
    case "LOOSE_AGGRESSIVE":
      mult("FOLD", 0.65);
      mult("BET", 1.35);
      mult("RAISE", 1.4);
      mult("ALL_IN", 1.2);
      break;
    case "CALLING_STATION":
      mult("FOLD", 0.45);
      mult("CALL", 1.75);
      mult("LIMP", 1.5);
      mult("RAISE", 0.55);
      break;
  }

  return tilted;
}

function normalizeDistribution(
  raw: Partial<Record<ActionType, number>>,
  fallback: ActionType
): Partial<Record<ActionType, number>> {
  const out: Partial<Record<ActionType, number>> = {};
  let sum = 0;

  for (const key of Object.keys(raw) as ActionType[]) {
    const w = raw[key];
    if (typeof w === "number" && Number.isFinite(w) && w > 0) {
      out[key] = w;
      sum += w;
    }
  }

  if (sum <= 1e-12) {
    return { [fallback]: 1.0 };
  }

  for (const key of Object.keys(out) as ActionType[]) {
    out[key] = Number(((out[key] as number) / sum).toFixed(6));
  }
  return out;
}

/**
 * Samples a legal bot action from the GTO mixed strategy using a deterministic
 * seedable PRNG (Mulberry32). Strictly observes ONLY `PublicGameView` (zero hidden
 * card leakage), never folds when `toCall === 0`, respects `minBetTo`/`minRaiseTo`/`maxBetTo`,
 * and clamps raises >= 65% of remaining stack to `ALL_IN`.
 */
export function sampleBotAction(
  view: PublicGameView,
  options?: BotPolicyOptions
): BotActionDecision {
  const baseSeed = options?.seed ?? 123456789;
  const derivedSeed = hashSeed(
    baseSeed,
    `${view.handNumber}:${view.stage}:${view.viewerPlayerId}:${view.actionHistory.length}`
  );
  const rng = createPrng(derivedSeed);

  const gto = evaluateGTOContext(view, {
    seed: derivedSeed,
    mcSamples: options?.mcSamples,
  });

  const tilted = applyProfileTilt(gto.freqs, options?.profile);
  const legal = view.legalActions;
  const legalList: ActionType[] = legal?.legalActions ?? (view.toCall === 0 ? ["CHECK", "BET", "ALL_IN"] : ["FOLD", "CALL", "RAISE", "ALL_IN"]);
  const legalSet = new Set<ActionType>(legalList);

  // Strictly mask probabilities onto legal actions
  const masked: Partial<Record<ActionType, number>> = {};
  for (const key of Object.keys(tilted) as ActionType[]) {
    const w = tilted[key] ?? 0;
    if (w <= 0) continue;

    if (key === "FOLD" && (view.toCall === 0 || !legalSet.has("FOLD"))) {
      if (legalSet.has("CHECK")) masked.CHECK = (masked.CHECK ?? 0) + w;
      continue;
    }

    if (legalSet.has(key)) {
      masked[key] = (masked[key] ?? 0) + w;
    } else if (key === "LIMP" && legalSet.has("CALL")) {
      masked.CALL = (masked.CALL ?? 0) + w;
    } else if (key === "RAISE" && legalSet.has("BET")) {
      masked.BET = (masked.BET ?? 0) + w;
    } else if (key === "BET" && legalSet.has("RAISE")) {
      masked.RAISE = (masked.RAISE ?? 0) + w;
    } else if ((key === "BET" || key === "RAISE") && legalSet.has("ALL_IN")) {
      masked.ALL_IN = (masked.ALL_IN ?? 0) + w;
    } else if (key === "ALL_IN" && legalSet.has("RAISE")) {
      masked.RAISE = (masked.RAISE ?? 0) + w;
    } else if (key === "ALL_IN" && legalSet.has("CALL")) {
      masked.CALL = (masked.CALL ?? 0) + w;
    }
  }

  const fallbackAction: ActionType = legalSet.has("CHECK")
    ? "CHECK"
    : legalSet.has("CALL")
    ? "CALL"
    : legalSet.has("FOLD")
    ? "FOLD"
    : legalList[0];

  const distribution = normalizeDistribution(masked, fallbackAction);
  const { choice, roll } = sampleCategorical<ActionType>(distribution, rng);

  const player = view.players.find((p) => p.id === view.viewerPlayerId);
  const bb = Math.max(view.bigBlind, 1);

  let chosenAction: ActionType = choice;
  let amount = 0;
  let totalBet: number | undefined;

  if (chosenAction === "FOLD" || chosenAction === "CHECK") {
    amount = 0;
    totalBet = player?.currentBet ?? 0;
  } else if (chosenAction === "CALL" || chosenAction === "LIMP") {
    const callAmt = legal?.callAmount ?? view.toCall;
    amount = Math.max(0, Math.round(callAmt));
    totalBet = (player?.currentBet ?? 0) + amount;
  } else if (chosenAction === "ALL_IN") {
    const allInTo = legal?.allInTo ?? ((player?.currentBet ?? 0) + (player?.stack ?? 0));
    amount = Math.round(allInTo);
    totalBet = amount;
  } else if (chosenAction === "BET" || chosenAction === "RAISE") {
    const desiredChips = Math.round(gto.recommendedSizingBB * bb);

    const minTo =
      chosenAction === "BET"
        ? legal?.minBetTo ?? bb
        : legal?.minRaiseTo ?? Math.max(view.currentBet * 2, bb * 2);
    const maxTo = legal?.maxBetTo ?? ((player?.currentBet ?? 0) + (player?.stack ?? 0));

    let clampedTo = Math.max(minTo, Math.min(maxTo, desiredChips));
    if (!Number.isFinite(clampedTo) || clampedTo < minTo) {
      clampedTo = minTo;
    }
    clampedTo = Math.round(clampedTo);

    // 65% stack all-in clamping rule (Survey 3 § 3 Edge Case 3)
    const chipsAdded = clampedTo - (player?.currentBet ?? 0);
    const playerStack = player?.stack ?? 0;
    if (
      legalSet.has("ALL_IN") &&
      playerStack > 0 &&
      (clampedTo >= maxTo || chipsAdded >= 0.65 * playerStack)
    ) {
      chosenAction = "ALL_IN";
      const allInTo = Math.round(legal?.allInTo ?? maxTo);
      amount = allInTo;
      totalBet = allInTo;
    } else {
      amount = clampedTo;
      totalBet = clampedTo;
    }
  }

  return {
    action: chosenAction,
    amount,
    totalBet,
    sampledRoll: roll,
    distribution,
    reasoning: gto.explanation,
  };
}
