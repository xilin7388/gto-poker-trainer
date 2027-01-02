import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  BarChart3,
  CheckCircle,
  ChevronLeft,
  ChevronRight,
  Crown,
  FastForward,
  Grid3X3,
  HelpCircle,
  History,
  Moon,
  Play,
  Plus,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Volume2,
  VolumeX,
  WifiOff,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import type {
  ActionType,
  BotProfile,
  Card,
  GameMode,
  GTODecisionResult,
  GTOGradeTier,
  HandStage,
  HeroActionGrade,
  StackDepthBB,
} from "./types";
import {
  applyAction,
  createTableState,
  getLegalActions,
  getPublicGameView,
  startNewHand,
  type PlayerActionInput,
  type PublicGameView,
  type PublicPlayerView,
  type TableState,
} from "./lib/engine";
import {
  buildPlainEnglishCoaching,
  evaluateGTOContext,
  gradeHeroAction,
  reconstructPlayerRange,
  sampleBotAction,
} from "./lib/gto/pipeline";
import { getHandStrengthScore, toCanonicalHand } from "./lib/gto/preflop";
import { calcBlockerScore, projectRangeToMatrix13x13 } from "./lib/gto/postflop";
import { evaluate7Cards } from "./lib/pokerEvaluator";
import {
  playCardFlipSound,
  playCheckSound,
  playGradeFeedbackSound,
  playOptimalSound,
  playRaiseSound,
  unlockAudioContext,
} from "./lib/soundEffects";
import {
  FLIGHT_PACK_TARGET_HANDS,
  consumeNextFlightSeed,
  loadFlightPack,
  loadOfflineSession,
  preloadFlightPack,
  refreshFlightPack,
  saveOfflineSession,
  type FlightPackState,
} from "./lib/offlineManager";
import MarkdownRenderer from "./components/MarkdownRenderer";
import {
  MacroStatsPanel,
  RangeMatrix13x13,
  type PostflopRangeContext,
} from "./components/gto/RangeMatrix13x13";
import {
  GTOAuditPanel,
  derivePreflopMatrixForView,
} from "./components/gto/GTOAuditPanel";
import pokerBg from "./assets/images/poker_bg_1780290735921.png";

// ============================================================================
// Constants & Visual Helpers
// ============================================================================

const APP_VERSION = "v2.5";
const HERO_ID = "hero";
const SMALL_BLIND = 1;
const BIG_BLIND = 2;

const SIX_MAX_NAMES = [
  "You",
  "AlphaBot",
  "BetaBot",
  "GammaBot",
  "DeltaBot",
  "OmegaBot",
];
const HU_NAMES = ["You", "GTO Bot"];

const BOT_PROFILE_OPTIONS: Array<{ value: BotProfile; label: string }> = [
  { value: "GTO", label: "STANDARD_GTO" },
  { value: "LOOSE_AGGRESSIVE", label: "LOOSE_AGGRESSIVE" },
  { value: "TIGHT_PASSIVE", label: "TIGHT_PASSIVE" },
  { value: "CALLING_STATION", label: "CALLING_STATION" },
  { value: "NIT", label: "NIT" },
];

const SUIT_SYMBOLS: Record<Card["suit"], string> = {
  S: "♠",
  H: "♥",
  D: "♦",
  C: "♣",
};

const SUIT_COLORS: Record<Card["suit"], string> = {
  S: "text-slate-900",
  C: "text-slate-900",
  H: "text-rose-600",
  D: "text-rose-600",
};

function displayRank(rank: Card["rank"]): string {
  return rank === "T" ? "10" : rank;
}

function formatCardEmoji(c: Card): string {
  const map: Record<Card["suit"], string> = {
    S: "♠️",
    H: "♥️",
    D: "♦️",
    C: "♣️",
  };
  return `${displayRank(c.rank)}${map[c.suit]}`;
}

function cloneTableState(state: TableState): TableState {
  if (typeof structuredClone === "function") {
    return structuredClone(state);
  }
  return JSON.parse(JSON.stringify(state)) as TableState;
}

// 3D Poker Chip Components (preserved tactile casino aesthetic)
const CHIP_STYLES: Record<
  "blue" | "red" | "green" | "black" | "purple",
  { bg: string }
> = {
  blue: { bg: "bg-blue-600" },
  red: { bg: "bg-rose-600" },
  green: { bg: "bg-emerald-600" },
  black: { bg: "bg-zinc-800" },
  purple: { bg: "bg-purple-600" },
};

const PokerChipSingle: React.FC<{
  color: "blue" | "red" | "green" | "black" | "purple";
  className?: string;
  style?: React.CSSProperties;
}> = ({ color, className = "", style }) => {
  const styles = CHIP_STYLES[color] || CHIP_STYLES.blue;
  return (
    <div
      style={style}
      className={`relative w-7 h-7 rounded-full ${styles.bg} border border-black/40 shadow-md ${className} select-none flex items-center justify-center`}
    >
      <div className="absolute inset-[1.5px] rounded-full border border-white/20" />
      <div className="absolute inset-x-0 h-0.5 my-auto bg-white/15 pointer-events-none" />
      <div className="absolute inset-y-0 w-0.5 mx-auto bg-white/15 pointer-events-none" />
      <div className="absolute inset-1 rounded-full border border-dashed border-white/35 flex items-center justify-center bg-black/10">
        <span className="text-[6px] font-black text-white/60 leading-none">★</span>
      </div>
      <div className="absolute inset-0 rounded-full bg-gradient-to-tr from-black/25 via-transparent to-white/15 pointer-events-none" />
    </div>
  );
};

// Playing Card Component
const PlayingCard: React.FC<{
  card?: Card | null;
  hidden?: boolean;
  size?: "xs" | "sm" | "md" | "lg";
  highlight?: boolean;
}> = ({ card, hidden = false, size = "md", highlight = false }) => {
  const dims =
    size === "xs"
      ? "w-7 h-10 text-[10px] rounded"
      : size === "sm"
      ? "w-9 h-12 text-xs rounded-md"
      : size === "lg"
      ? "w-14 h-20 text-base rounded-xl"
      : "w-12 h-17 text-sm rounded-lg";

  if (hidden || !card) {
    return (
      <div
        className={`${dims} bg-gradient-to-br from-indigo-900 via-slate-900 to-indigo-950 border border-indigo-400/40 shadow-lg flex items-center justify-center select-none`}
      >
        <div className="w-[75%] h-[78%] rounded border border-indigo-400/30 bg-[radial-gradient(circle_at_center,rgba(99,102,241,0.35),transparent_70%)] flex items-center justify-center">
          <span className={`${size === "xs" ? "text-[7px]" : "text-[10px]"} font-black text-indigo-300/70`}>GTO</span>
        </div>
      </div>
    );
  }

  return (
    <motion.div
      initial={{ rotateY: 90, opacity: 0.4, scale: 0.9 }}
      animate={{ rotateY: 0, opacity: 1, scale: 1 }}
      transition={{ duration: 0.2 }}
      className={`${dims} bg-white border ${
        highlight
          ? "border-amber-400 ring-2 ring-amber-400/70"
          : "border-slate-300"
      } shadow-xl flex flex-col justify-between p-1.5 select-none ${
        SUIT_COLORS[card.suit]
      }`}
    >
      <div
        className={`font-bold leading-none font-mono ${
          card.rank === "T" ? "tracking-tighter" : ""
        }`}
      >
        {displayRank(card.rank)}
      </div>
      <div className="self-center text-lg leading-none">
        {SUIT_SYMBOLS[card.suit]}
      </div>
      <div
        className={`font-bold leading-none font-mono self-end rotate-180 ${
          card.rank === "T" ? "tracking-tighter" : ""
        }`}
      >
        {displayRank(card.rank)}
      </div>
    </motion.div>
  );
};

// ============================================================================
// Types for Audit Gate, Action Log, and Step-by-Step Replayer
// ============================================================================

interface DecisionStepRecord {
  stepIndex: number;
  stage: HandStage;
  tableSnapshot: TableState;
  publicView: PublicGameView;
  heroAction: PlayerActionInput;
  gtoResult: GTODecisionResult;
  grade: HeroActionGrade;
  rngRoll: number;
}

interface PendingAudit {
  tableSnapshot: TableState;
  publicView: PublicGameView;
  heroAction: PlayerActionInput;
  gtoResult: GTODecisionResult;
  grade: HeroActionGrade;
  rngRoll: number;
}

interface FlyingChip {
  id: string;
  seatIndex: number;
  amount: number;
}

interface LogEntry {
  id: string;
  street: HandStage;
  actor: string;
  text: string;
  tone: "info" | "action" | "grade" | "win";
  tier?: GTOGradeTier | "CLOSE";
  stepIndex?: number;
}

// Seat layout coordinates around the oval table (percentages)
const SEAT_POSITIONS_6MAX: Array<{ left: string; top: string }> = [
  { left: "50%", top: "86%" }, // Seat 0: Hero (bottom center)
  { left: "13%", top: "68%" }, // Seat 1: Bottom-Left
  { left: "14%", top: "24%" }, // Seat 2: Top-Left
  { left: "50%", top: "10%" }, // Seat 3: Top-Center
  { left: "86%", top: "24%" }, // Seat 4: Top-Right
  { left: "87%", top: "68%" }, // Seat 5: Bottom-Right
];

const SEAT_POSITIONS_1V1: Array<{ left: string; top: string }> = [
  { left: "50%", top: "85%" }, // Seat 0: Hero
  { left: "50%", top: "12%" }, // Seat 1: GTO Bot
];

const FELT_CHIP_POSITIONS_6MAX: Array<{ left: string; top: string }> = [
  { left: "50%", top: "76%" }, // Seat 0: Hero
  { left: "26%", top: "64%" }, // Seat 1: Bottom-Left
  { left: "27%", top: "32%" }, // Seat 2: Top-Left
  { left: "50%", top: "23%" }, // Seat 3: Top-Center
  { left: "73%", top: "32%" }, // Seat 4: Top-Right
  { left: "74%", top: "64%" }, // Seat 5: Bottom-Right
];

const FELT_CHIP_POSITIONS_1V1: Array<{ left: string; top: string }> = [
  { left: "50%", top: "73%" }, // Seat 0: Hero
  { left: "50%", top: "27%" }, // Seat 1: GTO Bot
];

// Portrait-optimized mobile coordinates (< 640px) to prevent edge clipping and center overlaps
const SEAT_POSITIONS_6MAX_MOBILE: Array<{ left: string; top: string }> = [
  { left: "50%", top: "87%" }, // Seat 0: Hero (bottom center)
  { left: "16%", top: "67%" }, // Seat 1: Bottom-Left
  { left: "16%", top: "27%" }, // Seat 2: Top-Left
  { left: "50%", top: "11%" }, // Seat 3: Top-Center
  { left: "84%", top: "27%" }, // Seat 4: Top-Right
  { left: "84%", top: "67%" }, // Seat 5: Bottom-Right
];

const FELT_CHIP_POSITIONS_6MAX_MOBILE: Array<{ left: string; top: string }> = [
  { left: "50%", top: "72%" }, // Seat 0: Hero (above hole cards/badge, below board)
  { left: "32%", top: "64%" }, // Seat 1: Bottom-Left
  { left: "32%", top: "33%" }, // Seat 2: Top-Left
  { left: "50%", top: "24%" }, // Seat 3: Top-Center
  { left: "68%", top: "33%" }, // Seat 4: Top-Right
  { left: "68%", top: "64%" }, // Seat 5: Bottom-Right
];

const FELT_CHIP_POSITIONS_1V1_MOBILE: Array<{ left: string; top: string }> = [
  { left: "50%", top: "71%" }, // Seat 0: Hero
  { left: "50%", top: "26%" }, // Seat 1: GTO Bot
];

function getSeatActionPill(
  p: PublicPlayerView,
  actionHistory: Array<{
    street: string;
    playerId: string;
    action: ActionType;
    amount: number;
    totalBet: number;
  }>,
  stage: string
): { label: string; className: string } | null {
  if (p.folded) {
    return {
      label: "FOLD",
      className: "bg-slate-900/95 text-rose-300 border-rose-500/40",
    };
  }
  for (let i = actionHistory.length - 1; i >= 0; i--) {
    const rec = actionHistory[i];
    if (rec.playerId !== p.id || rec.street !== stage) continue;
    switch (rec.action) {
      case "CHECK":
        return {
          label: "CHECK",
          className: "bg-sky-500/25 text-sky-200 border-sky-400/60",
        };
      case "CALL":
        return {
          label: `CALL $${rec.totalBet || rec.amount}`,
          className: "bg-cyan-500/25 text-cyan-200 border-cyan-400/60",
        };
      case "LIMP":
        return {
          label: `LIMP $${rec.totalBet || rec.amount}`,
          className: "bg-amber-500/25 text-amber-200 border-amber-400/60",
        };
      case "BET":
        return {
          label: `BET $${rec.totalBet || rec.amount}`,
          className: "bg-emerald-500/30 text-emerald-200 border-emerald-400/70",
        };
      case "RAISE":
        return {
          label: `RAISE $${rec.totalBet || rec.amount}`,
          className: "bg-emerald-500/30 text-emerald-200 border-emerald-400/70",
        };
      case "ALL_IN":
        return {
          label: `ALL-IN $${rec.totalBet || rec.amount}`,
          className: "bg-rose-500/30 text-rose-200 border-rose-400/70",
        };
      case "FOLD":
        return {
          label: "FOLD",
          className: "bg-slate-900/95 text-rose-300 border-rose-500/40",
        };
      default:
        return null;
    }
  }
  return null;
}

function getBlindTag(
  p: PublicPlayerView,
  stage: string,
  actionHistory: Array<{ street: string; playerId: string }>
): "SB" | "BB" | null {
  if (stage !== "PREFLOP" || p.currentBet <= 0) return null;
  const hasActedPreflop = actionHistory.some(
    (a) => a.street === "PREFLOP" && a.playerId === p.id
  );
  if (hasActedPreflop) return null;
  if ((p.position === "SB" || p.position === "BTN_SB") && p.currentBet === SMALL_BLIND) {
    return "SB";
  }
  if (p.position === "BB" && p.currentBet === BIG_BLIND) {
    return "BB";
  }
  return null;
}

function createFreshTable(
  mode: GameMode,
  stackBB: StackDepthBB,
  seed?: number
): TableState {
  const initial = createTableState({
    mode,
    smallBlind: SMALL_BLIND,
    bigBlind: BIG_BLIND,
    startingStack: stackBB * BIG_BLIND,
    seed: seed ?? Date.now() % 1000000,
    playerNames: mode === "6max" ? SIX_MAX_NAMES : HU_NAMES,
    heroPlayerId: HERO_ID,
  });
  return startNewHand(initial, seed ?? (Date.now() % 1000000) + 17);
}

function isCloseAltLine(
  heroAction: ActionType,
  grade: HeroActionGrade
): boolean {
  return (
    (grade.tier === "OPTIMAL" || grade.tier === "INACCURACY") &&
    heroAction !== grade.optimalAction &&
    grade.actionFrequency < 0.1
  );
}

function getDisplayPayoutAmount(
  state: TableState,
  pay: { playerId: string; amount: number }
): number {
  const activeCount = state.players.filter((p) => !p.folded).length;
  if (state.winnerIds.length === 1 && activeCount === 1) {
    const winner = state.players.find((p) => p.id === pay.playerId);
    if (winner) {
      const maxOtherCommitted = Math.max(
        0,
        ...state.players
          .filter((p) => p.id !== winner.id)
          .map((p) => p.totalCommitted)
      );
      const uncalledExcess = Math.max(0, winner.totalCommitted - maxOtherCommitted);
      return Math.max(0, pay.amount - uncalledExcess);
    }
  }
  return pay.amount;
}

function formatWinnerLabel(state: TableState): string {
  const names = state.winnerIds.map(
    (id) => state.players.find((p) => p.id === id)?.name ?? id
  );
  if (names.length === 0) return "Opponent";
  if (names.length === 1) {
    return names[0] === "You" ? "You win!" : `${names[0]} wins!`;
  }
  return `${names.join(" & ")} split the pot!`;
}

function getReadableFinalStage(state: TableState): string {
  if (state.stage !== "ENDED" && state.stage !== "SHOWDOWN") {
    return state.stage.charAt(0) + state.stage.slice(1).toLowerCase();
  }
  if (state.payouts.some((p) => p.handName)) return "Showdown";
  if (state.board.length >= 5) return "River";
  if (state.board.length === 4) return "Turn";
  if (state.board.length === 3) return "Flop";
  return "Preflop";
}

function formatActionWithBB(action: ActionType, amount?: number, bb: number = BIG_BLIND): string {
  if (amount && amount > 0 && (action === "BET" || action === "RAISE" || action === "ALL_IN")) {
    const verb = action === "BET" ? `BET $${amount}` : `${action === "ALL_IN" ? "ALL-IN" : "RAISE"} to $${amount}`;
    return `${verb} (${(amount / bb).toFixed(1)}bb)`;
  }
  if (amount && amount > 0 && (action === "CALL" || action === "LIMP")) {
    return `${action} $${amount} (${(amount / bb).toFixed(1)}bb)`;
  }
  return action;
}

function formatOptimalWithBB(action: ActionType, sizingBB?: number, bb: number = BIG_BLIND): string {
  if (sizingBB && sizingBB > 0 && (action === "BET" || action === "RAISE" || action === "ALL_IN")) {
    const dollars = Math.round(sizingBB * bb);
    const verb = action === "BET" ? `BET $${dollars}` : `${action === "ALL_IN" ? "ALL-IN" : "RAISE"} to $${dollars}`;
    return `${verb} (${(dollars / bb).toFixed(1)}bb)`;
  }
  return action;
}

function getFinalActivePlayerIds(state: TableState): Set<string> {
  const ids = new Set<string>();
  if (!state.handOver) return ids;

  for (const p of state.players) {
    if (!p.folded) ids.add(p.id);
  }
  for (const wid of state.winnerIds) {
    ids.add(wid);
  }

  if (ids.size <= 1 && state.actionHistory.length > 0) {
    const lastStage = state.actionHistory[state.actionHistory.length - 1].street;
    if (lastStage !== "PREFLOP") {
      for (const a of state.actionHistory) {
        if (a.street === lastStage) ids.add(a.playerId);
      }
    } else {
      const bb = Math.max(state.config?.bigBlind ?? BIG_BLIND, 1);
      for (const p of state.players) {
        if (p.totalCommitted > bb) ids.add(p.id);
      }
      for (let i = state.actionHistory.length - 1; i >= 0; i--) {
        if (state.actionHistory[i].action === "FOLD") {
          ids.add(state.actionHistory[i].playerId);
          break;
        }
      }
    }
  }

  return ids;
}

function buildPostHandReview(
  state: TableState,
  steps: DecisionStepRecord[]
): {
  score: number;
  letterGrade: string;
  totalEvLossBB: number;
  recapMd: string;
  goodPlayMd: string;
  badPlayMd: string;
  takeawayMd: string;
} {
  const totalEvLossBB = Number(
    steps.reduce((sum, s) => sum + s.grade.evLossBB, 0).toFixed(2)
  );
  const avgEvLossPctPot =
    steps.length > 0
      ? steps.reduce((sum, s) => sum + s.grade.evLossPctPot, 0) / steps.length
      : 0;
  const closeAltPenalty = steps.filter((s) =>
    isCloseAltLine(s.heroAction.action, s.grade)
  ).length * 4;
  const score = Math.max(
    0,
    Math.min(100, Math.round(100 - avgEvLossPctPot * 3.5 - closeAltPenalty))
  );
  const letterGrade =
    score >= 95
      ? "S"
      : score >= 85
      ? "A"
      : score >= 75
      ? "B"
      : score >= 60
      ? "C"
      : "D";

  const hero = state.players.find((p) => p.id === HERO_ID);
  const heroCardsStr =
    hero && hero.holeCards.length === 2
      ? hero.holeCards.map(formatCardEmoji).join(" ")
      : "Unknown";
  const heroEvalName =
    hero && hero.holeCards.length === 2 && state.board.length >= 3
      ? evaluate7Cards(hero.holeCards, state.board).rankName
      : null;
  const heroHandDisplay = heroEvalName
    ? `${heroCardsStr} (**${heroEvalName}**)`
    : heroCardsStr;
  const boardStr =
    state.board.length > 0
      ? state.board.map(formatCardEmoji).join(" ")
      : "Preflop only";

  const winnerNames = state.winnerIds
    .map((id) => state.players.find((p) => p.id === id)?.name ?? id)
    .join(", ");
  const heroWon = state.winnerIds.includes(HERO_ID);
  const heroPayout = state.payouts
    .filter((p) => p.playerId === HERO_ID)
    .reduce((s, p) => s + getDisplayPayoutAmount(state, p), 0);
  const finalStageLabel = getReadableFinalStage(state);
  const bb = Math.max(state.config.bigBlind, 1);

  // Always reveal the winning computer opponent's hand in the post-hand final review
  const winningBot = !heroWon
    ? state.players.find(
        (p) => p.id !== HERO_ID && state.winnerIds.includes(p.id) && p.holeCards.length === 2
      ) ?? null
    : null;
  const winningBotCardsStr = winningBot
    ? winningBot.holeCards.map(formatCardEmoji).join(" ")
    : null;
  const winningBotEval =
    winningBot && state.board.length >= 3
      ? evaluate7Cards(winningBot.holeCards, state.board)
      : null;
  const winningBotHandDisplay = winningBotCardsStr
    ? winningBotEval
      ? `${winningBotCardsStr} (**${winningBotEval.rankName}**)`
      : winningBotCardsStr
    : null;

  // Final active opponents (showdown players + last active opponent(s) on fold-wins)
  const finalActiveIds = getFinalActivePlayerIds(state);
  const isShowdownHand = state.payouts.some((pay) => Boolean(pay.handName));
  const showdownOpponents = heroWon
    ? state.players
        .filter(
          (p) =>
            p.id !== HERO_ID &&
            finalActiveIds.has(p.id) &&
            p.holeCards.length === 2
        )
        .map((p) => {
          const cardsStr = p.holeCards.map(formatCardEmoji).join(" ");
          const evalRes =
            state.board.length >= 3
              ? evaluate7Cards(p.holeCards, state.board)
              : null;
          return {
            player: p,
            cardsStr,
            evalRes,
            display: evalRes
              ? `${cardsStr} (**${evalRes.rankName}**)`
              : cardsStr,
          };
        })
    : [];

  const recapLines = [
    `- **Hand #${state.handNumber}** (${state.config.mode === "6max" ? "6-Max Ring" : "1v1 Heads-Up"} · ${hero?.position ?? "Hero"})`,
    `- **Your Hand**: ${heroHandDisplay} | **Board**: ${boardStr}`,
  ];
  if (winningBot && winningBotHandDisplay) {
    recapLines.push(
      `- **Winner's Hand (${winningBot.name})**: ${winningBotHandDisplay}`
    );
  } else if (showdownOpponents.length > 0) {
    const oppSummary = showdownOpponents
      .map((o) => `**${o.player.name}** held ${o.display}`)
      .join("; ");
    recapLines.push(
      `- **Opponent ${isShowdownHand ? "Showdown " : ""}${showdownOpponents.length > 1 ? "Hands" : "Hand"}**: ${oppSummary}`
    );
  }
  recapLines.push(
    `- **Outcome**: ${heroWon ? `Won $${heroPayout}` : `Winner: ${winnerNames || "Opponent"}`} · Final Stage: ${finalStageLabel} · Total EV Loss: \`-${totalEvLossBB.toFixed(2)} bb\``
  );
  const recapMd = recapLines.join("\n");

  const optimalSteps = steps.filter(
    (s) =>
      (s.grade.tier === "OPTIMAL" || s.grade.tier === "INACCURACY") &&
      !isCloseAltLine(s.heroAction.action, s.grade)
  );
  const closeAltSteps = steps.filter((s) =>
    isCloseAltLine(s.heroAction.action, s.grade)
  );
  const leakySteps = steps.filter(
    (s) => s.grade.tier !== "OPTIMAL" && s.grade.tier !== "INACCURACY"
  );

  const goodPlayMd =
    optimalSteps.length > 0
      ? optimalSteps
          .map(
            (s) =>
              `- **${s.stage}**: Played \`${formatActionWithBB(s.heroAction.action, s.heroAction.amount, bb)}\` (${(
                s.grade.actionFrequency * 100
              ).toFixed(0)}% solver freq, \`-${s.grade.evLossBB.toFixed(2)} bb\`).`
          )
          .join("\n")
      : steps.length > 0
      ? "- No optimal plays recorded this hand — review the spots below."
      : "- No Hero decisions were recorded before hand completion.";

  const badAndCloseSteps = [...leakySteps, ...closeAltSteps].sort(
    (a, b) => b.grade.evLossBB - a.grade.evLossBB
  );

  const badPlayMd =
    badAndCloseSteps.length === 0
      ? "- **None**: Zero significant GTO deviations found this hand."
      : badAndCloseSteps
          .map((s) => {
            const label = isCloseAltLine(s.heroAction.action, s.grade)
              ? "CLOSE (ALT LINE)"
              : s.grade.tier;
            const playedText = formatActionWithBB(s.heroAction.action, s.heroAction.amount, bb);
            const optText = formatOptimalWithBB(s.grade.optimalAction, s.grade.optimalSizingBB, bb);
            const detail =
              s.heroAction.action === s.grade.optimalAction
                ? `Played \`${playedText}\` at off-tree sizing vs \`${optText}\``
                : `Played \`${playedText}\` instead of \`${optText}\``;
            return `- **${s.stage} (${label})**: ${detail} (\`-${s.grade.evLossBB.toFixed(2)} bb\` / \`-${s.grade.evLossPctPot.toFixed(1)}% pot\`).`;
          })
          .join("\n");

  const worstStep = badAndCloseSteps[0];

  const takeawayLines: string[] = [];

  // 1. Cooler / Bad Beat callout: Hero made a strong GTO decision (NOT a 0% off-freq alt line!) but lost at showdown
  const lastStep = steps[steps.length - 1];
  const heroWentAllInOrStrongOptimal =
    !heroWon &&
    hero &&
    !hero.folded &&
    lastStep &&
    (lastStep.grade.tier === "OPTIMAL" || lastStep.grade.tier === "INACCURACY") &&
    !isCloseAltLine(lastStep.heroAction.action, lastStep.grade) &&
    (lastStep.heroAction.action === "ALL_IN" ||
      lastStep.heroAction.action === "CALL" ||
      lastStep.heroAction.action === "BET" ||
      lastStep.heroAction.action === "RAISE");

  if (heroWentAllInOrStrongOptimal) {
    // Only evaluate Hero's hand on the board that existed AT lastStep (never leak river runout into preflop!)
    const stepBoard = lastStep.publicView.board;
    const heroEval =
      stepBoard.length >= 3 && hero.holeCards.length === 2
        ? evaluate7Cards(hero.holeCards, stepBoard)
        : null;
    const winningHandName = state.payouts.find((p) => p.handName)?.handName;
    const heroHandText = heroEval?.rankName ? ` with **${heroEval.rankName}**` : "";
    const villainHandText = winningBotHandDisplay
      ? ` holding ${winningBotHandDisplay}`
      : winningHandName
      ? ` with **${winningHandName}**`
      : "";
    const actionVerb =
      lastStep.heroAction.action === "ALL_IN"
        ? "going all-in"
        : lastStep.heroAction.action === "CALL"
        ? "calling"
        : lastStep.heroAction.action === "RAISE"
        ? "raising"
        : "betting";
    const streetWord =
      lastStep.stage === "PREFLOP" ? "preflop" : `on the ${lastStep.stage.toLowerCase()}`;

    takeawayLines.push(
      `- **Bad Beat / Cooler (Right Play, Unlucky Result)**: You made the right GTO decision ${actionVerb} ${streetWord}${heroHandText}, and ${winnerNames || "your opponent"} simply showed up at the very top of their range${villainHandText}. Don't change a winning play because of one bad outcome — over many hands, playing this spot the exact same way makes money against all the worse hands they call with.`
    );
  } else if (winningBot && winningBotHandDisplay) {
    // Final Review accounting for the computer's revealed winning hand
    const isPostflopReveal = Boolean(winningBotEval && state.board.length >= 3);
    const preStrength = getHandStrengthScore(
      toCanonicalHand([winningBot.holeCards[0], winningBot.holeCards[1]])
    );
    const isStrongValue = isPostflopReveal
      ? (winningBotEval!.rankType >= 2 ||
          (winningBotEval!.rankType === 1 && preStrength >= 60))
      : preStrength >= 65;
    const isLightOrBluff = isPostflopReveal
      ? winningBotEval!.rankType === 0
      : preStrength < 48;

    if (hero?.folded) {
      if (isStrongValue) {
        takeawayLines.push(
          `- **Opponent Reveal (${winningBot.name} had ${winningBotHandDisplay})**: They actually held strong value here. Even though you folded before showdown, seeing their cards confirms your discipline saved chips against the value part of their range.`
        );
      } else if (isLightOrBluff) {
        takeawayLines.push(
          `- **Opponent Reveal (${winningBot.name} had ${winningBotHandDisplay})**: They got through with a lighter hand / bluff this time! That's completely normal in GTO — opponents mix in bluffs so you can't fold everything, and if your fold was GTO-approved, don't start over-calling with weak hands just because they bluffed once.`
        );
      } else {
        takeawayLines.push(
          `- **Opponent Reveal (${winningBot.name} had ${winningBotHandDisplay})**: They held a playable mid-strength hand in their range. Use reveals like this to see what hands opponents bet or raise with here, while still judging your decision against their full range rather than one specific holding.`
        );
      }
    } else {
      takeawayLines.push(
        `- **Opponent Reveal (${winningBot.name} had ${winningBotHandDisplay})**: At showdown they turned over ${
          isStrongValue ? "the strong value side of their range" : "a hand that beat yours"
        }. Review the spot above to see whether folding earlier or taking a smaller line saved EV against their overall value-to-bluff mix.`
      );
    }
  } else if (showdownOpponents.length > 0) {
    const primaryOpp = showdownOpponents[0];
    const oppWasBluff = primaryOpp.evalRes ? primaryOpp.evalRes.rankType === 0 : false;
    const oppListText = showdownOpponents
      .map((o) => `${o.player.name} had ${o.display}`)
      .join(" · ");
    takeawayLines.push(
      `- **Opponent Reveal (${oppListText})**: ${
        !isShowdownHand
          ? "Your pressure forced a fold from the final active opponent. Seeing what hands they give up helps you gauge fold equity in this spot."
          : oppWasBluff
          ? "You picked off a bluff / missed draw at showdown! Staying disciplined with your bluff-catchers keeps opponents from running over you."
          : "You extracted value against a worse made hand at showdown. Seeing what hands opponents call down with helps calibrate your value-betting range."
      }`
    );
  }

  // 2. Plain-English Priority Focus for the biggest leak (no raw solver debug strings!)
  if (worstStep) {
    const plain = buildPlainEnglishCoaching(
      worstStep.publicView,
      worstStep.heroAction,
      worstStep.gtoResult,
      worstStep.grade
    );
    const keyReason = plain.whyBullets[0]
      ? ` **${plain.whyBullets[0].title}:** ${plain.whyBullets[0].body}`
      : "";
    takeawayLines.push(
      `- **Main Thing to Work On (${worstStep.stage})**: ${plain.headline}${keyReason}`
    );
  } else if (takeawayLines.length === 0) {
    takeawayLines.push(
      "- **Solid Hand**: Every decision you made lined up with strong GTO play across all streets."
    );
  }

  const takeawayMd = takeawayLines.join("\n");

  return {
    score,
    letterGrade,
    totalEvLossBB,
    recapMd,
    goodPlayMd,
    badPlayMd,
    takeawayMd,
  };
}

// ============================================================================
// Main App Component
// ============================================================================

interface InitialBootstrap {
  mode: GameMode;
  stackDepthBB: StackDepthBB;
  botProfile: BotProfile;
  gradingMode: "beginner" | "pro";
  auditGateEnabled: boolean;
  soundEnabled: boolean;
  tableState: TableState;
  sessionStats: {
    handsCompleted: number;
    heroWins: number;
    cumulativeEvLossBB: number;
  };
  flightPack: FlightPackState | null;
  handCountedInit: number;
}

function createInitialBootstrap(): InitialBootstrap {
  const saved = loadOfflineSession();
  const initialPack = loadFlightPack(FLIGHT_PACK_TARGET_HANDS);
  let mode: GameMode = saved?.mode ?? "6max";
  let stackDepthBB: StackDepthBB = saved?.stackDepthBB ?? 100;
  let tableState: TableState;
  let flightPack = initialPack;
  let handCountedInit = 0;

  if (saved?.tableState) {
    tableState = saved.tableState;
    mode = saved.tableState.config.mode;
    const derivedBB = Math.round(saved.tableState.config.startingStack / BIG_BLIND);
    if (derivedBB === 20 || derivedBB === 40 || derivedBB === 100) {
      stackDepthBB = derivedBB;
    }
    handCountedInit = saved.tableState.handOver ? saved.tableState.handNumber : 0;
  } else {
    const { seed, updatedPack } = consumeNextFlightSeed(initialPack);
    flightPack = updatedPack;
    tableState = createFreshTable(mode, stackDepthBB, seed);
  }

  return {
    mode,
    stackDepthBB,
    botProfile: saved?.botProfile ?? "GTO",
    gradingMode: saved?.gradingMode ?? "beginner",
    auditGateEnabled: saved?.auditGateEnabled ?? true,
    soundEnabled: saved?.soundEnabled ?? true,
    tableState,
    sessionStats: saved
      ? {
          handsCompleted: saved.handsCompleted,
          heroWins: saved.heroWins,
          cumulativeEvLossBB: saved.cumulativeEvLossBB,
        }
      : {
          handsCompleted: 0,
          heroWins: 0,
          cumulativeEvLossBB: 0,
        },
    flightPack,
    handCountedInit,
  };
}

export default function App() {
  const bootstrapRef = useRef<InitialBootstrap | null>(null);
  if (!bootstrapRef.current) {
    bootstrapRef.current = createInitialBootstrap();
  }
  const boot = bootstrapRef.current;

  // Mode, stack depth, bot profile, UI preferences
  const [mode, setMode] = useState<GameMode>(boot.mode);
  const [stackDepthBB, setStackDepthBB] = useState<StackDepthBB>(boot.stackDepthBB);
  const [botProfile, setBotProfile] = useState<BotProfile>(boot.botProfile);
  const [auditGateEnabled, setAuditGateEnabled] = useState<boolean>(boot.auditGateEnabled);
  const [gradingMode, setGradingMode] = useState<"beginner" | "pro">(boot.gradingMode);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(boot.soundEnabled);
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    if (typeof window === "undefined") return "dark";
    try {
      return window.localStorage.getItem("gto_poker_theme_v1") === "light"
        ? "light"
        : "dark";
    } catch {
      return "dark";
    }
  });
  const [zoomPct, setZoomPct] = useState<number>(100);
  const [showHowToPlay, setShowHowToPlay] = useState<boolean>(false);
  const [showLiveGtoModal, setShowLiveGtoModal] = useState<boolean>(false);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.dataset.theme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute("content", theme === "light" ? "#f4efe6" : "#020617");
    }
    try {
      window.localStorage.setItem("gto_poker_theme_v1", theme);
    } catch {
      // ignore storage quota / private mode
    }
  }, [theme]);

  // Unified Poker Engine State
  const [tableState, setTableState] = useState<TableState>(boot.tableState);
  const [betSliderValue, setBetSliderValue] = useState<number>(5);

  // Audit Gate, Decision History (for Post-Hand Review & Time-Travel Redo), Logs, Animations
  const [pendingAudit, setPendingAudit] = useState<PendingAudit | null>(null);
  const [decisionSteps, setDecisionSteps] = useState<DecisionStepRecord[]>([]);
  const [replayStepIdx, setReplayStepIdx] = useState<number>(0);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [flyingChips, setFlyingChips] = useState<FlyingChip[]>([]);
  const [sessionStats, setSessionStats] = useState(boot.sessionStats);
  const [flightPack, setFlightPack] = useState<FlightPackState | null>(boot.flightPack);
  const flightPackRef = useRef<FlightPackState | null>(boot.flightPack);
  const [offlineStatus, setOfflineStatus] = useState<"loading" | "ready" | "warning">("loading");
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== "undefined" ? !navigator.onLine : false
  );

  useEffect(() => {
    flightPackRef.current = flightPack;
  }, [flightPack]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const goOffline = () => setIsOffline(true);
    const goOnline = () => setIsOffline(false);
    window.addEventListener("offline", goOffline);
    window.addEventListener("online", goOnline);
    return () => {
      window.removeEventListener("offline", goOffline);
      window.removeEventListener("online", goOnline);
    };
  }, []);

  useEffect(() => {
    saveOfflineSession({
      mode,
      stackDepthBB,
      botProfile,
      gradingMode,
      auditGateEnabled,
      soundEnabled,
      handNumber: tableState.handNumber,
      handsCompleted: sessionStats.handsCompleted,
      heroWins: sessionStats.heroWins,
      cumulativeEvLossBB: sessionStats.cumulativeEvLossBB,
      tableState,
    });
  }, [
    mode,
    stackDepthBB,
    botProfile,
    gradingMode,
    auditGateEnabled,
    soundEnabled,
    tableState,
    sessionStats,
  ]);

  // Auto-preload 200-hand Flight Pack & warm offline PWA cache automatically on startup
  useEffect(() => {
    if (typeof window === "undefined") return;
    let cancelled = false;
    void preloadFlightPack(FLIGHT_PACK_TARGET_HANDS).then((res) => {
      if (cancelled) return;
      const latestCursor = Math.max(
        res.pack.nextSeedIndex,
        flightPackRef.current?.nextSeedIndex ?? 0
      );
      const mergedPack =
        latestCursor !== res.pack.nextSeedIndex
          ? { ...res.pack, nextSeedIndex: latestCursor }
          : res.pack;
      flightPackRef.current = mergedPack;
      setFlightPack(mergedPack);

      const runningOfflineWithPack =
        typeof navigator !== "undefined" &&
        !navigator.onLine &&
        mergedPack.seeds.length >= FLIGHT_PACK_TARGET_HANDS &&
        res.storageAvailable;
      setOfflineStatus(res.ok || runningOfflineWithPack ? "ready" : "warning");
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const prevBoardLenRef = useRef<number>(boot.tableState.board.length);
  const handCountedRef = useRef<number>(boot.handCountedInit);

  // Public view from Hero's perspective (strictly information-set isolated!)
  const heroPublicView = useMemo(
    () => getPublicGameView(tableState, HERO_ID),
    [tableState]
  );

  const legalActions = useMemo(() => {
    if (tableState.handOver) return null;
    const activePlayer = tableState.players[tableState.activePlayerIndex];
    if (!activePlayer || activePlayer.id !== HERO_ID) return null;
    return getLegalActions(tableState);
  }, [tableState]);

  const isHeroTurn =
    !tableState.handOver &&
    !pendingAudit &&
    tableState.activePlayerIndex >= 0 &&
    tableState.players[tableState.activePlayerIndex]?.id === HERO_ID;

  const heroPlayer = useMemo(
    () => heroPublicView.players.find((p) => p.id === HERO_ID),
    [heroPublicView.players]
  );

  // Keep bet slider clamped strictly within [minTo, maxBetTo] whenever Hero's turn updates
  useEffect(() => {
    if (!legalActions) return;
    const minTo = legalActions.canBet
      ? legalActions.minBetTo
      : legalActions.minRaiseTo;
    const maxTo = legalActions.maxBetTo;
    const defaultTarget =
      tableState.stage === "PREFLOP"
        ? Math.round(BIG_BLIND * 2.5)
        : Math.round(tableState.pot * 0.5);
    const clamped = Math.max(minTo, Math.min(maxTo, defaultTarget));
    setBetSliderValue(Number.isFinite(clamped) && clamped > 0 ? clamped : minTo);
  }, [legalActions, tableState.stage, tableState.pot]);

  // Synchronously clamped integer bet/raise target so rapid clicks never pass out-of-range values
  const clampedBetTo = useMemo(() => {
    if (!legalActions || (!legalActions.canBet && !legalActions.canRaise)) {
      return betSliderValue;
    }
    const minTo = legalActions.canBet
      ? legalActions.minBetTo
      : legalActions.minRaiseTo;
    const maxTo = legalActions.maxBetTo;
    const safeVal = Number.isFinite(betSliderValue) ? betSliderValue : minTo;
    return Math.max(minTo, Math.min(maxTo, Math.round(safeVal)));
  }, [legalActions, betSliderValue]);

  // Play card-flip sound when new community cards appear
  useEffect(() => {
    if (tableState.board.length > prevBoardLenRef.current) {
      if (soundEnabled) {
        void playCardFlipSound();
      }
    }
    prevBoardLenRef.current = tableState.board.length;
  }, [tableState.board.length, soundEnabled]);

  // Track session summary stats once per completed hand
  useEffect(() => {
    if (tableState.handOver && handCountedRef.current !== tableState.handNumber) {
      handCountedRef.current = tableState.handNumber;
      const handEvLoss = decisionSteps.reduce((s, d) => s + d.grade.evLossBB, 0);
      const heroWon = tableState.winnerIds.includes(HERO_ID);
      setSessionStats((prev) => ({
        handsCompleted: prev.handsCompleted + 1,
        heroWins: prev.heroWins + (heroWon ? 1 : 0),
        cumulativeEvLossBB: Number((prev.cumulativeEvLossBB + handEvLoss).toFixed(2)),
      }));
    }
  }, [tableState.handOver, tableState.handNumber, tableState.winnerIds, decisionSteps]);

  // Keep replayStepIdx synced when a hand finishes (including after Time-Travel Redo on the same handNumber)
  useEffect(() => {
    if (tableState.handOver) {
      setReplayStepIdx(Math.max(0, decisionSteps.length - 1));
    }
  }, [tableState.handOver, decisionSteps.length]);

  const appendLog = useCallback((entry: Omit<LogEntry, "id">) => {
    setLogs((prev) => [
      ...prev.slice(-79),
      { ...entry, id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}` },
    ]);
  }, []);

  const triggerFlyingChip = useCallback((seatIndex: number, amount: number) => {
    if (amount <= 0) return;
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setFlyingChips((prev) => [...prev, { id, seatIndex, amount }]);
    setTimeout(() => {
      setFlyingChips((prev) => prev.filter((c) => c.id !== id));
    }, 650);
  }, []);

  const playActionSound = useCallback(
    (action: ActionType) => {
      if (!soundEnabled) return;
      if (action === "CHECK") {
        void playCheckSound();
      } else if (
        action === "BET" ||
        action === "RAISE" ||
        action === "ALL_IN" ||
        action === "CALL" ||
        action === "LIMP"
      ) {
        void playRaiseSound();
      }
    },
    [soundEnabled]
  );

  // Bot turn loop (strictly public-info via getPublicGameView; pure state update for StrictMode safety)
  useEffect(() => {
    if (tableState.handOver || pendingAudit) return;
    if (tableState.activePlayerIndex < 0) return;

    const actor = tableState.players[tableState.activePlayerIndex];
    if (!actor || actor.id === HERO_ID) return;

    const delayMs = heroPlayer?.folded ? 140 : 480;
    const timer = setTimeout(() => {
      const botView = getPublicGameView(tableState, actor.id);
      const decision = sampleBotAction(botView, {
        seed:
          tableState.handNumber * 10007 +
          tableState.actionHistory.length * 97 +
          actor.seatIndex * 13,
        profile: tableState.config.mode === "1v1" ? botProfile : "GTO",
      });

      const next = applyAction(tableState, {
        playerId: actor.id,
        action: decision.action,
        amount: decision.totalBet ?? decision.amount,
      });

      setTableState(next);
      playActionSound(decision.action);
      if (
        decision.action === "BET" ||
        decision.action === "RAISE" ||
        decision.action === "ALL_IN" ||
        decision.action === "CALL" ||
        decision.action === "LIMP"
      ) {
        triggerFlyingChip(actor.seatIndex, decision.amount || 1);
      }

      const botAmt =
        decision.action === "BET" ||
        decision.action === "RAISE" ||
        decision.action === "ALL_IN"
          ? decision.totalBet ?? decision.amount
          : decision.action === "CALL" || decision.action === "LIMP"
          ? decision.amount
          : undefined;

      appendLog({
        street: tableState.stage,
        actor: `${actor.name} (${actor.position})`,
        text: formatActionWithBB(decision.action, botAmt, BIG_BLIND),
        tone: "action",
      });
    }, delayMs);

    return () => clearTimeout(timer);
  }, [
    tableState,
    pendingAudit,
    botProfile,
    heroPlayer?.folded,
    playActionSound,
    triggerFlyingChip,
    appendLog,
  ]);

  // Execute a Hero action (either through GTO Audit Gate or directly)
  const handleHeroActionClick = useCallback(
    (action: ActionType, amount?: number) => {
      if (!isHeroTurn || !heroPlayer) return;
      if (soundEnabled) {
        unlockAudioContext();
      }

      let resolvedAmount = amount;
      if ((action === "BET" || action === "RAISE") && legalActions) {
        const minTo =
          action === "BET" ? legalActions.minBetTo : legalActions.minRaiseTo;
        const maxTo = legalActions.maxBetTo;
        const raw =
          typeof amount === "number" && Number.isFinite(amount)
            ? amount
            : clampedBetTo;
        resolvedAmount = Math.max(minTo, Math.min(maxTo, Math.round(raw)));
      }

      const heroInput: PlayerActionInput = {
        playerId: HERO_ID,
        action,
        amount: resolvedAmount,
      };
      const snapshot = cloneTableState(tableState);
      const view = getPublicGameView(snapshot, HERO_ID);
      const gtoResult = evaluateGTOContext(view, {
        seed: snapshot.handNumber * 4999 + snapshot.actionHistory.length * 31,
      });
      const grade = gradeHeroAction(view, heroInput, gtoResult, {
        strictness: gradingMode,
      });
      const rngRoll = Math.floor(Math.random() * 100);
      const isOffFreqLowLoss = isCloseAltLine(heroInput.action, grade);
      const displayTier: GTOGradeTier | "CLOSE" = isOffFreqLowLoss
        ? "CLOSE"
        : grade.tier === "INACCURACY"
        ? "OPTIMAL"
        : grade.tier;
      const logTierText = displayTier === "CLOSE" ? "CLOSE (ALT LINE)" : displayTier;

      if (auditGateEnabled) {
        if (soundEnabled) {
          void playGradeFeedbackSound(grade.tier, isOffFreqLowLoss);
        }
        setPendingAudit({
          tableSnapshot: snapshot,
          publicView: view,
          heroAction: heroInput,
          gtoResult,
          grade,
          rngRoll,
        });
      } else {
        // Apply immediately & record step for Post-Hand Review + Replayer
        const next = applyAction(tableState, heroInput);
        playActionSound(action);
        if (soundEnabled) {
          window.setTimeout(() => {
            void playGradeFeedbackSound(grade.tier, isOffFreqLowLoss);
          }, 150);
        }
        if (
          action === "BET" ||
          action === "RAISE" ||
          action === "ALL_IN" ||
          action === "CALL" ||
          action === "LIMP"
        ) {
          triggerFlyingChip(
            heroPlayer.seatIndex,
            resolvedAmount ?? legalActions?.callAmount ?? 1
          );
        }
        const nextStepIdx = decisionSteps.length;
        setDecisionSteps((prev) => [
          ...prev,
          {
            stepIndex: prev.length,
            stage: snapshot.stage,
            tableSnapshot: snapshot,
            publicView: view,
            heroAction: heroInput,
            gtoResult,
            grade,
            rngRoll,
          },
        ]);
        appendLog({
          street: snapshot.stage,
          actor: `You (${heroPlayer.position})`,
          text: `${formatActionWithBB(action, resolvedAmount ?? (action === "CALL" || action === "LIMP" ? legalActions?.callAmount : undefined), BIG_BLIND)} · ${logTierText} (-${grade.evLossBB.toFixed(2)}bb)`,
          tone: "grade",
          tier: displayTier,
          stepIndex: nextStepIdx,
        });
        setTableState(next);
      }
    },
    [
      isHeroTurn,
      heroPlayer,
      tableState,
      auditGateEnabled,
      gradingMode,
      legalActions,
      clampedBetTo,
      decisionSteps.length,
      playActionSound,
      soundEnabled,
      triggerFlyingChip,
      appendLog,
    ]
  );

  // Confirm audited move from GTO Audit Gate
  const handleConfirmAudit = useCallback(() => {
    if (!pendingAudit) return;
    const { tableSnapshot, publicView, heroAction, gtoResult, grade, rngRoll } =
      pendingAudit;
    const next = applyAction(tableSnapshot, heroAction);
    const heroSeat = tableSnapshot.players.find((p) => p.id === HERO_ID);

    playActionSound(heroAction.action);
    if (
      heroSeat &&
      (heroAction.action === "BET" ||
        heroAction.action === "RAISE" ||
        heroAction.action === "ALL_IN" ||
        heroAction.action === "CALL" ||
        heroAction.action === "LIMP")
    ) {
      triggerFlyingChip(heroSeat.seatIndex, heroAction.amount ?? 1);
    }

    const nextStepIdx = decisionSteps.length;
    setDecisionSteps((prev) => [
      ...prev,
      {
        stepIndex: prev.length,
        stage: tableSnapshot.stage,
        tableSnapshot,
        publicView,
        heroAction,
        gtoResult,
        grade,
        rngRoll,
      },
    ]);

    const isOffFreqLowLoss = isCloseAltLine(heroAction.action, grade);
    const displayTier: GTOGradeTier | "CLOSE" = isOffFreqLowLoss
      ? "CLOSE"
      : grade.tier === "INACCURACY"
      ? "OPTIMAL"
      : grade.tier;
    const logTierText = displayTier === "CLOSE" ? "CLOSE (ALT LINE)" : displayTier;
    const logAmt =
      heroAction.amount ??
      (heroAction.action === "CALL" || heroAction.action === "LIMP"
        ? publicView.toCall
        : undefined);
    appendLog({
      street: tableSnapshot.stage,
      actor: `You (${heroSeat?.position ?? "Hero"})`,
      text: `${formatActionWithBB(heroAction.action, logAmt, BIG_BLIND)} · ${logTierText} (-${grade.evLossBB.toFixed(2)}bb)`,
      tone: "grade",
      tier: displayTier,
      stepIndex: nextStepIdx,
    });

    setPendingAudit(null);
    setTableState(next);
  }, [pendingAudit, decisionSteps.length, playActionSound, triggerFlyingChip, appendLog]);

  // Undo audited move from GTO Audit Gate
  const handleUndoAudit = useCallback(() => {
    setPendingAudit(null);
  }, []);

  // Fast-Forward to Showdown (when Hero folded in 6-Max)
  const handleFastForward = useCallback(() => {
    setTableState((current) => {
      let state = current;
      let steps = 0;
      while (!state.handOver && steps < 80) {
        const actor = state.players[state.activePlayerIndex];
        if (!actor || actor.id === HERO_ID) break;
        const botView = getPublicGameView(state, actor.id);
        const decision = sampleBotAction(botView, {
          seed: state.handNumber * 10007 + state.actionHistory.length * 97 + steps * 7,
          profile: state.config.mode === "1v1" ? botProfile : "GTO",
        });
        state = applyAction(state, {
          playerId: actor.id,
          action: decision.action,
          amount: decision.totalBet ?? decision.amount,
        });
        steps++;
      }
      return state;
    });
    appendLog({
      street: tableState.stage,
      actor: "System",
      text: "Fast-forwarded remaining bot actions to showdown.",
      tone: "info",
    });
  }, [botProfile, tableState.stage, appendLog]);

  // Deal Next Hand (rotates dealer button, auto-tops up busted stacks to startingStack)
  const handleDealNextHand = useCallback(() => {
    if (!tableState.handOver) return;
    const { seed: nextSeed, updatedPack } = consumeNextFlightSeed(
      flightPackRef.current
    );
    flightPackRef.current = updatedPack;
    setFlightPack(updatedPack);
    setPendingAudit(null);
    setDecisionSteps([]);
    setLogs([]);
    setTableState((current) => {
      const targetStack = stackDepthBB * BIG_BLIND;
      const toppedUp: TableState = {
        ...current,
        config: { ...current.config, startingStack: targetStack },
        players: current.players.map((p) => ({
          ...p,
          stack: p.stack < BIG_BLIND ? targetStack : p.stack,
        })),
      };
      return startNewHand(toppedUp, nextSeed);
    });
  }, [stackDepthBB, tableState.handOver]);

  // Switch Mode (6max <-> 1v1) or Stack Depth (20BB / 40BB / 100BB)
  const handleResetSession = useCallback(
    (nextMode: GameMode, nextStackBB: StackDepthBB) => {
      const { seed: nextSeed, updatedPack } = consumeNextFlightSeed(
        flightPackRef.current
      );
      flightPackRef.current = updatedPack;
      setFlightPack(updatedPack);
      setMode(nextMode);
      setStackDepthBB(nextStackBB);
      setPendingAudit(null);
      setDecisionSteps([]);
      setLogs([]);
      handCountedRef.current = 0;
      const fresh = createFreshTable(nextMode, nextStackBB, nextSeed);
      setTableState(fresh);
    },
    []
  );

  // Manual Top-Up all stacks to selected StackDepthBB
  const handleTopUp = useCallback(() => {
    const targetStack = stackDepthBB * BIG_BLIND;
    const { seed: nextSeed, updatedPack } = consumeNextFlightSeed(
      flightPackRef.current
    );
    flightPackRef.current = updatedPack;
    setFlightPack(updatedPack);
    setPendingAudit(null);
    setDecisionSteps([]);
    setLogs([]);
    setTableState((current) => {
      const refilled: TableState = {
        ...current,
        config: { ...current.config, startingStack: targetStack },
        players: current.players.map((p) => ({
          ...p,
          stack: targetStack,
        })),
      };
      return startNewHand(refilled, nextSeed);
    });
  }, [stackDepthBB]);

  // Full Game Reboot: reset all chip stacks to $200 (100BB), Hand #1, and clear session stats
  const handleRebootGame = useCallback(() => {
    const { seed: nextSeed, updatedPack } = consumeNextFlightSeed(
      flightPackRef.current
    );
    flightPackRef.current = updatedPack;
    setFlightPack(updatedPack);
    setStackDepthBB(100);
    setPendingAudit(null);
    setDecisionSteps([]);
    setLogs([]);
    setSessionStats({
      handsCompleted: 0,
      heroWins: 0,
      cumulativeEvLossBB: 0,
    });
    handCountedRef.current = 0;
    const fresh = createFreshTable(mode, 100, nextSeed);
    setTableState(fresh);
  }, [mode]);

  // Rewind hand back to a specific Hero decision step (from Action Log or Post-Hand Replayer)
  const handleRedoFromStep = useCallback(
    (stepIdx: number) => {
      const step = decisionSteps[stepIdx];
      if (!step) return;
      setPendingAudit(null);
      setDecisionSteps((prev) => prev.slice(0, stepIdx));
      setLogs((prev) => {
        const cutIdx = prev.findIndex((entry) => entry.stepIndex === stepIdx);
        return cutIdx >= 0 ? prev.slice(0, cutIdx) : prev;
      });
      setTableState(cloneTableState(step.tableSnapshot));
    },
    [decisionSteps]
  );

  // Live on-demand GTO analysis (for the Live Range Matrix & Macro Stats drawer)
  const liveGtoAnalysis = useMemo(() => {
    if (!showLiveGtoModal) return null;
    try {
      const evalView: PublicGameView =
        heroPublicView.board.length < 3
          ? { ...heroPublicView, stage: "PREFLOP" as HandStage }
          : heroPublicView;
      const gtoResult = evaluateGTOContext(evalView, {
        seed: tableState.handNumber * 911 + tableState.actionHistory.length,
      });
      const { matrix, spotLabel } = derivePreflopMatrixForView(evalView);
      const heroCanonical =
        heroPublicView.viewerHoleCards && heroPublicView.viewerHoleCards.length === 2
          ? toCanonicalHand([
              heroPublicView.viewerHoleCards[0],
              heroPublicView.viewerHoleCards[1],
            ])
          : null;
      let blockerScore: number | null = null;
      let postflopContext: PostflopRangeContext | null = null;
      if (
        heroPublicView.board.length >= 3 &&
        (gtoResult.street === "FLOP" ||
          gtoResult.street === "TURN" ||
          gtoResult.street === "RIVER")
      ) {
        const heroRange = reconstructPlayerRange(heroPublicView, HERO_ID);
        const heroProjection = projectRangeToMatrix13x13(heroRange, heroPublicView.board);
        const activeVillain = heroPublicView.players.find(
          (p) => !p.folded && p.id !== HERO_ID
        );
        let villainProjection = null;
        if (activeVillain) {
          const villainRange = reconstructPlayerRange(heroPublicView, activeVillain.id);
          villainProjection = projectRangeToMatrix13x13(villainRange, heroPublicView.board);
          if (
            heroPublicView.viewerHoleCards &&
            heroPublicView.viewerHoleCards.length === 2
          ) {
            blockerScore = calcBlockerScore(
              [heroPublicView.viewerHoleCards[0], heroPublicView.viewerHoleCards[1]],
              villainRange,
              heroPublicView.board
            );
          }
        }
        postflopContext = {
          street: gtoResult.street,
          heroProjection,
          villainProjection,
          villainLabel: activeVillain?.position,
        };
      }
      const bb = Math.max(heroPublicView.bigBlind, 1);
      const effStackBB = Math.max(1, Math.round(heroPublicView.effectiveStack / bb));
      return {
        gtoResult,
        matrix,
        spotLabel,
        heroCanonical,
        blockerScore,
        postflopContext,
        effStackBB,
      };
    } catch {
      return null;
    }
  }, [showLiveGtoModal, heroPublicView, tableState.handNumber, tableState.actionHistory.length]);

  // Post-hand review memo
  const postHandReview = useMemo(() => {
    if (!tableState.handOver) return null;
    return buildPostHandReview(tableState, decisionSteps);
  }, [tableState, decisionSteps]);

  // Current Hero hand label (computed via fast evaluator when postflop)
  const heroHandLabel = useMemo(() => {
    if (!heroPublicView.viewerHoleCards || heroPublicView.viewerHoleCards.length < 2) {
      return "";
    }
    if (heroPublicView.board.length >= 3) {
      return evaluate7Cards(
        heroPublicView.viewerHoleCards,
        heroPublicView.board
      ).rankName;
    }
    return toCanonicalHand([
      heroPublicView.viewerHoleCards[0],
      heroPublicView.viewerHoleCards[1],
    ]);
  }, [heroPublicView.viewerHoleCards, heroPublicView.board]);

  // Quick-bet presets (strictly accurate labels within legal [minTo, maxTo], never duplicating All-In)
  const quickBetPresets = useMemo(() => {
    if (!legalActions || (!legalActions.canBet && !legalActions.canRaise)) {
      return [];
    }
    const minTo = legalActions.canBet
      ? legalActions.minBetTo
      : legalActions.minRaiseTo;
    const maxTo = legalActions.maxBetTo;
    const allInExclude = legalActions.canAllIn ? legalActions.allInTo : -1;
    const facingBet = tableState.currentBet;

    let raw: Array<{ label: string; target: number }>;
    if (tableState.stage === "PREFLOP") {
      if (facingBet <= BIG_BLIND) {
        raw = [
          { label: "2.5BB", target: Math.round(BIG_BLIND * 2.5) },
          { label: "3BB", target: Math.round(BIG_BLIND * 3) },
          { label: "4BB", target: Math.round(BIG_BLIND * 4) },
        ];
      } else {
        raw = [
          { label: "Min", target: minTo },
          { label: "2.2×", target: Math.round(facingBet * 2.2) },
          { label: "2.5×", target: Math.round(facingBet * 2.5) },
          { label: "3×", target: Math.round(facingBet * 3.0) },
        ];
      }
    } else if (legalActions.canBet) {
      raw = [
        { label: "33% Pot", target: Math.round(tableState.pot * 0.33) },
        { label: "50% Pot", target: Math.round(tableState.pot * 0.5) },
        { label: "75% Pot", target: Math.round(tableState.pot * 0.75) },
        { label: "Pot", target: Math.round(tableState.pot) },
      ];
    } else {
      const potRaiseTo = Math.round(
        tableState.currentBet + tableState.pot + legalActions.callAmount
      );
      raw = [
        { label: "Min", target: minTo },
        { label: "2.5×", target: Math.round(facingBet * 2.5) },
        { label: "3×", target: Math.round(facingBet * 3.0) },
        { label: "Pot", target: potRaiseTo },
      ];
    }

    const seen = new Set<number>();
    const filtered = raw.filter((p) => {
      if (p.target < minTo || p.target > maxTo) return false;
      if (p.target === allInExclude && p.target !== minTo) return false;
      if (seen.has(p.target)) return false;
      seen.add(p.target);
      return true;
    });

    if (filtered.length === 0 && minTo <= maxTo && minTo !== allInExclude) {
      return [{ label: "Min", target: minTo }];
    }
    return filtered;
  }, [legalActions, tableState.stage, tableState.pot, tableState.currentBet]);

  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== "undefined"
      ? window.matchMedia("(max-width: 639px)").matches
      : false
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(max-width: 639px)");
    const handler = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    setIsMobile(mq.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  const seatCoords =
    mode === "6max"
      ? isMobile
        ? SEAT_POSITIONS_6MAX_MOBILE
        : SEAT_POSITIONS_6MAX
      : SEAT_POSITIONS_1V1;
  const feltChipCoords =
    mode === "6max"
      ? isMobile
        ? FELT_CHIP_POSITIONS_6MAX_MOBILE
        : FELT_CHIP_POSITIONS_6MAX
      : isMobile
      ? FELT_CHIP_POSITIONS_1V1_MOBILE
      : FELT_CHIP_POSITIONS_1V1;
  const activeReplayerStep = decisionSteps[replayStepIdx] ?? null;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans selection:bg-emerald-500/30">
      {/* ================================================================== */}
      {/* TOP HEADER BAR (Ultra-slim 1-row on mobile, full bar on desktop)   */}
      {/* ================================================================== */}
      <header className="sticky top-0 z-30 bg-slate-950/95 backdrop-blur border-b border-slate-800 px-2.5 py-1.5 sm:px-5 sm:py-2.5">
        {/* MOBILE COMPACT 1-ROW HEADER (< 640px) */}
        <div className="sm:hidden flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-emerald-500 to-teal-700 flex items-center justify-center shrink-0 shadow">
              <Crown className="w-4 h-4 text-white" />
            </div>
            <span className="text-xs font-bold text-white truncate">
              {mode === "6max" ? "6-Max" : "1v1"} · {stackDepthBB}BB
            </span>
            <span className="text-[10px] font-mono text-slate-400 shrink-0">
              #{tableState.handNumber}
            </span>
            <span className="text-[9px] font-mono font-semibold px-1 py-0.5 rounded bg-slate-800/80 text-slate-400 border border-slate-700/70 shrink-0">
              {APP_VERSION}
            </span>
            {isOffline && (
              <span
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-sky-500/20 border border-sky-400/40 text-[9px] font-mono font-bold text-sky-300 shrink-0"
                title="Running 100% offline"
              >
                <WifiOff className="w-2.5 h-2.5" />
                Offline
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
              className="p-1.5 rounded-lg bg-slate-900 border border-slate-700 text-amber-300 cursor-pointer"
              title={theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}
              aria-label={theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}
            >
              {theme === "dark" ? (
                <Sun className="w-3.5 h-3.5" />
              ) : (
                <Moon className="w-3.5 h-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setShowLiveGtoModal(true)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-indigo-600/20 border border-indigo-500/40 text-[11px] font-semibold text-indigo-300 cursor-pointer"
              title="Range & Stats"
            >
              <Grid3X3 className="w-3.5 h-3.5" />
              <span>Range</span>
            </button>
            <button
              type="button"
              onClick={() => setAuditGateEnabled((v) => !v)}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                auditGateEnabled
                  ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
                  : "bg-slate-900 border-slate-700 text-slate-400"
              }`}
              title="Toggle GTO Audit Gate"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{auditGateEnabled ? "ON" : "OFF"}</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className={`p-1.5 rounded-lg border cursor-pointer ${
                mobileMenuOpen
                  ? "bg-slate-800 border-emerald-500/50 text-emerald-300"
                  : "bg-slate-900 border-slate-700 text-slate-300"
              }`}
              title="Table Settings & Menu"
            >
              {mobileMenuOpen ? (
                <X className="w-4 h-4" />
              ) : (
                <SlidersHorizontal className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>

        {/* MOBILE EXPANDABLE SETTINGS DRAWER */}
        {mobileMenuOpen && (
          <div className="sm:hidden mt-2 pt-2 border-t border-slate-800 space-y-2">
            <div className="text-[11px] text-slate-400 font-mono flex items-center justify-between">
              <span>
                ${SMALL_BLIND}/${BIG_BLIND} (${stackDepthBB * BIG_BLIND}) · {sessionStats.handsCompleted} played · {sessionStats.heroWins} won
              </span>
              <span className="text-rose-300">
                EV: -{sessionStats.cumulativeEvLossBB.toFixed(2)}bb
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex rounded-lg bg-slate-900 p-0.5 border border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    handleResetSession("6max", stackDepthBB);
                    setMobileMenuOpen(false);
                  }}
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                    mode === "6max"
                      ? "bg-emerald-600 text-white"
                      : "text-slate-400"
                  }`}
                >
                  6-Max
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleResetSession("1v1", stackDepthBB);
                    setMobileMenuOpen(false);
                  }}
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                    mode === "1v1"
                      ? "bg-emerald-600 text-white"
                      : "text-slate-400"
                  }`}
                >
                  1v1 HU
                </button>
              </div>

              <div className="inline-flex rounded-lg bg-slate-900 p-0.5 border border-slate-800 font-mono">
                {([20, 40, 100] as StackDepthBB[]).map((bb) => (
                  <button
                    key={bb}
                    type="button"
                    onClick={() => {
                      handleResetSession(mode, bb);
                      setMobileMenuOpen(false);
                    }}
                    className={`px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                      stackDepthBB === bb
                        ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                        : "text-slate-400"
                    }`}
                  >
                    {bb}BB
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => {
                  handleTopUp();
                  setMobileMenuOpen(false);
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-[11px] font-semibold text-amber-300 cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                Top-Up
              </button>

              <button
                type="button"
                onClick={() => {
                  handleRebootGame();
                  setMobileMenuOpen(false);
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-500/15 border border-rose-500/40 text-[11px] font-semibold text-rose-300 cursor-pointer"
                title="Reboot game: reset all stacks to $200 (100BB), Hand #1, and session stats"
              >
                <RotateCcw className="w-3 h-3" />
                Reboot ($200)
              </button>

              <button
                type="button"
                onClick={() =>
                  setSoundEnabled((s) => {
                    const next = !s;
                    if (next) {
                      unlockAudioContext();
                      void playOptimalSound();
                    }
                    return next;
                  })
                }
                className="p-1.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-300 cursor-pointer"
                title="Toggle Sound"
              >
                {soundEnabled ? (
                  <Volume2 className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5 text-slate-500" />
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowHowToPlay(true);
                  setMobileMenuOpen(false);
                }}
                className="p-1.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-300 cursor-pointer"
                title="How to Play"
              >
                <HelpCircle className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Grading Strictness Toggle (Beginner 5% default vs Pro 2.5%) */}
            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-800/80">
              <span className="text-[11px] text-slate-400 font-semibold">
                Grading Mode
              </span>
              <div className="inline-flex rounded-lg bg-slate-900 p-0.5 border border-slate-800 text-[11px] font-semibold">
                <button
                  type="button"
                  onClick={() => setGradingMode("beginner")}
                  className={`px-2 py-0.5 rounded-md cursor-pointer ${
                    gradingMode === "beginner"
                      ? "bg-emerald-600 text-white"
                      : "text-slate-400"
                  }`}
                >
                  Beginner (5%)
                </button>
                <button
                  type="button"
                  onClick={() => setGradingMode("pro")}
                  className={`px-2 py-0.5 rounded-md cursor-pointer ${
                    gradingMode === "pro"
                      ? "bg-indigo-600 text-white"
                      : "text-slate-400"
                  }`}
                >
                  Pro (2.5%)
                </button>
              </div>
            </div>

            {mode === "1v1" && (
              <select
                value={botProfile}
                onChange={(e) => setBotProfile(e.target.value as BotProfile)}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-slate-200"
              >
                {BOT_PROFILE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    Bot: {opt.label}
                  </option>
                ))}
              </select>
            )}

            {/* Compact Offline Readiness Status */}
            {offlineStatus === "ready" ? (
              <div
                data-testid="offline-readiness-banner"
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-[11px] font-medium text-emerald-300"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <CheckCircle className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    Offline Ready · {flightPack?.totalHands ?? FLIGHT_PACK_TARGET_HANDS} hands (
                    {flightPack && flightPack.nextSeedIndex > flightPack.totalHands
                      ? `${flightPack.nextSeedIndex} played · overflow`
                      : `${flightPack?.nextSeedIndex ?? 0}/${flightPack?.totalHands ?? FLIGHT_PACK_TARGET_HANDS} played`}
                    )
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const fresh = refreshFlightPack(
                      flightPackRef.current,
                      FLIGHT_PACK_TARGET_HANDS
                    );
                    flightPackRef.current = fresh;
                    setFlightPack(fresh);
                  }}
                  className="shrink-0 px-2 py-0.5 rounded-md bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-[10px] font-semibold text-emerald-200 cursor-pointer"
                  title="Generate a fresh random set of 200 non-repeating offline hands"
                >
                  New 200
                </button>
              </div>
            ) : offlineStatus === "loading" ? (
              <div
                data-testid="offline-readiness-banner"
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-sky-500/10 border border-sky-500/30 text-[11px] font-medium text-sky-300"
              >
                <WifiOff className="w-3.5 h-3.5 shrink-0" />
                <span>Preloading {FLIGHT_PACK_TARGET_HANDS} hands for Airplane Mode…</span>
              </div>
            ) : (
              <div
                data-testid="offline-readiness-banner"
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[11px] font-medium text-amber-300"
              >
                <WifiOff className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Offline cache unavailable — open in normal Safari tab &amp; reload before flight
                </span>
              </div>
            )}
          </div>
        )}

        {/* DESKTOP FULL HEADER (>= 640px) */}
        <div className="hidden sm:flex max-w-[1600px] mx-auto flex-wrap items-center justify-between gap-2.5">
          {/* Brand & Blinds */}
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-700 flex items-center justify-center shadow-lg shadow-emerald-950/50">
              <Crown className="w-5 h-5 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm sm:text-base font-display font-bold tracking-tight text-white">
                  GTO Poker Trainer
                </h1>
                <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
                  {APP_VERSION}
                </span>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  ${SMALL_BLIND}/${BIG_BLIND} · {stackDepthBB}BB (${stackDepthBB * BIG_BLIND})
                </span>
              </div>
              <div className="text-[11px] text-slate-400 font-mono">
                Hand #{tableState.handNumber} · {sessionStats.handsCompleted} played ·{" "}
                {sessionStats.heroWins} won · EV Loss: -{sessionStats.cumulativeEvLossBB.toFixed(2)}bb ·{" "}
                {isOffline
                  ? "Offline"
                  : offlineStatus === "ready"
                  ? `${flightPack?.totalHands ?? FLIGHT_PACK_TARGET_HANDS}h Offline Ready`
                  : offlineStatus === "warning"
                  ? "Offline Cache Incomplete"
                  : `Preloading ${FLIGHT_PACK_TARGET_HANDS}h…`}
              </div>
            </div>
          </div>

          {/* Mode, Stack Depth & Bot Profile Controls */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Mode Switcher */}
            <div className="inline-flex rounded-lg bg-slate-900 p-0.5 border border-slate-800">
              <button
                type="button"
                onClick={() => handleResetSession("6max", stackDepthBB)}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  mode === "6max"
                    ? "bg-emerald-600 text-white shadow"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                6-Max Ring
              </button>
              <button
                type="button"
                onClick={() => handleResetSession("1v1", stackDepthBB)}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  mode === "1v1"
                    ? "bg-emerald-600 text-white shadow"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                1v1 Heads-Up
              </button>
            </div>

            {/* Stack Depth Selector */}
            <div className="inline-flex rounded-lg bg-slate-900 p-0.5 border border-slate-800 font-mono">
              {([20, 40, 100] as StackDepthBB[]).map((bb) => (
                <button
                  key={bb}
                  type="button"
                  onClick={() => handleResetSession(mode, bb)}
                  className={`px-2 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                    stackDepthBB === bb
                      ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  {bb}BB
                </button>
              ))}
            </div>

            {/* 1v1 Bot Profile Selector */}
            {mode === "1v1" && (
              <select
                value={botProfile}
                onChange={(e) => setBotProfile(e.target.value as BotProfile)}
                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-slate-200 focus:outline-none focus:border-emerald-500"
                title="1v1 Bot Strategy Profile (Public-Info Only)"
              >
                {BOT_PROFILE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    Bot: {opt.label}
                  </option>
                ))}
              </select>
            )}

            {/* Top-Up */}
            <button
              type="button"
              onClick={handleTopUp}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-amber-300 transition-colors cursor-pointer"
              title="Top up all stacks to full buy-in"
            >
              <Plus className="w-3.5 h-3.5" />
              Top-Up
            </button>

            {/* Reboot Game ($200) */}
            <button
              type="button"
              onClick={handleRebootGame}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-xs font-semibold text-rose-300 transition-colors cursor-pointer"
              title="Reboot game: reset all stacks to $200 (100BB), Hand #1, and session stats"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reboot ($200)
            </button>

            {/* Live GTO Matrix & Stats */}
            <button
              type="button"
              onClick={() => setShowLiveGtoModal(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/40 text-xs font-semibold text-indigo-300 transition-colors cursor-pointer"
            >
              <Grid3X3 className="w-3.5 h-3.5" />
              Range &amp; Stats
            </button>

            {/* Audit Gate Toggle */}
            <button
              type="button"
              onClick={() => setAuditGateEnabled((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                auditGateEnabled
                  ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
                  : "bg-slate-900 border-slate-700 text-slate-400"
              }`}
              title="Toggle per-action GTO Decision Audit Gate"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Audit {auditGateEnabled ? "ON" : "OFF"}
            </button>

            {/* Beginner / Pro Strictness Toggle */}
            <div
              className="inline-flex rounded-lg bg-slate-900 p-0.5 border border-slate-800 text-xs font-semibold"
              title="Beginner: 5% pot threshold & ±25% sizing tolerance. Pro: strict 2.5% GTO Wizard threshold & RNG roll."
            >
              <button
                type="button"
                onClick={() => setGradingMode("beginner")}
                className={`px-2 py-1 rounded-md transition-colors cursor-pointer ${
                  gradingMode === "beginner"
                    ? "bg-emerald-600 text-white shadow"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                Beginner
              </button>
              <button
                type="button"
                onClick={() => setGradingMode("pro")}
                className={`px-2 py-1 rounded-md transition-colors cursor-pointer ${
                  gradingMode === "pro"
                    ? "bg-indigo-600 text-white shadow"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                Pro
              </button>
            </div>

            {/* Zoom Controls */}
            <div className="hidden md:inline-flex items-center gap-1 bg-slate-900 border border-slate-800 rounded-lg px-1.5 py-1">
              <button
                type="button"
                onClick={() => setZoomPct((z) => Math.max(80, z - 10))}
                className="p-0.5 text-slate-400 hover:text-white cursor-pointer"
                title="Zoom Out"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="text-[11px] font-mono text-slate-300 w-9 text-center">
                {zoomPct}%
              </span>
              <button
                type="button"
                onClick={() => setZoomPct((z) => Math.min(115, z + 10))}
                className="p-0.5 text-slate-400 hover:text-white cursor-pointer"
                title="Zoom In"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Light / Dark Theme Toggle */}
            <button
              type="button"
              onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
              className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-amber-300 cursor-pointer"
              title={theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}
              aria-label={theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}
            >
              {theme === "dark" ? (
                <Sun className="w-4 h-4" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
            </button>

            {/* Sound Toggle */}
            <button
              type="button"
              onClick={() => setSoundEnabled((s) => !s)}
              className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 cursor-pointer"
              title={soundEnabled ? "Mute Sound Effects" : "Enable Sound Effects"}
            >
              {soundEnabled ? (
                <Volume2 className="w-4 h-4 text-emerald-400" />
              ) : (
                <VolumeX className="w-4 h-4 text-slate-500" />
              )}
            </button>

            {/* How To Play */}
            <button
              type="button"
              onClick={() => setShowHowToPlay(true)}
              className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 cursor-pointer"
              title="How to Play & GTO Engine Info"
            >
              <HelpCircle className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* ================================================================== */}
      {/* MAIN CONTENT: TABLE AREA + SIDEBAR                                 */}
      {/* ================================================================== */}
      <main className="flex-1 max-w-[1600px] w-full mx-auto p-2 sm:p-4 grid grid-cols-1 lg:grid-cols-12 gap-2 sm:gap-4">
        {/* LEFT/CENTER: FELT POKER TABLE + CONTROLS */}
        <div className="lg:col-span-9 flex flex-col gap-2 sm:gap-3">
          {/* Felt Casino Table */}
          <div
            className="table-stage-wrap relative w-full h-[465px] sm:h-auto sm:min-h-[580px] rounded-2xl sm:rounded-3xl border border-slate-800 bg-slate-900/90 overflow-hidden shadow-2xl flex items-center justify-center"
            style={{
              transform: `scale(${zoomPct / 100})`,
              transformOrigin: "top center",
            }}
          >
            {/* Ambient Felt Texture Oval */}
            <div
              className={`relative w-[88%] h-[82%] sm:w-[92%] sm:h-[78%] rounded-[999px] border-[8px] sm:border-[12px] flex flex-col items-center justify-center bg-cover bg-center ${
                theme === "light"
                  ? "border-[#4e2e14] shadow-[inset_0_0_50px_rgba(0,0,0,0.45),0_12px_32px_rgba(28,25,23,0.24)]"
                  : "border-amber-950/90 shadow-[inset_0_0_80px_rgba(0,0,0,0.85),0_20px_60px_rgba(0,0,0,0.8)]"
              }`}
              style={{
                backgroundImage:
                  theme === "light"
                    ? `radial-gradient(ellipse at center, rgba(30,97,67,0.90), rgba(18,61,42,0.97)), url(${pokerBg})`
                    : `radial-gradient(ellipse at center, rgba(16,85,56,0.72), rgba(6,44,30,0.92)), url(${pokerBg})`,
              }}
            >
              {/* Inner rail accent */}
              <div
                className={`absolute inset-2.5 sm:inset-3 rounded-[999px] border pointer-events-none ${
                  theme === "light" ? "border-amber-100/35" : "border-amber-400/20"
                }`}
              />

              {/* Center Stage: Street Badge, Pot & Chips, Community Board */}
              <div className="z-10 flex flex-col items-center gap-1.5 sm:gap-2.5 px-2 sm:px-4 text-center">
                <div className="flex items-center gap-1.5 sm:gap-2">
                  <span className="px-2 sm:px-2.5 py-0.5 rounded-full bg-slate-950/85 border border-emerald-500/40 text-[10px] sm:text-[11px] font-mono font-bold tracking-wider text-emerald-300 uppercase">
                    {tableState.stage === "ENDED" ? getReadableFinalStage(tableState) : tableState.stage}
                  </span>
                  <span className="px-2.5 sm:px-3 py-0.5 rounded-full bg-slate-950/90 border border-amber-400/50 text-[11px] sm:text-sm font-mono font-bold text-amber-300 shadow flex items-center gap-1.5">
                    <span>Pot: ${tableState.pot}</span>
                    <span className="text-amber-300/45">·</span>
                    <span className="text-slate-300 font-semibold">
                      {(() => {
                        const rawBb = tableState.config?.bigBlind;
                        const safeBb =
                          typeof rawBb === "number" && Number.isFinite(rawBb) && rawBb > 0
                            ? rawBb
                            : BIG_BLIND;
                        const potVal = Number.isFinite(tableState.pot) ? tableState.pot : 0;
                        const potBB = potVal / safeBb;
                        return `${potBB.toFixed(potVal % safeBb === 0 ? 0 : 1)}bb`;
                      })()}
                    </span>
                  </span>
                </div>

                {/* Side pots (if any) */}
                {tableState.sidePots.length > 1 && (
                  <div className="flex flex-wrap justify-center gap-1">
                    {tableState.sidePots.map((sp, i) => (
                      <span
                        key={i}
                        className="text-[9px] sm:text-[10px] font-mono px-1.5 sm:px-2 py-0.5 rounded bg-slate-950/80 border border-slate-700 text-slate-300"
                      >
                        {i === 0 ? "Main" : `Side ${i}`}: ${sp.amount}
                      </span>
                    ))}
                  </div>
                )}

                {/* Community Board */}
                <div className="flex items-center justify-center gap-1 sm:gap-2 min-h-[54px] sm:min-h-[82px]">
                  {tableState.board.length === 0 ? (
                    <div className="flex items-center gap-1 sm:gap-2 opacity-30">
                      {[0, 1, 2, 3, 4].map((slot) => (
                        <div
                          key={slot}
                          className="w-9 h-12 sm:w-12 sm:h-17 rounded-md sm:rounded-lg border-2 border-dashed border-emerald-300/40"
                        />
                      ))}
                    </div>
                  ) : (
                    tableState.board.map((card, idx) => (
                      <PlayingCard
                        key={`${card.rank}${card.suit}-${idx}`}
                        card={card}
                        size={isMobile ? "sm" : "md"}
                      />
                    ))
                  )}
                </div>

                {/* Hand Winner Pill (zero center chip stacks during active play) */}
                {tableState.handOver && tableState.payouts.length > 0 && (
                  <div className="mt-0.5 flex flex-wrap items-center justify-center gap-1">
                    {tableState.payouts.map((pay, idx) => {
                      const winnerPl = tableState.players.find(
                        (x) => x.id === pay.playerId
                      );
                      const displayAmt = getDisplayPayoutAmount(tableState, pay);
                      const shortHandName = pay.handName
                        ? pay.handName.split(",")[0]
                        : null;
                      return (
                        <div
                          key={`${pay.playerId}-${idx}`}
                          className="winner-pill-felt inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 py-0.5 sm:py-1 rounded-full bg-amber-500/20 border border-amber-400/75 text-[10px] sm:text-xs font-bold text-amber-200 shadow-[0_0_20px_rgba(251,191,36,0.35)] backdrop-blur-sm whitespace-nowrap"
                        >
                          <span aria-hidden="true">🏆</span>
                          <strong className="text-amber-300">
                            {winnerPl?.name ?? pay.playerId}
                          </strong>
                          <strong className="font-mono text-emerald-300">
                            +${displayAmt}
                          </strong>
                          {shortHandName && (
                            <>
                              <span className="text-amber-300/60">·</span>
                              <span className="text-amber-100 font-semibold">
                                {shortHandName}
                              </span>
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Animated Flying Chips */}
              <AnimatePresence>
                {flyingChips.map((chip) => {
                  const pos = seatCoords[chip.seatIndex] ?? { left: "50%", top: "80%" };
                  return (
                    <motion.div
                      key={chip.id}
                      initial={{ left: pos.left, top: pos.top, opacity: 1, scale: 1 }}
                      animate={{ left: "50%", top: "48%", opacity: 0.2, scale: 0.75 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.55, ease: "easeOut" }}
                      className="absolute z-20 -translate-x-1/2 -translate-y-1/2 pointer-events-none flex items-center gap-1"
                    >
                      <PokerChipSingle color="green" />
                      <span className="text-[10px] font-mono font-bold text-amber-300 bg-slate-950/90 px-1 rounded">
                        ${chip.amount}
                      </span>
                    </motion.div>
                  );
                })}
              </AnimatePresence>
              {/* On-Felt Bet & Blind Chips */}
              {heroPublicView.players.map((p: PublicPlayerView) => {
                const chipPos = feltChipCoords[p.seatIndex];
                const blindTag = getBlindTag(
                  p,
                  tableState.stage,
                  heroPublicView.actionHistory
                );
                const chipBg =
                  blindTag === "SB"
                    ? "bg-sky-500 border-sky-200"
                    : blindTag === "BB"
                    ? "bg-amber-400 border-amber-100"
                    : p.currentBet >= 8
                    ? "bg-rose-500 border-rose-200"
                    : "bg-emerald-500 border-emerald-200";
                const pillTone =
                  blindTag === "SB"
                    ? "bg-sky-950/95 text-sky-200 border-sky-400/60"
                    : blindTag === "BB"
                    ? "bg-amber-950/95 text-amber-200 border-amber-400/60"
                    : "bg-slate-950/95 text-amber-300 border-emerald-400/50";
                const chipLabel = blindTag
                  ? `${blindTag} $${p.currentBet}`
                  : `$${p.currentBet}`;

                return (
                  <React.Fragment key={`felt-${p.id}`}>
                    {p.currentBet > 0 && chipPos && (
                      <div
                        style={{ left: chipPos.left, top: chipPos.top }}
                        className="absolute -translate-x-1/2 -translate-y-1/2 z-20 pointer-events-none"
                      >
                        <div
                          className={`inline-flex items-center gap-1 sm:gap-1.5 px-1.5 sm:px-2 py-0.5 rounded-full border ${pillTone} shadow-lg`}
                        >
                          <span className="relative flex items-center">
                            <span
                              className={`w-3 h-3 sm:w-3.5 sm:h-3.5 rounded-full ${chipBg} border-2 border-dashed shadow inline-block`}
                            />
                            {p.currentBet >= 5 && (
                              <span
                                className={`w-3 h-3 sm:w-3.5 sm:h-3.5 rounded-full ${chipBg} border-2 border-dashed shadow inline-block -ml-2`}
                              />
                            )}
                          </span>
                          <span className="text-[10px] sm:text-[11px] font-mono font-bold whitespace-nowrap">
                            {chipLabel}
                          </span>
                        </div>
                      </div>
                    )}
                  </React.Fragment>
                );
              })}
            </div>

            {/* Player Seats Positioned Around Table */}
            {(() => {
              const finalActiveIds = tableState.handOver
                ? getFinalActivePlayerIds(tableState)
                : new Set<string>();
              return heroPublicView.players.map((p: PublicPlayerView) => {
              const coord = seatCoords[p.seatIndex] ?? { left: "50%", top: "50%" };
              const isActive =
                !tableState.handOver &&
                tableState.activePlayerIndex === p.seatIndex;
              const isWinner =
                tableState.handOver && tableState.winnerIds.includes(p.id);
              const isFinalActive = tableState.handOver && finalActiveIds.has(p.id);
              const dimNonWinner = tableState.handOver && !isWinner && !isFinalActive;
              const winnerPayouts = isWinner
                ? tableState.payouts.filter((pay) => pay.playerId === p.id)
                : [];
              const winnerAmount = winnerPayouts.reduce(
                (sum, pay) => sum + getDisplayPayoutAmount(tableState, pay),
                0
              );
              const winnerHandDesc = winnerPayouts.find(
                (pay) => pay.handName
              )?.handName;
              const revealedCards =
                p.holeCards && p.holeCards.length === 2
                  ? p.holeCards
                  : isFinalActive
                  ? tableState.players.find((pl) => pl.id === p.id)?.holeCards ?? null
                  : null;
              const showCards = Boolean(revealedCards && revealedCards.length === 2);
              const actionPill = getSeatActionPill(
                p,
                heroPublicView.actionHistory,
                tableState.stage
              );

              return (
                <div
                  key={p.id}
                  style={{ left: coord.left, top: coord.top }}
                  className={`absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center gap-0.5 sm:gap-1 transition-all ${
                    isWinner ? "z-30" : "z-20"
                  }`}
                >
                  {/* Winner Badge OR Current-Street Action Pill */}
                  {isWinner ? (
                    <div className="mb-0.5 px-2 sm:px-2.5 py-0.5 rounded-full bg-gradient-to-r from-amber-400 to-yellow-300 text-slate-950 border border-white text-[9px] sm:text-[11px] font-mono font-black tracking-wide shadow-[0_0_18px_rgba(251,191,36,0.85)] whitespace-nowrap">
                      🏆 WIN{winnerAmount > 0 ? ` +$${winnerAmount}` : ""}
                    </div>
                  ) : (
                    actionPill &&
                    !isActive && (
                      <div
                        className={`px-1.5 sm:px-2 py-0.5 rounded-full border text-[9px] sm:text-[10px] font-mono font-bold tracking-wide shadow backdrop-blur-sm whitespace-nowrap ${
                          dimNonWinner ? "opacity-50" : ""
                        } ${actionPill.className}`}
                      >
                        {actionPill.label}
                      </div>
                    )
                  )}

                  {/* Hole Cards */}
                  <div
                    className={`flex items-center -space-x-2 transition-all ${
                      p.folded && !showCards
                        ? "opacity-35 scale-90"
                        : dimNonWinner
                        ? "opacity-45"
                        : ""
                    }`}
                  >
                    {showCards ? (
                      revealedCards!.map((c, idx) => (
                        <PlayingCard
                          key={idx}
                          card={c}
                          size={
                            p.isHero
                              ? isMobile
                                ? "sm"
                                : "md"
                              : isMobile
                              ? "xs"
                              : "sm"
                          }
                          highlight={isWinner}
                        />
                      ))
                    ) : (
                      <>
                        <PlayingCard hidden size={isMobile ? "xs" : "sm"} />
                        <PlayingCard hidden size={isMobile ? "xs" : "sm"} />
                      </>
                    )}
                  </div>

                  {/* Seat Badge */}
                  <div
                    className={[
                      "relative min-w-[90px] max-w-[106px] sm:min-w-[126px] sm:max-w-none rounded-lg sm:rounded-xl px-1.5 py-1 sm:px-2.5 sm:py-1.5 border backdrop-blur-md transition-all shadow-lg",
                      isWinner
                        ? "bg-gradient-to-b from-amber-900/95 to-slate-950/95 border-amber-300 ring-2 ring-amber-400 shadow-[0_0_28px_rgba(251,191,36,0.75)] scale-105"
                        : isActive
                        ? "bg-slate-900/95 border-emerald-400 ring-2 ring-emerald-400/50"
                        : p.folded
                        ? "bg-slate-950/75 border-slate-800 opacity-45"
                        : dimNonWinner
                        ? "bg-slate-900/80 border-slate-700 opacity-50"
                        : "bg-slate-900/90 border-slate-700",
                    ].join(" ")}
                  >
                    {tableState.buttonSeatIndex === p.seatIndex && (
                      <div
                        title="Dealer Button"
                        className={`absolute -top-2.5 ${
                          p.seatIndex === 4 || p.seatIndex === 5
                            ? "-left-2.5"
                            : "-right-2.5"
                        } z-30 w-5 h-5 sm:w-6 sm:h-6 rounded-full border-2 border-amber-400 flex items-center justify-center text-slate-950 font-black text-[9px] sm:text-[11px] shadow-lg pointer-events-none`}
                        style={{
                          background:
                            "radial-gradient(circle at 32% 30%, #ffffff 0%, #f8fafc 45%, #cbd5e1 100%)",
                        }}
                      >
                        D
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-1 sm:gap-2 text-[10px] sm:text-xs">
                      <span
                        className={`font-bold truncate ${
                          isWinner ? "text-amber-200" : "text-white"
                        }`}
                      >
                        {p.name}
                      </span>
                      <span className="text-[9px] sm:text-[10px] font-mono px-1 sm:px-1.5 py-0.2 rounded bg-slate-800 text-emerald-300 border border-slate-700 shrink-0">
                        {p.position}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[10px] sm:text-[11px] font-mono mt-0.5">
                      <span className="text-amber-300 font-bold">
                        ${p.stack}
                      </span>
                      {isWinner && winnerAmount > 0 ? (
                        <span className="text-emerald-300 text-[9px] sm:text-[10px] font-extrabold">
                          +${winnerAmount}
                        </span>
                      ) : p.folded ? (
                        <span className="text-rose-400 text-[9px] sm:text-[10px] uppercase font-bold">
                          Fold
                        </span>
                      ) : p.allIn ? (
                        <span className="text-rose-300 text-[9px] sm:text-[10px] uppercase font-bold">
                          All-In
                        </span>
                      ) : (
                        <span className="text-slate-500 text-[9px] sm:text-[10px]">
                          {(p.stack / BIG_BLIND).toFixed(0)}bb
                        </span>
                      )}
                    </div>
                    {isWinner && winnerHandDesc ? (
                      <div className="mt-0.5 sm:mt-1 text-[9px] sm:text-[10px] font-semibold text-amber-200 truncate text-center border-t border-amber-500/40 pt-0.5 max-w-[100px] sm:max-w-[150px]">
                        {winnerHandDesc}
                      </div>
                    ) : (
                      p.isHero &&
                      heroHandLabel && (
                        <div className="mt-0.5 text-[9px] sm:text-[10px] font-mono text-emerald-300/90 truncate text-center border-t border-slate-800 pt-0.5">
                          {heroHandLabel}
                        </div>
                      )
                    )}
                  </div>
                </div>
              );
            });
            })()}
          </div>

          {/* ============================================================== */}
          {/* HERO ACTION BAR OR FAST-FORWARD / NEXT HAND BAR                */}
          {/* ============================================================== */}
          <div className="bg-slate-900/95 border border-slate-800 rounded-2xl p-2.5 sm:p-3.5 shadow-xl">
            {tableState.handOver ? (
              <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
                <div className="flex items-center gap-2">
                  <CheckCircle className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-400 shrink-0" />
                  <div>
                    <div className="text-xs sm:text-sm font-bold text-white">
                      Hand #{tableState.handNumber} Complete —{" "}
                      {formatWinnerLabel(tableState)}
                    </div>
                    <div className="text-[11px] sm:text-xs text-slate-400 font-mono">
                      {(() => {
                        const payoutParts = tableState.payouts.map((pay) => {
                          const pl = tableState.players.find(
                            (x) => x.id === pay.playerId
                          );
                          const displayAmt = getDisplayPayoutAmount(tableState, pay);
                          const botCards =
                            pl && pl.id !== HERO_ID && pl.holeCards.length === 2
                              ? ` [${pl.holeCards.map(formatCardEmoji).join(" ")}]`
                              : "";
                          return `${pl?.name ?? pay.playerId}: +$${displayAmt}${botCards}${
                            pay.handName ? ` (${pay.handName})` : ""
                          }`;
                        });
                        const finalActiveIds = getFinalActivePlayerIds(tableState);
                        const isShowdown = tableState.payouts.some((p) =>
                          Boolean(p.handName)
                        );
                        const otherFinalActive = tableState.players
                          .filter(
                            (p) =>
                              p.id !== HERO_ID &&
                              finalActiveIds.has(p.id) &&
                              !tableState.winnerIds.includes(p.id) &&
                              p.holeCards.length === 2
                          )
                          .map((p) => {
                            const cards = p.holeCards.map(formatCardEmoji).join(" ");
                            const handNm =
                              tableState.board.length >= 3
                                ? ` (${evaluate7Cards(p.holeCards, tableState.board).rankName})`
                                : "";
                            const prefix = isShowdown ? "Beat" : "Folded";
                            return `${prefix} ${p.name} [${cards}]${handNm}`;
                          });
                        payoutParts.push(...otherFinalActive);
                        return payoutParts.join(" · ");
                      })()}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleDealNextHand}
                  className="inline-flex items-center gap-1.5 sm:gap-2 px-4 py-2 sm:px-5 sm:py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs sm:text-sm font-bold text-white shadow-lg shadow-emerald-950/40 transition-colors cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                  Deal Next Hand
                </button>
              </div>
            ) : heroPlayer?.folded ? (
              <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
                <div className="text-xs sm:text-sm text-slate-300">
                  You folded this hand. Bots are playing out the remaining streets…
                </div>
                <button
                  type="button"
                  onClick={handleFastForward}
                  className="inline-flex items-center gap-1.5 sm:gap-2 px-3.5 py-2 sm:px-4 rounded-xl bg-amber-600 hover:bg-amber-500 text-xs sm:text-sm font-bold text-white shadow transition-colors cursor-pointer"
                >
                  <FastForward className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                  Fast-Forward to Showdown
                </button>
              </div>
            ) : isHeroTurn && legalActions ? (
              <div className="space-y-2 sm:space-y-3">
                {/* Primary Action Buttons */}
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                  {legalActions.canFold && (
                    <button
                      type="button"
                      onClick={() => handleHeroActionClick("FOLD")}
                      className="px-3 py-2 sm:px-4 sm:py-2.5 rounded-xl bg-rose-600/90 hover:bg-rose-500 text-xs sm:text-sm font-bold text-white shadow transition-colors cursor-pointer"
                    >
                      Fold
                    </button>
                  )}

                  {legalActions.canCheck && (
                    <button
                      type="button"
                      onClick={() => handleHeroActionClick("CHECK")}
                      className="px-3.5 py-2 sm:px-5 sm:py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-xs sm:text-sm font-bold text-white shadow transition-colors cursor-pointer"
                    >
                      Check
                    </button>
                  )}

                  {legalActions.canLimp && (
                    <button
                      type="button"
                      onClick={() => handleHeroActionClick("LIMP")}
                      className="px-3.5 py-2 sm:px-5 sm:py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-xs sm:text-sm font-bold text-white shadow transition-colors cursor-pointer"
                    >
                      Limp ${legalActions.callAmount}
                    </button>
                  )}

                  {!legalActions.canLimp && legalActions.canCall && (
                    <button
                      type="button"
                      onClick={() => handleHeroActionClick("CALL")}
                      className="px-3.5 py-2 sm:px-5 sm:py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-xs sm:text-sm font-bold text-white shadow transition-colors cursor-pointer"
                    >
                      {!legalActions.canBet &&
                      !legalActions.canRaise &&
                      legalActions.canAllIn
                        ? `Call All-In ($${legalActions.callAmount})`
                        : `Call $${legalActions.callAmount}`}
                    </button>
                  )}

                  {(legalActions.canBet || legalActions.canRaise) && (
                    <button
                      type="button"
                      onClick={() =>
                        handleHeroActionClick(
                          legalActions.canBet ? "BET" : "RAISE",
                          clampedBetTo
                        )
                      }
                      className="px-3.5 py-2 sm:px-5 sm:py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs sm:text-sm font-bold text-white shadow transition-colors cursor-pointer"
                    >
                      {legalActions.canBet ? "Bet" : "Raise"} to ${clampedBetTo}
                    </button>
                  )}

                  {legalActions.canAllIn &&
                    !(
                      !legalActions.canLimp &&
                      legalActions.canCall &&
                      !legalActions.canBet &&
                      !legalActions.canRaise
                    ) && (
                      <button
                        type="button"
                        onClick={() =>
                          handleHeroActionClick("ALL_IN", legalActions.allInTo)
                        }
                        className="px-3 py-2 sm:px-4 sm:py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-xs sm:text-sm font-bold text-white shadow transition-colors cursor-pointer"
                      >
                        All-In (${legalActions.allInTo})
                      </button>
                    )}
                </div>

                {/* Quick-Bet Presets & Clamped Sizing Slider */}
                {(legalActions.canBet || legalActions.canRaise) && (
                  <div className="flex flex-wrap items-center gap-2 sm:gap-3 pt-1.5 sm:pt-2 border-t border-slate-800">
                    <div className="flex items-center gap-1.5">
                      {quickBetPresets.map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => setBetSliderValue(preset.target)}
                          className={`px-2.5 py-1 rounded-lg text-xs font-mono font-semibold border transition-colors cursor-pointer ${
                            clampedBetTo === preset.target
                              ? "bg-emerald-500/20 border-emerald-400 text-emerald-300"
                              : "bg-slate-800 border-slate-700 text-slate-300 hover:text-white"
                          }`}
                        >
                          {preset.label} (${preset.target})
                        </button>
                      ))}
                    </div>

                    <div className="flex-1 min-w-[180px] flex items-center gap-2.5">
                      <span className="text-[11px] font-mono text-slate-400">
                        ${legalActions.canBet ? legalActions.minBetTo : legalActions.minRaiseTo}
                      </span>
                      <input
                        type="range"
                        min={
                          legalActions.canBet
                            ? legalActions.minBetTo
                            : legalActions.minRaiseTo
                        }
                        max={legalActions.maxBetTo}
                        step={1}
                        value={clampedBetTo}
                        onChange={(e) => setBetSliderValue(Number(e.target.value))}
                        className="flex-1 accent-emerald-500 cursor-pointer"
                      />
                      <span className="text-[11px] font-mono text-slate-400">
                        ${legalActions.maxBetTo}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="text-sm text-slate-400 font-mono flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                Waiting for{" "}
                {tableState.players[tableState.activePlayerIndex]?.name ?? "bot"}{" "}
                to act…
              </div>
            )}
          </div>

          {/* ============================================================== */}
          {/* POST-HAND PERFORMANCE REVIEW & STEP-BY-STEP REPLAYER           */}
          {/* ============================================================== */}
          {tableState.handOver && postHandReview && (
            <div className="bg-slate-900/95 border border-slate-800 rounded-2xl p-3.5 sm:p-4 space-y-3 shadow-2xl">
              {/* Compact Review Header */}
              <div className="flex items-center justify-between gap-3 border-b border-slate-800 pb-2.5">
                <h2 className="text-sm sm:text-base font-display font-bold text-white flex items-center gap-2">
                  <BarChart3 className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-400 shrink-0" />
                  Post-Hand GTO Review
                </h2>
                <div className="flex items-center gap-2.5">
                  <div className="text-right font-mono leading-tight">
                    <div className="text-[10px] text-slate-400">
                      EV: -{postHandReview.totalEvLossBB.toFixed(2)}bb
                    </div>
                    <div className="text-sm sm:text-base font-bold text-emerald-400">
                      {postHandReview.score}/100
                    </div>
                  </div>
                  <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-400/50 flex items-center justify-center font-display font-black text-lg text-emerald-300">
                    {postHandReview.letterGrade}
                  </div>
                </div>
              </div>

              {/* 1. GTO Takeaway (highest value first, no scrolling past recap/empty cards) */}
              <div className="bg-white rounded-xl p-3 border border-slate-200">
                <div className="text-[11px] font-bold uppercase tracking-wider text-amber-600 mb-1">
                  GTO Takeaway
                </div>
                <MarkdownRenderer content={postHandReview.takeawayMd} />
              </div>

              {/* 2. Unified Street-by-Street Moves (merges Good Play + Bad Play, click to inspect) */}
              {decisionSteps.length > 0 && (
                <div className="bg-white rounded-xl p-3 border border-slate-200 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-600">
                      Your Moves ({decisionSteps.length})
                    </span>
                    <span className="text-[10px] text-slate-500">
                      Tap a street to inspect or retry
                    </span>
                  </div>
                  <div className="space-y-1">
                    {decisionSteps.map((s, idx) => {
                      const sBb = Math.max(s.publicView.bigBlind, 1);
                      const sClose = isCloseAltLine(s.heroAction.action, s.grade);
                      const isOpt =
                        (s.grade.tier === "OPTIMAL" || s.grade.tier === "INACCURACY") &&
                        !sClose;
                      const badgeCls = isOpt
                        ? "bg-emerald-500/15 text-emerald-700 border-emerald-500/30"
                        : sClose
                        ? "bg-sky-500/15 text-sky-700 border-sky-500/30"
                        : s.grade.tier === "BLUNDER"
                        ? "bg-rose-500/15 text-rose-700 border-rose-500/30"
                        : "bg-amber-500/15 text-amber-700 border-amber-500/30";
                      const badgeTxt = isOpt
                        ? "OPTIMAL"
                        : sClose
                        ? "CLOSE"
                        : s.grade.tier;
                      const playedStr = formatActionWithBB(
                        s.heroAction.action,
                        s.heroAction.amount,
                        sBb
                      );
                      const optStr = formatOptimalWithBB(
                        s.grade.optimalAction,
                        s.grade.optimalSizingBB,
                        sBb
                      );
                      const showOptDiff = !isOpt && playedStr !== optStr;
                      const isSelected = idx === replayStepIdx;
                      return (
                        <button
                          key={s.stepIndex}
                          type="button"
                          onClick={() => setReplayStepIdx(idx)}
                          className={`w-full text-left flex flex-wrap items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs transition-colors cursor-pointer ${
                            isSelected
                              ? "bg-indigo-50 border-indigo-400"
                              : "bg-slate-50/70 border-slate-200 hover:bg-slate-100/80"
                          }`}
                        >
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            <span className="font-mono font-bold text-[10px] text-slate-500 w-14 shrink-0">
                              {s.stage}
                            </span>
                            <span className="font-mono font-semibold text-slate-900">
                              {playedStr}
                            </span>
                            {showOptDiff && (
                              <span className="text-[11px] text-slate-500 font-mono">
                                → {optStr}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0 font-mono text-[10px]">
                            <span className="text-slate-500">
                              {(s.grade.actionFrequency * 100).toFixed(0)}%
                            </span>
                            {s.grade.evLossBB > 0 && (
                              <span className="text-rose-600 font-semibold">
                                -{s.grade.evLossBB.toFixed(2)}bb
                              </span>
                            )}
                            <span
                              className={`px-1.5 py-0.5 rounded border font-bold ${badgeCls}`}
                            >
                              {badgeTxt}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 3. Compact Step-by-Step Replayer & Retry */}
              {decisionSteps.length > 0 && activeReplayerStep && (
                <div className="bg-slate-950/90 border border-slate-800 rounded-xl p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-slate-200">
                      <History className="w-3.5 h-3.5 text-indigo-400" />
                      <span>
                        {activeReplayerStep.stage} ({replayStepIdx + 1}/{decisionSteps.length})
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={replayStepIdx <= 0}
                        onClick={() => setReplayStepIdx((i) => Math.max(0, i - 1))}
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 cursor-pointer"
                        title="Previous Decision"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={replayStepIdx >= decisionSteps.length - 1}
                        onClick={() =>
                          setReplayStepIdx((i) =>
                            Math.min(decisionSteps.length - 1, i + 1)
                          )
                        }
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 cursor-pointer"
                        title="Next Decision"
                      >
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRedoFromStep(replayStepIdx)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-bold text-white transition-colors cursor-pointer"
                        title="Rewind the table back to this exact decision so you can play a different move"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Try Again from{" "}
                        {activeReplayerStep.stage.charAt(0) +
                          activeReplayerStep.stage.slice(1).toLowerCase()}
                      </button>
                    </div>
                  </div>

                  {(() => {
                    const stepBb = Math.max(activeReplayerStep.publicView.bigBlind, 1);
                    const stepIsClose = isCloseAltLine(
                      activeReplayerStep.heroAction.action,
                      activeReplayerStep.grade
                    );
                    const stepIsOpt =
                      (activeReplayerStep.grade.tier === "OPTIMAL" ||
                        activeReplayerStep.grade.tier === "INACCURACY") &&
                      !stepIsClose;
                    const stepVerdictLabel = stepIsClose
                      ? "CLOSE (ALT LINE)"
                      : stepIsOpt
                      ? "OPTIMAL"
                      : activeReplayerStep.grade.tier;
                    const stepVerdictColor = stepIsClose
                      ? "text-sky-300"
                      : activeReplayerStep.grade.tier === "BLUNDER"
                      ? "text-rose-300"
                      : activeReplayerStep.grade.tier === "MISTAKE"
                      ? "text-amber-300"
                      : "text-emerald-300";
                    const playedStr = formatActionWithBB(
                      activeReplayerStep.heroAction.action,
                      activeReplayerStep.heroAction.amount,
                      stepBb
                    );
                    const optStr = formatOptimalWithBB(
                      activeReplayerStep.grade.optimalAction,
                      activeReplayerStep.grade.optimalSizingBB,
                      stepBb
                    );
                    const stepPlain = buildPlainEnglishCoaching(
                      activeReplayerStep.publicView,
                      activeReplayerStep.heroAction,
                      activeReplayerStep.gtoResult,
                      activeReplayerStep.grade
                    );
                    return (
                      <>
                        <div className="text-[11px] font-mono text-slate-300 flex flex-wrap items-center gap-x-2.5 gap-y-1">
                          <strong className={stepVerdictColor}>
                            {stepVerdictLabel}
                            {activeReplayerStep.grade.evLossBB > 0
                              ? ` (-${activeReplayerStep.grade.evLossBB.toFixed(2)}bb)`
                              : ""}
                          </strong>
                          <span className="text-slate-600">·</span>
                          <span>
                            Played <strong className="text-amber-300">{playedStr}</strong>
                            {playedStr !== optStr && (
                              <>
                                {" "}
                                → GTO <strong className="text-emerald-300">{optStr}</strong>
                              </>
                            )}
                          </span>
                        </div>
                        <p className="text-xs text-slate-200 leading-relaxed">
                          {stepPlain.headline}
                          {!stepIsOpt && stepPlain.whyBullets[0] && (
                            <span className="text-slate-400">
                              {" "}
                              {stepPlain.whyBullets[0].body}
                            </span>
                          )}
                        </p>
                      </>
                    );
                  })()}
                </div>
              )}
            </div>
          )}
        </div>

        {/* RIGHT SIDEBAR: CURRENT HAND ACTION LOG (with click-to-retry on Hero moves) */}
        <aside className="lg:col-span-3 bg-slate-900/95 border border-slate-800 rounded-2xl p-3.5 flex flex-col max-h-[760px] shadow-xl">
          <div className="border-b border-slate-800 pb-2.5 mb-2.5 space-y-1">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                <History className="w-4 h-4 text-emerald-400" />
                Hand #{tableState.handNumber} Action Log
              </h2>
              <span className="text-[10px] font-mono text-slate-500">
                {logs.length} {logs.length === 1 ? "move" : "moves"}
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              Current hand only · Click <strong className="text-slate-200">Retry</strong> on any of your moves to replay from that spot.
            </p>
          </div>

          <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
            {logs.length === 0 ? (
              <div className="text-xs text-slate-500 italic py-4 text-center">
                Hand #{tableState.handNumber} started. Waiting for actions…
              </div>
            ) : (
              [...logs].reverse().map((entry) => {
                const canRewindHere =
                  entry.stepIndex !== undefined &&
                  Boolean(decisionSteps[entry.stepIndex]);
                return (
                  <div
                    key={entry.id}
                    className={`text-xs rounded-lg px-2.5 py-1.5 border ${
                      canRewindHere
                        ? "bg-slate-950/90 border-indigo-500/35"
                        : "bg-slate-950/70 border-slate-800/80"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-slate-500">
                      <span>{entry.street}</span>
                      <div className="flex items-center gap-2">
                        {entry.tier && (
                          <span
                            className={
                              entry.tier === "OPTIMAL"
                                ? "text-emerald-400 font-bold"
                                : entry.tier === "BLUNDER"
                                ? "text-rose-400 font-bold"
                                : entry.tier === "CLOSE"
                                ? "text-sky-400 font-bold"
                                : "text-amber-400 font-bold"
                            }
                          >
                            {entry.tier === "CLOSE" ? "CLOSE (ALT LINE)" : entry.tier}
                          </span>
                        )}
                        {canRewindHere && (
                          <button
                            type="button"
                            onClick={() => handleRedoFromStep(entry.stepIndex!)}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-600/20 hover:bg-indigo-600/35 border border-indigo-500/40 text-[10px] font-sans font-semibold text-indigo-300 transition-colors cursor-pointer"
                            title={`Rewind Hand #${tableState.handNumber} back to this ${entry.street.toLowerCase()} decision`}
                          >
                            <RotateCcw className="w-2.5 h-2.5" />
                            Retry
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="text-slate-200 mt-0.5">
                      <strong className="text-slate-100">{entry.actor}:</strong>{" "}
                      {entry.text}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>
      </main>

      {/* ================================================================== */}
      {/* PER-ACTION GTO DECISION AUDIT GATE MODAL                           */}
      {/* ================================================================== */}
      {pendingAudit && (
        <GTOAuditPanel
          view={pendingAudit.publicView}
          heroAction={pendingAudit.heroAction}
          gtoResult={pendingAudit.gtoResult}
          grade={pendingAudit.grade}
          rngRoll={pendingAudit.rngRoll}
          gradingMode={gradingMode}
          onContinue={handleConfirmAudit}
          onUndo={handleUndoAudit}
        />
      )}

      {/* ================================================================== */}
      {/* ON-DEMAND LIVE 13x13 RANGE MATRIX & MACRO STATS MODAL              */}
      {/* ================================================================== */}
      {showLiveGtoModal && liveGtoAnalysis && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto">
          <div className="w-full max-w-4xl bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl overflow-hidden my-auto">
            <div className="px-4 py-3 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
              <div className="text-sm font-bold text-white flex items-center gap-2">
                <Grid3X3 className="w-4 h-4 text-emerald-400" />
                Live GTO Range Matrix &amp; Macro Stats
              </div>
              <button
                type="button"
                onClick={() => setShowLiveGtoModal(false)}
                className="p-1 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-4 max-h-[78vh] overflow-y-auto">
              <RangeMatrix13x13
                matrix={liveGtoAnalysis.matrix}
                heroHand={liveGtoAnalysis.heroCanonical}
                spotLabel={liveGtoAnalysis.spotLabel}
                sourceTag={liveGtoAnalysis.gtoResult.sourceTag}
                postflopContext={liveGtoAnalysis.postflopContext}
              />
              <MacroStatsPanel
                gtoResult={liveGtoAnalysis.gtoResult}
                blockerScore={liveGtoAnalysis.blockerScore}
                toCall={heroPublicView.toCall}
                pot={heroPublicView.pot}
                effectiveStackBB={liveGtoAnalysis.effStackBB}
                spotLabel={liveGtoAnalysis.spotLabel}
              />
            </div>
          </div>
        </div>
      )}

      {/* ================================================================== */}
      {/* HOW TO PLAY MODAL                                                  */}
      {/* ================================================================== */}
      {showHowToPlay && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl overflow-hidden">
            <div className="px-4 py-3 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <HelpCircle className="w-4 h-4 text-emerald-400" />
                How to Play — GTO Poker Trainer
              </h2>
              <button
                type="button"
                onClick={() => setShowHowToPlay(false)}
                className="p-1 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 text-xs sm:text-sm text-slate-300 space-y-3 leading-relaxed">
              <p>
                <strong>6-Max Ring &amp; 1v1 Heads-Up:</strong> Switch between a full
                6-handed table (<code className="text-emerald-300">UTG–BB</code>) and
                Heads-Up (<code className="text-emerald-300">BTN/SB vs BB</code>) at
                <code className="text-amber-300"> 20BB / 40BB / 100BB</code> effective stacks.
              </p>
              <p>
                <strong>Genuine Solver-Backed GTO Engine:</strong> Bots sample strictly
                from public game state (<code className="text-emerald-300">PublicGameView</code>)
                with zero hidden-card peeking, using 169-hand preflop mixed-strategy matrices
                and a 1,326-combo Bayesian postflop range &amp; equity engine.
              </p>
              <p>
                <strong>GTO Audit Gate &amp; Replayer:</strong> Every Hero action is graded
                with a clean 3-tier framework (<code className="text-emerald-300">OPTIMAL</code>,{" "}
                <code className="text-amber-300">MISTAKE</code>,{" "}
                <code className="text-rose-300">BLUNDER</code>) defaulting to{" "}
                <strong>Beginner Mode (5% pot tolerance)</strong> with an optional{" "}
                <strong>Pro Mode (2.5%)</strong> toggle in Settings. Undo any move
                immediately or use <strong>Redo from Step</strong> after the hand to
                replay exact spots.
              </p>
              <p>
                <strong>Offline Airplane Mode:</strong> The app automatically preloads{" "}
                <strong>200 unique hands</strong> and caches all assets on startup so you
                can play seamlessly without internet — your progress and current hand
                auto-save on your device.
              </p>
              <div className="pt-2 flex justify-end">
                <button
                  type="button"
                  onClick={() => setShowHowToPlay(false)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white cursor-pointer"
                >
                  Got It
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
