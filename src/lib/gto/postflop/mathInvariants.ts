import type { Card } from "../../../types";
import { cardToInt, evaluateIntCardsFast } from "../../pokerEvaluator";
import { COMBO_CARD1, COMBO_CARD2, removeDeadCards } from "./rangeTracker";

export type SprStackOffThreshold =
  | "TOP_PAIR_OR_DRAW"
  | "TPTK_OVERPAIR"
  | "TWO_PAIR_PLUS"
  | "SETS_AND_NUTS";

/**
 * Exact pot odds required to break even on a call: B / (P + 2B).
 * Returns 0 when betToCall <= 0 or inputs are invalid.
 */
export function calcPotOdds(pot: number, betToCall: number): number {
  if (!Number.isFinite(pot) || !Number.isFinite(betToCall) || pot <= 0 || betToCall <= 0) {
    return 0;
  }
  return betToCall / (pot + 2 * betToCall);
}

/**
 * Heads-Up Minimum Defense Frequency (MDF): P / (P + B).
 * Returns 1 when betSize <= 0 (facing no bet), 0 when pot <= 0 or invalid.
 */
export function calcHuMdf(pot: number, betSize: number): number {
  if (!Number.isFinite(pot) || !Number.isFinite(betSize) || pot <= 0) {
    return 0;
  }
  if (betSize <= 0) {
    return 1;
  }
  return pot / (pot + betSize);
}

/**
 * Multiway shared-burden Minimum Defense Frequency per defender:
 *   MDF_per_player = 1 - (B / (P + B))^(1 / numDefenders)
 * Falls back cleanly to HU MDF when numDefenders === 1.
 */
export function calcMultiwayMdf(
  pot: number,
  betSize: number,
  numDefenders: number
): number {
  if (
    !Number.isFinite(pot) ||
    !Number.isFinite(betSize) ||
    !Number.isFinite(numDefenders) ||
    pot <= 0 ||
    numDefenders < 1
  ) {
    return 0;
  }
  if (betSize <= 0) {
    return 1;
  }
  if (numDefenders === 1) {
    return calcHuMdf(pot, betSize);
  }
  const alpha = betSize / (pot + betSize);
  return 1 - Math.pow(alpha, 1 / numDefenders);
}

/**
 * Fold-equity threshold (Alpha): B / (P + B).
 * Minimum fold frequency for a 0%-equity bluff to break even.
 */
export function calcAlpha(pot: number, betSize: number): number {
  if (!Number.isFinite(pot) || !Number.isFinite(betSize) || pot <= 0 || betSize <= 0) {
    return 0;
  }
  return betSize / (pot + betSize);
}

/**
 * Optimal River Bluff-to-Value Ratio (L / V) for a polarized bet of size B into pot P:
 *   L / V = B / (P + B)
 * - Pot-sized bet (s = 1.0): 0.500 (1:2 ratio -> 33.33% bluffs, 66.67% value of bet range)
 * - Half-pot bet (s = 0.5): 0.3333 (1:3 ratio -> 25.0% bluffs, 75.0% value of bet range)
 */
export function calcRiverBluffToValueRatio(pot: number, betSize: number): number {
  if (!Number.isFinite(pot) || !Number.isFinite(betSize) || pot <= 0 || betSize <= 0) {
    return 0;
  }
  return betSize / (pot + betSize);
}

/**
 * Multi-street value fraction of a betting range when betting `sizingFraction` of pot
 * across `streetsRemaining` streets:
 *   V_frac = ((1 + s) / (1 + 2s))^k
 * Example: s = 1.0, k = 2 -> (2/3)^2 = 4/9 = 0.4444.
 */
export function calcMultiStreetValueFraction(
  sizingFraction: number,
  streetsRemaining: number
): number {
  if (
    !Number.isFinite(sizingFraction) ||
    !Number.isFinite(streetsRemaining) ||
    sizingFraction <= 0 ||
    streetsRemaining < 1
  ) {
    return 0;
  }
  return Math.pow((1 + sizingFraction) / (1 + 2 * sizingFraction), streetsRemaining);
}

/**
 * Geometric bet sizing fraction `s` (as a multiple of pot per street) that puts
 * `spr` stacks cleanly all-in over `streetsRemaining` equal-fraction bets:
 *   s = ((1 + 2 * SPR)^(1 / n) - 1) / 2
 * Examples:
 * - SPR = 4, n = 2 -> 1.000 (100% pot per street)
 * - SPR = 13, n = 3 -> 1.000 (100% pot per street)
 */
export function calcGeometricSizing(spr: number, streetsRemaining: number): number {
  if (
    !Number.isFinite(spr) ||
    !Number.isFinite(streetsRemaining) ||
    spr <= 0 ||
    streetsRemaining < 1
  ) {
    return 0;
  }
  return (Math.pow(1 + 2 * spr, 1 / streetsRemaining) - 1) / 2;
}

/**
 * Stack-to-Pot Ratio (SPR) stack-off threshold classification.
 */
export function getSprStackOffThreshold(spr: number): SprStackOffThreshold {
  if (!Number.isFinite(spr) || spr <= 1) {
    return "TOP_PAIR_OR_DRAW";
  }
  if (spr <= 3) {
    return "TPTK_OVERPAIR";
  }
  if (spr < 8) {
    return "TWO_PAIR_PLUS";
  }
  return "SETS_AND_NUTS";
}

/**
 * Computes a real card-removal blocker score in [-1, 1] directly on Villain's
 * 1,326-combo range for a given 3-to-5 card board:
 *
 *   blockerScore = ΔP(Villain_Value) - ΔP(Villain_Fold)
 *                = (P_before(Value) - P_after(Value)) - (P_before(Fold) - P_after(Fold))
 *
 * A positive score indicates Hero's hole cards disproportionately remove Villain's
 * strong value combos (e.g., holding the Ace of a flush suit on a 3+ flush board,
 * or blocking top set/straights) while unblocking Villain's folding/bluffing combos.
 */
export function calcBlockerScore(
  heroCards: Card[],
  villainRange: Float32Array,
  board: Card[]
): number {
  if (!heroCards || heroCards.length < 2 || !board || board.length < 3) {
    return 0;
  }

  const baseRange = removeDeadCards(villainRange, board);
  const blockedRange = removeDeadCards(baseRange, heroCards);

  const boardIds = board.map((c) => cardToInt(c));
  const scratch = new Int32Array(2 + boardIds.length);
  for (let i = 0; i < boardIds.length; i++) {
    scratch[2 + i] = boardIds[i];
  }

  // Board rank metadata to identify strong value vs air combos
  const boardRankValues = board.map((c) => c.value);
  const maxBoardRank = Math.max(...boardRankValues);
  const isMaxBoardRankPaired =
    boardRankValues.filter((v) => v === maxBoardRank).length >= 2;
  const suitCounts = [0, 0, 0, 0];
  for (let i = 0; i < boardIds.length; i++) {
    suitCounts[(boardIds[i] / 13) | 0]++;
  }
  const maxBoardSuitCount = Math.max(suitCounts[0], suitCounts[1], suitCounts[2], suitCounts[3]);
  const flushBoard = maxBoardSuitCount >= 3;

  let maxWeight = 0;
  for (let idx = 0; idx < baseRange.length; idx++) {
    const w = baseRange[idx];
    if (w > maxWeight && Number.isFinite(w)) maxWeight = w;
  }
  if (maxWeight <= 0) {
    return 0;
  }
  const minThreshold = maxWeight * 1e-6;

  let totalBefore = 0;
  let valueBefore = 0;
  let foldBefore = 0;

  let totalAfter = 0;
  let valueAfter = 0;
  let foldAfter = 0;

  for (let idx = 0; idx < baseRange.length; idx++) {
    const wBefore = baseRange[idx];
    if (!Number.isFinite(wBefore) || wBefore <= minThreshold) continue;

    const c1 = COMBO_CARD1[idx];
    const c2 = COMBO_CARD2[idx];
    scratch[0] = c1;
    scratch[1] = c2;

    const score = evaluateIntCardsFast(scratch, scratch.length);
    const rankType = score >> 20;

    // Classify combo into strong value vs weak/folding air
    let isValue = false;
    let isFold = false;

    if (flushBoard) {
      // On 3+ flush boards, flushes+ and sets/full houses are primary value
      isValue = rankType >= 5 || rankType === 3;
      isFold =
        rankType === 0 ||
        (rankType === 1 &&
          (isMaxBoardRankPaired || ((score >> 16) & 0xf) < maxBoardRank));
    } else {
      // Standard boards: two pair+ (rankType >= 2) or top pair / overpair
      if (rankType >= 2) {
        isValue = true;
      } else if (rankType === 1) {
        const pairRank = (score >> 16) & 0xf;
        if (isMaxBoardRankPaired && pairRank === maxBoardRank) {
          // Board's highest card is paired: rankType === 1 is unpaired air playing the board pair
          isFold = true;
        } else if (pairRank >= maxBoardRank) {
          isValue = true;
        } else {
          isFold = pairRank < maxBoardRank - 2;
        }
      } else {
        isFold = true;
      }
    }

    totalBefore += wBefore;
    if (isValue) valueBefore += wBefore;
    else if (isFold) foldBefore += wBefore;

    const wAfter = blockedRange[idx];
    if (wAfter > minThreshold) {
      totalAfter += wAfter;
      if (isValue) valueAfter += wAfter;
      else if (isFold) foldAfter += wAfter;
    }
  }

  if (totalBefore <= 1e-9 || totalAfter <= 1e-9) {
    return 0;
  }

  const pValBefore = valueBefore / totalBefore;
  const pValAfter = valueAfter / totalAfter;
  const pFoldBefore = foldBefore / totalBefore;
  const pFoldAfter = foldAfter / totalAfter;

  // Scale modestly so typical meaningful blockers (2-8% share shift) map cleanly into [-1, 1]
  const rawDelta = (pValBefore - pValAfter) - (pFoldBefore - pFoldAfter);
  const clamped = Math.max(-1, Math.min(1, rawDelta * 4));
  return Number(clamped.toFixed(6));
}
