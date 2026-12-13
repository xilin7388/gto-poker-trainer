import { describe, expect, it } from "vitest";
import { Card, Rank, Suit } from "../../../types";
import {
  cardToInt,
  createDeck,
  evaluate5Cards,
  evaluate7Cards,
  EvaluatedHand,
  evaluateHandFast,
  evaluateIntCardsFast,
  intToCard,
} from "../../pokerEvaluator";

function c(str: string): Card {
  const rank = str[0] as Rank;
  const suit = str[1] as Suit;
  const valMap: Record<Rank, number> = {
    "2": 2, "3": 3, "4": 4, "5": 5, "6": 6, "7": 7, "8": 8, "9": 9,
    T: 10, J: 11, Q: 12, K: 13, A: 14,
  };
  return { rank, suit, value: valMap[rank] };
}

function compareEvaluated(a: EvaluatedHand, b: EvaluatedHand): number {
  if (a.rankType !== b.rankType) return a.rankType - b.rankType;
  const len = Math.max(a.tiebreakers.length, b.tiebreakers.length);
  for (let i = 0; i < len; i++) {
    const diff = (a.tiebreakers[i] ?? 0) - (b.tiebreakers[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function seededShuffle<T>(arr: T[], seed: number): T[] {
  const res = [...arr];
  let s = seed | 0;
  for (let i = res.length - 1; i > 0; i--) {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    const r = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    const j = Math.floor(r * (i + 1));
    [res[i], res[j]] = [res[j], res[i]];
  }
  return res;
}

describe("pokerEvaluator", () => {
  it("round-trips all 52 cards through cardToInt and intToCard", () => {
    const deck = createDeck();
    expect(deck).toHaveLength(52);
    const seen = new Set<number>();
    for (const card of deck) {
      const id = cardToInt(card);
      expect(id).toBeGreaterThanOrEqual(0);
      expect(id).toBeLessThanOrEqual(51);
      seen.add(id);
      expect(intToCard(id)).toEqual(card);
    }
    expect(seen.size).toBe(52);
    expect(() => intToCard(-1)).toThrow(RangeError);
    expect(() => intToCard(52)).toThrow(RangeError);
  });

  it("fixes <5-card paired/trips/two-pair/quads board bug in evaluate7Cards", () => {
    const pairedFlop = evaluate7Cards([], [c("7H"), c("7D"), c("2C")]);
    expect(pairedFlop.rankType).toBe(1);
    expect(pairedFlop.tiebreakers).toEqual([7, 2]);

    const tripsFlop = evaluate7Cards([], [c("KH"), c("KD"), c("KC")]);
    expect(tripsFlop.rankType).toBe(3);
    expect(tripsFlop.tiebreakers).toEqual([13]);

    const twoPairTurn = evaluate7Cards([], [c("AH"), c("AD"), c("5C"), c("5S")]);
    expect(twoPairTurn.rankType).toBe(2);
    expect(twoPairTurn.tiebreakers).toEqual([14, 5]);

    const quadsTurn = evaluate7Cards([], [c("9H"), c("9D"), c("9C"), c("9S")]);
    expect(quadsTurn.rankType).toBe(7);
    expect(quadsTurn.tiebreakers).toEqual([9]);

    const pocketPair = evaluate7Cards([c("AS"), c("AH")], []);
    expect(pocketPair.rankType).toBe(1);
    expect(pocketPair.tiebreakers).toEqual([14]);

    const emptyEval = evaluate7Cards([], []);
    expect(emptyEval.rankType).toBe(0);
  });

  it("ranks all hand categories and edge cases strictly in order with evaluateHandFast", () => {
    const orderedHands: Card[][] = [
      // High card
      [c("2H"), c("4D"), c("7C"), c("9S"), c("JH"), c("3D"), c("6C")],
      // High card better kicker
      [c("2H"), c("4D"), c("7C"), c("9S"), c("KH"), c("3D"), c("6C")],
      // One pair (2s)
      [c("2H"), c("2D"), c("5C"), c("7S"), c("9H"), c("JD"), c("KC")],
      // One pair (Aces)
      [c("AH"), c("AD"), c("5C"), c("7S"), c("9H"), c("JD"), c("KC")],
      // Two pair (3-pair 7-card hand picking highest kicker!)
      [c("KH"), c("KD"), c("9C"), c("9S"), c("5H"), c("5D"), c("2C")],
      // Two pair same pairs, higher kicker (A > 5)
      [c("KH"), c("KD"), c("9C"), c("9S"), c("AH"), c("4D"), c("2C")],
      // Three of a kind
      [c("8H"), c("8D"), c("8C"), c("AS"), c("KH"), c("3D"), c("2C")],
      // Wheel straight (A-2-3-4-5)
      [c("AH"), c("2D"), c("3C"), c("4S"), c("5H"), c("KD"), c("9C")],
      // 6-high straight (beats wheel!)
      [c("2D"), c("3C"), c("4S"), c("5H"), c("6D"), c("AC"), c("KS")],
      // Ace-high straight
      [c("TH"), c("JD"), c("QC"), c("KS"), c("AH"), c("2D"), c("3C")],
      // Flush
      [c("2H"), c("5H"), c("8H"), c("JH"), c("KH"), c("AS"), c("AD")],
      // Ace-high Flush
      [c("2H"), c("5H"), c("8H"), c("JH"), c("AH"), c("KS"), c("KD")],
      // Full house (two trips: Kings full of 9s)
      [c("KH"), c("KD"), c("KC"), c("9S"), c("9H"), c("9D"), c("2C")],
      // Full house (Aces full of 2s)
      [c("AH"), c("AD"), c("AC"), c("2S"), c("2H"), c("KD"), c("QC")],
      // Four of a kind (7s with K kicker)
      [c("7H"), c("7D"), c("7C"), c("7S"), c("KH"), c("QD"), c("2C")],
      // Four of a kind (7s with A kicker)
      [c("7H"), c("7D"), c("7C"), c("7S"), c("AH"), c("QD"), c("2C")],
      // Wheel straight flush (5-high SF)
      [c("AS"), c("2S"), c("3S"), c("4S"), c("5S"), c("KH"), c("KD")],
      // 9-high straight flush
      [c("5S"), c("6S"), c("7S"), c("8S"), c("9S"), c("AH"), c("AD")],
      // Royal flush
      [c("TS"), c("JS"), c("QS"), c("KS"), c("AS"), c("2H"), c("3D")],
    ];

    const scores = orderedHands.map(h => evaluateHandFast(h));
    for (let i = 1; i < scores.length; i++) {
      expect(scores[i]).toBeGreaterThan(scores[i - 1]);
    }
  });

  it("matches evaluate7Cards ordering on 100% of 500 random 7-card and 6-card hand pairs", () => {
    const baseDeck = createDeck();
    for (let trial = 0; trial < 500; trial++) {
      const deck = seededShuffle(baseDeck, 1000 + trial);
      const board = deck.slice(0, 5);
      const h1 = deck.slice(5, 7);
      const h2 = deck.slice(7, 9);

      const slow1 = evaluate7Cards(h1, board);
      const slow2 = evaluate7Cards(h2, board);
      const fast1 = evaluateHandFast([...h1, ...board]);
      const fast2 = evaluateHandFast([...h2, ...board]);

      expect(Math.sign(fast1 - fast2)).toBe(Math.sign(compareEvaluated(slow1, slow2)));

      // Also verify 6-card (turn) equivalence
      const turnBoard = board.slice(0, 4);
      const slowT1 = evaluate7Cards(h1, turnBoard);
      const slowT2 = evaluate7Cards(h2, turnBoard);
      const fastT1 = evaluateHandFast([...h1, ...turnBoard]);
      const fastT2 = evaluateHandFast([...h2, ...turnBoard]);
      expect(Math.sign(fastT1 - fastT2)).toBe(Math.sign(compareEvaluated(slowT1, slowT2)));
    }
  });

  it("handles exact split-pot ties identically to evaluate5Cards / evaluate7Cards", () => {
    const board = [c("AH"), c("KD"), c("QC"), c("JS"), c("TH")];
    const p1 = [c("2C"), c("3D")];
    const p2 = [c("7S"), c("8H")];

    expect(evaluateHandFast([...p1, ...board])).toBe(evaluateHandFast([...p2, ...board]));
    expect(evaluate5Cards(board).rankType).toBe(4);
  });

  it("evaluates 10,000 7-card hands rapidly via evaluateIntCardsFast", () => {
    const ids = new Int32Array([0, 14, 28, 42, 4, 18, 32]);
    const start = performance.now();
    let acc = 0;
    for (let i = 0; i < 10_000; i++) {
      ids[6] = (i % 45) + 5;
      acc ^= evaluateIntCardsFast(ids, 7);
    }
    const elapsedMs = performance.now() - start;
    expect(typeof acc).toBe("number");
    expect(elapsedMs).toBeLessThan(200);
  });
});
