import type {
  CanonicalHand,
  GameMode,
  Position,
  PreflopFrequencies,
  Rank,
} from "../../../types";
import {
  ALL_169_HANDS,
  RANK_TO_INDEX,
  getHandComboWeight,
  normalizeFrequencies,
  TOTAL_HOLDEM_COMBOS,
} from "./canonical";
import type { PreflopScenario, PreflopSpotDefinition } from "./schema";

const PREMIUM_NO_FOLD_HANDS: ReadonlySet<CanonicalHand> = new Set([
  "AA",
  "KK",
  "QQ",
  "AKs",
]);

const IMPLIED_ODDS_HANDS: ReadonlySet<CanonicalHand> = new Set([
  "55",
  "44",
  "33",
  "22",
  "87s",
  "76s",
  "65s",
  "54s",
  "43s",
  "86s",
  "75s",
  "64s",
  "53s",
  "97s",
  "96s",
]);

const HIGH_CARD_BLOCKER_HANDS: ReadonlySet<CanonicalHand> = new Set([
  "AKo",
  "AQo",
  "AJo",
  "ATo",
  "KQo",
  "KJo",
  "KTo",
  "QJo",
]);

/**
 * Computes a deterministic Nash Push/Fold equity & playability score in [0, 100]
 * aligned with HoldemResources HUNE / Sklansky-Chubukov short-stack ordering.
 */
export function getHandStrengthScore(hand: CanonicalHand): number {
  const r1 = RANK_TO_INDEX[hand[0] as Rank]; // 0 = A, 12 = 2
  const r2 = RANK_TO_INDEX[hand[1] as Rank];
  const highVal = 14 - r1; // 14..2
  const lowVal = 14 - r2;
  const isPair = hand.length === 2;
  const isSuited = hand.endsWith("s");

  if (isPair) {
    // AA = 100, KK = 97.5, ..., 22 = 70
    return 70 + ((highVal - 2) / 12) * 30;
  }

  // High-card value + kicker + suitedness + connectivity
  const gap = r2 - r1 - 1;
  let score =
    (highVal - 2) * 4.2 +
    (lowVal - 2) * 2.15 +
    (isSuited ? 8.5 : 0);

  if (gap === 0) score += 4.5;
  else if (gap === 1) score += 2.2;
  else if (gap === 2) score += 0.8;
  else if (gap >= 4) score -= 1.8;

  // Ace-high bonus in short-stack all-in equity
  if (r1 === 0) score += 10.5;
  else if (r1 === 1) score += 4.5;

  return Math.max(1, Math.min(97.5, Number(score.toFixed(2))));
}

const HANDS_BY_STRENGTH_DESC: readonly CanonicalHand[] = [...ALL_169_HANDS].sort(
  (a, b) => getHandStrengthScore(b) - getHandStrengthScore(a)
);

/**
 * Computes the MDF scaling ratio when facing a non-standard open size relative to referenceSizeBB.
 * MDF(size) = potBeforeOpen / (potBeforeOpen + size), with potBeforeOpen = 1.5bb (SB + BB).
 */
export function computeMdfScale(
  actualOpenSizeBB: number,
  referenceOpenSizeBB: number,
  potBeforeOpenBB = 1.5
): number {
  if (
    !Number.isFinite(actualOpenSizeBB) ||
    actualOpenSizeBB <= 0 ||
    !Number.isFinite(referenceOpenSizeBB) ||
    referenceOpenSizeBB <= 0
  ) {
    return 1.0;
  }
  const mdfActual = potBeforeOpenBB / (potBeforeOpenBB + actualOpenSizeBB);
  const mdfRef = potBeforeOpenBB / (potBeforeOpenBB + referenceOpenSizeBB);
  const rawRatio = mdfActual / mdfRef;
  return Math.max(0.10, Math.min(1.35, rawRatio));
}

/**
 * Scales a Facing-RFI / Facing-Bet matrix proportionally to MDF(actualSize) / MDF(refSize)
 * while preserving top-of-range ordering (AA, KK, QQ, AKs never fold) and using
 * boundary-aware combo-budget allocation when widening against smaller-than-reference bets.
 */
export function applyMdfOpenSizeScaling(
  matrix: Record<CanonicalHand, PreflopFrequencies>,
  actualSizeBB: number,
  referenceSizeBB: number,
  potBeforeBetBB = 1.5
): Record<CanonicalHand, PreflopFrequencies> {
  if (Math.abs(actualSizeBB - referenceSizeBB) < 0.05) {
    return matrix;
  }

  const scale = computeMdfScale(actualSizeBB, referenceSizeBB, potBeforeBetBB);
  const result: Record<CanonicalHand, PreflopFrequencies> = {};

  if (scale < 1.0) {
    for (const hand of ALL_169_HANDS) {
      const base = matrix[hand];
      if (PREMIUM_NO_FOLD_HANDS.has(hand)) {
        result[hand] = { ...base };
        continue;
      }

      const baseCall = base.call ?? 0;
      const baseRaise = base.raise ?? 0;
      const baseAllIn = base.allIn ?? 0;

      // Tightening vs larger bet: stronger hands retain more continue than marginal hands
      const strengthFactor = getHandStrengthScore(hand) / 100;
      const handScale = Math.min(1.0, scale * (0.82 + 0.36 * strengthFactor));
      const newCall = baseCall * handScale;
      const newRaise = baseRaise * Math.min(1.0, handScale * 1.06);
      const newAllIn = baseAllIn * Math.min(1.0, handScale * 1.08);
      const newContinue = Math.min(1.0, newCall + newRaise + newAllIn);
      const next: PreflopFrequencies = {
        fold: Math.max(0, 1 - newContinue),
        raise: newRaise,
      };
      if (base.call !== undefined) next.call = newCall;
      if (base.limp !== undefined) next.limp = base.limp;
      if (base.check !== undefined) next.check = base.check;
      if (base.allIn !== undefined) next.allIn = newAllIn;
      result[hand] = normalizeFrequencies(next);
    }
    return result;
  }

  // Widening vs smaller bet (scale > 1.0): boundary-aware combo-budget allocation
  let baseContCombos = 0;
  for (const hand of ALL_169_HANDS) {
    const base = matrix[hand];
    const baseContinue = (base.call ?? 0) + (base.raise ?? 0) + (base.allIn ?? 0);
    baseContCombos += baseContinue * getHandComboWeight(hand);
  }
  const baseContPct = baseContCombos / TOTAL_HOLDEM_COMBOS;
  const targetContPct = Math.min(0.95, baseContPct * scale);
  const targetContCombos = targetContPct * TOTAL_HOLDEM_COMBOS;

  // Step 1: Preserve premiums and scale existing baseContinue > 0 hands toward 1.0
  let achievedContCombos = 0;
  const initiallyFolded: CanonicalHand[] = [];

  for (const hand of ALL_169_HANDS) {
    const base = matrix[hand];
    const weight = getHandComboWeight(hand);
    const baseCall = base.call ?? 0;
    const baseRaise = base.raise ?? 0;
    const baseAllIn = base.allIn ?? 0;
    const baseContinue = baseCall + baseRaise + baseAllIn;

    if (PREMIUM_NO_FOLD_HANDS.has(hand)) {
      result[hand] = { ...base };
      achievedContCombos += baseContinue * weight;
      continue;
    }

    if (baseContinue > 0) {
      const targetContinue = Math.min(1.0, baseContinue * scale);
      const mult = targetContinue / baseContinue;
      const next: PreflopFrequencies = {
        fold: Math.max(0, 1 - targetContinue),
        raise: baseRaise * mult,
      };
      if (base.call !== undefined) next.call = baseCall * mult;
      if (base.limp !== undefined) next.limp = base.limp;
      if (base.check !== undefined) next.check = base.check;
      if (base.allIn !== undefined) next.allIn = baseAllIn * mult;
      result[hand] = normalizeFrequencies(next);
      achievedContCombos += targetContinue * weight;
    } else {
      result[hand] = { ...base };
      initiallyFolded.push(hand);
    }
  }

  // Step 2: Allocate only remaining deltaCombos strictly to the strongest folded hands at the boundary
  let remainingCombos = Math.max(0, targetContCombos - achievedContCombos);
  if (remainingCombos > 1e-6 && initiallyFolded.length > 0) {
    const foldedSet = new Set<CanonicalHand>(initiallyFolded);
    for (const hand of HANDS_BY_STRENGTH_DESC) {
      if (remainingCombos <= 1e-6) break;
      if (!foldedSet.has(hand)) continue;

      const base = matrix[hand];
      const weight = getHandComboWeight(hand);
      const addFreq = Math.min(1.0, remainingCombos / weight);
      const next: PreflopFrequencies = {
        fold: Math.max(0, 1 - addFreq),
        raise: base.call !== undefined ? base.raise : addFreq,
      };
      if (base.call !== undefined) next.call = addFreq;
      if (base.limp !== undefined) next.limp = base.limp;
      if (base.check !== undefined) next.check = base.check;
      if (base.allIn !== undefined) next.allIn = base.allIn;
      result[hand] = normalizeFrequencies(next);
      remainingCombos -= addFreq * weight;
    }
  }

  return result;
}

/**
 * Enforces Survey 3 Edge Case 3: whenever a planned raise sizing is >= 65% of effectiveStackBB,
 * clamp the raise to all-in and merge `raise` frequency into `allIn`.
 */
export function applyAllInClamping(
  freqs: PreflopFrequencies,
  sizingBB: number,
  effectiveStackBB: number
): { freqs: PreflopFrequencies; sizingBB: number; clampedToAllIn: boolean } {
  const clampedStack = Math.max(1, effectiveStackBB);
  const needsClamp = sizingBB >= 0.65 * clampedStack;

  if (!needsClamp) {
    return { freqs, sizingBB, clampedToAllIn: false };
  }

  const mergedAllIn = (freqs.allIn ?? 0) + (freqs.raise ?? 0);
  const next: PreflopFrequencies = {
    ...freqs,
    raise: 0,
    allIn: mergedAllIn,
  };
  const fallback =
    freqs.check !== undefined && freqs.fold === 0 ? "check" : "fold";

  return {
    freqs: normalizeFrequencies(next, fallback),
    sizingBB: Number(clampedStack.toFixed(2)),
    clampedToAllIn: true,
  };
}

/**
 * Builds a Nash Push/Fold matrix for effective stacks <= 15bb.
 * Uses HoldemResources HUNE-calibrated shove/call percentages for HU and position-scaled 6-Max.
 */
function buildNashPushFoldMatrix(
  mode: GameMode,
  heroPos: Position,
  scenario: PreflopScenario,
  stackBB: number
): { matrix: Record<CanonicalHand, PreflopFrequencies>; sizingBB: number; tagSuffix: string } {
  const s = Math.max(1, Math.min(15, stackBB));
  const matrix: Record<CanonicalHand, PreflopFrequencies> = {};

  // Special case: BB facing limp at <= 15bb -> iso-shove or check (fold === 0 strictly)
  if (scenario === "FACING_LIMP") {
    const isoTargetPct = Math.min(0.45, 0.28 + (15 - s) * 0.015);
    const thresholdRank = findComboThresholdScore(isoTargetPct);
    for (const hand of ALL_169_HANDS) {
      const score = getHandStrengthScore(hand);
      const jamProb = smoothStep(score, thresholdRank - 4, thresholdRank + 4);
      matrix[hand] = normalizeFrequencies(
        { fold: 0, check: 1 - jamProb, raise: 0, allIn: jamProb },
        "check"
      );
    }
    return { matrix, sizingBB: Number(s.toFixed(2)), tagSuffix: `NashIsoJam-${s}bb` };
  }

  // Open-shove spots (RFI / PUSH_FOLD_OPEN)
  if (scenario === "RFI" || scenario === "PUSH_FOLD_OPEN") {
    let targetShovePct: number;
    if (mode === "1v1") {
      // HoldemResources HUNE baseline: ~63% at 10bb, ~76% at 6bb, ~45% at 15bb
      targetShovePct = Math.max(0.38, Math.min(0.88, 0.63 + (10 - s) * 0.038));
    } else {
      // 6-Max position-scaled Nash Push/Fold at 10bb baseline
      const base10bb: Record<string, number> = {
        UTG: 0.115,
        HJ: 0.155,
        CO: 0.215,
        BTN: 0.35,
        SB: 0.54,
        BB: 0.45,
      };
      const posBase = base10bb[heroPos] ?? 0.22;
      targetShovePct = Math.max(0.06, Math.min(0.85, posBase + (10 - s) * 0.022));
    }

    const thresholdScore = findComboThresholdScore(targetShovePct);

    for (const hand of ALL_169_HANDS) {
      const score = getHandStrengthScore(hand);
      let shoveProb = PREMIUM_NO_FOLD_HANDS.has(hand)
        ? 1.0
        : smoothStep(score, thresholdScore - 3.5, thresholdScore + 3.5);

      // In 6-max UTG–CO, 72o never shoves
      if (
        mode === "6max" &&
        (heroPos === "UTG" || heroPos === "HJ" || heroPos === "CO") &&
        hand === "72o"
      ) {
        shoveProb = 0;
      }

      matrix[hand] = normalizeFrequencies({
        fold: 1 - shoveProb,
        raise: 0,
        allIn: shoveProb,
      });
    }

    return { matrix, sizingBB: Number(s.toFixed(2)), tagSuffix: `NashPushFold-${s}bb` };
  }

  // Calling / Re-shoving vs open or shove at <= 15bb
  let targetContinuePct: number;
  if (mode === "1v1") {
    // HU BB calling SB shove: ~44% at 10bb, ~56% at 6bb, ~35% at 15bb
    targetContinuePct = Math.max(0.28, Math.min(0.75, 0.44 + (10 - s) * 0.026));
  } else {
    const base10bbCall: Record<string, number> = {
      HJ: 0.09,
      CO: 0.11,
      BTN: 0.14,
      SB: 0.18,
      BB: 0.28,
    };
    const posBase = base10bbCall[heroPos] ?? 0.15;
    targetContinuePct = Math.max(0.06, Math.min(0.65, posBase + (10 - s) * 0.018));
  }

  const thresholdScore = findComboThresholdScore(targetContinuePct);
  const isCallOnly =
    scenario === "PUSH_FOLD_CALL" || scenario === "FACING_5BET_JAM";

  for (const hand of ALL_169_HANDS) {
    const score = getHandStrengthScore(hand);
    const contProb = PREMIUM_NO_FOLD_HANDS.has(hand)
      ? 1.0
      : smoothStep(score, thresholdScore - 3.5, thresholdScore + 3.5);

    if (isCallOnly) {
      matrix[hand] = normalizeFrequencies({
        fold: 1 - contProb,
        call: contProb,
        raise: 0,
      });
    } else {
      // Facing RFI / 3B / 4B at <=15bb: mostly jam or fold, small call mix for traps/BB
      const jamShare = heroPos === "BB" ? 0.65 : 0.85;
      const allInProb = contProb * jamShare;
      const callProb = contProb * (1 - jamShare);
      matrix[hand] = normalizeFrequencies({
        fold: 1 - contProb,
        call: callProb,
        raise: 0,
        allIn: allInProb,
      });
    }
  }

  return { matrix, sizingBB: Number(s.toFixed(2)), tagSuffix: `NashCallJam-${s}bb` };
}

/**
 * Applies multi-stack adjustments across all stack-depth regimes:
 * - <= 15bb: Nash Push/Fold
 * - 16–25bb (20bb regime): Hybrid open + jam, 3-bet jams, reduced speculative implied-odds hands
 * - 26–60bb (40bb regime): Medium-stack tightening of implied-odds hands, smaller 3B/4B sizings
 * - > 60bb (100bb+): Standard deep-stack matrices preserved exactly
 */
export function applyMultiStackAdjustment(
  spot: PreflopSpotDefinition,
  effectiveStackBB: number
): {
  matrix: Record<CanonicalHand, PreflopFrequencies>;
  sizingBB: number;
  sourceTag: string;
} {
  const clampedStack = Math.max(1, Math.min(500, effectiveStackBB));

  // Regime 1: <= 15bb Nash Push/Fold
  if (clampedStack <= 15) {
    const nash = buildNashPushFoldMatrix(
      spot.mode,
      spot.heroPos,
      spot.scenario,
      clampedStack
    );
    return {
      matrix: nash.matrix,
      sizingBB: nash.sizingBB,
      sourceTag: `${spot.sourceTag}|${nash.tagSuffix}`,
    };
  }

  // Regime 4: > 60bb (100bb+ deep-stack) -> exact 100bb solver matrices
  if (clampedStack > 60) {
    return {
      matrix: spot.matrix,
      sizingBB: spot.defaultSizingBB,
      sourceTag: spot.sourceTag,
    };
  }

  // Regime 2 (16–25bb, 20bb hybrid) & Regime 3 (26–60bb, 40bb medium-stack)
  const is20bbRegime = clampedStack <= 25;
  const adjustedSizingBB = computeAdjustedSizingBB(spot, clampedStack, is20bbRegime);
  const adjustedMatrix: Record<CanonicalHand, PreflopFrequencies> = {};

  for (const hand of ALL_169_HANDS) {
    const base = spot.matrix[hand];
    let fold = base.fold;
    let raise = base.raise;
    let call = base.call;
    let limp = base.limp;
    let check = base.check;
    let allIn = base.allIn ?? 0;

    if (spot.scenario === "FACING_LIMP") {
      // BB facing limp: fold stays strictly 0.0
      if (is20bbRegime && (hand === "55" || hand === "44" || hand === "33" || hand === "22" || hand === "ATo" || hand === "A9o")) {
        const jamShift = Math.min(raise, 0.35);
        raise = Math.max(0, raise - jamShift);
        allIn += jamShift;
      }
      adjustedMatrix[hand] = normalizeFrequencies(
        { fold: 0, check: check ?? 0, raise, ...(allIn > 0 ? { allIn } : {}) },
        "check"
      );
      continue;
    }

    // Implied-odds hands lose value at 20bb and 40bb (lower SPR)
    if (IMPLIED_ODDS_HANDS.has(hand)) {
      const tightenFactor = is20bbRegime ? 0.65 : 0.8;
      if (call !== undefined && call > 0) {
        const delta = call * (1 - tightenFactor);
        call -= delta;
        fold += delta;
      }
      if (spot.scenario === "RFI" && raise > 0) {
        if (is20bbRegime && hand.length === 2) {
          // 20bb hybrid: small pairs mix open-shove (especially CO/BTN/SB/HU)
          const shoveShare =
            spot.mode === "1v1" || spot.heroPos === "BTN" || spot.heroPos === "SB"
              ? 0.45
              : 0.2;
          const shift = raise * shoveShare;
          raise -= shift;
          allIn += shift;
        } else {
          const delta = raise * (1 - tightenFactor);
          raise -= delta;
          fold += delta;
        }
      }
    }

    // High-card blocker hands gain slight relative value at 20–40bb
    if (HIGH_CARD_BLOCKER_HANDS.has(hand) && !PREMIUM_NO_FOLD_HANDS.has(hand)) {
      if (is20bbRegime && spot.scenario === "FACING_RFI" && raise > 0) {
        // 3-bet jam shift at 20bb
        const jamShift = raise * 0.7;
        raise -= jamShift;
        allIn += jamShift;
      } else if (fold > 0.1 && raise > 0) {
        const boost = Math.min(fold * 0.15, 0.08);
        raise += boost;
        fold -= boost;
      }
    }

    // 20bb hybrid: medium pairs (TT-77) and A5s/A4s 3-bet jam over opens
    if (
      is20bbRegime &&
      spot.scenario === "FACING_RFI" &&
      (hand === "JJ" || hand === "TT" || hand === "99" || hand === "88" || hand === "A5s" || hand === "A4s") &&
      raise > 0
    ) {
      const jamShift = raise * 0.65;
      raise -= jamShift;
      allIn += jamShift;
    }

    const candidate: PreflopFrequencies = {
      fold,
      raise,
      ...(call !== undefined ? { call } : {}),
      ...(limp !== undefined ? { limp } : {}),
      ...(check !== undefined ? { check } : {}),
      ...(allIn > 0 || base.allIn !== undefined ? { allIn } : {}),
    };

    // Enforce >= 65% stack all-in clamping on each hand (skip on FACING_5BET_JAM or when raise/allIn are both 0)
    if (
      spot.scenario === "FACING_5BET_JAM" ||
      ((candidate.raise ?? 0) === 0 && (candidate.allIn ?? 0) === 0)
    ) {
      adjustedMatrix[hand] = normalizeFrequencies(candidate);
    } else {
      const clamped = applyAllInClamping(candidate, adjustedSizingBB, clampedStack);
      adjustedMatrix[hand] = clamped.freqs;
    }
  }

  const finalSizingBB =
    adjustedSizingBB >= 0.65 * clampedStack
      ? Number(clampedStack.toFixed(2))
      : adjustedSizingBB;

  return {
    matrix: adjustedMatrix,
    sizingBB: finalSizingBB,
    sourceTag: `${spot.sourceTag}|${is20bbRegime ? "20bbHybrid" : "40bbMedium"}-${clampedStack}bb`,
  };
}

function computeAdjustedSizingBB(
  spot: PreflopSpotDefinition,
  stackBB: number,
  is20bbRegime: boolean
): number {
  switch (spot.scenario) {
    case "RFI":
      if (is20bbRegime) {
        return spot.heroPos === "SB" ? 2.25 : 2.0;
      }
      return spot.heroPos === "SB" ? 2.5 : spot.mode === "1v1" ? 2.0 : 2.2;
    case "FACING_RFI":
      if (is20bbRegime) {
        return spot.heroPos === "BB" || spot.heroPos === "SB" ? 6.5 : 5.5;
      }
      return spot.heroPos === "BB" || spot.heroPos === "SB" ? 8.5 : 6.5;
    case "FACING_LIMP":
      return is20bbRegime ? 3.0 : 3.25;
    case "FACING_ISO":
      return is20bbRegime ? 9.0 : 10.5;
    case "FACING_3BET":
      return is20bbRegime ? stackBB : Math.min(stackBB, 17.5);
    case "FACING_4BET":
    case "FACING_5BET_JAM":
      return stackBB;
    default:
      return Math.min(stackBB, spot.defaultSizingBB);
  }
}

function findComboThresholdScore(targetPct: number): number {
  const clamped = Math.max(0.01, Math.min(0.99, targetPct));
  let cumCombos = 0;
  for (const hand of HANDS_BY_STRENGTH_DESC) {
    cumCombos += getHandComboWeight(hand);
    if (cumCombos / TOTAL_HOLDEM_COMBOS >= clamped) {
      return getHandStrengthScore(hand);
    }
  }
  return 0;
}

function smoothStep(value: number, edge0: number, edge1: number): number {
  if (value <= edge0) return 0;
  if (value >= edge1) return 1;
  const t = (value - edge0) / (edge1 - edge0);
  return t * t * (3 - 2 * t);
}
