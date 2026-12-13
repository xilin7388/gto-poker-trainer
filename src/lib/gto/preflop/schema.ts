import type {
  CanonicalHand,
  GameMode,
  Position,
  PreflopFrequencies,
} from "../../../types";
import {
  ALL_169_HANDS,
  TOTAL_HOLDEM_COMBOS,
  getHandComboWeight,
} from "./canonical";
import { SIX_MAX_100BB_SPOTS } from "./sixMax100bb";
import { HEADS_UP_100BB_SPOTS } from "./headsUp100bb";

export class GTOConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GTOConfigError";
  }
}

export type PreflopScenario =
  | "RFI"
  | "FACING_RFI"
  | "FACING_LIMP"
  | "FACING_3BET"
  | "FACING_ISO"
  | "FACING_4BET"
  | "FACING_5BET_JAM"
  | "PUSH_FOLD_OPEN"
  | "PUSH_FOLD_CALL";

export interface PreflopQuery {
  mode: GameMode;
  heroPos: Position;
  villainPos?: Position;
  scenario: PreflopScenario;
  hand: CanonicalHand;
  /** Effective stack in big blinds (default 100, clamped to [1, 500]). */
  effectiveStackBB?: number;
  /** Actual open/bet size faced in big blinds (triggers MDF scaling when deviating from reference). */
  openSizeBB?: number;
  /** Explicit facing bet size in big blinds (alias for non-RFI spots). */
  facingBetBB?: number;
  /** Optional current pot size in big blinds. */
  potSizeBB?: number;
}

export interface PreflopSpotDefinition {
  spotId: string;
  mode: GameMode;
  scenario: PreflopScenario;
  heroPos: Position;
  villainPos?: Position;
  baseStackBB: number;
  defaultSizingBB: number;
  referenceFacingSizeBB?: number;
  legalActions: ReadonlyArray<keyof PreflopFrequencies>;
  sourceTag: string;
  matrix: Record<CanonicalHand, PreflopFrequencies>;
}

const ALL_FREQ_KEYS: ReadonlyArray<keyof PreflopFrequencies> = [
  "fold",
  "limp",
  "call",
  "check",
  "raise",
  "allIn",
];

const SUM_TOLERANCE = 1e-6;

/**
 * Validates a single preflop spot matrix against all structural & probabilistic invariants.
 */
export function validatePreflopSpot(spot: PreflopSpotDefinition): string[] {
  const errors: string[] = [];
  const legalSet = new Set<keyof PreflopFrequencies>(spot.legalActions);

  const matrixKeys = Object.keys(spot.matrix);
  if (matrixKeys.length !== 169) {
    errors.push(
      `[${spot.spotId}] Expected 169 canonical hands in matrix, found ${matrixKeys.length}.`
    );
  }

  let comboSum = 0;
  for (const hand of ALL_169_HANDS) {
    comboSum += getHandComboWeight(hand);
    const freqs = spot.matrix[hand];
    if (!freqs) {
      errors.push(`[${spot.spotId}] Missing canonical hand "${hand}".`);
      continue;
    }

    let probSum = 0;
    for (const key of ALL_FREQ_KEYS) {
      const val = freqs[key];
      if (val === undefined) continue;
      if (!Number.isFinite(val) || val < 0 || val > 1) {
        errors.push(
          `[${spot.spotId}] Hand "${hand}" has out-of-range frequency ${key}=${String(val)}.`
        );
      }
      if (!legalSet.has(key) && val > SUM_TOLERANCE) {
        errors.push(
          `[${spot.spotId}] Hand "${hand}" assigns non-zero probability (${val}) to illegal action "${key}".`
        );
      }
      probSum += val;
    }

    if (Math.abs(probSum - 1.0) > SUM_TOLERANCE) {
      errors.push(
        `[${spot.spotId}] Hand "${hand}" frequency sum ${probSum.toFixed(8)} deviates from 1.0 by > ${SUM_TOLERANCE}.`
      );
    }

    // Explicit guard: BB facing limp must strictly never fold
    if (spot.scenario === "FACING_LIMP" && freqs.fold > 0) {
      errors.push(
        `[${spot.spotId}] Hand "${hand}" has fold=${freqs.fold} when facing a limp (must be 0).`
      );
    }
  }

  if (comboSum !== TOTAL_HOLDEM_COMBOS) {
    errors.push(
      `[${spot.spotId}] Total combo weight ${comboSum} !== ${TOTAL_HOLDEM_COMBOS}.`
    );
  }

  return errors;
}

/**
 * Returns all static 100bb preflop spots across 6-Max and 1v1 Heads-Up modes.
 */
export function getAllPreflopSpots(): readonly PreflopSpotDefinition[] {
  return [...SIX_MAX_100BB_SPOTS, ...HEADS_UP_100BB_SPOTS];
}

/**
 * Validates the entire bundled preflop GTO dataset (all 6-Max and 1v1 HU matrices).
 */
export function validatePreflopDataset(): { valid: boolean; errors: string[] } {
  const spots = getAllPreflopSpots();
  const errors: string[] = [];
  const seenIds = new Set<string>();

  for (const spot of spots) {
    if (seenIds.has(spot.spotId)) {
      errors.push(`Duplicate spotId "${spot.spotId}".`);
    }
    seenIds.add(spot.spotId);
    errors.push(...validatePreflopSpot(spot));
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}
