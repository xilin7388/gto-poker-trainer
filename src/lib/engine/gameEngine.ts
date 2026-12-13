import { ActionRecord, ActionType, Card, HandStage, Position, Position6Max, PositionHU } from "../../types";
import { createDeck, evaluate7Cards, evaluateHandFast } from "../pokerEvaluator";
import { calculateSidePots, distributeSidePots, extractUncalledExcess } from "./potManager";
import {
  EngineConfig,
  LegalActionSpec,
  PlayerActionInput,
  PublicGameView,
  PublicPlayerView,
  SeatPlayer,
  TableState,
} from "./types";

const DEFAULT_NAMES_6MAX = [
  "You",
  "AlphaBot",
  "BetaBot",
  "GammaBot",
  "DeltaBot",
  "EpsilonBot",
];

const DEFAULT_NAMES_1V1 = ["You", "GTOBot"];

const POSITIONS_6MAX_FROM_BTN: readonly Position6Max[] = [
  "BTN",
  "SB",
  "BB",
  "UTG",
  "HJ",
  "CO",
];

const POSITIONS_HU_FROM_BTN: readonly PositionHU[] = ["BTN_SB", "BB"];

/**
 * Deterministic 32-bit PRNG step (Mulberry32).
 */
function nextRandom(seed: number): { value: number; nextState: number } {
  let t = (seed + 0x6d2b79f5) | 0;
  const nextState = t;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return { value, nextState };
}

function shuffleDeckSeeded(deck: Card[], initialRngState: number): {
  shuffled: Card[];
  nextRngState: number;
} {
  const arr = [...deck];
  let rngState = initialRngState | 0;
  for (let i = arr.length - 1; i > 0; i--) {
    const { value, nextState } = nextRandom(rngState);
    rngState = nextState;
    const j = Math.floor(value * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return { shuffled: arr, nextRngState: rngState };
}

function assignPositions(
  mode: "6max" | "1v1",
  numSeats: number,
  buttonSeatIndex: number
): Position[] {
  const positions: Position[] = new Array(numSeats);
  if (mode === "1v1") {
    for (let offset = 0; offset < 2; offset++) {
      const seat = (buttonSeatIndex + offset) % 2;
      positions[seat] = POSITIONS_HU_FROM_BTN[offset];
    }
  } else {
    for (let offset = 0; offset < 6; offset++) {
      const seat = (buttonSeatIndex + offset) % 6;
      positions[seat] = POSITIONS_6MAX_FROM_BTN[offset];
    }
  }
  return positions;
}

function findNextActorIndex(
  players: SeatPlayer[],
  startExclusive: number,
  currentBet: number
): number {
  const n = players.length;
  for (let step = 1; step <= n; step++) {
    const idx = (startExclusive + step) % n;
    const p = players[idx];
    if (!p.folded && !p.allIn && (!p.actedThisStreet || p.currentBet < currentBet)) {
      return idx;
    }
  }
  return -1;
}

function findFirstActorFromSeat(
  players: SeatPlayer[],
  startInclusive: number
): number {
  const n = players.length;
  for (let step = 0; step < n; step++) {
    const idx = (startInclusive + step) % n;
    const p = players[idx];
    if (!p.folded && !p.allIn) {
      return idx;
    }
  }
  return -1;
}

/**
 * Creates a fresh immutable table state configured for 6-max or 1v1 Heads-Up.
 * Defaults: $1/$2 blinds, $200 starting stack (100BB).
 */
export function createTableState(config: EngineConfig): TableState {
  const mode = config.mode;
  const rawSmallBlind = config.smallBlind ?? 1;
  const rawBigBlind = config.bigBlind ?? 2;
  const rawStartingStack = config.startingStack ?? 200;

  if (
    !Number.isFinite(rawSmallBlind) ||
    !Number.isFinite(rawBigBlind) ||
    !Number.isFinite(rawStartingStack)
  ) {
    throw new RangeError(
      `Invalid EngineConfig: smallBlind=${rawSmallBlind}, bigBlind=${rawBigBlind}, startingStack=${rawStartingStack}`
    );
  }

  const smallBlind = Math.round(rawSmallBlind);
  const bigBlind = Math.round(rawBigBlind);
  const startingStack = Math.round(rawStartingStack);

  if (smallBlind <= 0 || bigBlind < smallBlind || startingStack <= 0) {
    throw new RangeError(
      `Invalid EngineConfig: smallBlind=${smallBlind}, bigBlind=${bigBlind}, startingStack=${startingStack}`
    );
  }

  const numSeats = mode === "1v1" ? 2 : 6;
  const defaultNames = mode === "1v1" ? DEFAULT_NAMES_1V1 : DEFAULT_NAMES_6MAX;
  const playerNames =
    config.playerNames && config.playerNames.length === numSeats
      ? [...config.playerNames]
      : [...defaultNames];
  const heroPlayerId = config.heroPlayerId ?? "hero";
  const buttonSeatIndex = 0;
  const positions = assignPositions(mode, numSeats, buttonSeatIndex);

  const players: SeatPlayer[] = Array.from({ length: numSeats }, (_, seatIndex) => ({
    id: seatIndex === 0 ? heroPlayerId : `bot_${seatIndex}`,
    name: playerNames[seatIndex],
    seatIndex,
    position: positions[seatIndex],
    isHero: seatIndex === 0,
    holeCards: [],
    stack: startingStack,
    currentBet: 0,
    totalCommitted: 0,
    folded: false,
    allIn: false,
    actedThisStreet: false,
    raiseReopenBlocked: false,
    shownCards: false,
  }));

  const initialRngState =
    config.seed !== undefined
      ? config.seed | 0
      : Math.floor(Math.random() * 0x7fffffff) | 0;

  return {
    config: {
      mode,
      smallBlind,
      bigBlind,
      startingStack,
      heroPlayerId,
      seed: config.seed,
      playerNames,
    },
    handNumber: 0,
    buttonSeatIndex,
    stage: "ENDED",
    deck: [],
    board: [],
    players,
    pot: 0,
    currentBet: 0,
    lastRaiseIncrement: bigBlind,
    lastFullRaiseTo: 0,
    activePlayerIndex: -1,
    actionHistory: [],
    sidePots: [],
    uncalledReturns: [],
    payouts: [],
    winnerIds: [],
    handOver: true,
    rngState: initialRngState,
  };
}

function resolveShowdown(state: TableState): TableState {
  const players = state.players.map(p => ({ ...p, holeCards: [...p.holeCards] }));
  let deck = [...state.deck];
  const board = [...state.board];

  // Deal any remaining community cards for all-in runouts
  while (board.length < 5 && deck.length > 0) {
    board.push(deck.shift()!);
  }

  // Extract uncalled excess bet before computing contested side pots
  const rawContributions = players.map(p => ({
    playerId: p.id,
    amount: p.totalCommitted,
    folded: p.folded,
  }));
  const { adjustedContributions, uncalledReturns } = extractUncalledExcess(rawContributions);

  let contestedPot = state.pot;
  for (const ret of uncalledReturns) {
    const p = players.find(pl => pl.id === ret.playerId);
    if (p) {
      p.stack += ret.amount;
      p.totalCommitted -= ret.amount;
      contestedPot -= ret.amount;
    }
  }

  const sidePots = calculateSidePots(adjustedContributions);

  // Evaluate all non-folded players' 7-card hands
  const handScores = new Map<string, number>();
  const handNames = new Map<string, string>();
  for (const p of players) {
    if (!p.folded) {
      p.shownCards = true;
      const score = evaluateHandFast([...p.holeCards, ...board]);
      const evalDetail = evaluate7Cards(p.holeCards, board);
      handScores.set(p.id, score);
      handNames.set(p.id, evalDetail.rankName);
    }
  }

  // Deterministic odd-chip order: closest left of button going clockwise
  const numSeats = players.length;
  const seatOrderFromLeftOfButton: string[] = [];
  for (let offset = 1; offset <= numSeats; offset++) {
    seatOrderFromLeftOfButton.push(players[(state.buttonSeatIndex + offset) % numSeats].id);
  }

  const payouts = distributeSidePots(
    sidePots,
    handScores,
    seatOrderFromLeftOfButton,
    handNames
  );

  const winnerSet = new Set<string>();
  for (const payout of payouts) {
    const p = players.find(pl => pl.id === payout.playerId);
    if (p) {
      p.stack += payout.amount;
      winnerSet.add(p.id);
    }
  }

  return {
    ...state,
    stage: "ENDED",
    deck,
    board,
    players,
    pot: contestedPot,
    currentBet: 0,
    activePlayerIndex: -1,
    sidePots,
    uncalledReturns,
    payouts,
    winnerIds: Array.from(winnerSet),
    handOver: true,
  };
}

/**
 * Starts a new hand: rotates button (after hand 1), tops up busted (0-chip) stacks,
 * shuffles deck deterministically, deals 2 hole cards per seat, and posts blinds.
 */
export function startNewHand(state: TableState, seed?: number): TableState {
  const { mode, smallBlind, bigBlind, startingStack } = state.config;
  const numSeats = state.players.length;
  const nextHandNumber = state.handNumber + 1;
  const nextButtonSeatIndex =
    nextHandNumber === 1 ? state.buttonSeatIndex : (state.buttonSeatIndex + 1) % numSeats;
  const positions = assignPositions(mode, numSeats, nextButtonSeatIndex);

  const rngSeed = seed !== undefined ? seed | 0 : state.rngState;
  const { shuffled: deck, nextRngState } = shuffleDeckSeeded(createDeck(), rngSeed);

  const players: SeatPlayer[] = state.players.map((p, idx) => ({
    ...p,
    position: positions[idx],
    stack: p.stack <= 0 ? startingStack : p.stack,
    holeCards: [deck.shift()!, deck.shift()!],
    currentBet: 0,
    totalCommitted: 0,
    folded: false,
    allIn: false,
    actedThisStreet: false,
    raiseReopenBlocked: false,
    shownCards: false,
  }));

  // Post blinds
  const sbIndex = mode === "1v1" ? nextButtonSeatIndex : (nextButtonSeatIndex + 1) % numSeats;
  const bbIndex = mode === "1v1" ? (nextButtonSeatIndex + 1) % 2 : (nextButtonSeatIndex + 2) % numSeats;

  const sbPlayer = players[sbIndex];
  const sbPosted = Math.min(sbPlayer.stack, smallBlind);
  sbPlayer.stack -= sbPosted;
  sbPlayer.currentBet = sbPosted;
  sbPlayer.totalCommitted = sbPosted;
  if (sbPlayer.stack === 0) sbPlayer.allIn = true;

  const bbPlayer = players[bbIndex];
  const bbPosted = Math.min(bbPlayer.stack, bigBlind);
  bbPlayer.stack -= bbPosted;
  bbPlayer.currentBet = bbPosted;
  bbPlayer.totalCommitted = bbPosted;
  if (bbPlayer.stack === 0) bbPlayer.allIn = true;

  const pot = sbPosted + bbPosted;
  const currentBet = Math.max(bigBlind, sbPosted, bbPosted);

  const firstToActStart =
    mode === "1v1" ? nextButtonSeatIndex : (nextButtonSeatIndex + 3) % numSeats;

  const baseState: TableState = {
    ...state,
    handNumber: nextHandNumber,
    buttonSeatIndex: nextButtonSeatIndex,
    stage: "PREFLOP",
    deck,
    board: [],
    players,
    pot,
    currentBet,
    lastRaiseIncrement: bigBlind,
    lastFullRaiseTo: currentBet,
    activePlayerIndex: -1,
    actionHistory: [],
    sidePots: [],
    uncalledReturns: [],
    payouts: [],
    winnerIds: [],
    handOver: false,
    rngState: nextRngState,
  };

  // Handle degenerate short-stack blind all-in edge cases
  const canActPlayers = players.filter(p => !p.folded && !p.allIn);
  if (canActPlayers.length === 0) {
    return resolveShowdown(baseState);
  }
  if (canActPlayers.length === 1) {
    const soleActor = canActPlayers[0];
    const maxOpponentBet = Math.max(
      ...players.filter(p => p.id !== soleActor.id).map(p => p.currentBet)
    );
    if (soleActor.currentBet >= maxOpponentBet) {
      return resolveShowdown(baseState);
    }
    return {
      ...baseState,
      currentBet: maxOpponentBet,
      activePlayerIndex: soleActor.seatIndex,
    };
  }

  const activePlayerIndex = findFirstActorFromSeat(players, firstToActStart);
  return {
    ...baseState,
    activePlayerIndex,
  };
}

/**
 * Returns the exact set of legal actions and valid bet/raise bounds for the active player.
 */
export function getLegalActions(state: TableState): LegalActionSpec {
  if (state.handOver || state.activePlayerIndex < 0) {
    return {
      playerId: "",
      canFold: false,
      canCheck: false,
      canCall: false,
      callAmount: 0,
      canLimp: false,
      canBet: false,
      canRaise: false,
      minBetTo: 0,
      minRaiseTo: 0,
      maxBetTo: 0,
      canAllIn: false,
      allInTo: 0,
      legalActions: [],
    };
  }

  const player = state.players[state.activePlayerIndex];
  const { bigBlind } = state.config;
  const toCall = Math.max(0, state.currentBet - player.currentBet);
  const callAmount = Math.min(player.stack, toCall);
  const maxBetTo = player.currentBet + player.stack;

  const canFold = toCall > 0;
  const canCheck = toCall === 0;
  const canCall = toCall > 0 && player.stack > 0;
  const canLimp =
    state.stage === "PREFLOP" &&
    state.currentBet === bigBlind &&
    toCall > 0 &&
    player.stack > toCall;

  const canBet = state.currentBet === 0 && player.stack > 0;
  const minBetTo = canBet ? Math.min(maxBetTo, bigBlind) : 0;

  const canRaise =
    state.currentBet > 0 &&
    player.stack > toCall &&
    !player.raiseReopenBlocked;
  const rawMinRaiseTo = state.currentBet + Math.max(bigBlind, state.lastRaiseIncrement);
  const minRaiseTo = canRaise ? Math.min(maxBetTo, rawMinRaiseTo) : 0;

  const canAllIn =
    player.stack > 0 &&
    (toCall === 0 || player.stack <= toCall || !player.raiseReopenBlocked);
  const allInTo = maxBetTo;

  const legalActions: ActionType[] = [];
  if (canFold) legalActions.push("FOLD");
  if (canCheck) legalActions.push("CHECK");
  if (canCall) legalActions.push("CALL");
  if (canLimp) legalActions.push("LIMP");
  if (canBet) legalActions.push("BET");
  if (canRaise) legalActions.push("RAISE");
  if (canAllIn) legalActions.push("ALL_IN");

  return {
    playerId: player.id,
    canFold,
    canCheck,
    canCall,
    callAmount,
    canLimp,
    canBet,
    canRaise,
    minBetTo,
    minRaiseTo,
    maxBetTo,
    canAllIn,
    allInTo,
    legalActions,
  };
}

function advanceStreetOrShowdown(state: TableState): TableState {
  const nonFolded = state.players.filter(p => !p.folded);
  const canActPlayers = nonFolded.filter(p => !p.allIn);

  // If <= 1 non-folded player has chips left to act, run out board to showdown (zero infinite loops!)
  if (canActPlayers.length <= 1 || state.stage === "RIVER") {
    return resolveShowdown(state);
  }

  const deck = [...state.deck];
  const board = [...state.board];
  let nextStage: HandStage;

  if (state.stage === "PREFLOP") {
    nextStage = "FLOP";
    board.push(deck.shift()!, deck.shift()!, deck.shift()!);
  } else if (state.stage === "FLOP") {
    nextStage = "TURN";
    board.push(deck.shift()!);
  } else {
    nextStage = "RIVER";
    board.push(deck.shift()!);
  }

  const players = state.players.map(p => ({
    ...p,
    holeCards: [...p.holeCards],
    currentBet: 0,
    actedThisStreet: false,
    raiseReopenBlocked: false,
  }));

  // Postflop action always starts left of the button (SB in 6-max, BB in 1v1 HU)
  const firstPostflopStart = (state.buttonSeatIndex + 1) % players.length;
  const activePlayerIndex = findFirstActorFromSeat(players, firstPostflopStart);

  return {
    ...state,
    stage: nextStage,
    deck,
    board,
    players,
    currentBet: 0,
    lastRaiseIncrement: state.config.bigBlind,
    lastFullRaiseTo: 0,
    activePlayerIndex,
  };
}

/**
 * Pure immutable state transition applying a validated player action.
 */
export function applyAction(state: TableState, input: PlayerActionInput): TableState {
  if (state.handOver || state.activePlayerIndex < 0) {
    throw new Error("Cannot apply action: hand is already over.");
  }

  const legal = getLegalActions(state);
  const activePlayer = state.players[state.activePlayerIndex];

  if (input.playerId !== activePlayer.id) {
    throw new Error(
      `Out-of-turn action: expected player '${activePlayer.id}', got '${input.playerId}'.`
    );
  }

  if (!legal.legalActions.includes(input.action)) {
    throw new Error(
      `Illegal action '${input.action}' for player '${input.playerId}'. Legal actions: [${legal.legalActions.join(", ")}].`
    );
  }

  const players = state.players.map(p => ({ ...p, holeCards: [...p.holeCards] }));
  const actor = players[state.activePlayerIndex];
  const { bigBlind } = state.config;

  let addedChips = 0;
  let newStreetBet = actor.currentBet;
  let currentBet = state.currentBet;
  let lastRaiseIncrement = state.lastRaiseIncrement;
  let lastFullRaiseTo = state.lastFullRaiseTo ?? state.currentBet;
  let pot = state.pot;

  switch (input.action) {
    case "FOLD": {
      actor.folded = true;
      actor.actedThisStreet = true;
      break;
    }

    case "CHECK": {
      actor.actedThisStreet = true;
      break;
    }

    case "CALL":
    case "LIMP": {
      addedChips = legal.callAmount;
      actor.stack -= addedChips;
      actor.currentBet += addedChips;
      actor.totalCommitted += addedChips;
      pot += addedChips;
      newStreetBet = actor.currentBet;
      if (actor.stack === 0) actor.allIn = true;
      actor.actedThisStreet = true;
      break;
    }

    case "BET": {
      if (input.amount === undefined || !Number.isFinite(input.amount) || !Number.isInteger(input.amount)) {
        throw new Error(`BET requires an integer amount. Received: ${input.amount}`);
      }
      if (input.amount < legal.minBetTo || input.amount > legal.maxBetTo) {
        throw new Error(
          `Illegal BET amount ${input.amount}. Must be between ${legal.minBetTo} and ${legal.maxBetTo}.`
        );
      }
      addedChips = input.amount - actor.currentBet;
      actor.stack -= addedChips;
      actor.currentBet = input.amount;
      actor.totalCommitted += addedChips;
      pot += addedChips;
      newStreetBet = actor.currentBet;
      if (actor.stack === 0) actor.allIn = true;
      actor.actedThisStreet = true;
      break;
    }

    case "RAISE": {
      if (input.amount === undefined || !Number.isFinite(input.amount) || !Number.isInteger(input.amount)) {
        throw new Error(`RAISE requires an integer target totalBet amount. Received: ${input.amount}`);
      }
      if (input.amount < legal.minRaiseTo || input.amount > legal.maxBetTo) {
        throw new Error(
          `Illegal RAISE to ${input.amount}. Must be between ${legal.minRaiseTo} and ${legal.maxBetTo}.`
        );
      }
      addedChips = input.amount - actor.currentBet;
      actor.stack -= addedChips;
      actor.currentBet = input.amount;
      actor.totalCommitted += addedChips;
      pot += addedChips;
      newStreetBet = actor.currentBet;
      if (actor.stack === 0) actor.allIn = true;
      actor.actedThisStreet = true;
      break;
    }

    case "ALL_IN": {
      addedChips = actor.stack;
      actor.stack = 0;
      actor.currentBet += addedChips;
      actor.totalCommitted += addedChips;
      pot += addedChips;
      newStreetBet = actor.currentBet;
      actor.allIn = true;
      actor.actedThisStreet = true;
      break;
    }
  }

  // Handle bet/raise state updates and reopening action
  if (newStreetBet > currentBet) {
    const previousCurrentBet = currentBet;
    const raiseDelta = newStreetBet - previousCurrentBet;
    const cumulativeDelta = newStreetBet - lastFullRaiseTo;
    const isFullRaise =
      previousCurrentBet === 0
        ? raiseDelta >= bigBlind
        : raiseDelta >= lastRaiseIncrement || cumulativeDelta >= lastRaiseIncrement;
    currentBet = newStreetBet;

    if (isFullRaise) {
      lastRaiseIncrement = Math.max(bigBlind, Math.max(raiseDelta, cumulativeDelta));
      lastFullRaiseTo = newStreetBet;
      for (let i = 0; i < players.length; i++) {
        if (i !== state.activePlayerIndex && !players[i].folded && !players[i].allIn) {
          players[i].actedThisStreet = false;
          players[i].raiseReopenBlocked = false;
        }
      }
    } else if (previousCurrentBet === 0) {
      // Short opening all-in bet (< bigBlind) on an unopened street:
      // Players who only checked (currentBet === 0) are NOT capped and retain full raise rights.
      for (let i = 0; i < players.length; i++) {
        if (i !== state.activePlayerIndex && !players[i].folded && !players[i].allIn) {
          players[i].actedThisStreet = false;
        }
      }
    } else {
      // Incomplete all-in raise over a prior bet: players who already acted can call/fold, but cannot re-raise
      for (let i = 0; i < players.length; i++) {
        if (i !== state.activePlayerIndex && !players[i].folded && !players[i].allIn) {
          if (players[i].actedThisStreet) {
            players[i].actedThisStreet = false;
            players[i].raiseReopenBlocked = true;
          }
        }
      }
    }
  }

  const record: ActionRecord = {
    street: state.stage,
    playerId: actor.id,
    position: actor.position,
    action: input.action,
    amount: addedChips,
    totalBet: newStreetBet,
    potAfter: pot,
  };

  const actionHistory = [...state.actionHistory, record];

  // Immediate win if everyone else folded
  const nonFolded = players.filter(p => !p.folded);
  if (nonFolded.length === 1) {
    const soleWinner = nonFolded[0];
    soleWinner.stack += pot;
    return {
      ...state,
      stage: "ENDED",
      players,
      pot,
      currentBet: 0,
      lastRaiseIncrement,
      lastFullRaiseTo: 0,
      activePlayerIndex: -1,
      actionHistory,
      sidePots: [{ amount: pot, eligiblePlayerIds: [soleWinner.id] }],
      uncalledReturns: [],
      payouts: [{ playerId: soleWinner.id, amount: pot, potIndex: 0 }],
      winnerIds: [soleWinner.id],
      handOver: true,
    };
  }

  // Check if current betting round is closed
  const canActPlayers = nonFolded.filter(p => !p.allIn);
  const roundClosed = canActPlayers.every(
    p => p.actedThisStreet && p.currentBet === currentBet
  );

  const updatedState: TableState = {
    ...state,
    players,
    pot,
    currentBet,
    lastRaiseIncrement,
    lastFullRaiseTo,
    actionHistory,
  };

  if (roundClosed) {
    return advanceStreetOrShowdown(updatedState);
  }

  const nextActorIndex = findNextActorIndex(players, state.activePlayerIndex, currentBet);
  if (nextActorIndex < 0) {
    return advanceStreetOrShowdown(updatedState);
  }

  return {
    ...updatedState,
    activePlayerIndex: nextActorIndex,
  };
}

/**
 * Projects TableState into a strict information-set PublicGameView for a given viewer.
 * NEVER exposes deck cards or unshown hole cards of any other player.
 */
export function getPublicGameView(
  state: TableState,
  viewerPlayerId: string
): PublicGameView {
  const players: PublicPlayerView[] = state.players.map(p => ({
    id: p.id,
    name: p.name,
    seatIndex: p.seatIndex,
    position: p.position,
    isHero: p.isHero,
    holeCards: p.id === viewerPlayerId || p.shownCards ? [...p.holeCards] : null,
    stack: p.stack,
    currentBet: p.currentBet,
    totalCommitted: p.totalCommitted,
    folded: p.folded,
    allIn: p.allIn,
    actedThisStreet: p.actedThisStreet,
    shownCards: p.shownCards,
  }));

  const viewer = state.players.find(p => p.id === viewerPlayerId) ?? null;
  const activePlayer =
    !state.handOver && state.activePlayerIndex >= 0
      ? state.players[state.activePlayerIndex]
      : null;

  const toCall = viewer ? Math.max(0, state.currentBet - viewer.currentBet) : 0;

  let effectiveStack = 0;
  if (viewer && !viewer.folded) {
    const activeVillainStacks = state.players
      .filter(p => p.id !== viewer.id && !p.folded)
      .map(p => p.stack + p.currentBet);
    const maxVillainTotal =
      activeVillainStacks.length > 0 ? Math.max(...activeVillainStacks) : 0;
    effectiveStack = Math.min(viewer.stack + viewer.currentBet, maxVillainTotal);
  }

  return {
    mode: state.config.mode,
    handNumber: state.handNumber,
    smallBlind: state.config.smallBlind,
    bigBlind: state.config.bigBlind,
    startingStack: state.config.startingStack,
    buttonSeatIndex: state.buttonSeatIndex,
    stage: state.stage,
    board: [...state.board],
    pot: state.pot,
    currentBet: state.currentBet,
    lastRaiseIncrement: state.lastRaiseIncrement,
    activePlayerIndex: state.activePlayerIndex,
    activePlayerId: activePlayer ? activePlayer.id : null,
    viewerPlayerId,
    viewerHoleCards: viewer ? [...viewer.holeCards] : null,
    viewerPosition: viewer ? viewer.position : null,
    toCall,
    effectiveStack,
    players,
    actionHistory: [...state.actionHistory],
    sidePots: state.sidePots.map(sp => ({
      ...sp,
      eligiblePlayerIds: [...sp.eligiblePlayerIds],
    })),
    uncalledReturns: state.uncalledReturns.map(r => ({ ...r })),
    payouts: state.payouts.map(p => ({ ...p })),
    winnerIds: [...state.winnerIds],
    handOver: state.handOver,
    legalActions: state.handOver ? null : getLegalActions(state),
  };
}
