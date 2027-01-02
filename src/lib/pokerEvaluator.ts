import { Card, Suit, Rank } from "../types";

export interface EvaluatedHand {
  rankType: number; // 0..8
  rankName: string;
  tiebreakers: number[]; // Sorted values to break ties
}

// Generate all combinations of k items from array
function getCombinations<T>(arr: T[], k: number): T[][] {
  const result: T[][] = [];
  function helper(start: number, combo: T[]) {
    if (combo.length === k) {
      result.push([...combo]);
      return;
    }
    for (let i = start; i < arr.length; i++) {
      combo.push(arr[i]);
      helper(i + 1, combo);
      combo.pop();
    }
  }
  helper(0, []);
  return result;
}

export function getRankPlural(value: number): string {
  const plurals: Record<number, string> = {
    2: "2s", 3: "3s", 4: "4s", 5: "5s", 6: "6s", 7: "7s", 8: "8s", 9: "9s",
    10: "10s", 11: "Jacks", 12: "Queens", 13: "Kings", 14: "Aces"
  };
  return plurals[value] || value.toString();
}

export function getRankSingular(value: number): string {
  const singulars: Record<number, string> = {
    2: "2", 3: "3", 4: "4", 5: "5", 6: "6", 7: "7", 8: "8", 9: "9",
    10: "10", 11: "Jack", 12: "Queen", 13: "King", 14: "Ace"
  };
  return singulars[value] || value.toString();
}

// Evaluates exactly 5 cards
export function evaluate5Cards(cards: Card[]): EvaluatedHand {
  const sorted = [...cards].sort((a, b) => b.value - a.value);
  
  // Check Flush
  const isFlush = cards.every(c => c.suit === cards[0].suit);
  
  // Check Straight
  let isStraight = false;
  let straightHigh = 0;
  
  const values = sorted.map(c => c.value);
  const uniqueValues = Array.from(new Set(values));
  
  if (uniqueValues.length === 5) {
    if (values[0] - values[4] === 4) {
      isStraight = true;
      straightHigh = values[0];
    } else if (values[0] === 14 && values[1] === 5 && values[2] === 4 && values[3] === 3 && values[4] === 2) {
      // Ace-low straight (A, 2, 3, 4, 5)
      isStraight = true;
      straightHigh = 5;
    }
  }

  // Count rank frequencies
  const counts: { [key: number]: number } = {};
  for (const c of cards) {
    counts[c.value] = (counts[c.value] || 0) + 1;
  }
  
  const freqPairs = Object.entries(counts).map(([val, freq]) => ({
    val: parseInt(val, 10),
    freq
  })).sort((a, b) => b.freq - a.freq || b.val - a.val);

  // Group by frequency
  const freqs = freqPairs.map(p => p.freq);
  const valOrdering = freqPairs.map(p => p.val);

  // 1. Straight Flush
  if (isFlush && isStraight) {
    if (straightHigh === 14) {
      return {
        rankType: 8,
        rankName: "Royal Flush",
        tiebreakers: [straightHigh]
      };
    }
    return {
      rankType: 8,
      rankName: `${getRankSingular(straightHigh)}-High Straight Flush`,
      tiebreakers: [straightHigh]
    };
  }

  // 2. Four of a Kind
  if (freqs[0] === 4) {
    return {
      rankType: 7,
      rankName: `Four of a Kind, ${getRankPlural(valOrdering[0])}`,
      tiebreakers: [valOrdering[0], valOrdering[1]]
    };
  }

  // 3. Full House
  if (freqs[0] === 3 && freqs[1] === 2) {
    return {
      rankType: 6,
      rankName: `Full House, ${getRankPlural(valOrdering[0])} full of ${getRankPlural(valOrdering[1])}`,
      tiebreakers: [valOrdering[0], valOrdering[1]]
    };
  }

  // 4. Flush
  if (isFlush) {
    return {
      rankType: 5,
      rankName: `Flush, ${getRankSingular(sorted[0].value)}-High`,
      tiebreakers: sorted.map(c => c.value)
    };
  }

  // 5. Straight
  if (isStraight) {
    return {
      rankType: 4,
      rankName: `Straight, ${getRankSingular(straightHigh)}-High`,
      tiebreakers: [straightHigh]
    };
  }

  // 6. Three of a Kind
  if (freqs[0] === 3) {
    return {
      rankType: 3,
      rankName: `Three of a Kind, ${getRankPlural(valOrdering[0])}`,
      tiebreakers: [valOrdering[0], valOrdering[1], valOrdering[2]]
    };
  }

  // 7. Two Pair
  if (freqs[0] === 2 && freqs[1] === 2) {
    return {
      rankType: 2,
      rankName: `Two Pair, ${getRankPlural(valOrdering[0])} and ${getRankPlural(valOrdering[1])}`,
      tiebreakers: [valOrdering[0], valOrdering[1], valOrdering[2]]
    };
  }

  // 8. One Pair
  if (freqs[0] === 2) {
    return {
      rankType: 1,
      rankName: `Pair of ${getRankPlural(valOrdering[0])}`,
      tiebreakers: [valOrdering[0], valOrdering[1], valOrdering[2], valOrdering[3]]
    };
  }

  // 9. High Card
  return {
    rankType: 0,
    rankName: `${getRankSingular(sorted[0].value)}-High Card`,
    tiebreakers: sorted.map(c => c.value)
  };
}

// Evaluates up to 7 cards and selects the absolute best combination of 5
export function evaluate7Cards(hole: Card[], board: Card[]): EvaluatedHand {
  const allCards = [...hole, ...board];

  if (allCards.length === 0) {
    return { rankType: 0, rankName: "No Cards", tiebreakers: [] };
  }

  if (allCards.length < 5) {
    // Accurate evaluation for 1..4 cards (e.g., preflop hole cards or 3-4 card paired/trips/quads boards)
    const counts: { [key: number]: number } = {};
    for (const c of allCards) {
      counts[c.value] = (counts[c.value] || 0) + 1;
    }

    const freqPairs = Object.entries(counts)
      .map(([val, freq]) => ({ val: parseInt(val, 10), freq }))
      .sort((a, b) => b.freq - a.freq || b.val - a.val);

    const freqs = freqPairs.map(p => p.freq);
    const valOrdering = freqPairs.map(p => p.val);

    if (freqs[0] === 4) {
      return {
        rankType: 7,
        rankName: `Four of a Kind, ${getRankPlural(valOrdering[0])}`,
        tiebreakers: valOrdering,
      };
    }
    if (freqs[0] === 3) {
      return {
        rankType: 3,
        rankName: `Three of a Kind, ${getRankPlural(valOrdering[0])}`,
        tiebreakers: valOrdering,
      };
    }
    if (freqs[0] === 2 && freqs[1] === 2) {
      return {
        rankType: 2,
        rankName: `Two Pair, ${getRankPlural(valOrdering[0])} and ${getRankPlural(valOrdering[1])}`,
        tiebreakers: valOrdering,
      };
    }
    if (freqs[0] === 2) {
      return {
        rankType: 1,
        rankName: `Pair of ${getRankPlural(valOrdering[0])}`,
        tiebreakers: valOrdering,
      };
    }
    return {
      rankType: 0,
      rankName: `${getRankSingular(valOrdering[0])}-High Card`,
      tiebreakers: valOrdering,
    };
  }

  const combos = getCombinations(allCards, 5);
  let bestHand: EvaluatedHand | null = null;

  for (const combo of combos) {
    const evaluated = evaluate5Cards(combo);
    if (!bestHand) {
      bestHand = evaluated;
    } else {
      // Compare evaluated vs bestHand
      if (evaluated.rankType > bestHand.rankType) {
        bestHand = evaluated;
      } else if (evaluated.rankType === bestHand.rankType) {
        // Break ties
        for (let i = 0; i < evaluated.tiebreakers.length; i++) {
          const evTb = evaluated.tiebreakers[i] || 0;
          const bhTb = bestHand.tiebreakers[i] || 0;
          if (evTb > bhTb) {
            bestHand = evaluated;
            break;
          } else if (evTb < bhTb) {
            break;
          }
        }
      }
    }
  }

  return bestHand || { rankType: 0, rankName: "Folded or Error", tiebreakers: [] };
}

// ============================================================================
// Fast Zero-Allocation Integer Hand Evaluator (5, 6, or 7 cards)
// ============================================================================

const SUIT_LIST: readonly Suit[] = ["H", "D", "C", "S"];
const RANK_LIST: readonly Rank[] = [
  "2", "3", "4", "5", "6", "7", "8", "9", "T", "J", "Q", "K", "A"
];

const SUIT_TO_INDEX: Record<Suit, number> = { H: 0, D: 1, C: 2, S: 3 };

// Precomputed 13-bit rank mask lookup tables (8192 entries)
const HIGHEST_BIT = new Int8Array(8192);
const STRAIGHT_HIGH = new Uint8Array(8192);
const TOP5_SCORE = new Int32Array(8192);
const TOP3_SCORE = new Int32Array(8192);
const TOP2_SCORE = new Int32Array(8192);

(function initFastEvaluatorTables() {
  const WHEEL_MASK = (1 << 12) | 0x0f; // A, 5, 4, 3, 2

  HIGHEST_BIT[0] = -1;
  for (let mask = 1; mask < 8192; mask++) {
    // Highest set bit (0..12)
    let highest = 12;
    while (highest >= 0 && (mask & (1 << highest)) === 0) {
      highest--;
    }
    HIGHEST_BIT[mask] = highest;

    // Straight detection: check from Ace-high (bits 12..8) down to 6-high (bits 4..0)
    let stHigh = 0;
    for (let high = 12; high >= 4; high--) {
      const fiveBits = 0x1f << (high - 4);
      if ((mask & fiveBits) === fiveBits) {
        stHigh = high + 2; // 6..14
        break;
      }
    }
    if (stHigh === 0 && (mask & WHEEL_MASK) === WHEEL_MASK) {
      stHigh = 5; // Wheel straight (A-2-3-4-5)
    }
    STRAIGHT_HIGH[mask] = stHigh;

    // Top 5, Top 3 (shifted for One Pair kickers), Top 2 (shifted for Trips kickers)
    let top5 = 0;
    let top3 = 0;
    let top2 = 0;
    let found = 0;
    for (let bit = 12; bit >= 0 && found < 5; bit--) {
      if ((mask & (1 << bit)) !== 0) {
        const val = bit + 2; // 2..14
        top5 |= val << ((4 - found) * 4);
        if (found < 3) {
          top3 |= val << ((3 - found) * 4); // bits 15..12, 11..8, 7..4
        }
        if (found < 2) {
          top2 |= val << ((3 - found) * 4); // bits 15..12, 11..8
        }
        found++;
      }
    }
    TOP5_SCORE[mask] = top5;
    TOP3_SCORE[mask] = top3;
    TOP2_SCORE[mask] = top2;
  }
})();

/**
 * Encodes a Card into an integer in [0, 51]: suitIndex * 13 + (value - 2).
 */
export function cardToInt(card: Card): number {
  return SUIT_TO_INDEX[card.suit] * 13 + (card.value - 2);
}

/**
 * Decodes an integer in [0, 51] back into a Card.
 */
export function intToCard(id: number): Card {
  if (!Number.isInteger(id) || id < 0 || id > 51) {
    throw new RangeError(`Invalid card id: ${id}. Expected integer in [0, 51].`);
  }
  const suitIndex = (id / 13) | 0;
  const rankIndex = id - suitIndex * 13;
  return {
    suit: SUIT_LIST[suitIndex],
    rank: RANK_LIST[rankIndex],
    value: rankIndex + 2,
  };
}

/**
 * Evaluates 5, 6, or 7 cards (encoded as integer IDs in [0, 51]) into a strictly
 * order-preserving integer score with zero heap allocations.
 * Higher score always represents a strictly stronger poker hand; equal scores tie.
 */
export function evaluateIntCardsFast(cardIds: Int32Array | number[], count: number): number {
  let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
  let c0 = 0, c1 = 0, c2 = 0, c3 = 0;
  let b1 = 0, b2 = 0, b3 = 0, b4 = 0;

  for (let i = 0; i < count; i++) {
    const id = cardIds[i];
    const suit = (id / 13) | 0;
    const rank = id - suit * 13;
    const bit = 1 << rank;

    if (suit === 0) {
      s0 |= bit;
      c0++;
    } else if (suit === 1) {
      s1 |= bit;
      c1++;
    } else if (suit === 2) {
      s2 |= bit;
      c2++;
    } else {
      s3 |= bit;
      c3++;
    }

    if ((b1 & bit) !== 0) {
      if ((b2 & bit) !== 0) {
        if ((b3 & bit) !== 0) {
          b4 |= bit;
        } else {
          b3 |= bit;
        }
      } else {
        b2 |= bit;
      }
    } else {
      b1 |= bit;
    }
  }

  let flushMask = 0;
  if (c0 >= 5) flushMask = s0;
  else if (c1 >= 5) flushMask = s1;
  else if (c2 >= 5) flushMask = s2;
  else if (c3 >= 5) flushMask = s3;

  // 8: Straight Flush / Royal Flush
  if (flushMask !== 0) {
    const sfHigh = STRAIGHT_HIGH[flushMask];
    if (sfHigh !== 0) {
      return (8 << 20) | (sfHigh << 16);
    }
  }

  // 7: Four of a Kind
  if (b4 !== 0) {
    const q = HIGHEST_BIT[b4];
    const k = HIGHEST_BIT[b1 & ~(1 << q)];
    return (7 << 20) | ((q + 2) << 16) | (k >= 0 ? (k + 2) << 12 : 0);
  }

  // 6: Full House
  if (b3 !== 0) {
    const t = HIGHEST_BIT[b3];
    const remPairs = b2 & ~(1 << t);
    if (remPairs !== 0) {
      const p = HIGHEST_BIT[remPairs];
      return (6 << 20) | ((t + 2) << 16) | ((p + 2) << 12);
    }
  }

  // 5: Flush
  if (flushMask !== 0) {
    return (5 << 20) | TOP5_SCORE[flushMask];
  }

  // 4: Straight
  const stHigh = STRAIGHT_HIGH[b1];
  if (stHigh !== 0) {
    return (4 << 20) | (stHigh << 16);
  }

  // 3: Three of a Kind
  if (b3 !== 0) {
    const t = HIGHEST_BIT[b3];
    const rem = b1 & ~(1 << t);
    return (3 << 20) | ((t + 2) << 16) | TOP2_SCORE[rem];
  }

  // 2: Two Pair, 1: One Pair
  if (b2 !== 0) {
    const p1 = HIGHEST_BIT[b2];
    const remPairs = b2 & ~(1 << p1);
    if (remPairs !== 0) {
      const p2 = HIGHEST_BIT[remPairs];
      const rem = b1 & ~((1 << p1) | (1 << p2));
      const k = HIGHEST_BIT[rem];
      return (2 << 20) | ((p1 + 2) << 16) | ((p2 + 2) << 12) | (k >= 0 ? (k + 2) << 8 : 0);
    }
    const rem = b1 & ~(1 << p1);
    return (1 << 20) | ((p1 + 2) << 16) | TOP3_SCORE[rem];
  }

  // 0: High Card
  return TOP5_SCORE[b1];
}

const SCRATCH_CARD_IDS = new Int32Array(7);

/**
 * Evaluates 5, 6, or 7 Card objects into a strictly order-preserving integer score.
 */
export function evaluateHandFast(cards: Card[]): number {
  const n = cards.length;
  if (n <= 7) {
    for (let i = 0; i < n; i++) {
      SCRATCH_CARD_IDS[i] = cardToInt(cards[i]);
    }
    return evaluateIntCardsFast(SCRATCH_CARD_IDS, n);
  }
  const ids = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    ids[i] = cardToInt(cards[i]);
  }
  return evaluateIntCardsFast(ids, n);
}

// Set up a standard 52 deck
export function createDeck(): Card[] {
  const suits: Suit[] = ["H", "D", "C", "S"];
  const ranks: Rank[] = ["2", "3", "4", "5", "6", "7", "8", "9", "T", "J", "Q", "K", "A"];
  const deck: Card[] = [];

  for (const suit of suits) {
    for (const rank of ranks) {
      let value = parseInt(rank, 10);
      if (rank === "T") value = 10;
      else if (rank === "J") value = 11;
      else if (rank === "Q") value = 12;
      else if (rank === "K") value = 13;
      else if (rank === "A") value = 14;

      deck.push({ suit, rank, value });
    }
  }
  return deck;
}

// Standard Fisher-Yates element shuffle
export function shuffleDeck(deck: Card[]): Card[] {
  const d = [...deck];
  for (let i = d.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}

// Maps card details to custom beautiful character string
export function getCardDisplay(card: Card): string {
  const suitSymbols: { [key in Suit]: string } = {
    H: "♥️",
    D: "♦️",
    C: "♣️",
    S: "♠️"
  };
  const rankLabel = card.rank === "T" ? "10" : card.rank;
  return `${rankLabel}${suitSymbols[card.suit]}`;
}

export const formatCard = getCardDisplay;

