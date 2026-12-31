export type Suit = "H" | "D" | "C" | "S"; // Hearts, Diamonds, Clubs, Spades
export type Rank = "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "T" | "J" | "Q" | "K" | "A";

export interface Card {
  suit: Suit;
  rank: Rank;
  value: number; // 2..14
}

export type HandStage = "PREFLOP" | "FLOP" | "TURN" | "RIVER" | "SHOWDOWN" | "ENDED";

export interface PlayerState {
  id: "User" | "Computer";
  name: string;
  hand: Card[];
  stack: number;         // Total chips before current round commitments
  currentBet: number;    // Committed to pot in the current betting round
  folded: boolean;
  allIn: boolean;
  acted: boolean;        // In current betting round
}

export interface GameLog {
  id: string;
  timestamp: string;
  player?: "User" | "Computer" | "System" | "Coach";
  text: string;
  type: "info" | "action" | "system" | "coach-positive" | "coach-warning";
}

export interface HandHistoryItem {
  stage: HandStage;
  player: "User" | "Computer";
  action: string;
  amount: number;
}

export interface GTOAdvice {
  recommendedAction: string;
  actionBreakdown: {
    fold: number;
    call: number;
    raise: number;
  };
  evs: {
    fold: number;
    call: number;
    raise: number;
  };
  coachComments: string;
  handStrengthEvaluation: string;
  rangeConcept: string;
  isFallback?: boolean;
  message?: string;
  
  // Range-level statistics (Your Entire Strategy)
  rangeOverallStrategy?: {
    checkFold: number;
    checkCall: number;
    betRaise: number;
  };
  rangeRawEquity?: number; // e.g., 52.4
  rangeEQR?: number; // e.g., 105
  rangeHandCategories?: {
    overpairs: number;
    topPairs: number;
    midPairs: number;
    draws: number;
    air: number;
  };

  // Macro State Stats
  macroStats?: {
    spr: number;
    equityAdvantage: "Hero" | "Villain" | "Equal";
    nutAdvantage: "Hero" | "Villain" | "Equal";
    heroRangeEquity: number;
    villainRangeEquity: number;
  };
}

export interface WinEvaluation {
  winner: "User" | "Computer" | "Split";
  userHandName: string;
  computerHandName: string;
  explanation: string;
}

// ============================================================================
// Unified Engine & GTO Strategy Shared Types (M1+)
// ============================================================================

export type GameMode = "6max" | "1v1";

export type Position6Max = "UTG" | "HJ" | "CO" | "BTN" | "SB" | "BB";
export type PositionHU = "BTN_SB" | "BB";
export type Position = Position6Max | PositionHU;

export type ActionType =
  | "FOLD"
  | "CHECK"
  | "CALL"
  | "LIMP"
  | "BET"
  | "RAISE"
  | "ALL_IN";

export type StackDepthBB = 20 | 40 | 100;

export interface ActionRecord {
  street: HandStage;
  playerId: string;
  position: Position;
  action: ActionType;
  amount: number;
  totalBet: number;
  potAfter: number;
}

export type GTOGradeTier = "OPTIMAL" | "INACCURACY" | "MISTAKE" | "BLUNDER";

export type BotProfile =
  | "GTO"
  | "TIGHT_PASSIVE"
  | "LOOSE_AGGRESSIVE"
  | "NIT"
  | "CALLING_STATION";

export type CanonicalHand = string; // 169 keys: "AA", "AKs", "AKo", ..., "32o"

export interface PreflopFrequencies {
  fold: number;
  limp?: number;
  call?: number;
  check?: number;
  raise: number;
  allIn?: number;
}

export interface PreflopStrategyNode {
  spotId: string;
  hand: CanonicalHand;
  freqs: PreflopFrequencies; // sum === 1.0 ± 1e-6
  sizingBB: number;
  evByActionBB: Partial<Record<keyof PreflopFrequencies, number>>;
  sourceTag: string;
}

export interface GTODecisionResult {
  street: HandStage;
  spotId: string;
  recommendedAction: ActionType;
  recommendedSizingBB: number;
  freqs: Partial<Record<ActionType, number>>;
  evByActionBB: Partial<Record<ActionType, number>>;
  potOdds?: number;
  mdf?: number;
  spr: number;
  handEquity?: number;
  heroRangeEquity?: number;
  villainRangeEquity?: number;
  equityAdvantage?: "Hero" | "Villain" | "Equal";
  nutAdvantage?: "Hero" | "Villain" | "Equal";
  heroNutShare?: number;
  villainNutShare?: number;
  villainRangeCategories?: {
    overpairs: number;
    topPairs: number;
    midPairs: number;
    draws: number;
    air: number;
  };
  boardTexture?: string;
  explanation: string;
  sourceTag: string;
  advice?: GTOAdvice;
}

export interface BotActionDecision {
  action: ActionType;
  amount: number; // Chips to add or target totalBet (engine uses target totalBet for BET/RAISE)
  totalBet?: number;
  sampledRoll: number; // [0, 1)
  distribution: Partial<Record<ActionType, number>>;
  reasoning?: string;
}

export interface HeroActionGrade {
  tier: GTOGradeTier;
  evLossBB: number;
  evLossPctPot: number;
  freqDiffPct: number;
  actionFrequency: number;
  optimalAction: ActionType;
  optimalSizingBB?: number;
  explanation: string;
}

