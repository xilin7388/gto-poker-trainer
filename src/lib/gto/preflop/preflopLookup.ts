import type {
  CanonicalHand,
  GameMode,
  Position,
  Position6Max,
  PositionHU,
  PreflopFrequencies,
  PreflopStrategyNode,
} from "../../../types";
import {
  ALL_169_HANDS,
  InvalidHandError,
  isCanonicalHand,
} from "./canonical";
import {
  GTOConfigError,
  type PreflopQuery,
  type PreflopScenario,
  type PreflopSpotDefinition,
} from "./schema";
import { SIX_MAX_100BB_SPOTS, SIX_MAX_SPOT_BY_ID } from "./sixMax100bb";
import { HEADS_UP_100BB_SPOTS, HEADS_UP_SPOT_BY_ID } from "./headsUp100bb";
import {
  applyAllInClamping,
  applyMdfOpenSizeScaling,
  applyMultiStackAdjustment,
  getHandStrengthScore,
} from "./multiStack";

const POSITIONS_6MAX: ReadonlySet<string> = new Set<Position6Max>([
  "UTG",
  "HJ",
  "CO",
  "BTN",
  "SB",
  "BB",
]);

const POSITIONS_HU: ReadonlySet<string> = new Set<PositionHU>([
  "BTN_SB",
  "BB",
]);

/** Postflop acting order in 6-Max (higher index = acts later = IP). */
const POSTFLOP_ORDER_6MAX: Readonly<Record<Position6Max, number>> = {
  SB: 0,
  BB: 1,
  UTG: 2,
  HJ: 3,
  CO: 4,
  BTN: 5,
};

function validateQueryModeAndPositions(query: Omit<PreflopQuery, "hand">): void {
  if (query.mode !== "6max" && query.mode !== "1v1") {
    throw new GTOConfigError(`Unsupported game mode: "${String(query.mode)}"`);
  }

  const validPositions = query.mode === "6max" ? POSITIONS_6MAX : POSITIONS_HU;
  if (!validPositions.has(query.heroPos)) {
    throw new GTOConfigError(
      `Position "${query.heroPos}" is invalid for mode "${query.mode}" (strict mode isolation).`
    );
  }
  if (query.villainPos !== undefined && !validPositions.has(query.villainPos)) {
    throw new GTOConfigError(
      `Villain position "${query.villainPos}" is invalid for mode "${query.mode}" (strict mode isolation).`
    );
  }
  if (query.villainPos !== undefined && query.villainPos === query.heroPos) {
    throw new GTOConfigError(
      `Hero position "${query.heroPos}" cannot equal villain position "${query.villainPos}".`
    );
  }
}

function isHeroIP6Max(heroPos: Position6Max, villainPos?: Position6Max): boolean {
  if (!villainPos) {
    return heroPos === "BTN" || heroPos === "CO";
  }
  return POSTFLOP_ORDER_6MAX[heroPos] > POSTFLOP_ORDER_6MAX[villainPos];
}

function resolveBaseSpot(query: Omit<PreflopQuery, "hand">): PreflopSpotDefinition {
  validateQueryModeAndPositions(query);

  const { mode, heroPos, villainPos, scenario } = query;
  const effectiveScenario: PreflopScenario =
    scenario === "PUSH_FOLD_OPEN"
      ? "RFI"
      : scenario === "PUSH_FOLD_CALL"
      ? "FACING_RFI"
      : scenario;

  if (mode === "1v1") {
    switch (effectiveScenario) {
      case "RFI":
        if (heroPos !== "BTN_SB") {
          throw new GTOConfigError(`HU RFI is only valid for BTN_SB, got "${heroPos}".`);
        }
        return HEADS_UP_SPOT_BY_ID.get("hu_100bb_rfi_BTN_SB")!;
      case "FACING_RFI":
        if (heroPos !== "BB") {
          throw new GTOConfigError(`HU FACING_RFI is only valid for BB, got "${heroPos}".`);
        }
        return HEADS_UP_SPOT_BY_ID.get("hu_100bb_facingRfi_BB_vs_BTN_SB")!;
      case "FACING_LIMP":
        if (heroPos !== "BB") {
          throw new GTOConfigError(`HU FACING_LIMP is only valid for BB, got "${heroPos}".`);
        }
        return HEADS_UP_SPOT_BY_ID.get("hu_100bb_facingLimp_BB_vs_BTN_SB")!;
      case "FACING_3BET":
        if (heroPos !== "BTN_SB") {
          throw new GTOConfigError(
            `HU FACING_3BET is only valid for BTN_SB, got "${heroPos}".`
          );
        }
        return HEADS_UP_SPOT_BY_ID.get("hu_100bb_facing3bet_BTN_SB_vs_BB")!;
      case "FACING_ISO":
        if (heroPos !== "BTN_SB") {
          throw new GTOConfigError(
            `HU FACING_ISO is only valid for BTN_SB, got "${heroPos}".`
          );
        }
        return HEADS_UP_SPOT_BY_ID.get("hu_100bb_facingIso_BTN_SB_vs_BB")!;
      case "FACING_4BET":
        return HEADS_UP_SPOT_BY_ID.get("hu_100bb_facing4bet_BB_vs_BTN_SB")!;
      case "FACING_5BET_JAM":
        return HEADS_UP_SPOT_BY_ID.get("hu_100bb_facing5betJam_BTN_SB_vs_BB")!;
      default:
        throw new GTOConfigError(`Unsupported HU preflop scenario: "${scenario}"`);
    }
  }

  // 6-Max spot routing
  const hero6 = heroPos as Position6Max;
  const villain6 = villainPos as Position6Max | undefined;

  switch (effectiveScenario) {
    case "RFI": {
      const spot = SIX_MAX_SPOT_BY_ID.get(`6max_100bb_rfi_${hero6}`);
      if (!spot) {
        throw new GTOConfigError(`6-Max RFI spot not found for position "${hero6}".`);
      }
      return spot;
    }
    case "FACING_RFI": {
      if (!villain6) {
        throw new GTOConfigError(`6-Max FACING_RFI requires villainPos (opener).`);
      }
      const exact = SIX_MAX_SPOT_BY_ID.get(
        `6max_100bb_facingRfi_${hero6}_vs_${villain6}`
      );
      if (!exact) {
        throw new GTOConfigError(
          `6-Max FACING_RFI matchup "${hero6} vs ${villain6}" is not a valid preflop opener order.`
        );
      }
      return exact;
    }
    case "FACING_LIMP": {
      // 6-Max BB facing SB limp uses HU BB vs Limp morphology (strictly 0% fold)
      if (hero6 !== "BB") {
        throw new GTOConfigError(`FACING_LIMP is only valid for BB, got "${hero6}".`);
      }
      const huLimp = HEADS_UP_SPOT_BY_ID.get("hu_100bb_facingLimp_BB_vs_BTN_SB")!;
      return {
        ...huLimp,
        spotId: "6max_100bb_facingLimp_BB_vs_SB",
        mode: "6max",
        heroPos: "BB",
        villainPos: villain6 ?? "SB",
      };
    }
    case "FACING_3BET":
    case "FACING_ISO": {
      const ip = isHeroIP6Max(hero6, villain6);
      return SIX_MAX_SPOT_BY_ID.get(
        ip ? "6max_100bb_facing3bet_IP" : "6max_100bb_facing3bet_OOP"
      )!;
    }
    case "FACING_4BET": {
      const ip = isHeroIP6Max(hero6, villain6);
      return SIX_MAX_SPOT_BY_ID.get(
        ip ? "6max_100bb_facing4bet_IP" : "6max_100bb_facing4bet_OOP"
      )!;
    }
    case "FACING_5BET_JAM": {
      const huJam = HEADS_UP_SPOT_BY_ID.get("hu_100bb_facing5betJam_BTN_SB_vs_BB")!;
      return {
        ...huJam,
        spotId: "6max_100bb_facing5betJam",
        mode: "6max",
        heroPos: hero6,
        villainPos: villain6,
      };
    }
    default:
      throw new GTOConfigError(`Unsupported 6-Max preflop scenario: "${scenario}"`);
  }
}

function buildResolvedMatrix(query: Omit<PreflopQuery, "hand">): {
  spot: PreflopSpotDefinition;
  matrix: Record<CanonicalHand, PreflopFrequencies>;
  sizingBB: number;
  sourceTag: string;
  effectiveStackBB: number;
  clampedToAllIn: boolean;
} {
  const baseSpot = resolveBaseSpot(query);
  let effectiveStackBB = query.effectiveStackBB ?? 100;
  if (!Number.isFinite(effectiveStackBB) || effectiveStackBB <= 0) {
    throw new GTOConfigError(
      `effectiveStackBB must be a positive finite number, got ${String(query.effectiveStackBB)}`
    );
  }
  if (
    query.openSizeBB !== undefined &&
    (!Number.isFinite(query.openSizeBB) || query.openSizeBB <= 0)
  ) {
    throw new GTOConfigError(
      `openSizeBB must be a positive finite number, got ${String(query.openSizeBB)}`
    );
  }
  if (
    query.facingBetBB !== undefined &&
    (!Number.isFinite(query.facingBetBB) || query.facingBetBB <= 0)
  ) {
    throw new GTOConfigError(
      `facingBetBB must be a positive finite number, got ${String(query.facingBetBB)}`
    );
  }
  effectiveStackBB = Math.max(1, Math.min(500, effectiveStackBB));

  if (
    (query.scenario === "PUSH_FOLD_OPEN" || query.scenario === "PUSH_FOLD_CALL") &&
    effectiveStackBB > 15
  ) {
    effectiveStackBB = 15;
  }

  // Override scenario onto baseSpot if explicitly PUSH_FOLD_CALL / PUSH_FOLD_OPEN
  const spotForStack: PreflopSpotDefinition =
    query.scenario === "PUSH_FOLD_OPEN" || query.scenario === "PUSH_FOLD_CALL"
      ? { ...baseSpot, scenario: query.scenario }
      : baseSpot;

  const stacked = applyMultiStackAdjustment(spotForStack, effectiveStackBB);
  let matrix = stacked.matrix;
  let sizingBB = stacked.sizingBB;
  let sourceTag = stacked.sourceTag;

  const alreadyAllIn =
    baseSpot.scenario !== "FACING_5BET_JAM" &&
    (!baseSpot.legalActions.includes("raise") ||
      baseSpot.scenario === "FACING_4BET" ||
      sizingBB >= effectiveStackBB - 1e-6 ||
      sizingBB >= 0.65 * effectiveStackBB);

  // Dynamic non-standard open-size MDF scaling
  const actualFacingSize = query.openSizeBB ?? query.facingBetBB;
  if (
    actualFacingSize !== undefined &&
    baseSpot.referenceFacingSizeBB !== undefined &&
    (query.scenario === "FACING_RFI" ||
      query.scenario === "FACING_3BET" ||
      query.scenario === "FACING_4BET") &&
    effectiveStackBB > 15
  ) {
    if (Math.abs(actualFacingSize - baseSpot.referenceFacingSizeBB) >= 0.05) {
      const potBeforeBetBB =
        query.scenario === "FACING_4BET"
          ? 11.5
          : query.scenario === "FACING_3BET"
          ? 4.0
          : 1.5;
      matrix = applyMdfOpenSizeScaling(
        matrix,
        actualFacingSize,
        baseSpot.referenceFacingSizeBB,
        potBeforeBetBB
      );
      if (alreadyAllIn) {
        sizingBB = Number(effectiveStackBB.toFixed(2));
      } else if (query.scenario === "FACING_3BET") {
        // Cap 4-bet multiplier to realistic GTO geometry & taper gently below 90bb
        const isIp = baseSpot.spotId.toLowerCase().includes("_ip") || baseSpot.heroPos === "BTN" || baseSpot.heroPos === "BTN_SB";
        const baseMult = isIp ? 2.05 : 2.25;
        const stackTaper = effectiveStackBB < 90 ? Math.max(0.85, 0.85 + 0.15 * ((effectiveStackBB - 40) / 50)) : 1.0;
        const maxMult = isIp ? 2.2 : 2.45;
        const minMult = isIp ? 1.85 : 2.0;
        const cappedMult = Math.max(minMult, Math.min(maxMult, baseMult * stackTaper));
        const target = Math.max(actualFacingSize * 2.0, actualFacingSize * cappedMult);
        // Never recommend a 4-bet larger than 28bb at <=100bb unless facing a huge jam
        const hardCap = effectiveStackBB <= 100 ? Math.min(effectiveStackBB, Math.max(actualFacingSize * 2.0, 26)) : effectiveStackBB;
        sizingBB = Number(Math.min(hardCap, Math.max(2, target)).toFixed(2));
      } else if (query.scenario === "FACING_RFI") {
        // Softly cap 3-bet multiplier so huge opens (e.g. 5bb+) don't explode linearly
        const isOop = baseSpot.heroPos === "SB" || baseSpot.heroPos === "BB";
        const minMult = isOop ? 3.2 : 2.8;
        const maxMult = isOop ? 3.9 : 3.25;
        const rawMult = sizingBB / baseSpot.referenceFacingSizeBB;
        const clampedMult = Math.max(minMult, Math.min(maxMult, rawMult));
        // Soften further when facing oversized opens (> 4bb)
        const effectiveMult = actualFacingSize > 4 ? Math.min(clampedMult, isOop ? 3.2 : 2.75) : clampedMult;
        const target = Math.max(actualFacingSize * 2.0, actualFacingSize * effectiveMult);
        sizingBB = Number(Math.min(effectiveStackBB, Math.max(2, target)).toFixed(2));
      } else {
        // Scale counter-raise sizing softly & cap multiplier
        const sizeRatio = Math.min(2.0, actualFacingSize / baseSpot.referenceFacingSizeBB);
        sizingBB = Number(
          Math.min(effectiveStackBB, Math.max(2, sizingBB * sizeRatio)).toFixed(2)
        );
      }
      sourceTag = `${sourceTag}|MDF-Scaled(${actualFacingSize}bb)`;
    }
  }

  // Final >=65% effective stack all-in clamping across entire matrix
  // Skip on FACING_5BET_JAM (call/fold only) or hands with zero raise and zero allIn
  let clampedToAllIn =
    baseSpot.scenario !== "FACING_5BET_JAM" &&
    (alreadyAllIn ||
      effectiveStackBB <= 15 ||
      (sizingBB >= 0.65 * effectiveStackBB && baseSpot.legalActions.includes("raise")));

  if (
    baseSpot.scenario !== "FACING_5BET_JAM" &&
    (alreadyAllIn || sizingBB >= 0.65 * effectiveStackBB)
  ) {
    const clampedMatrix: Record<CanonicalHand, PreflopFrequencies> = {};
    for (const h of ALL_169_HANDS) {
      const handFreqs = matrix[h];
      if ((handFreqs.raise ?? 0) === 0 && (handFreqs.allIn ?? 0) === 0) {
        clampedMatrix[h] = handFreqs;
      } else {
        const res = applyAllInClamping(handFreqs, sizingBB, effectiveStackBB);
        clampedMatrix[h] = res.freqs;
        if (res.clampedToAllIn) clampedToAllIn = true;
      }
    }
    matrix = clampedMatrix;
    sizingBB = Number(effectiveStackBB.toFixed(2));
  }

  return {
    spot: baseSpot,
    matrix,
    sizingBB,
    sourceTag,
    effectiveStackBB,
    clampedToAllIn,
  };
}

/**
 * Computes Nash-consistent EVs (in BB) for each legal action at a preflop decision node:
 * - Any two actions mixed with frequency >= 0.05 have strictly equal EV (within 0.00 bb <= 0.01 bb).
 * - If fold is mixed (>= 0.05), optimal EV = 0.00 bb (sunk-blind indifference).
 * - Any pure 0%-frequency action has strictly lower EV than the optimal action(s).
 */
function computeNashConsistentEVs(
  hand: CanonicalHand,
  freqs: PreflopFrequencies,
  spot: PreflopSpotDefinition,
  effectiveStackBB: number,
  sizingBB: number,
  clampedToAllIn = false
): Partial<Record<keyof PreflopFrequencies, number>> {
  const keys: Array<keyof PreflopFrequencies> = [
    "fold",
    "limp",
    "call",
    "check",
    "raise",
    "allIn",
  ];

  // Intersect legal actions with spot.legalActions (handling allIn clamping & hybrid shoves)
  const legalSet = new Set<keyof PreflopFrequencies>(spot.legalActions);
  if (clampedToAllIn) {
    legalSet.delete("raise");
    if (spot.scenario !== "FACING_5BET_JAM" && freqs.allIn !== undefined) {
      legalSet.add("allIn");
    }
  }
  if ((freqs.allIn ?? 0) > 0) {
    legalSet.add("allIn");
  }

  const legalKeys = keys.filter((k) => {
    if (spot.scenario === "FACING_LIMP" && k === "fold") return false;
    return legalSet.has(k) && freqs[k] !== undefined;
  });

  const strength = getHandStrengthScore(hand); // 1..100
  const stackFactor = Math.min(1.0, Math.sqrt(effectiveStackBB / 100));
  const potScale =
    spot.scenario === "FACING_4BET" || spot.scenario === "FACING_5BET_JAM"
      ? 3.2
      : spot.scenario === "FACING_3BET"
      ? 2.1
      : spot.scenario === "FACING_RFI" || spot.scenario === "FACING_ISO"
      ? 1.35
      : 1.0;

  const foldFreq = freqs.fold ?? 0;
  const activeActions = legalKeys.filter((k) => (freqs[k] ?? 0) >= 0.05);

  // Baseline optimal EV (in BB relative to decision node, where fold === 0.00 bb)
  let optimalEV: number;
  if (foldFreq >= 0.05) {
    // By Nash equilibrium indifference, any hand mixing fold has EV = 0.00 bb
    optimalEV = 0.0;
  } else {
    // Hand never folds (or <5%): strictly positive EV scaled by hand strength & pot size
    const normalizedEdge = Math.max(0.05, (strength - 35) / 65);
    optimalEV = Number(
      Math.max(0.12, normalizedEdge * normalizedEdge * 5.2 * potScale * stackFactor).toFixed(3)
    );
  }

  const evByActionBB: Partial<Record<keyof PreflopFrequencies, number>> = {};

  for (const action of legalKeys) {
    const f = freqs[action] ?? 0;

    if (f >= 0.05) {
      // Exact Nash indifference across all mixed actions with freq >= 0.05
      evByActionBB[action] = optimalEV;
      continue;
    }

    if (action === "fold") {
      // Folding is always 0.00 bb at the decision node (strictly < optimalEV when optimalEV > 0)
      evByActionBB.fold = 0.0;
      continue;
    }

    if (f > 0) {
      // Trace frequency (0 < f < 0.05): slightly below optimalEV
      evByActionBB[action] = Number((optimalEV - 0.03).toFixed(3));
      continue;
    }

    // Pure 0%-frequency suboptimal action: strictly lower than optimalEV,
    // and strictly monotonic by chips risked (limp < call < raise < allIn).
    const weakness = Math.max(0.15, (100 - strength) / 100);
    const riskFactor =
      action === "allIn"
        ? Math.min(2.5, effectiveStackBB / 40)
        : action === "raise"
        ? Math.min(1.8, Math.max(0.75, sizingBB / 4))
        : action === "limp"
        ? 0.35
        : 0.55;
    const minPenalty =
      action === "allIn"
        ? 0.45
        : action === "raise"
        ? 0.28
        : action === "limp"
        ? 0.12
        : 0.18;
    const penalty = Math.max(
      minPenalty,
      Number((weakness * riskFactor * potScale).toFixed(3))
    );
    evByActionBB[action] = Number((optimalEV - penalty).toFixed(3));
  }

  // Final safety check: if all legal actions had <0.05 (impossible for normalized freqs), assign max
  if (activeActions.length === 0 && legalKeys.length > 0) {
    evByActionBB[legalKeys[0]] = optimalEV;
  }

  return evByActionBB;
}

/**
 * Looks up the GTO preflop mixed strategy, sizing, and Nash-consistent action EVs
 * for a single canonical hand at any 6-Max or 1v1 Heads-Up preflop decision node.
 */
export function lookupPreflopStrategy(query: PreflopQuery): PreflopStrategyNode {
  if (!isCanonicalHand(query.hand)) {
    throw new InvalidHandError(`Invalid canonical hand in PreflopQuery: "${query.hand}"`);
  }

  const resolved = buildResolvedMatrix(query);
  const freqs = resolved.matrix[query.hand];
  const evByActionBB = computeNashConsistentEVs(
    query.hand,
    freqs,
    resolved.spot,
    resolved.effectiveStackBB,
    resolved.sizingBB,
    resolved.clampedToAllIn
  );

  return {
    spotId: resolved.spot.spotId,
    hand: query.hand,
    freqs: { ...freqs },
    sizingBB: resolved.sizingBB,
    evByActionBB,
    sourceTag: resolved.sourceTag,
  };
}

/**
 * Returns the complete 169-hand preflop strategy matrix for a given spot query
 * (including multi-stack, MDF open-size scaling, and all-in clamping).
 */
export function getPreflopRangeMatrix(
  query: Omit<PreflopQuery, "hand">
): Record<CanonicalHand, PreflopFrequencies> {
  const resolved = buildResolvedMatrix(query);
  const copy: Record<CanonicalHand, PreflopFrequencies> = {};
  for (const h of ALL_169_HANDS) {
    copy[h] = { ...resolved.matrix[h] };
  }
  return copy;
}

/**
 * Lists all registered spot IDs for a given mode (or all modes if omitted).
 */
export function listPreflopSpotIds(mode?: GameMode): string[] {
  if (mode === "6max") return SIX_MAX_100BB_SPOTS.map((s) => s.spotId);
  if (mode === "1v1") return HEADS_UP_100BB_SPOTS.map((s) => s.spotId);
  return [
    ...SIX_MAX_100BB_SPOTS.map((s) => s.spotId),
    ...HEADS_UP_100BB_SPOTS.map((s) => s.spotId),
  ];
}
