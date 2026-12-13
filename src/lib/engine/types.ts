import {
  ActionRecord,
  ActionType,
  Card,
  GameMode,
  HandStage,
  Position,
} from "../../types";

export interface EngineConfig {
  mode: GameMode;
  smallBlind: number;       // default 1
  bigBlind: number;         // default 2
  startingStack: number;    // default 200 (100BB at $1/$2)
  seed?: number;            // deterministic deck shuffle when provided
  playerNames?: string[];   // optional custom player names
  heroPlayerId?: string;    // default "hero"
}

export interface SeatPlayer {
  id: string;
  name: string;
  seatIndex: number;
  position: Position;
  isHero: boolean;
  holeCards: Card[];
  stack: number;
  currentBet: number;
  totalCommitted: number;
  folded: boolean;
  allIn: boolean;
  actedThisStreet: boolean;
  raiseReopenBlocked: boolean;
  shownCards: boolean;
}

export interface PotContribution {
  playerId: string;
  amount: number;
  folded: boolean;
}

export interface SidePot {
  amount: number;
  eligiblePlayerIds: string[];
  isUncalled?: boolean;
}

export interface UncalledReturn {
  playerId: string;
  amount: number;
}

export interface ShowdownPayout {
  playerId: string;
  amount: number;
  potIndex: number;
  handName?: string;
  handScore?: number;
}

export interface PlayerActionInput {
  playerId: string;
  action: ActionType;
  /**
   * For BET / RAISE: target total street bet (e.g., raise to 6).
   * Optional for FOLD / CHECK / CALL / LIMP / ALL_IN.
   */
  amount?: number;
}

export interface LegalActionSpec {
  playerId: string;
  canFold: boolean;
  canCheck: boolean;
  canCall: boolean;
  callAmount: number;
  canLimp: boolean;
  canBet: boolean;
  canRaise: boolean;
  minBetTo: number;
  minRaiseTo: number;
  maxBetTo: number;
  canAllIn: boolean;
  allInTo: number;
  legalActions: ActionType[];
}

export interface TableState {
  config: Required<Pick<EngineConfig, "mode" | "smallBlind" | "bigBlind" | "startingStack" | "heroPlayerId">> & {
    seed?: number;
    playerNames: string[];
  };
  handNumber: number;
  buttonSeatIndex: number;
  stage: HandStage;
  deck: Card[];
  board: Card[];
  players: SeatPlayer[];
  pot: number;
  currentBet: number;
  lastRaiseIncrement: number;
  lastFullRaiseTo?: number;
  activePlayerIndex: number; // -1 when hand is over
  actionHistory: ActionRecord[];
  sidePots: SidePot[];
  uncalledReturns: UncalledReturn[];
  payouts: ShowdownPayout[];
  winnerIds: string[];
  handOver: boolean;
  rngState: number;
}

export interface PublicPlayerView {
  id: string;
  name: string;
  seatIndex: number;
  position: Position;
  isHero: boolean;
  holeCards: Card[] | null; // null unless viewer's own cards or shown at showdown
  stack: number;
  currentBet: number;
  totalCommitted: number;
  folded: boolean;
  allIn: boolean;
  actedThisStreet: boolean;
  shownCards: boolean;
}

export interface PublicGameView {
  mode: GameMode;
  handNumber: number;
  smallBlind: number;
  bigBlind: number;
  startingStack: number;
  buttonSeatIndex: number;
  stage: HandStage;
  board: Card[];
  pot: number;
  currentBet: number;
  lastRaiseIncrement: number;
  activePlayerIndex: number;
  activePlayerId: string | null;
  viewerPlayerId: string;
  viewerHoleCards: Card[] | null;
  viewerPosition: Position | null;
  toCall: number;
  effectiveStack: number;
  players: PublicPlayerView[];
  actionHistory: ActionRecord[];
  sidePots: SidePot[];
  uncalledReturns: UncalledReturn[];
  payouts: ShowdownPayout[];
  winnerIds: string[];
  handOver: boolean;
  legalActions: LegalActionSpec | null;
}
