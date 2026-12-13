import type { CanonicalHand, Card, PreflopFrequencies } from "../../../types";
import { cardToInt, intToCard } from "../../pokerEvaluator";
import { toCanonicalHand, TOTAL_HOLDEM_COMBOS } from "../preflop/canonical";

/**
 * Exact 1,326-combo Hold'em indexing for unordered card pairs (0 <= i < j < 52)
 * using cardToInt from pokerEvaluator.ts.
 */
export const COMBO_CARD1 = new Uint8Array(TOTAL_HOLDEM_COMBOS);
export const COMBO_CARD2 = new Uint8Array(TOTAL_HOLDEM_COMBOS);
export const COMBO_CANONICAL_HAND: readonly CanonicalHand[] = (() => {
  const hands: CanonicalHand[] = new Array(TOTAL_HOLDEM_COMBOS);
  let idx = 0;
  for (let i = 0; i < 52; i++) {
    const c1 = intToCard(i);
    for (let j = i + 1; j < 52; j++) {
      const c2 = intToCard(j);
      COMBO_CARD1[idx] = i;
      COMBO_CARD2[idx] = j;
      hands[idx] = toCanonicalHand([c1, c2]);
      idx++;
    }
  }
  return Object.freeze(hands);
})();

const COMBO_INDEX_MATRIX = new Int16Array(52 * 52).fill(-1);
const CARD_COMBO_LISTS: Uint16Array[] = Array.from({ length: 52 }, () => new Uint16Array(51));

(function initComboLookupTables() {
  const counts = new Uint8Array(52);
  for (let idx = 0; idx < TOTAL_HOLDEM_COMBOS; idx++) {
    const c1 = COMBO_CARD1[idx];
    const c2 = COMBO_CARD2[idx];
    COMBO_INDEX_MATRIX[c1 * 52 + c2] = idx;
    COMBO_INDEX_MATRIX[c2 * 52 + c1] = idx;
    CARD_COMBO_LISTS[c1][counts[c1]++] = idx;
    CARD_COMBO_LISTS[c2][counts[c2]++] = idx;
  }
})();

/**
 * Returns the combo index in [0, 1325] for two distinct card IDs in [0, 51].
 */
export function comboIndexFromCardIds(id1: number, id2: number): number {
  if (id1 < 0 || id1 > 51 || id2 < 0 || id2 > 51 || id1 === id2) {
    throw new RangeError(`Invalid card pair (${id1}, ${id2}) for combo indexing.`);
  }
  return COMBO_INDEX_MATRIX[id1 * 52 + id2];
}

/**
 * Returns the combo index in [0, 1325] for two distinct Card objects.
 */
export function comboIndexFromCards(c1: Card, c2: Card): number {
  return comboIndexFromCardIds(cardToInt(c1), cardToInt(c2));
}

/**
 * Creates a uniform 1,326-combo range where every starting hand combo has weight 1.0.
 */
export function createUniformRange(): Float32Array {
  const range = new Float32Array(TOTAL_HOLDEM_COMBOS);
  range.fill(1.0);
  return range;
}

/**
 * Builds a 1,326-combo range from an M2 169-hand preflop frequency matrix by
 * summing the selected action frequency(ies) for each canonical hand.
 */
export function createRangeFromPreflopMatrix(
  matrix: Record<CanonicalHand, PreflopFrequencies>,
  actionFilter: keyof PreflopFrequencies | ReadonlyArray<keyof PreflopFrequencies>
): Float32Array {
  const actions: ReadonlyArray<keyof PreflopFrequencies> = Array.isArray(actionFilter)
    ? actionFilter
    : [actionFilter as keyof PreflopFrequencies];
  const range = new Float32Array(TOTAL_HOLDEM_COMBOS);

  for (let idx = 0; idx < TOTAL_HOLDEM_COMBOS; idx++) {
    const hand = COMBO_CANONICAL_HAND[idx];
    const freqs = matrix[hand];
    if (!freqs) continue;
    let w = 0;
    for (let a = 0; a < actions.length; a++) {
      const prob = freqs[actions[a]];
      if (typeof prob === "number" && Number.isFinite(prob) && prob > 0) {
        w += prob;
      }
    }
    range[idx] = w > 1 ? 1 : w;
  }

  return range;
}

/**
 * Returns a copy of `range` with all combos containing any card in `deadCards`
 * strictly zeroed out.
 * - Uniform + 3 board cards => 1,176 live combos
 * - Uniform + 4 board cards => 1,128 live combos
 * - Uniform + 5 board cards => 1,081 live combos
 * - Uniform + 3 board + 2 hero cards => 1,081 live combos
 * - Uniform + 4 board + 2 hero cards => 1,035 live combos
 * - Uniform + 5 board + 2 hero cards => 990 live combos
 */
export function removeDeadCards(range: Float32Array, deadCards: Card[]): Float32Array {
  const out = new Float32Array(range);
  for (let i = 0; i < deadCards.length; i++) {
    const id = cardToInt(deadCards[i]);
    if (id < 0 || id > 51) continue;
    const affected = CARD_COMBO_LISTS[id];
    for (let k = 0; k < affected.length; k++) {
      out[affected[k]] = 0;
    }
  }
  return out;
}

/**
 * Bayesian range update: w_new[c] = prior[c] * likelihoods[c].
 *
 * If the posterior collapses to 0 (e.g. opponent took a 0%-frequency off-tree blunder),
 * applies an epsilon-smoothing floor (`prior[c] * epsilon`, or uniform `epsilon` if prior
 * was also empty) so the range NEVER produces NaN or collapses to all-zero.
 */
export function updateRangeBayesian(
  prior: Float32Array,
  likelihoods: Float32Array,
  epsilon = 0.02
): Float32Array {
  const safeEps = Number.isFinite(epsilon) && epsilon > 0 ? epsilon : 0.02;
  const out = new Float32Array(TOTAL_HOLDEM_COMBOS);
  let sum = 0;
  let maxWeight = 0;

  for (let idx = 0; idx < TOTAL_HOLDEM_COMBOS; idx++) {
    const p = prior[idx];
    const l = likelihoods[idx];
    if (p > 0 && Number.isFinite(p) && l > 0 && Number.isFinite(l)) {
      const w = p * l;
      out[idx] = w;
      sum += w;
      if (w > maxWeight) maxWeight = w;
    }
  }

  if (sum > 0 && maxWeight > 0) {
    if (maxWeight < 1e-3) {
      const scale = 1 / maxWeight;
      for (let idx = 0; idx < TOTAL_HOLDEM_COMBOS; idx++) {
        if (out[idx] > 0) {
          out[idx] *= scale;
        }
      }
    }
    return out;
  }

  // Posterior collapsed: apply epsilon-smoothing floor to live prior combos
  let priorSum = 0;
  let priorMax = 0;
  for (let idx = 0; idx < TOTAL_HOLDEM_COMBOS; idx++) {
    const p = prior[idx];
    if (p > 0 && Number.isFinite(p)) {
      const w = p * safeEps;
      out[idx] = w;
      priorSum += w;
      if (w > priorMax) priorMax = w;
    }
  }

  if (priorSum > 0 && priorMax > 0) {
    if (priorMax < 1e-3) {
      const scale = 1 / priorMax;
      for (let idx = 0; idx < TOTAL_HOLDEM_COMBOS; idx++) {
        if (out[idx] > 0) {
          out[idx] *= scale;
        }
      }
    }
    return out;
  }

  // Ultimate guard: if prior itself was completely empty, return uniform epsilon floor
  out.fill(safeEps);
  return out;
}

/**
 * Returns the total weighted live combo count in a 1,326-combo range.
 * For an unnormalized uniform range with dead cards removed, this equals the
 * exact integer number of remaining live combos (1176 on flop, 1128 on turn, 1081 on river).
 */
export function countLiveCombos(range: Float32Array): number {
  let sum = 0;
  for (let idx = 0; idx < range.length; idx++) {
    const w = range[idx];
    if (w > 0 && Number.isFinite(w)) {
      sum += w;
    }
  }
  return Math.round(sum * 1e6) / 1e6;
}
