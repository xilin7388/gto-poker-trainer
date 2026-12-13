import type { Card, Rank, Suit } from '../../src/types';

const RANK_VALUES: Record<Rank, number> = {
  '2': 2,
  '3': 3,
  '4': 4,
  '5': 5,
  '6': 6,
  '7': 7,
  '8': 8,
  '9': 9,
  T: 10,
  J: 11,
  Q: 12,
  K: 13,
  A: 14,
};

const SUIT_MAP: Record<string, Suit> = {
  h: 'H',
  H: 'H',
  d: 'D',
  D: 'D',
  c: 'C',
  C: 'C',
  s: 'S',
  S: 'S',
};

/**
 * Parse shorthand card notation like "As", "Td", "7c", "2h" into a Card object.
 */
export function parseCard(code: string): Card {
  if (code.length !== 2) {
    throw new Error(`Invalid card shorthand: "${code}"`);
  }
  const rank = code[0].toUpperCase() as Rank;
  const suit = SUIT_MAP[code[1]];
  const value = RANK_VALUES[rank];
  if (!value || !suit) {
    throw new Error(`Invalid card shorthand: "${code}"`);
  }
  return { suit, rank, value };
}

/**
 * Parse space-separated card shorthands like "As Kd 7c" into Card[].
 */
export function parseCards(codes: string): Card[] {
  return codes
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map(parseCard);
}

/**
 * Parse a 2-card holding like "As Ks" into [Card, Card].
 */
export function parseHole(codes: string): [Card, Card] {
  const cards = parseCards(codes);
  if (cards.length !== 2) {
    throw new Error(`Expected 2 hole cards, got ${cards.length}: "${codes}"`);
  }
  return [cards[0], cards[1]];
}

/**
 * Compute combo-weighted frequency totals across a 169-hand preflop range matrix.
 * Each canonical hand has combo weight 6 (pair), 4 (suited), or 12 (offsuit); total = 1326.
 */
export function calcWeightedRangeStats(
  matrix: Record<string, { fold: number; limp?: number; call?: number; check?: number; raise: number; allIn?: number }>,
  getWeight: (hand: string) => 4 | 6 | 12
): {
  totalCombos: number;
  foldPct: number;
  limpPct: number;
  callPct: number;
  checkPct: number;
  raisePct: number;
  allInPct: number;
  vpipPct: number;
  defendPct: number;
} {
  let totalCombos = 0;
  let foldW = 0;
  let limpW = 0;
  let callW = 0;
  let checkW = 0;
  let raiseW = 0;
  let allInW = 0;

  for (const [hand, f] of Object.entries(matrix)) {
    const w = getWeight(hand);
    totalCombos += w;
    foldW += w * (f.fold ?? 0);
    limpW += w * (f.limp ?? 0);
    callW += w * (f.call ?? 0);
    checkW += w * (f.check ?? 0);
    raiseW += w * (f.raise ?? 0);
    allInW += w * (f.allIn ?? 0);
  }

  const denom = totalCombos || 1;
  const foldPct = (foldW / denom) * 100;
  const limpPct = (limpW / denom) * 100;
  const callPct = (callW / denom) * 100;
  const checkPct = (checkW / denom) * 100;
  const raisePct = (raiseW / denom) * 100;
  const allInPct = (allInW / denom) * 100;
  const vpipPct = limpPct + callPct + raisePct + allInPct;
  const defendPct = callPct + raisePct + allInPct;

  return {
    totalCombos,
    foldPct,
    limpPct,
    callPct,
    checkPct,
    raisePct,
    allInPct,
    vpipPct,
    defendPct,
  };
}

/**
 * Dynamic opaque-box loaders for M2/M3 modules so M1-only Engine/Evaluator
 * tests can run cleanly while M2/M3 are being built in parallel.
 */
export async function loadPreflop(): Promise<any> {
  const modPath = '../../src/lib/gto/preflop/index';
  return import(/* @vite-ignore */ modPath);
}

export async function loadPostflop(): Promise<any> {
  const modPath = '../../src/lib/gto/postflop/index';
  return import(/* @vite-ignore */ modPath);
}

export async function loadPipeline(): Promise<any> {
  const modPath = '../../src/lib/gto/pipeline/index';
  return import(/* @vite-ignore */ modPath);
}
