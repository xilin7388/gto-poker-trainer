import type { Card } from "../../../types";
import { cardToInt, evaluateIntCardsFast } from "../../pokerEvaluator";
import { createPrng } from "../pipeline/prng";
import { COMBO_CARD1, COMBO_CARD2, removeDeadCards } from "./rangeTracker";

export type MadeHandCategory =
  | "MONSTER"          // Straight Flush, Quads, Full House, Nut Flush
  | "FLUSH"
  | "STRAIGHT"
  | "SET"
  | "TRIPS"
  | "TWO_PAIR"
  | "OVERPAIR"
  | "TOP_PAIR_STRONG"
  | "TOP_PAIR_WEAK"
  | "MID_PAIR"
  | "LOW_PAIR"
  | "ACE_HIGH"
  | "AIR";

export type DrawCategory =
  | "NONE"
  | "COMBO_DRAW"
  | "NUT_FLUSH_DRAW"
  | "FLUSH_DRAW"
  | "OESD"
  | "GUTSHOT";

export interface MadeHandAndDrawAnalysis {
  madeCategory: MadeHandCategory;
  drawCategory: DrawCategory;
  rankType: number;
  isStrongMadeHand: boolean;
  isNutted: boolean;
  hasFlushDraw: boolean;
  hasNutFlushDraw: boolean;
  hasOesd: boolean;
  hasGutshot: boolean;
  hasComboDraw: boolean;
  heroContributesToFlush: boolean;
  heroContributesToStraight: boolean;
  isPlayingBoardOnly: boolean;
  drawOuts: number;
  label: string;
}

export interface RangeHandCategories {
  overpairs: number;
  topPairs: number;
  midPairs: number;
  draws: number;
  air: number;
}

export interface RangeAdvantageResult {
  heroRangeEquity: number;
  villainRangeEquity: number;
  equityAdvantage: "Hero" | "Villain" | "Equal";
  nutAdvantage: "Hero" | "Villain" | "Equal";
  heroNutShare: number;
  villainNutShare: number;
  rangeHandCategories: RangeHandCategories;
  villainRangeCategories: RangeHandCategories;
}

const STRAIGHT_WINDOWS: readonly (readonly number[])[] = [
  [14, 2, 3, 4, 5],
  [2, 3, 4, 5, 6],
  [3, 4, 5, 6, 7],
  [4, 5, 6, 7, 8],
  [5, 6, 7, 8, 9],
  [6, 7, 8, 9, 10],
  [7, 8, 9, 10, 11],
  [8, 9, 10, 11, 12],
  [9, 10, 11, 12, 13],
  [10, 11, 12, 13, 14],
];

/**
 * Accurately analyzes Hero's made hand and draws on a 3-to-5 card board.
 *
 * Key Survey 2 bug fixes enforced:
 * 1. NEVER flags a flush draw or straight draw unless Hero's hole cards
 *    contribute at least 1 card to the draw (board-only 4-flush / 4-straight is NOT a hero draw).
 * 2. NEVER demotes AA (or any pocket pair > board pairs) on a double-paired board (e.g. 7-7-2-2-K)
 *    to air — it strictly beats the board and is classified as OVERPAIR / TWO_PAIR.
 * 3. NEVER demotes a Nut Flush or Nut Straight on a 5-card flush/straight board to air!
 */
export function analyzeHeroDrawsAndMadeHand(
  heroCards: Card[],
  board: Card[]
): MadeHandAndDrawAnalysis {
  if (!heroCards || heroCards.length !== 2 || !board || board.length < 3) {
    return {
      madeCategory: "AIR",
      drawCategory: "NONE",
      rankType: 0,
      isStrongMadeHand: false,
      isNutted: false,
      hasFlushDraw: false,
      hasNutFlushDraw: false,
      hasOesd: false,
      hasGutshot: false,
      hasComboDraw: false,
      heroContributesToFlush: false,
      heroContributesToStraight: false,
      isPlayingBoardOnly: false,
      drawOuts: 0,
      label: "High Card",
    };
  }

  const allIds = new Int32Array(2 + board.length);
  allIds[0] = cardToInt(heroCards[0]);
  allIds[1] = cardToInt(heroCards[1]);
  for (let i = 0; i < board.length; i++) {
    allIds[2 + i] = cardToInt(board[i]);
  }

  const heroScore = evaluateIntCardsFast(allIds, allIds.length);
  const rankType = heroScore >> 20;

  let boardOnlyScore = -1;
  if (board.length === 5) {
    const bIds = new Int32Array(5);
    for (let i = 0; i < 5; i++) bIds[i] = allIds[2 + i];
    boardOnlyScore = evaluateIntCardsFast(bIds, 5);
  }

  const isPlayingBoardOnly = board.length === 5 && heroScore === boardOnlyScore;

  // Board rank counts & sorted distinct board values
  const boardRankCounts = new Map<number, number>();
  for (const c of board) {
    boardRankCounts.set(c.value, (boardRankCounts.get(c.value) || 0) + 1);
  }
  const distinctBoardRanksDesc = Array.from(boardRankCounts.keys()).sort((a, b) => b - a);
  const maxBoardRank = distinctBoardRanksDesc[0] ?? 2;
  const secondBoardRank = distinctBoardRanksDesc[1] ?? 2;
  const boardPairedRanks = Array.from(boardRankCounts.entries())
    .filter(([, cnt]) => cnt >= 2)
    .map(([val]) => val)
    .sort((a, b) => b - a);

  const isPocketPair = heroCards[0].value === heroCards[1].value;
  const hMax = Math.max(heroCards[0].value, heroCards[1].value);
  const hMin = Math.min(heroCards[0].value, heroCards[1].value);

  // Suit counts for Hero & Board
  const suits = ["H", "D", "C", "S"] as const;
  let heroContributesToFlush = false;
  let isNutFlush = false;
  let hasFlushDraw = false;
  let hasNutFlushDraw = false;

  for (const suit of suits) {
    const bCards = board.filter((c) => c.suit === suit);
    const hCards = heroCards.filter((c) => c.suit === suit);
    const total = bCards.length + hCards.length;

    if (total >= 5 && hCards.length >= 1) {
      // Check if Hero's highest card of this suit actually improves or holds the nut flush card
      const heroHighestSuit = Math.max(...hCards.map((c) => c.value));
      const boardSuitVals = bCards.map((c) => c.value).sort((a, b) => b - a);
      const lowestBoardTop5 = boardSuitVals.length >= 5 ? boardSuitVals[4] : 0;

      if (bCards.length < 5 || heroHighestSuit > lowestBoardTop5) {
        heroContributesToFlush = true;
      }

      // Nut flush check: highest possible card of this suit not on the board
      let nutRankNeeded = 14;
      const bSet = new Set(boardSuitVals);
      while (bSet.has(nutRankNeeded) && nutRankNeeded > 2) {
        nutRankNeeded--;
      }
      if (heroHighestSuit >= nutRankNeeded) {
        isNutFlush = true;
        heroContributesToFlush = true;
      }
    } else if (board.length < 5 && total === 4 && hCards.length >= 1 && rankType < 5) {
      // Live flush draw (only when Hero contributes >= 1 card and does not already have a flush)
      hasFlushDraw = true;
      const heroHighestSuit = Math.max(...hCards.map((c) => c.value));
      const bSet = new Set(bCards.map((c) => c.value));
      let nutRankNeeded = 14;
      while (bSet.has(nutRankNeeded) && nutRankNeeded > 2) {
        nutRankNeeded--;
      }
      if (heroHighestSuit >= nutRankNeeded) {
        hasNutFlushDraw = true;
      }
    }
  }

  // Straight & straight-draw contribution check
  const boardRankSet = new Set(board.map((c) => c.value));
  const combinedRankSet = new Set([...boardRankSet, heroCards[0].value, heroCards[1].value]);

  let heroContributesToStraight = false;
  if (rankType === 4) {
    // Hero's straight rank
    const heroStraightHigh = (heroScore >> 16) & 0xf;
    const boardStraightHigh = boardOnlyScore >= 0 && (boardOnlyScore >> 20) === 4
      ? (boardOnlyScore >> 16) & 0xf
      : 0;
    if (heroStraightHigh > boardStraightHigh) {
      heroContributesToStraight = true;
    }
  }

  // Straight draws (only on flop/turn and only if Hero doesn't already have straight+ AND Hero contributes >= 1 card)
  const straightOutRanks = new Set<number>();
  if (board.length < 5 && rankType < 4) {
    for (const win of STRAIGHT_WINDOWS) {
      let combinedCount = 0;
      let boardOnlyCount = 0;
      let missingRank = -1;

      for (const r of win) {
        const inCombined = combinedRankSet.has(r);
        const inBoard = boardRankSet.has(r);
        if (inCombined) combinedCount++;
        else missingRank = r;
        if (inBoard) boardOnlyCount++;
      }

      // Strictly require Hero's hole cards to contribute at least 1 rank to the 4-card window
      if (combinedCount === 4 && boardOnlyCount < 4 && missingRank > 0) {
        straightOutRanks.add(missingRank);
      }
    }
  }

  const hasOesd = straightOutRanks.size >= 2;
  const hasGutshot = straightOutRanks.size === 1;
  const hasComboDraw = hasFlushDraw && (hasOesd || hasGutshot);

  let drawCategory: DrawCategory = "NONE";
  let drawOuts = 0;
  if (hasComboDraw) {
    drawCategory = "COMBO_DRAW";
    drawOuts = hasOesd ? 15 : 12;
  } else if (hasNutFlushDraw) {
    drawCategory = "NUT_FLUSH_DRAW";
    drawOuts = 9;
  } else if (hasFlushDraw) {
    drawCategory = "FLUSH_DRAW";
    drawOuts = 9;
  } else if (hasOesd) {
    drawCategory = "OESD";
    drawOuts = 8;
  } else if (hasGutshot) {
    drawCategory = "GUTSHOT";
    drawOuts = 4;
  }

  // Classify made hand category (never falsely demoting AA on double-paired board or nut flush/straight)
  let madeCategory: MadeHandCategory = "AIR";
  let label = "High Card";

  if (rankType >= 6) {
    if (isPlayingBoardOnly) {
      if (rankType === 8) {
        madeCategory = "MID_PAIR";
        label = "Board Straight Flush (Split)";
      } else if (rankType === 7) {
        madeCategory = "AIR";
        label = "Board Quads";
      } else {
        madeCategory = "MID_PAIR";
        label = "Board Full House (Split)";
      }
    } else if (rankType === 7) {
      const quadsRank = (heroScore >> 16) & 0xf;
      const boardHasQuads = (boardRankCounts.get(quadsRank) ?? 0) === 4;
      if (boardHasQuads) {
        if (hMax === 14) {
          madeCategory = "MONSTER";
          label = "Four of a Kind (Ace Kicker)";
        } else if (hMax === 13) {
          madeCategory = "TOP_PAIR_STRONG";
          label = "Board Quads (King Kicker)";
        } else {
          madeCategory = "AIR";
          label = "Board Quads";
        }
      } else {
        madeCategory = "MONSTER";
        label = "Four of a Kind";
      }
    } else {
      madeCategory = "MONSTER";
      label = rankType === 8 ? "Straight Flush" : "Full House";
    }
  } else if (rankType === 5) {
    if (isNutFlush) {
      madeCategory = "MONSTER";
      label = "Nut Flush";
    } else if (heroContributesToFlush || !isPlayingBoardOnly) {
      madeCategory = "FLUSH";
      label = "Flush";
    } else {
      // Board-only flush where Hero holds none of the flush suit (still ties the board, not worse than air)
      madeCategory = "MID_PAIR";
      label = "Board Flush (Split)";
    }
  } else if (rankType === 4) {
    if (heroContributesToStraight || !isPlayingBoardOnly) {
      madeCategory = "STRAIGHT";
      label = "Straight";
    } else {
      madeCategory = "MID_PAIR";
      label = "Board Straight (Split)";
    }
  } else if (rankType === 3) {
    const tripsRank = (heroScore >> 16) & 0xf;
    if (isPocketPair && heroCards[0].value === tripsRank) {
      madeCategory = "SET";
      label = "Set";
    } else if (heroCards[0].value === tripsRank || heroCards[1].value === tripsRank) {
      madeCategory = "TRIPS";
      label = "Trips";
    } else {
      // Board trips; evaluate hero pocket pair / high kicker
      madeCategory = isPocketPair ? "OVERPAIR" : hMax === 14 ? "ACE_HIGH" : "AIR";
      label = isPocketPair ? "Full House / Board Trips" : "Board Trips";
    }
  } else if (rankType === 2) {
    const p1 = (heroScore >> 16) & 0xf;
    const p2 = (heroScore >> 12) & 0xf;
    const heroPairsBoardCount =
      (boardRankCounts.has(heroCards[0].value) ? 1 : 0) +
      (boardRankCounts.has(heroCards[1].value) && !isPocketPair ? 1 : 0);

    if (boardPairedRanks.length >= 2) {
      // Double-paired board (e.g., 7-7-2-2-K):
      // If Hero has pocket pair > top board pair (e.g., AA on 7-7-2-2-K -> p1=14, p2=7), Hero beats the board!
      if (isPocketPair && heroCards[0].value > boardPairedRanks[0]) {
        madeCategory = "OVERPAIR";
        label = "Overpair (Two Pair)";
      } else if (heroPairsBoardCount >= 1 && (p1 > boardPairedRanks[0] || p2 > boardPairedRanks[1])) {
        madeCategory = "TWO_PAIR";
        label = "Two Pair";
      } else if (!isPlayingBoardOnly) {
        madeCategory = "TOP_PAIR_WEAK";
        label = "Two Pair (Kicker Plays)";
      } else {
        madeCategory = hMax === 14 ? "ACE_HIGH" : "AIR";
        label = "Board Two Pair";
      }
    } else if (boardPairedRanks.length === 1) {
      // Single-paired board + Hero has another pair
      if (isPocketPair && heroCards[0].value > maxBoardRank) {
        madeCategory = "OVERPAIR";
        label = "Overpair (Two Pair)";
      } else if (isPocketPair && heroCards[0].value > boardPairedRanks[0]) {
        madeCategory = "TOP_PAIR_STRONG";
        label = "Pocket Pair on Paired Board";
      } else if (heroPairsBoardCount >= 1) {
        const heroPairedRank = boardRankCounts.has(heroCards[0].value)
          ? heroCards[0].value
          : heroCards[1].value;
        madeCategory = heroPairedRank === maxBoardRank ? "TOP_PAIR_STRONG" : "MID_PAIR";
        label = heroPairedRank === maxBoardRank ? "Top Two Pair (Paired Board)" : "Two Pair (Paired Board)";
      } else {
        madeCategory = "MID_PAIR";
        label = "Two Pair";
      }
    } else {
      // Unpaired board: Hero genuinely paired BOTH hole cards
      madeCategory = "TWO_PAIR";
      label = "Two Pair";
    }
  } else if (rankType === 1) {
    const pairRank = (heroScore >> 16) & 0xf;
    if (boardPairedRanks.length >= 1 && pairRank === boardPairedRanks[0] && !isPocketPair) {
      // Hero did not pair; playing board pair
      madeCategory = hMax === 14 ? "ACE_HIGH" : "AIR";
      label = hMax === 14 ? "Ace-High (Paired Board)" : "High Card (Paired Board)";
    } else if (isPocketPair && pairRank > maxBoardRank) {
      madeCategory = "OVERPAIR";
      label = "Overpair";
    } else if (pairRank === maxBoardRank) {
      const kicker = heroCards[0].value === pairRank ? heroCards[1].value : heroCards[0].value;
      madeCategory = kicker >= 11 || isPocketPair ? "TOP_PAIR_STRONG" : "TOP_PAIR_WEAK";
      label = kicker >= 11 ? "Top Pair Strong Kicker" : "Top Pair";
    } else if (pairRank >= secondBoardRank) {
      madeCategory = "MID_PAIR";
      label = "Middle Pair";
    } else {
      madeCategory = "LOW_PAIR";
      label = "Bottom/Under Pair";
    }
  } else {
    madeCategory = hMax === 14 && hMin >= 10 ? "ACE_HIGH" : "AIR";
    label = hMax === 14 ? "Ace-High" : "High Card";
  }

  const isNutted =
    madeCategory === "MONSTER" ||
    madeCategory === "FLUSH" ||
    madeCategory === "STRAIGHT" ||
    madeCategory === "SET";

  const isStrongMadeHand =
    isNutted ||
    madeCategory === "TRIPS" ||
    madeCategory === "TWO_PAIR" ||
    madeCategory === "OVERPAIR" ||
    madeCategory === "TOP_PAIR_STRONG";

  return {
    madeCategory,
    drawCategory,
    rankType,
    isStrongMadeHand,
    isNutted,
    hasFlushDraw,
    hasNutFlushDraw,
    hasOesd,
    hasGutshot,
    hasComboDraw,
    heroContributesToFlush,
    heroContributesToStraight,
    isPlayingBoardOnly,
    drawOuts,
    label,
  };
}

/**
 * Computes Hero's equity (in [0, 1]) against Villain's 1,326-combo weighted range.
 * - River (5 board cards): exact enumeration over all live Villain combos.
 * - Turn (4 board cards): exact 44-card enumeration (or weighted exact/sampled if > 250 combos).
 * - Flop (3 board cards): deterministic seeded Monte Carlo runouts via Mulberry32.
 */
export function computeHandVsRangeEquity(
  heroCards: Card[],
  villainRange: Float32Array,
  board: Card[],
  seedOrOptions?: number | { seed?: number; mcSamples?: number }
): number {
  if (!heroCards || heroCards.length !== 2 || !board || board.length < 3 || board.length > 5) {
    return 0.5;
  }

  const seed = typeof seedOrOptions === "number" ? seedOrOptions : (seedOrOptions?.seed ?? 1337);
  const mcSamples =
    typeof seedOrOptions === "object" && seedOrOptions?.mcSamples
      ? seedOrOptions.mcSamples
      : 350;

  const liveRange = removeDeadCards(villainRange, [...board, ...heroCards]);

  // Collect live villain combos + cumulative weights using relative threshold
  let maxWeight = 0;
  for (let idx = 0; idx < liveRange.length; idx++) {
    const w = liveRange[idx];
    if (w > maxWeight && Number.isFinite(w)) {
      maxWeight = w;
    }
  }
  if (maxWeight <= 0) {
    return 0.5;
  }
  const minThreshold = maxWeight * 1e-6;

  const liveIndices: number[] = [];
  const liveWeights: number[] = [];
  let totalWeight = 0;

  for (let idx = 0; idx < liveRange.length; idx++) {
    const w = liveRange[idx];
    if (Number.isFinite(w) && w > minThreshold) {
      liveIndices.push(idx);
      liveWeights.push(w);
      totalWeight += w;
    }
  }

  if (liveIndices.length === 0 || totalWeight <= 0) {
    return 0.5;
  }

  const h0 = cardToInt(heroCards[0]);
  const h1 = cardToInt(heroCards[1]);
  const boardIds = board.map((c) => cardToInt(c));

  const deadMask = new Uint8Array(52);
  deadMask[h0] = 1;
  deadMask[h1] = 1;
  for (const b of boardIds) deadMask[b] = 1;

  const heroBuf = new Int32Array(7);
  const vilBuf = new Int32Array(7);
  heroBuf[0] = h0;
  heroBuf[1] = h1;
  for (let i = 0; i < boardIds.length; i++) {
    heroBuf[2 + i] = boardIds[i];
    vilBuf[2 + i] = boardIds[i];
  }

  // 1. RIVER: Exact O(N_live) enumeration
  if (boardIds.length === 5) {
    const heroScore = evaluateIntCardsFast(heroBuf, 7);
    let winWeight = 0;

    for (let i = 0; i < liveIndices.length; i++) {
      const idx = liveIndices[i];
      vilBuf[0] = COMBO_CARD1[idx];
      vilBuf[1] = COMBO_CARD2[idx];
      const vilScore = evaluateIntCardsFast(vilBuf, 7);
      if (heroScore > vilScore) winWeight += liveWeights[i];
      else if (heroScore === vilScore) winWeight += liveWeights[i] * 0.5;
    }
    return winWeight / totalWeight;
  }

  // Build remaining deck cards
  const remDeck: number[] = [];
  for (let c = 0; c < 52; c++) {
    if (deadMask[c] === 0) remDeck.push(c);
  }

  // 2. TURN: Exact enumeration over all 44 rivers when combo count is moderate, else fast seeded sampling
  if (boardIds.length === 4) {
    if (liveIndices.length <= 220) {
      let weightedEquitySum = 0;
      for (let i = 0; i < liveIndices.length; i++) {
        const idx = liveIndices[i];
        const v0 = COMBO_CARD1[idx];
        const v1 = COMBO_CARD2[idx];
        vilBuf[0] = v0;
        vilBuf[1] = v1;

        let wins = 0;
        let runouts = 0;
        for (let r = 0; r < remDeck.length; r++) {
          const riverCard = remDeck[r];
          if (riverCard === v0 || riverCard === v1) continue;
          heroBuf[6] = riverCard;
          vilBuf[6] = riverCard;
          const hs = evaluateIntCardsFast(heroBuf, 7);
          const vs = evaluateIntCardsFast(vilBuf, 7);
          if (hs > vs) wins += 1;
          else if (hs === vs) wins += 0.5;
          runouts++;
        }
        if (runouts > 0) {
          weightedEquitySum += liveWeights[i] * (wins / runouts);
        }
      }
      return weightedEquitySum / totalWeight;
    }

    // Seeded weighted sampling on Turn when villain range is very wide
    const rng = createPrng(seed ^ (boardIds[3] * 2654435761));
    const cdf = buildCdf(liveWeights, totalWeight);
    const samples = Math.max(mcSamples, 400);
    let wins = 0;

    for (let s = 0; s < samples; s++) {
      const picked = sampleFromCdf(cdf, rng());
      const idx = liveIndices[picked];
      const v0 = COMBO_CARD1[idx];
      const v1 = COMBO_CARD2[idx];
      vilBuf[0] = v0;
      vilBuf[1] = v1;

      let riverCard = remDeck[Math.floor(rng() * remDeck.length)];
      while (riverCard === v0 || riverCard === v1) {
        riverCard = remDeck[Math.floor(rng() * remDeck.length)];
      }
      heroBuf[6] = riverCard;
      vilBuf[6] = riverCard;
      const hs = evaluateIntCardsFast(heroBuf, 7);
      const vs = evaluateIntCardsFast(vilBuf, 7);
      if (hs > vs) wins += 1;
      else if (hs === vs) wins += 0.5;
    }
    return wins / samples;
  }

  // 3. FLOP: Deterministic seeded Monte Carlo
  const rng = createPrng(seed ^ (h0 * 73856093) ^ (h1 * 19349663) ^ (boardIds[0] * 83492791));
  const cdf = buildCdf(liveWeights, totalWeight);
  let wins = 0;
  const remLen = remDeck.length;

  for (let s = 0; s < mcSamples; s++) {
    const picked = sampleFromCdf(cdf, rng());
    const idx = liveIndices[picked];
    const v0 = COMBO_CARD1[idx];
    const v1 = COMBO_CARD2[idx];
    vilBuf[0] = v0;
    vilBuf[1] = v1;

    let turnCard = remDeck[Math.floor(rng() * remLen)];
    while (turnCard === v0 || turnCard === v1) {
      turnCard = remDeck[Math.floor(rng() * remLen)];
    }
    let riverCard = remDeck[Math.floor(rng() * remLen)];
    while (riverCard === v0 || riverCard === v1 || riverCard === turnCard) {
      riverCard = remDeck[Math.floor(rng() * remLen)];
    }

    heroBuf[5] = turnCard;
    heroBuf[6] = riverCard;
    vilBuf[5] = turnCard;
    vilBuf[6] = riverCard;

    const hs = evaluateIntCardsFast(heroBuf, 7);
    const vs = evaluateIntCardsFast(vilBuf, 7);
    if (hs > vs) wins += 1;
    else if (hs === vs) wins += 0.5;
  }

  return wins / mcSamples;
}

/**
 * Computes Range Equity (Range Advantage), Nut Advantage (share of two-pair+/sets+/straights+/flushes+
 * in Hero vs Villain ranges), and Hero's range hand-category distribution.
 */
export function computeRangeAdvantage(
  heroRange: Float32Array,
  villainRange: Float32Array,
  board: Card[],
  seedOrOptions?: number | { seed?: number; samples?: number }
): RangeAdvantageResult {
  if (!board || board.length < 3 || board.length > 5) {
    return {
      heroRangeEquity: 0.5,
      villainRangeEquity: 0.5,
      equityAdvantage: "Equal",
      nutAdvantage: "Equal",
      heroNutShare: 0.1,
      villainNutShare: 0.1,
      rangeHandCategories: { overpairs: 10, topPairs: 25, midPairs: 20, draws: 15, air: 30 },
      villainRangeCategories: { overpairs: 10, topPairs: 25, midPairs: 20, draws: 15, air: 30 },
    };
  }

  const seed = typeof seedOrOptions === "number" ? seedOrOptions : (seedOrOptions?.seed ?? 4242);
  const samples =
    typeof seedOrOptions === "object" && seedOrOptions?.samples ? seedOrOptions.samples : 320;

  const hRange = removeDeadCards(heroRange, board);
  const vRange = removeDeadCards(villainRange, board);

  const boardIds = board.map((c) => cardToInt(c));
  const maxBoardRank = Math.max(...board.map((c) => c.value));
  const secondBoardRank =
    Array.from(new Set(board.map((c) => c.value))).sort((a, b) => b - a)[1] ?? maxBoardRank;

  const boardSuitCounts = [0, 0, 0, 0];
  for (const b of boardIds) boardSuitCounts[(b / 13) | 0]++;

  const hStats = extractRangeProfile(hRange, boardIds, maxBoardRank, secondBoardRank, boardSuitCounts);
  const vStats = extractRangeProfile(vRange, boardIds, maxBoardRank, secondBoardRank, boardSuitCounts);

  // Sample Hero combo vs Villain combo matchups (disjoint cards) for Range Equity
  let heroRangeEquity = 0.5;
  if (hStats.indices.length > 0 && vStats.indices.length > 0) {
    const rng = createPrng(seed ^ (boardIds[0] * 1664525 + boardIds[1] * 1013904223));
    const hCdf = buildCdf(hStats.weights, hStats.totalWeight);
    const vCdf = buildCdf(vStats.weights, vStats.totalWeight);

    const deadBoard = new Uint8Array(52);
    for (const b of boardIds) deadBoard[b] = 1;
    const remDeck: number[] = [];
    for (let c = 0; c < 52; c++) {
      if (deadBoard[c] === 0) remDeck.push(c);
    }

    const hBuf = new Int32Array(7);
    const vBuf = new Int32Array(7);
    for (let i = 0; i < boardIds.length; i++) {
      hBuf[2 + i] = boardIds[i];
      vBuf[2 + i] = boardIds[i];
    }

    let wins = 0;
    let valid = 0;

    for (let s = 0; s < samples; s++) {
      const hi = hStats.indices[sampleFromCdf(hCdf, rng())];
      const vi = vStats.indices[sampleFromCdf(vCdf, rng())];
      const hc0 = COMBO_CARD1[hi];
      const hc1 = COMBO_CARD2[hi];
      const vc0 = COMBO_CARD1[vi];
      const vc1 = COMBO_CARD2[vi];
      if (hc0 === vc0 || hc0 === vc1 || hc1 === vc0 || hc1 === vc1) continue;

      hBuf[0] = hc0;
      hBuf[1] = hc1;
      vBuf[0] = vc0;
      vBuf[1] = vc1;

      if (boardIds.length === 5) {
        const hs = evaluateIntCardsFast(hBuf, 7);
        const vs = evaluateIntCardsFast(vBuf, 7);
        if (hs > vs) wins += 1;
        else if (hs === vs) wins += 0.5;
      } else if (boardIds.length === 4) {
        let rc = remDeck[Math.floor(rng() * remDeck.length)];
        while (rc === hc0 || rc === hc1 || rc === vc0 || rc === vc1) {
          rc = remDeck[Math.floor(rng() * remDeck.length)];
        }
        hBuf[6] = rc;
        vBuf[6] = rc;
        const hs = evaluateIntCardsFast(hBuf, 7);
        const vs = evaluateIntCardsFast(vBuf, 7);
        if (hs > vs) wins += 1;
        else if (hs === vs) wins += 0.5;
      } else {
        let tc = remDeck[Math.floor(rng() * remDeck.length)];
        while (tc === hc0 || tc === hc1 || tc === vc0 || tc === vc1) {
          tc = remDeck[Math.floor(rng() * remDeck.length)];
        }
        let rc = remDeck[Math.floor(rng() * remDeck.length)];
        while (rc === hc0 || rc === hc1 || rc === vc0 || rc === vc1 || rc === tc) {
          rc = remDeck[Math.floor(rng() * remDeck.length)];
        }
        hBuf[5] = tc;
        hBuf[6] = rc;
        vBuf[5] = tc;
        vBuf[6] = rc;
        const hs = evaluateIntCardsFast(hBuf, 7);
        const vs = evaluateIntCardsFast(vBuf, 7);
        if (hs > vs) wins += 1;
        else if (hs === vs) wins += 0.5;
      }
      valid++;
    }

    if (valid > 0) {
      heroRangeEquity = wins / valid;
    }
  }

  const villainRangeEquity = 1 - heroRangeEquity;
  const equityAdvantage: "Hero" | "Villain" | "Equal" =
    heroRangeEquity >= 0.53 ? "Hero" : heroRangeEquity <= 0.47 ? "Villain" : "Equal";

  const nutDiff = hStats.nutShare - vStats.nutShare;
  const nutAdvantage: "Hero" | "Villain" | "Equal" =
    nutDiff >= 0.025 ? "Hero" : nutDiff <= -0.025 ? "Villain" : "Equal";

  return {
    heroRangeEquity: Number(heroRangeEquity.toFixed(4)),
    villainRangeEquity: Number(villainRangeEquity.toFixed(4)),
    equityAdvantage,
    nutAdvantage,
    heroNutShare: Number(hStats.nutShare.toFixed(4)),
    villainNutShare: Number(vStats.nutShare.toFixed(4)),
    rangeHandCategories: hStats.categories,
    villainRangeCategories: vStats.categories,
  };
}

function extractRangeProfile(
  range: Float32Array,
  boardIds: number[],
  maxBoardRank: number,
  secondBoardRank: number,
  boardSuitCounts: number[]
): {
  indices: number[];
  weights: number[];
  totalWeight: number;
  nutShare: number;
  categories: RangeHandCategories;
} {
  const indices: number[] = [];
  const weights: number[] = [];
  let totalWeight = 0;
  let nutWeight = 0;

  let overpairW = 0;
  let topPairW = 0;
  let midPairW = 0;
  let drawW = 0;
  let airW = 0;

  let maxWeight = 0;
  for (let idx = 0; idx < range.length; idx++) {
    const w = range[idx];
    if (w > maxWeight && Number.isFinite(w)) {
      maxWeight = w;
    }
  }
  const minThreshold = maxWeight > 0 ? maxWeight * 1e-6 : 0;

  const buf = new Int32Array(2 + boardIds.length);
  for (let i = 0; i < boardIds.length; i++) buf[2 + i] = boardIds[i];

  for (let idx = 0; idx < range.length; idx++) {
    const w = range[idx];
    if (!Number.isFinite(w) || w <= minThreshold) continue;

    const c0 = COMBO_CARD1[idx];
    const c1 = COMBO_CARD2[idx];
    buf[0] = c0;
    buf[1] = c1;

    const score = evaluateIntCardsFast(buf, buf.length);
    const rankType = score >> 20;

    indices.push(idx);
    weights.push(w);
    totalWeight += w;

    // Nutted share: two-pair+ (weighted 0.65) and sets/straights/flushes/full houses+ (weighted 1.0)
    if (rankType >= 3) {
      nutWeight += w;
    } else if (rankType === 2) {
      nutWeight += w * 0.65;
    }

    // Category buckets for Range UI
    const r0 = (c0 % 13) + 2;
    const r1 = (c1 % 13) + 2;
    const s0 = (c0 / 13) | 0;
    const s1 = (c1 / 13) | 0;

    if (rankType >= 2) {
      overpairW += w;
    } else if (rankType === 1) {
      const pairRank = (score >> 16) & 0xf;
      if (r0 === r1 && pairRank > maxBoardRank) {
        overpairW += w;
      } else if (pairRank >= maxBoardRank) {
        topPairW += w;
      } else if (pairRank >= secondBoardRank) {
        midPairW += w;
      } else {
        midPairW += w * 0.5;
        airW += w * 0.5;
      }
    } else {
      // Check flush draw quickly
      const hasFd =
        boardIds.length < 5 &&
        ((s0 === s1 && boardSuitCounts[s0] === 2) ||
          boardSuitCounts[s0] === 3 ||
          boardSuitCounts[s1] === 3);
      if (hasFd) drawW += w;
      else airW += w;
    }
  }

  if (totalWeight <= 1e-9) {
    return {
      indices,
      weights,
      totalWeight: 0,
      nutShare: 0,
      categories: { overpairs: 0, topPairs: 0, midPairs: 0, draws: 0, air: 100 },
    };
  }

  const ov = Math.round((overpairW / totalWeight) * 100);
  const tp = Math.round((topPairW / totalWeight) * 100);
  const mp = Math.round((midPairW / totalWeight) * 100);
  const dr = Math.round((drawW / totalWeight) * 100);
  const air = Math.max(0, 100 - ov - tp - mp - dr);

  return {
    indices,
    weights,
    totalWeight,
    nutShare: nutWeight / totalWeight,
    categories: { overpairs: ov, topPairs: tp, midPairs: mp, draws: dr, air },
  };
}

function buildCdf(weights: number[], totalWeight: number): Float64Array {
  const cdf = new Float64Array(weights.length);
  let acc = 0;
  for (let i = 0; i < weights.length; i++) {
    acc += weights[i] / totalWeight;
    cdf[i] = acc;
  }
  if (cdf.length > 0) {
    cdf[cdf.length - 1] = 1.0;
  }
  return cdf;
}

function sampleFromCdf(cdf: Float64Array, u: number): number {
  let lo = 0;
  let hi = cdf.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cdf[mid] < u) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
