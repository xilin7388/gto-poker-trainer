import type { CanonicalHand, Card, PreflopFrequencies, Rank, Suit } from "../../../types";

export const RANKS_DESC: readonly Rank[] = [
  "A",
  "K",
  "Q",
  "J",
  "T",
  "9",
  "8",
  "7",
  "6",
  "5",
  "4",
  "3",
  "2",
] as const;

export const VALID_SUITS: ReadonlySet<Suit> = new Set<Suit>(["H", "D", "C", "S"]);

export const RANK_TO_INDEX: Readonly<Record<Rank, number>> = {
  A: 0,
  K: 1,
  Q: 2,
  J: 3,
  T: 4,
  "9": 5,
  "8": 6,
  "7": 7,
  "6": 8,
  "5": 9,
  "4": 10,
  "3": 11,
  "2": 12,
};

export const TOTAL_HOLDEM_COMBOS = 1326;

export class InvalidHandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidHandError";
  }
}

/**
 * Complete ordered list of all 169 canonical starting hands in standard 13×13 grid order
 * (row-major: diagonal = pairs AA..22, upper triangle = suited AKs..32s, lower triangle = offsuit AKo..32o).
 */
export const ALL_169_HANDS: readonly CanonicalHand[] = (() => {
  const hands: CanonicalHand[] = [];
  for (let row = 0; row < 13; row++) {
    for (let col = 0; col < 13; col++) {
      if (row === col) {
        hands.push(`${RANKS_DESC[row]}${RANKS_DESC[col]}`);
      } else if (row < col) {
        hands.push(`${RANKS_DESC[row]}${RANKS_DESC[col]}s`);
      } else {
        hands.push(`${RANKS_DESC[col]}${RANKS_DESC[row]}o`);
      }
    }
  }
  return Object.freeze(hands);
})();

const CANONICAL_HAND_SET: ReadonlySet<string> = new Set(ALL_169_HANDS);

const HAND_GRID_COORDS: ReadonlyMap<CanonicalHand, { row: number; col: number }> = (() => {
  const map = new Map<CanonicalHand, { row: number; col: number }>();
  for (let row = 0; row < 13; row++) {
    for (let col = 0; col < 13; col++) {
      map.set(ALL_169_HANDS[row * 13 + col], { row, col });
    }
  }
  return map;
})();

export function isCanonicalHand(hand: string): hand is CanonicalHand {
  return CANONICAL_HAND_SET.has(hand);
}

/**
 * Converts a 2-card holding into its canonical 169-hand key (e.g. "AA", "AKs", "72o").
 * Throws InvalidHandError on duplicate cards or invalid rank/suit.
 */
export function toCanonicalHand(cards: [Card, Card]): CanonicalHand {
  if (!Array.isArray(cards) || cards.length !== 2) {
    throw new InvalidHandError("Expected exactly 2 cards to form a canonical hand.");
  }
  const [c1, c2] = cards;
  if (!c1 || !c2) {
    throw new InvalidHandError("Both cards must be defined.");
  }

  const idx1 = RANK_TO_INDEX[c1.rank];
  const idx2 = RANK_TO_INDEX[c2.rank];
  if (idx1 === undefined || idx2 === undefined) {
    throw new InvalidHandError(`Invalid card rank: ${String(c1.rank)}, ${String(c2.rank)}`);
  }
  if (!VALID_SUITS.has(c1.suit) || !VALID_SUITS.has(c2.suit)) {
    throw new InvalidHandError(`Invalid card suit: ${String(c1.suit)}, ${String(c2.suit)}`);
  }
  if (c1.rank === c2.rank && c1.suit === c2.suit) {
    throw new InvalidHandError(`Duplicate card detected: ${c1.rank}${c1.suit}`);
  }

  if (idx1 === idx2) {
    return `${c1.rank}${c2.rank}`;
  }

  const highRank = idx1 < idx2 ? c1.rank : c2.rank;
  const lowRank = idx1 < idx2 ? c2.rank : c1.rank;
  const suffix = c1.suit === c2.suit ? "s" : "o";
  return `${highRank}${lowRank}${suffix}`;
}

/**
 * Returns the exact combinatoric weight of a canonical hand:
 * - Pocket pairs: 6 combos (13 * 6 = 78)
 * - Suited hands: 4 combos (78 * 4 = 312)
 * - Offsuit hands: 12 combos (78 * 12 = 936)
 * Total across all 169 hands = 1,326 combos.
 */
export function getHandComboWeight(hand: CanonicalHand): 4 | 6 | 12 {
  if (!isCanonicalHand(hand)) {
    throw new InvalidHandError(`Invalid canonical hand: "${hand}"`);
  }
  if (hand.length === 2) return 6;
  return hand.endsWith("s") ? 4 : 12;
}

/**
 * Returns the 0-indexed (row, col) coordinates in a standard 13×13 poker range matrix.
 * Diagonal = pairs, upper triangle (row < col) = suited, lower triangle (row > col) = offsuit.
 */
export function getCanonicalHandGridCoords(hand: CanonicalHand): { row: number; col: number } {
  const coords = HAND_GRID_COORDS.get(hand);
  if (!coords) {
    throw new InvalidHandError(`Invalid canonical hand: "${hand}"`);
  }
  return { row: coords.row, col: coords.col };
}

/**
 * Computes the combo-weighted frequency (in [0, 1]) of a given action across all 1,326 starting combos.
 */
export function computeRangeFrequency(
  matrix: Record<CanonicalHand, PreflopFrequencies>,
  action: keyof PreflopFrequencies
): number {
  let weightedSum = 0;
  for (const hand of ALL_169_HANDS) {
    const freqs = matrix[hand];
    if (!freqs) continue;
    const prob = freqs[action] ?? 0;
    weightedSum += prob * getHandComboWeight(hand);
  }
  return weightedSum / TOTAL_HOLDEM_COMBOS;
}

/**
 * Normalizes a PreflopFrequencies object so all present action probabilities are clamped to [0, 1]
 * and sum strictly to 1.0 (within floating-point precision).
 */
export function normalizeFrequencies(
  freqs: PreflopFrequencies,
  fallbackAction: keyof PreflopFrequencies = "fold"
): PreflopFrequencies {
  const keys: Array<keyof PreflopFrequencies> = ["fold", "limp", "call", "check", "raise", "allIn"];
  const clamped: PreflopFrequencies = {
    fold: Math.max(0, freqs.fold ?? 0),
    raise: Math.max(0, freqs.raise ?? 0),
  };
  if (freqs.limp !== undefined) clamped.limp = Math.max(0, freqs.limp);
  if (freqs.call !== undefined) clamped.call = Math.max(0, freqs.call);
  if (freqs.check !== undefined) clamped.check = Math.max(0, freqs.check);
  if (freqs.allIn !== undefined) clamped.allIn = Math.max(0, freqs.allIn);

  let sum = 0;
  for (const k of keys) {
    sum += clamped[k] ?? 0;
  }

  if (sum <= 1e-12) {
    clamped[fallbackAction] = 1;
    return clamped;
  }

  for (const k of keys) {
    if (clamped[k] !== undefined) {
      clamped[k] = Number(((clamped[k] as number) / sum).toFixed(6));
    }
  }

  // Eliminate any 1e-6 rounding drift on the largest non-zero action
  let roundedSum = 0;
  let maxKey: keyof PreflopFrequencies = fallbackAction;
  let maxVal = -1;
  for (const k of keys) {
    const v = clamped[k];
    if (v !== undefined) {
      roundedSum += v;
      if (v > maxVal) {
        maxVal = v;
        maxKey = k;
      }
    }
  }
  const diff = Number((1 - roundedSum).toFixed(6));
  if (Math.abs(diff) > 0) {
    clamped[maxKey] = Number(Math.max(0, ((clamped[maxKey] ?? 0) + diff)).toFixed(6));
  }

  return clamped;
}

/**
 * Parses a compact range specification string (e.g. "AA-77, AKs-ATs, A5s:0.6, KQo:0.5")
 * into a map of CanonicalHand -> weight in [0, 1].
 */
export function parseRangeWeights(spec: string): Map<CanonicalHand, number> {
  const result = new Map<CanonicalHand, number>();
  if (!spec.trim()) return result;

  const tokens = spec
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);

  for (const token of tokens) {
    const colonParts = token.split(":");
    if (colonParts.length > 2) {
      throw new InvalidHandError(`Invalid weight syntax in range token "${token}"`);
    }
    const [exprRaw, weightRaw] = colonParts;
    const expr = exprRaw.trim();
    if (weightRaw !== undefined && weightRaw.trim() === "") {
      throw new InvalidHandError(`Empty weight in range token "${token}"`);
    }
    const weight = weightRaw !== undefined ? Number(weightRaw.trim()) : 1.0;
    if (!Number.isFinite(weight) || weight < 0 || weight > 1) {
      throw new InvalidHandError(`Invalid weight in range token "${token}"`);
    }

    if (expr.includes("-")) {
      const dashParts = expr.split("-").map((s) => s.trim());
      if (dashParts.length !== 2 || !dashParts[0] || !dashParts[1]) {
        throw new InvalidHandError(`Invalid range dash syntax "${expr}"`);
      }
      const [start, end] = dashParts;
      for (const h of expandRangeDash(start, end)) {
        result.set(h, weight);
      }
    } else if (expr.endsWith("+")) {
      const base = expr.slice(0, -1).trim();
      for (const h of expandRangePlus(base)) {
        result.set(h, weight);
      }
    } else {
      if (!isCanonicalHand(expr)) {
        throw new InvalidHandError(`Unknown canonical hand token "${expr}"`);
      }
      result.set(expr, weight);
    }
  }

  return result;
}

function expandRangeDash(start: string, end: string): CanonicalHand[] {
  if (!isCanonicalHand(start) || !isCanonicalHand(end)) {
    throw new InvalidHandError(`Invalid range bounds "${start}-${end}"`);
  }
  // Pairs: e.g. AA-66
  if (start.length === 2 && end.length === 2) {
    const i1 = RANK_TO_INDEX[start[0] as Rank];
    const i2 = RANK_TO_INDEX[end[0] as Rank];
    const lo = Math.min(i1, i2);
    const hi = Math.max(i1, i2);
    const out: CanonicalHand[] = [];
    for (let i = lo; i <= hi; i++) {
      out.push(`${RANKS_DESC[i]}${RANKS_DESC[i]}`);
    }
    return out;
  }

  // Suited/offsuit with same high card: e.g. AKs-ATs or KQo-K9o
  const s1 = start[2];
  const s2 = end[2];
  if (s1 !== s2) {
    throw new InvalidHandError(`Mismatched suitedness in range "${start}-${end}"`);
  }
  const h1 = RANK_TO_INDEX[start[0] as Rank];
  const l1 = RANK_TO_INDEX[start[1] as Rank];
  const h2 = RANK_TO_INDEX[end[0] as Rank];
  const l2 = RANK_TO_INDEX[end[1] as Rank];

  if (h1 === h2) {
    const lo = Math.min(l1, l2);
    const hi = Math.max(l1, l2);
    const out: CanonicalHand[] = [];
    for (let i = lo; i <= hi; i++) {
      if (i > h1) {
        out.push(`${RANKS_DESC[h1]}${RANKS_DESC[i]}${s1}`);
      }
    }
    return out;
  }

  // Connectors / gappers with constant gap: e.g. JTs-54s or T8s-64s
  if (l1 - h1 === l2 - h2) {
    const gap = l1 - h1;
    const lo = Math.min(h1, h2);
    const hi = Math.max(h1, h2);
    const out: CanonicalHand[] = [];
    for (let i = lo; i <= hi; i++) {
      if (i + gap < 13) {
        out.push(`${RANKS_DESC[i]}${RANKS_DESC[i + gap]}${s1}`);
      }
    }
    return out;
  }

  throw new InvalidHandError(`Unsupported range dash pattern "${start}-${end}"`);
}

function expandRangePlus(base: string): CanonicalHand[] {
  if (!isCanonicalHand(base)) {
    throw new InvalidHandError(`Invalid plus range base "${base}+"`);
  }
  if (base.length === 2) {
    return expandRangeDash("AA", base);
  }
  const highIdx = RANK_TO_INDEX[base[0] as Rank];
  const highestLow = RANKS_DESC[highIdx + 1];
  return expandRangeDash(`${base[0]}${highestLow}${base[2]}`, base);
}

/**
 * Builds a complete, normalized 169-hand PreflopFrequencies matrix from declarative action specs.
 * Any remaining probability mass (1 - sum(specified actions)) is assigned to `remainderAction`
 * (typically "fold", or "check" when facing a limp in BB).
 */
export function buildPreflopMatrix(config: {
  raise?: string;
  call?: string;
  limp?: string;
  allIn?: string;
  remainderAction?: "fold" | "check";
  includeKeys?: ReadonlyArray<keyof PreflopFrequencies>;
}): Record<CanonicalHand, PreflopFrequencies> {
  const raiseMap = config.raise ? parseRangeWeights(config.raise) : new Map<CanonicalHand, number>();
  const callMap = config.call ? parseRangeWeights(config.call) : new Map<CanonicalHand, number>();
  const limpMap = config.limp ? parseRangeWeights(config.limp) : new Map<CanonicalHand, number>();
  const allInMap = config.allIn ? parseRangeWeights(config.allIn) : new Map<CanonicalHand, number>();
  const remainderAction = config.remainderAction ?? "fold";
  const includeSet = new Set<keyof PreflopFrequencies>(
    config.includeKeys ?? ["fold", "raise"]
  );

  const matrix: Record<CanonicalHand, PreflopFrequencies> = {};

  for (const hand of ALL_169_HANDS) {
    let r = raiseMap.get(hand) ?? 0;
    let c = callMap.get(hand) ?? 0;
    let l = limpMap.get(hand) ?? 0;
    let a = allInMap.get(hand) ?? 0;

    const activeSum = r + c + l + a;
    if (activeSum > 1) {
      r /= activeSum;
      c /= activeSum;
      l /= activeSum;
      a /= activeSum;
    }
    const rem = Math.max(0, 1 - (r + c + l + a));

    const entry: PreflopFrequencies = {
      fold: remainderAction === "fold" ? rem : 0,
      raise: r,
    };
    if (includeSet.has("call") || c > 0) entry.call = c;
    if (includeSet.has("limp") || l > 0) entry.limp = l;
    if (includeSet.has("check") || remainderAction === "check") {
      entry.check = remainderAction === "check" ? rem : 0;
    }
    if (includeSet.has("allIn") || a > 0) entry.allIn = a;

    matrix[hand] = normalizeFrequencies(entry, remainderAction);
  }

  return matrix;
}
