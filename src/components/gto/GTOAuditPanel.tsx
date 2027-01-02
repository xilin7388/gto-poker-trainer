import React, { useMemo, useState } from "react";
import {
  CheckCircle2,
  AlertTriangle,
  XOctagon,
  RotateCcw,
  ArrowRight,
  BarChart3,
  Grid3X3,
  HelpCircle,
  ShieldCheck,
} from "lucide-react";
import type {
  ActionType,
  CanonicalHand,
  GTODecisionResult,
  GTOGradeTier,
  HeroActionGrade,
  Position,
  Position6Max,
  PreflopFrequencies,
} from "../../types";
import type { PlayerActionInput, PublicGameView } from "../../lib/engine";
import {
  getPreflopRangeMatrix,
  toCanonicalHand,
  type PreflopScenario,
} from "../../lib/gto/preflop";
import { calcBlockerScore, projectRangeToMatrix13x13 } from "../../lib/gto/postflop";
import {
  buildPlainEnglishCoaching,
  reconstructPlayerRange,
} from "../../lib/gto/pipeline";
import {
  MacroStatsPanel,
  RangeMatrix13x13,
  isUnopenedPreflopRfi,
  type PostflopRangeContext,
} from "./RangeMatrix13x13";

const PREFLOP_ORDER_6MAX: Readonly<Record<Position6Max, number>> = {
  UTG: 0,
  HJ: 1,
  CO: 2,
  BTN: 3,
  SB: 4,
  BB: 5,
};

/**
 * Safely derives the relevant 13x13 preflop range matrix for Hero's current spot.
 * Works on both preflop and postflop (displaying Hero's preflop entry range for context).
 */
export function derivePreflopMatrixForView(view: PublicGameView): {
  matrix: Record<CanonicalHand, PreflopFrequencies>;
  spotLabel: string;
} {
  const bb = Number.isFinite(view.bigBlind) && view.bigBlind > 0 ? view.bigBlind : 1;
  const hero = view.players.find((p) => p.id === view.viewerPlayerId);
  const heroPos: Position =
    hero?.position ?? view.viewerPosition ?? (view.mode === "1v1" ? "BTN_SB" : "BTN");

  let rawEffStackBB: number;
  if (hero) {
    const heroTotal = hero.stack + hero.totalCommitted;
    const activeVillains = view.players.filter(
      (p) => !p.folded && p.id !== view.viewerPlayerId
    );
    if (activeVillains.length === 0) {
      rawEffStackBB = heroTotal / bb;
    } else {
      const maxVillainTotal = Math.max(
        ...activeVillains.map((v) => v.stack + v.totalCommitted)
      );
      rawEffStackBB = Math.min(heroTotal, maxVillainTotal) / bb;
    }
  } else {
    rawEffStackBB = view.effectiveStack / bb;
  }
  const effStackBB =
    Number.isFinite(rawEffStackBB) && rawEffStackBB > 0
      ? Math.max(1, Math.round(rawEffStackBB))
      : 100;

  const preflopActions = view.actionHistory.filter((a) => a.street === "PREFLOP");
  const raises = preflopActions.filter(
    (a) =>
      (a.action === "RAISE" || a.action === "BET" || a.action === "ALL_IN") &&
      a.totalBet > bb
  );
  const limps = preflopActions.filter(
    (a) => a.action === "LIMP" || (a.action === "CALL" && a.totalBet <= bb)
  );
  const heroLimpedBefore = limps.some((a) => a.playerId === view.viewerPlayerId);

  let scenario: PreflopScenario = "RFI";
  let isColdFacing3Bet = false;
  let villainPos: Position | undefined;
  let openSizeBB: number | undefined;
  let facingBetBB: number | undefined;

  if (raises.length === 0) {
    if (heroPos === "BB") {
      scenario = "FACING_LIMP";
      villainPos = view.mode === "1v1" ? "BTN_SB" : "SB";
    } else {
      scenario = "RFI";
    }
  } else if (raises.length === 1) {
    const opener = raises[0];
    const betBB = Math.max(1.5, opener.totalBet / bb);
    if (heroLimpedBefore) {
      scenario = "FACING_ISO";
      villainPos = opener.position !== heroPos ? opener.position : undefined;
      facingBetBB = betBB;
    } else if (opener.position === heroPos) {
      scenario = "RFI";
    } else if (
      view.mode === "6max" &&
      PREFLOP_ORDER_6MAX[opener.position as Position6Max] >=
        PREFLOP_ORDER_6MAX[heroPos as Position6Max]
    ) {
      scenario = "FACING_3BET";
      villainPos = opener.position;
      facingBetBB = betBB;
    } else {
      scenario = "FACING_RFI";
      villainPos = opener.position;
      openSizeBB = betBB;
    }
  } else if (raises.length === 2) {
    const lastRaise = raises[raises.length - 1];
    const heroHasRaised = raises.some((r) => r.playerId === view.viewerPlayerId);
    scenario = view.mode === "1v1" && heroPos === "BB" ? "FACING_4BET" : "FACING_3BET";
    isColdFacing3Bet = view.mode === "6max" && scenario === "FACING_3BET" && !heroHasRaised;
    villainPos = lastRaise.position !== heroPos ? lastRaise.position : undefined;
    facingBetBB = Math.max(2, lastRaise.totalBet / bb);
  } else if (raises.length === 3) {
    const lastRaise = raises[raises.length - 1];
    scenario = "FACING_4BET";
    villainPos = lastRaise.position !== heroPos ? lastRaise.position : undefined;
    facingBetBB = Math.max(4, lastRaise.totalBet / bb);
  } else {
    const lastRaise = raises[raises.length - 1];
    scenario = "FACING_5BET_JAM";
    villainPos = lastRaise.position !== heroPos ? lastRaise.position : undefined;
    facingBetBB = Math.max(10, lastRaise.totalBet / bb);
  }

  const rawPotBB = view.pot / bb;
  const potSizeBB =
    Number.isFinite(rawPotBB) && rawPotBB > 0 ? Math.max(1.5, rawPotBB) : 1.5;

  const scenarioPlain: Record<PreflopScenario, string> = {
    RFI: "Open-Raise",
    FACING_RFI: "vs Open-Raise",
    FACING_LIMP: "vs Limp",
    FACING_ISO: "vs Iso-Raise",
    FACING_3BET: "vs 3-Bet",
    FACING_4BET: "vs 4-Bet",
    FACING_5BET_JAM: "vs 5-Bet All-In",
    PUSH_FOLD_OPEN: "Push / Fold",
    PUSH_FOLD_CALL: "vs All-In Shove",
  };
  const modeLabel = view.mode === "1v1" ? "1v1 HU" : "6-Max";

  try {
    const matrix = getPreflopRangeMatrix({
      mode: view.mode,
      heroPos,
      villainPos,
      scenario,
      effectiveStackBB: effStackBB,
      openSizeBB,
      facingBetBB,
      potSizeBB,
    });
    const vsPart = villainPos ? ` (${villainPos})` : "";
    const scLabel = isColdFacing3Bet ? "Cold vs 3-Bet" : scenarioPlain[scenario];
    return {
      matrix,
      spotLabel: `${modeLabel} · ${heroPos} ${scLabel}${vsPart} · ${effStackBB}bb`,
    };
  } catch {
    const fallbackPos: Position = view.mode === "1v1" ? "BTN_SB" : "BTN";
    const matrix = getPreflopRangeMatrix({
      mode: view.mode,
      heroPos: fallbackPos,
      scenario: "RFI",
      effectiveStackBB: effStackBB,
    });
    return {
      matrix,
      spotLabel: `${modeLabel} · ${fallbackPos} Open-Raise · ${effStackBB}bb`,
    };
  }
}

export interface GTOAuditPanelProps {
  view: PublicGameView;
  heroAction: PlayerActionInput;
  gtoResult: GTODecisionResult;
  grade: HeroActionGrade;
  rngRoll: number;
  gradingMode?: "beginner" | "pro";
  onContinue: () => void;
  onUndo: () => void;
}

const TIER_STYLES: Record<
  GTOGradeTier,
  { badge: string; border: string; icon: React.ReactNode; label: string }
> = {
  OPTIMAL: {
    badge: "bg-emerald-500/20 text-emerald-300 border-emerald-500/50",
    border: "border-emerald-500/40",
    icon: <CheckCircle2 className="w-4 h-4 text-emerald-400" />,
    label: "OPTIMAL",
  },
  INACCURACY: {
    badge: "bg-emerald-500/20 text-emerald-300 border-emerald-500/50",
    border: "border-emerald-500/40",
    icon: <CheckCircle2 className="w-4 h-4 text-emerald-400" />,
    label: "OPTIMAL",
  },
  MISTAKE: {
    badge: "bg-amber-500/20 text-amber-300 border-amber-500/50",
    border: "border-amber-500/40",
    icon: <AlertTriangle className="w-4 h-4 text-amber-400" />,
    label: "MISTAKE",
  },
  BLUNDER: {
    badge: "bg-rose-500/20 text-rose-300 border-rose-500/50",
    border: "border-rose-500/50",
    icon: <XOctagon className="w-4 h-4 text-rose-400" />,
    label: "BLUNDER",
  },
};

function actionBarColor(action: ActionType): string {
  switch (action) {
    case "ALL_IN":
      return "bg-rose-500";
    case "RAISE":
    case "BET":
      return "bg-emerald-500";
    case "CALL":
    case "CHECK":
      return "bg-sky-500";
    case "LIMP":
      return "bg-amber-500";
    default:
      return "bg-slate-600";
  }
}

export const GTOAuditPanel: React.FC<GTOAuditPanelProps> = ({
  view,
  heroAction,
  gtoResult,
  grade,
  rngRoll,
  gradingMode = "beginner",
  onContinue,
  onUndo,
}) => {
  const [activeTab, setActiveTab] = useState<"audit" | "matrix" | "macro">("audit");
  const [showDefinitions, setShowDefinitions] = useState<boolean>(false);
  const isOffFreqLowLoss =
    (grade.tier === "OPTIMAL" || grade.tier === "INACCURACY") &&
    heroAction.action !== grade.optimalAction &&
    grade.actionFrequency < 0.1;
  const tierStyle = isOffFreqLowLoss
    ? {
        badge: "bg-sky-500/20 text-sky-300 border-sky-500/50",
        border: "border-sky-500/40",
        icon: <AlertTriangle className="w-4 h-4 text-sky-400" />,
        label: "CLOSE (ALT LINE)",
      }
    : TIER_STYLES[grade.tier];

  const heroCanonical: CanonicalHand | null = useMemo(() => {
    if (view.viewerHoleCards && view.viewerHoleCards.length === 2) {
      return toCanonicalHand([view.viewerHoleCards[0], view.viewerHoleCards[1]]);
    }
    return null;
  }, [view.viewerHoleCards]);

  const { matrix, spotLabel } = useMemo(
    () => derivePreflopMatrixForView(view),
    [view]
  );

  const plainStreetLabel = useMemo(() => {
    const hero = view.players.find((p) => p.id === view.viewerPlayerId);
    const pos = hero?.position ?? view.viewerPosition ?? "Hero";
    const modeLabel = view.mode === "1v1" ? "1v1 HU" : "6-Max";
    if (gtoResult.street === "PREFLOP") {
      return spotLabel;
    }
    const streetTitle =
      gtoResult.street.charAt(0) + gtoResult.street.slice(1).toLowerCase();
    return `${modeLabel} · ${streetTitle} · ${pos}`;
  }, [view, gtoResult.street, spotLabel]);

  const { blockerScore, postflopContext } = useMemo<{
    blockerScore: number | null;
    postflopContext: PostflopRangeContext | null;
  }>(() => {
    if (
      view.board.length < 3 ||
      (gtoResult.street !== "FLOP" &&
        gtoResult.street !== "TURN" &&
        gtoResult.street !== "RIVER")
    ) {
      return { blockerScore: null, postflopContext: null };
    }
    const heroRange = reconstructPlayerRange(view, view.viewerPlayerId);
    const heroProjection = projectRangeToMatrix13x13(heroRange, view.board);
    const activeVillain = view.players.find(
      (p) => !p.folded && p.id !== view.viewerPlayerId
    );
    let villainProjection = null;
    let computedBlocker: number | null = null;
    if (activeVillain) {
      const villainRange = reconstructPlayerRange(view, activeVillain.id);
      villainProjection = projectRangeToMatrix13x13(villainRange, view.board);
      if (view.viewerHoleCards && view.viewerHoleCards.length === 2) {
        computedBlocker = calcBlockerScore(
          [view.viewerHoleCards[0], view.viewerHoleCards[1]],
          villainRange,
          view.board
        );
      }
    }
    return {
      blockerScore: computedBlocker,
      postflopContext: {
        street: gtoResult.street,
        heroProjection,
        villainProjection,
        villainLabel: activeVillain?.position,
      },
    };
  }, [view, gtoResult.street]);

  const coaching = useMemo(
    () => buildPlainEnglishCoaching(view, heroAction, gtoResult, grade, blockerScore),
    [view, heroAction, gtoResult, grade, blockerScore]
  );

  const sortedActions = useMemo(() => {
    const keys = Object.keys(gtoResult.freqs) as ActionType[];
    return keys
      .map((action) => ({
        action,
        freq: gtoResult.freqs[action] ?? 0,
        ev: gtoResult.evByActionBB[action],
      }))
      .filter((item) => item.freq > 0 || item.action === heroAction.action)
      .sort((a, b) => b.freq - a.freq);
  }, [gtoResult, heroAction.action]);

  const bb = Math.max(view.bigBlind, 1);

  const heroActionLabel =
    heroAction.amount &&
    (heroAction.action === "BET" || heroAction.action === "RAISE" || heroAction.action === "ALL_IN")
      ? `${heroAction.action}${heroAction.action === "BET" ? ` $${heroAction.amount}` : ` to $${heroAction.amount}`} (${(heroAction.amount / bb).toFixed(1)}bb)`
      : heroAction.action;

  const optimalDollars =
    grade.optimalSizingBB && grade.optimalSizingBB > 0
      ? Math.round(grade.optimalSizingBB * bb)
      : 0;

  const optimalActionLabel =
    grade.optimalSizingBB &&
    grade.optimalSizingBB > 0 &&
    (grade.optimalAction === "BET" || grade.optimalAction === "RAISE")
      ? `${grade.optimalAction}${grade.optimalAction === "BET" ? ` $${optimalDollars}` : ` to $${optimalDollars}`} (${(optimalDollars / bb).toFixed(1)}bb)`
      : grade.optimalAction;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-2 pb-4 sm:p-4">
      <div
        className={`w-full max-w-3xl max-h-[82dvh] sm:max-h-[90dvh] flex flex-col bg-slate-900 border ${tierStyle.border} rounded-2xl shadow-2xl overflow-hidden text-slate-100`}
      >
        {/* Top Bar */}
        <div className="shrink-0 px-3 py-2.5 sm:px-4 sm:py-3 bg-slate-950/90 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold border ${tierStyle.badge}`}
            >
              {tierStyle.icon}
              {tierStyle.label}
            </span>
            <div className="text-xs sm:text-sm font-semibold text-slate-200">
              You chose <span className="font-mono text-amber-300">{heroActionLabel}</span>
              <span className="text-slate-500 mx-1.5">·</span>
              GTO Optimal:{" "}
              <span className="font-mono text-emerald-300">
                {optimalActionLabel}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 font-mono text-xs">
            <span
              className={`px-2 py-0.5 rounded border ${
                grade.evLossBB <= 0.05
                  ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                  : "bg-rose-500/15 text-rose-300 border-rose-500/30"
              }`}
            >
              EV Loss: -{grade.evLossBB.toFixed(2)} bb (-{grade.evLossPctPot.toFixed(1)}% pot)
            </span>
            {gradingMode === "pro" && (
              <span className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300">
                RNG: {rngRoll}
              </span>
            )}
          </div>
        </div>

        {/* Tabs */}
        <div className="shrink-0 px-3 sm:px-4 pt-2 bg-slate-900 border-b border-slate-800 flex items-center gap-1">
          <button
            type="button"
            onClick={() => setActiveTab("audit")}
            className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs font-semibold rounded-t-lg border-b-2 transition-colors ${
              activeTab === "audit"
                ? "border-emerald-400 text-emerald-300 bg-slate-800/70"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            Solver Audit
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("matrix")}
            className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs font-semibold rounded-t-lg border-b-2 transition-colors ${
              activeTab === "matrix"
                ? "border-emerald-400 text-emerald-300 bg-slate-800/70"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            <Grid3X3 className="w-3.5 h-3.5" />
            13×13 Matrix
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("macro")}
            className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs font-semibold rounded-t-lg border-b-2 transition-colors ${
              activeTab === "macro"
                ? "border-emerald-400 text-emerald-300 bg-slate-800/70"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            Macro Stats
          </button>
        </div>

        {/* Body (scrolls independently so footer stays pinned on mobile) */}
        <div className="flex-1 min-h-0 p-3 sm:p-4 overflow-y-auto space-y-3 sm:space-y-4">
          {activeTab === "audit" && (
            <>
              {/* Frequency Bar */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span className="font-semibold uppercase tracking-wider">
                    GTO Mixed-Strategy Distribution
                  </span>
                  <span className="font-mono">
                    Hero Freq: {(grade.actionFrequency * 100).toFixed(1)}%
                  </span>
                </div>
                <div className="h-3.5 w-full rounded-full overflow-hidden bg-slate-800 flex border border-slate-700">
                  {sortedActions.map((item) => (
                    <div
                      key={item.action}
                      className={`${actionBarColor(item.action)} h-full transition-all`}
                      style={{ width: `${(item.freq * 100).toFixed(1)}%` }}
                      title={`${item.action}: ${(item.freq * 100).toFixed(1)}%`}
                    />
                  ))}
                </div>

                {/* Action EV Table */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                  {sortedActions.map((item) => {
                    const isHeroPick = item.action === heroAction.action;
                    return (
                      <div
                        key={item.action}
                        className={`rounded-lg p-2.5 border ${
                          isHeroPick
                            ? "bg-slate-800 border-amber-400/60"
                            : "bg-slate-950/70 border-slate-800"
                        }`}
                      >
                        <div className="flex items-center justify-between text-[11px] font-bold">
                          <span className="flex items-center gap-1.5">
                            <span className={`w-2 h-2 rounded-full ${actionBarColor(item.action)}`} />
                            {item.action}
                          </span>
                          <span className="font-mono text-slate-200">
                            {(item.freq * 100).toFixed(1)}%
                          </span>
                        </div>
                        <div className="mt-1 text-[11px] font-mono text-slate-400">
                          EV:{" "}
                          <span
                            className={
                              (item.ev ?? 0) >= 0 ? "text-emerald-400" : "text-rose-400"
                            }
                          >
                            {item.ev !== undefined
                              ? `${item.ev >= 0 ? "+" : ""}${item.ev.toFixed(2)} bb`
                              : "—"}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Plain-English Coach & Solver Rationale */}
              <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-indigo-400">
                    Solver Rationale &amp; Plain-English Breakdown
                  </div>
                  <span className="text-[10px] font-mono text-slate-400">
                    {plainStreetLabel}
                  </span>
                </div>

                {/* Headline Verdict */}
                <p className="text-xs sm:text-sm font-medium text-slate-100 leading-relaxed">
                  {coaching.headline}
                </p>

                {/* Why Bullets */}
                {coaching.whyBullets.length > 0 && (
                  <div className="space-y-1.5 pt-1 border-t border-slate-800/80">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
                      {coaching.whyHeading}
                    </div>
                    <ul className="space-y-1.5 text-xs text-slate-300 leading-relaxed">
                      {coaching.whyBullets.map((item, idx) => (
                        <li key={idx} className="flex gap-2">
                          <span className="text-indigo-400 mt-0.5">•</span>
                          <span>
                            <strong className="text-slate-100">{item.title}:</strong>{" "}
                            {item.body}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Quick Adjustments */}
                {coaching.quickAdjustments.length > 0 && (
                  <div className="space-y-1.5 pt-2 border-t border-slate-800/80">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
                      Quick Adjustments
                    </div>
                    <ul className="space-y-1.5 text-xs text-slate-300 leading-relaxed">
                      {coaching.quickAdjustments.map((item, idx) => (
                        <li key={idx} className="flex gap-2">
                          <span className="text-amber-400 mt-0.5">→</span>
                          <span>
                            <strong className="text-slate-100">{item.title}:</strong>{" "}
                            {item.body}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Key Stats Strip + Definitions Toggle */}
                <div className="pt-2 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-3 text-[11px] font-mono text-slate-400">
                    <span>SPR: {gtoResult.spr.toFixed(2)}</span>
                    {gtoResult.potOdds !== undefined && gtoResult.potOdds > 0 && (
                      <span>Pot Odds: {(gtoResult.potOdds * 100).toFixed(1)}%</span>
                    )}
                    {!isUnopenedPreflopRfi(gtoResult.street, gtoResult.spotId) &&
                      gtoResult.mdf !== undefined &&
                      gtoResult.mdf < 1 && (
                        <span>MDF: {(gtoResult.mdf * 100).toFixed(1)}%</span>
                      )}
                    {gtoResult.handEquity !== undefined && (
                      <span>Hand Equity: {(gtoResult.handEquity * 100).toFixed(1)}%</span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowDefinitions((v) => !v)}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold transition-colors cursor-pointer ${
                      showDefinitions
                        ? "bg-indigo-500/20 border-indigo-400/50 text-indigo-200"
                        : "bg-slate-900 border-slate-700 text-slate-300 hover:text-white hover:border-slate-500"
                    }`}
                  >
                    <HelpCircle className="w-3 h-3" />
                    {showDefinitions ? "Hide Definitions" : "Explain Terms"}
                  </button>
                </div>

                {/* Collapsible Plain-English Term Definitions (Populated with Live Hand Math) */}
                {showDefinitions && (() => {
                  const eqPct =
                    gtoResult.handEquity !== undefined
                      ? Math.round(gtoResult.handEquity * 100)
                      : null;
                  const potOddsPct =
                    gtoResult.potOdds !== undefined && gtoResult.potOdds > 0
                      ? Math.round(gtoResult.potOdds * 100)
                      : null;
                  const isUnopenedRfi = isUnopenedPreflopRfi(gtoResult.street, gtoResult.spotId);
                  const showMdfPct =
                    !isUnopenedRfi && gtoResult.mdf !== undefined && gtoResult.mdf < 1;
                  const totalPotAfterCall = view.pot + view.toCall;

                  return (
                    <div className="mt-2 rounded-lg bg-slate-900/95 border border-indigo-500/30 p-3 space-y-2 text-xs text-slate-300 leading-relaxed">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-indigo-300">
                        Plain-English Definitions (This Hand)
                      </div>

                      {eqPct !== null && (
                        <p>
                          <strong className="text-slate-100">
                            Your hand equity ({eqPct}%):
                          </strong>{" "}
                          Against all the hands your opponent could realistically have here (their{" "}
                          <em>range</em>), your hand wins roughly{" "}
                          <strong className="text-emerald-300">{eqPct} out of 100 times</strong> on
                          average.
                        </p>
                      )}

                      {potOddsPct !== null && view.toCall > 0 ? (
                        <p>
                          <strong className="text-slate-100">
                            Pot odds ({potOddsPct}%):
                          </strong>{" "}
                          The break-even price the pot is offering you. Here, calling{" "}
                          <span className="font-mono text-sky-300">${view.toCall}</span> into a{" "}
                          <span className="font-mono text-amber-300">${view.pot}</span> pot (to win{" "}
                          <span className="font-mono text-amber-300">${totalPotAfterCall}</span>{" "}
                          total:{" "}
                          <span className="font-mono text-slate-200">
                            ${view.toCall} ÷ ${totalPotAfterCall} = {potOddsPct}%
                          </span>
                          ) means you need to win at least{" "}
                          <strong className="text-sky-300">{potOddsPct}%</strong> of the time to
                          break even.
                        </p>
                      ) : (
                        <p>
                          <strong className="text-slate-100">Pot odds:</strong> The break-even win
                          rate needed to call a bet (call amount ÷ total pot after calling). Right
                          now there is nothing to call.
                        </p>
                      )}

                      {eqPct !== null && potOddsPct !== null && view.toCall > 0 && (
                        <p className="rounded-md bg-slate-950/80 border border-slate-800 px-2.5 py-1.5">
                          <strong className="text-emerald-300">
                            The takeaway ({eqPct}% {eqPct >= potOddsPct ? "≥" : "<"} {potOddsPct}%):
                          </strong>{" "}
                          {eqPct >= potOddsPct
                            ? grade.optimalAction === "FOLD"
                              ? `Your raw equity (${eqPct}%) is right near the ${potOddsPct}% break-even mark, but out-of-position equity realization and reverse implied odds make calling lose money in practice — folding is still the cleaner play.`
                              : `You only need to win ${potOddsPct}% of the time to break even, and you actually win ${eqPct}% of the time. That's a mathematical edge — continuing makes money in the long run.`
                            : gtoResult.street === "RIVER"
                            ? `You need to win ${potOddsPct}% of the time to break even, but your hand only wins about ${eqPct}% against Villain's range — with no cards left to come, calling loses money.`
                            : `You need to win ${potOddsPct}% of the time to break even, but your hand only wins about ${eqPct}% against Villain's range — calling loses money unless you have strong implied odds to win extra chips on later streets.`}
                        </p>
                      )}

                      <p>
                        <strong className="text-slate-100">
                          SPR ({gtoResult.spr.toFixed(2)}):
                        </strong>{" "}
                        Stack-to-Pot Ratio (effective stack ÷ pot). Low SPR (&lt;3) means strong top
                        pairs generally play for all-in; deep SPR (&gt;10) means avoid stacking off
                        lightly with one pair.
                      </p>

                      <p>
                        <strong className="text-slate-100">
                          {showMdfPct
                            ? `MDF (${(gtoResult.mdf! * 100).toFixed(1)}%):`
                            : isUnopenedRfi
                            ? "MDF (N/A — unopened pot):"
                            : "MDF (Min. Defense Frequency):"}
                        </strong>{" "}
                        {isUnopenedRfi
                          ? "No one has raised yet, so minimum defense thresholds don't apply until you face a bet or raise."
                          : "How often you should continue (call or raise) when facing a bet so your opponent can't profitably bluff you with any two cards."}
                      </p>
                    </div>
                  );
                })()}
              </div>
            </>
          )}

          {activeTab === "matrix" && (
            <RangeMatrix13x13
              matrix={matrix}
              heroHand={heroCanonical}
              spotLabel={spotLabel}
              sourceTag={gtoResult.sourceTag}
              postflopContext={postflopContext}
            />
          )}

          {activeTab === "macro" && (
            <MacroStatsPanel
              gtoResult={gtoResult}
              blockerScore={blockerScore}
              toCall={view.toCall}
              pot={view.pot}
              effectiveStackBB={Math.max(1, Math.round(view.effectiveStack / bb))}
              spotLabel={plainStreetLabel}
            />
          )}
        </div>

        {/* Footer Actions (always pinned at bottom, 44px+ thumb-friendly on mobile) */}
        <div className="shrink-0 px-3 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-4 sm:py-3 bg-slate-950/95 border-t border-slate-800 flex items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={onUndo}
            className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 rounded-xl bg-slate-800 hover:bg-slate-700 active:scale-[0.98] border border-slate-700 text-xs sm:text-sm font-semibold text-slate-200 transition-all cursor-pointer"
          >
            <RotateCcw className="w-4 h-4 shrink-0" />
            <span className="sm:hidden">Undo</span>
            <span className="hidden sm:inline">Undo Move &amp; Decide Again</span>
          </button>
          <button
            type="button"
            onClick={onContinue}
            className="flex-1 sm:flex-none min-h-[44px] inline-flex items-center justify-center gap-1.5 px-5 py-2.5 sm:py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.98] text-sm font-bold text-white shadow-lg shadow-emerald-900/50 transition-all cursor-pointer"
          >
            <span className="sm:hidden">Apply &amp; Continue</span>
            <span className="hidden sm:inline">Apply Action &amp; Continue Play</span>
            <ArrowRight className="w-4 h-4 shrink-0" />
          </button>
        </div>
      </div>
    </div>
  );
};

export default GTOAuditPanel;
