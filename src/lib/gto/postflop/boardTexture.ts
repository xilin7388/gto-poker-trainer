import type { Card, Position } from "../../../types";
import { cardToInt } from "../../pokerEvaluator";

export type HighCardTier = "A_HIGH" | "K_HIGH" | "Q_J_HIGH" | "T_9_HIGH" | "LOW";
export type SuitTexture = "RAINBOW" | "TWO_TONE" | "MONOTONE";
export type PairingTexture = "UNPAIRED" | "PAIRED" | "TRIPS";
export type ConnectivityTexture = "DRY" | "SEMI_CONNECTED" | "WET";

export interface BoardTextureProfile {
  highCardTier: HighCardTier;
  suitTexture: SuitTexture;
  pairing: PairingTexture;
  connectivity: ConnectivityTexture;
  highCardValue: number;
  maxSuitCount: number;
  isFlushPossible: boolean;
  isStraightPossible: boolean;
  textureTag: string;
}

export interface CbetBaselineParams {
  texture: BoardTextureProfile;
  isIP: boolean;
  isPFR: boolean;
  rangeAdv: "Hero" | "Villain" | "Equal";
  nutAdv: "Hero" | "Villain" | "Equal";
  activePlayers: number;
  /** True when villain is a condensed cold-calling IP range (e.g. UTG vs BTN). */
  isCondensedVillain?: boolean;
  /** Optional matchup hint (e.g. "UTG_vs_BTN", "BTN_vs_BB"). */
  matchup?: string;
  heroPos?: Position;
  villainPos?: Position;
}

export interface CbetBaselineResult {
  cbetFreq: number;
  checkFreq: number;
  preferredSizingsPctPot: number[];
  allowRangeBet: boolean;
  textureTag: string;
}

/**
 * Classifies a 3-to-5 card community board into orthogonal solver texture features:
 * High-card tier, Suit texture (Rainbow / Two-Tone / Monotone), Pairing, and Connectivity.
 */
export function classifyBoardTexture(board: Card[]): BoardTextureProfile {
  if (!Array.isArray(board) || board.length < 3 || board.length > 5) {
    throw new Error(`classifyBoardTexture requires 3 to 5 board cards, received ${board?.length ?? 0}.`);
  }

  // Validate distinct cards
  const seen = new Set<number>();
  for (const c of board) {
    const id = cardToInt(c);
    if (seen.has(id)) {
      throw new Error(`Duplicate board card detected: ${c.rank}${c.suit}`);
    }
    seen.add(id);
  }

  const values = board.map((c) => c.value).sort((a, b) => b - a);
  const highCardValue = values[0];

  // 1. High-card tier
  let highCardTier: HighCardTier;
  if (highCardValue === 14) highCardTier = "A_HIGH";
  else if (highCardValue === 13) highCardTier = "K_HIGH";
  else if (highCardValue >= 11) highCardTier = "Q_J_HIGH";
  else if (highCardValue >= 9) highCardTier = "T_9_HIGH";
  else highCardTier = "LOW";

  // 2. Suit texture (prioritize Monotone on flop 3-of-a-suit or 4+ on turn/river)
  const suitCounts: Record<string, number> = { H: 0, D: 0, C: 0, S: 0 };
  for (const c of board) {
    suitCounts[c.suit] = (suitCounts[c.suit] || 0) + 1;
  }
  const maxSuitCount = Math.max(suitCounts.H, suitCounts.D, suitCounts.C, suitCounts.S);

  // Check flop suit count as well if 4-5 cards (3 same suit on flop is monotone flop texture)
  let suitTexture: SuitTexture;
  if (board.length === 3) {
    if (maxSuitCount === 3) suitTexture = "MONOTONE";
    else if (maxSuitCount === 2) suitTexture = "TWO_TONE";
    else suitTexture = "RAINBOW";
  } else {
    if (maxSuitCount >= 4) suitTexture = "MONOTONE";
    else if (maxSuitCount >= 3) {
      // If flop itself was monotone, treat as monotone; else two-tone/flush-completing
      const flopSuitSame = board[0].suit === board[1].suit && board[1].suit === board[2].suit;
      suitTexture = flopSuitSame ? "MONOTONE" : "TWO_TONE";
    } else if (maxSuitCount === 2) {
      suitTexture = "TWO_TONE";
    } else {
      suitTexture = "RAINBOW";
    }
  }

  // 3. Pairing
  const rankCounts = new Map<number, number>();
  for (const v of values) {
    rankCounts.set(v, (rankCounts.get(v) || 0) + 1);
  }
  const maxRankCount = Math.max(...rankCounts.values());
  let pairing: PairingTexture;
  if (maxRankCount >= 3) pairing = "TRIPS";
  else if (maxRankCount === 2) pairing = "PAIRED";
  else pairing = "UNPAIRED";

  // 4. Connectivity (consider Ace as both 14 and 1 for wheel connectivity)
  const uniqueAsc = Array.from(new Set(values)).sort((a, b) => a - b);
  const extended = uniqueAsc.includes(14) ? [1, ...uniqueAsc] : uniqueAsc;

  let closePairs = 0;
  let tightThreeSpan = false;
  for (let i = 0; i < extended.length - 1; i++) {
    const gap = extended[i + 1] - extended[i];
    if (gap <= 2) {
      closePairs++;
    }
  }
  for (let i = 0; i <= extended.length - 3; i++) {
    if (extended[i + 2] - extended[i] <= 4) {
      tightThreeSpan = true;
      break;
    }
  }

  let connectivity: ConnectivityTexture;
  if (pairing === "TRIPS") {
    connectivity = "DRY";
  } else if (tightThreeSpan && (closePairs >= 2 || suitTexture !== "RAINBOW")) {
    connectivity = "WET";
  } else if (tightThreeSpan || closePairs >= 2) {
    connectivity = "SEMI_CONNECTED";
  } else if (closePairs === 1 && highCardValue <= 11) {
    connectivity = "SEMI_CONNECTED";
  } else {
    connectivity = "DRY";
  }

  const tierLabel: Record<HighCardTier, string> = {
    A_HIGH: "A-High",
    K_HIGH: "K-High",
    Q_J_HIGH: "Q/J-High",
    T_9_HIGH: "T/9-High",
    LOW: "Low",
  };
  const suitLabel: Record<SuitTexture, string> = {
    RAINBOW: "Rainbow",
    TWO_TONE: "Two-Tone",
    MONOTONE: "Monotone",
  };
  const pairLabel: Record<PairingTexture, string> = {
    UNPAIRED: "",
    PAIRED: " Paired",
    TRIPS: " Trips",
  };
  const connLabel: Record<ConnectivityTexture, string> = {
    DRY: "Dry",
    SEMI_CONNECTED: "Semi-Connected",
    WET: "Wet",
  };

  const textureTag = `${tierLabel[highCardTier]}${pairLabel[pairing]} ${connLabel[connectivity]} ${suitLabel[suitTexture]}`;

  return {
    highCardTier,
    suitTexture,
    pairing,
    connectivity,
    highCardValue,
    maxSuitCount,
    isFlushPossible: maxSuitCount >= 3,
    isStraightPossible: tightThreeSpan,
    textureTag,
  };
}

/**
 * Maps board texture, position, range/nut advantage, and player count to
 * solver-calibrated flop c-bet frequencies and preferred sizings (as pot fractions).
 *
 * Enforces Survey 3 § 4.3 invariants:
 * - Monotone override: cbetFreq <= 0.45 even on A/K-high boards (e.g. Ks8s3s)
 * - A/K-high dry rainbow IP (As7d2c): high-freq small bet (25-33% pot, cbetFreq >= 0.70)
 * - Low connected two-tone (7s6s5d): high check-back (cbetFreq <= 0.45)
 * - OOP vs condensed IP (e.g. UTG vs BTN cold-call): checkFreq >= 0.60
 * - Multiway (activePlayers >= 3): disables range betting, caps sizing <= 50% pot, scales down freq
 */
export function getSolverCbetBaseline(params: CbetBaselineParams): CbetBaselineResult {
  const {
    texture,
    isIP,
    isPFR,
    rangeAdv,
    nutAdv,
    activePlayers,
    isCondensedVillain,
    matchup,
    heroPos,
    villainPos,
  } = params;

  const condensedOOP =
    !isIP &&
    (Boolean(isCondensedVillain) ||
      matchup === "UTG_vs_BTN" ||
      matchup === "HJ_vs_BTN" ||
      (heroPos === "UTG" && villainPos === "BTN") ||
      (heroPos === "HJ" && villainPos === "BTN"));

  let cbetFreq = 0.50;
  let preferredSizingsPctPot: number[] = [0.33, 0.66];
  let allowRangeBet = false;

  if (!isPFR) {
    // Non-PFR leading (donk betting) is low-frequency in GTO, except low connected OOP boards
    if (!isIP && texture.highCardTier === "LOW" && texture.connectivity === "WET") {
      cbetFreq = 0.28;
      preferredSizingsPctPot = [0.33];
    } else {
      cbetFreq = 0.12;
      preferredSizingsPctPot = [0.33];
    }
  } else if (texture.suitTexture === "MONOTONE") {
    // Monotone override: caller's suited combos hold direct flushes/draws
    cbetFreq = isIP ? 0.34 : 0.24;
    preferredSizingsPctPot = [0.33, 0.25];
    allowRangeBet = false;
  } else if (condensedOOP) {
    // OOP PFR vs condensed IP cold-caller (GTO Wizard UTG vs BTN benchmark: ~67.5% check)
    cbetFreq = 0.32;
    preferredSizingsPctPot = [0.33, 0.50];
    allowRangeBet = false;
  } else if (texture.pairing === "PAIRED" || texture.pairing === "TRIPS") {
    // Paired dry boards favor high-frequency small sizing when IP
    cbetFreq = isIP ? 0.72 : 0.45;
    preferredSizingsPctPot = [0.33, 0.25];
    allowRangeBet = isIP;
  } else if (
    (texture.highCardTier === "A_HIGH" || texture.highCardTier === "K_HIGH") &&
    texture.connectivity === "DRY" &&
    texture.suitTexture === "RAINBOW"
  ) {
    // A/K-high dry rainbow IP (e.g. As7d2c): solver range-bet territory (75-82%)
    cbetFreq = isIP ? 0.79 : 0.48;
    preferredSizingsPctPot = [0.33, 0.25];
    allowRangeBet = isIP;
  } else if (
    (texture.highCardTier === "A_HIGH" || texture.highCardTier === "K_HIGH") &&
    texture.connectivity !== "WET"
  ) {
    // A/K-high two-tone or semi-connected
    cbetFreq = isIP ? 0.64 : 0.40;
    preferredSizingsPctPot = [0.33, 0.50];
    allowRangeBet = isIP && texture.connectivity === "DRY";
  } else if (texture.highCardTier === "LOW" && texture.connectivity === "WET") {
    // Low connected boards (e.g. 7s6s5d): BB/caller hits heavily -> high check-back
    cbetFreq = isIP ? 0.33 : 0.24;
    preferredSizingsPctPot = [0.66, 0.50];
    allowRangeBet = false;
  } else if (texture.highCardTier === "LOW") {
    // Low dry or semi-connected
    cbetFreq = isIP ? 0.46 : 0.32;
    preferredSizingsPctPot = [0.50, 0.33];
    allowRangeBet = false;
  } else if (texture.connectivity === "WET") {
    // Q/J/T dynamic wet boards -> polarized medium/large sizing
    cbetFreq = isIP ? 0.48 : 0.32;
    preferredSizingsPctPot = [0.66, 0.75];
    allowRangeBet = false;
  } else {
    // Q/J/T dry or semi-connected
    cbetFreq = isIP ? 0.60 : 0.38;
    preferredSizingsPctPot = [0.50, 0.33];
    allowRangeBet = false;
  }

  // Modulate gently by live Range Advantage and Nut Advantage
  if (rangeAdv === "Hero") cbetFreq += 0.06;
  else if (rangeAdv === "Villain") cbetFreq -= 0.08;

  if (nutAdv === "Hero") cbetFreq += 0.03;
  else if (nutAdv === "Villain") cbetFreq -= 0.05;

  // Enforce solver structural caps/floors
  if (texture.suitTexture === "MONOTONE") {
    cbetFreq = Math.min(cbetFreq, 0.42);
  }
  if (texture.highCardTier === "LOW" && texture.connectivity === "WET") {
    cbetFreq = Math.min(cbetFreq, 0.42);
  }
  if (condensedOOP) {
    cbetFreq = Math.min(cbetFreq, 0.38);
  }

  // Multiway pot tightening (activePlayers >= 3)
  if (activePlayers >= 3) {
    const mwScale = 1 / Math.sqrt(activePlayers - 1);
    cbetFreq *= mwScale;
    allowRangeBet = false;
    preferredSizingsPctPot = preferredSizingsPctPot.map((s) => Math.min(s, 0.5));
    if (preferredSizingsPctPot[0] > 0.33) {
      preferredSizingsPctPot = [0.33, 0.5];
    }
  }

  cbetFreq = Math.max(0.05, Math.min(0.90, Number(cbetFreq.toFixed(4))));
  const checkFreq = Number((1 - cbetFreq).toFixed(4));

  return {
    cbetFreq,
    checkFreq,
    preferredSizingsPctPot,
    allowRangeBet,
    textureTag: texture.textureTag,
  };
}
