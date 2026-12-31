import React, { useEffect, useMemo, useState } from "react";
import type {
  CanonicalHand,
  GTODecisionResult,
  PreflopFrequencies,
} from "../../types";
import {
  RANKS_DESC,
  TOTAL_HOLDEM_COMBOS,
  getHandComboWeight,
} from "../../lib/gto/preflop";
import {
  calcAlpha,
  calcGeometricSizing,
  calcRiverBluffToValueRatio,
  getSprStackOffThreshold,
  type PostflopCellCategory,
  type PostflopMatrixProjection,
} from "../../lib/gto/postflop";

export interface PostflopRangeContext {
  street: "FLOP" | "TURN" | "RIVER";
  heroProjection: PostflopMatrixProjection;
  villainProjection: PostflopMatrixProjection | null;
  villainLabel?: string;
}

export interface RangeMatrix13x13Props {
  matrix: Record<CanonicalHand, PreflopFrequencies>;
  heroHand?: CanonicalHand | null;
  spotLabel?: string;
  sourceTag?: string;
  compact?: boolean;
  postflopContext?: PostflopRangeContext | null;
}

interface ActionSummary {
  raisePct: number;
  allInPct: number;
  callPct: number;
  limpPct: number;
  checkPct: number;
  foldPct: number;
  passivePct: number;
  aggressivePct: number;
}

function summarizeFreqs(f?: PreflopFrequencies): ActionSummary {
  if (!f) {
    return {
      raisePct: 0,
      allInPct: 0,
      callPct: 0,
      limpPct: 0,
      checkPct: 0,
      foldPct: 100,
      passivePct: 0,
      aggressivePct: 0,
    };
  }
  const raisePct = Math.max(0, (f.raise ?? 0) * 100);
  const allInPct = Math.max(0, (f.allIn ?? 0) * 100);
  const callPct = Math.max(0, (f.call ?? 0) * 100);
  const limpPct = Math.max(0, (f.limp ?? 0) * 100);
  const checkPct = Math.max(0, (f.check ?? 0) * 100);
  const foldPct = Math.max(0, (f.fold ?? 0) * 100);
  return {
    raisePct,
    allInPct,
    callPct,
    limpPct,
    checkPct,
    foldPct,
    passivePct: callPct + limpPct + checkPct,
    aggressivePct: raisePct + allInPct,
  };
}

function getCanonicalCellKey(rowIdx: number, colIdx: number): CanonicalHand {
  const r1 = RANKS_DESC[rowIdx];
  const r2 = RANKS_DESC[colIdx];
  if (rowIdx === colIdx) return `${r1}${r2}`;
  if (rowIdx < colIdx) return `${r1}${r2}s`;
  return `${r2}${r1}o`;
}

const POSTFLOP_CATEGORY_COLORS: Record<PostflopCellCategory, string> = {
  MONSTER: "#e11d48", // Rose (Two Pair / Set / Nutted)
  TOP_PAIR: "#10b981", // Emerald (Overpair / Top Pair)
  MID_PAIR: "#0284c7", // Sky (Mid / Low Pair)
  DRAW: "#d97706", // Amber (Flush / Straight Draw)
  AIR: "#475569", // Slate (High Card / Air)
};

/**
 * Interactive 13x13 canonical Hold'em range matrix.
 * - Preflop: color-codes cells by All-In / Raise / Call / Limp / Fold frequencies.
 * - Postflop (when postflopContext is provided): switches dynamically to the live
 *   Bayesian surviving range (Hero Live / Villain Live / Preflop Chart) color-coded
 *   by made-hand & draw strength on the current board.
 */
export const RangeMatrix13x13: React.FC<RangeMatrix13x13Props> = ({
  matrix,
  heroHand = null,
  spotLabel,
  sourceTag,
  compact = false,
  postflopContext = null,
}) => {
  const [selectedHand, setSelectedHand] = useState<CanonicalHand | null>(
    heroHand
  );
  const [hoveredHand, setHoveredHand] = useState<CanonicalHand | null>(null);
  const [viewMode, setViewMode] = useState<"hero" | "villain" | "preflop">(
    postflopContext ? "hero" : "preflop"
  );

  useEffect(() => {
    setSelectedHand(heroHand ?? null);
  }, [heroHand]);

  useEffect(() => {
    setViewMode(postflopContext ? "hero" : "preflop");
  }, [postflopContext?.street]);

  const inspectedHand: CanonicalHand =
    hoveredHand ?? selectedHand ?? heroHand ?? "AA";

  const overallStats = useMemo(() => {
    let aggCombos = 0;
    let allInCombos = 0;
    let raiseCombos = 0;
    let callCheckCombos = 0;
    let limpCombos = 0;
    let foldCombos = 0;

    for (let r = 0; r < 13; r++) {
      for (let c = 0; c < 13; c++) {
        const key = getCanonicalCellKey(r, c);
        const weight = getHandComboWeight(key);
        const f = matrix[key];
        if (!f) {
          foldCombos += weight;
          continue;
        }
        const rW = (f.raise ?? 0) * weight;
        const aW = (f.allIn ?? 0) * weight;
        const cW = ((f.call ?? 0) + (f.check ?? 0)) * weight;
        const lW = (f.limp ?? 0) * weight;
        const fW = (f.fold ?? 0) * weight;

        raiseCombos += rW;
        allInCombos += aW;
        aggCombos += rW + aW;
        callCheckCombos += cW;
        limpCombos += lW;
        foldCombos += fW;
      }
    }

    const toPct = (v: number) => ((v / TOTAL_HOLDEM_COMBOS) * 100).toFixed(1);
    return {
      aggPct: toPct(aggCombos),
      raisePct: toPct(raiseCombos),
      allInPct: toPct(allInCombos),
      callCheckPct: toPct(callCheckCombos),
      limpPct: toPct(limpCombos),
      foldPct: toPct(foldCombos),
      vpipPct: toPct(aggCombos + callCheckCombos + limpCombos),
    };
  }, [matrix]);

  const activePostflopProj: PostflopMatrixProjection | null =
    postflopContext && viewMode !== "preflop"
      ? viewMode === "villain" && postflopContext.villainProjection
        ? postflopContext.villainProjection
        : postflopContext.heroProjection
      : null;

  const isPostflopLive = Boolean(activePostflopProj);
  const inspectedFreqs = summarizeFreqs(matrix[inspectedHand]);
  const inspectedWeight = getHandComboWeight(inspectedHand);
  const inspectedPostflop = activePostflopProj?.cells[inspectedHand] ?? null;

  return (
    <div className="bg-slate-950/90 border border-slate-800 rounded-xl p-3 text-slate-100 shadow-xl">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
        <div>
          <div className="text-xs font-bold uppercase tracking-wider text-emerald-400">
            {isPostflopLive
              ? `Live ${postflopContext!.street} Range Map (${
                  viewMode === "villain"
                    ? postflopContext!.villainLabel ?? "Villain"
                    : "Hero"
                })`
              : "13×13 GTO Range Matrix"}
          </div>
          {isPostflopLive && activePostflopProj ? (
            <div className="text-[11px] text-slate-400 font-mono">
              {activePostflopProj.totalLiveCombos.toFixed(1)} live combos (
              {activePostflopProj.rangePctOfDeck}% of unblocked deck) · narrowed by street actions
            </div>
          ) : (
            spotLabel && (
              <div className="text-[11px] text-slate-400 font-mono">
                {spotLabel}
              </div>
            )
          )}
        </div>

        {/* Dynamic Postflop Switcher (Hero Live / Villain Live / Preflop Chart) */}
        {postflopContext && (
          <div className="inline-flex rounded-lg bg-slate-900 p-0.5 border border-slate-800 text-[10px] font-semibold">
            <button
              type="button"
              onClick={() => setViewMode("hero")}
              className={`px-2 py-1 rounded-md cursor-pointer transition-colors ${
                viewMode === "hero"
                  ? "bg-emerald-600 text-white"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Hero Live
            </button>
            {postflopContext.villainProjection && (
              <button
                type="button"
                onClick={() => setViewMode("villain")}
                className={`px-2 py-1 rounded-md cursor-pointer transition-colors ${
                  viewMode === "villain"
                    ? "bg-rose-600 text-white"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                {postflopContext.villainLabel ?? "Villain"} Live
              </button>
            )}
            <button
              type="button"
              onClick={() => setViewMode("preflop")}
              className={`px-2 py-1 rounded-md cursor-pointer transition-colors ${
                viewMode === "preflop"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Preflop Chart
            </button>
          </div>
        )}
      </div>

      {/* Legend Strip */}
      <div className="flex flex-wrap items-center gap-1.5 mb-2 text-[10px] font-mono">
        {isPostflopLive ? (
          <>
            <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/30">
              2-Pair / Set+
            </span>
            <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
              Over / Top Pair
            </span>
            <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-500/30">
              Mid / Low Pair
            </span>
            {postflopContext?.street !== "RIVER" && (
              <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                Draws
              </span>
            )}
            <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700">
              Air / Dimmed = Folded
            </span>
          </>
        ) : (
          <>
            <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
              Raise {overallStats.raisePct}%
            </span>
            {Number(overallStats.allInPct) > 0.1 && (
              <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/30">
                All-In {overallStats.allInPct}%
              </span>
            )}
            <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-500/30">
              Call/Chk {overallStats.callCheckPct}%
            </span>
            {Number(overallStats.limpPct) > 0.1 && (
              <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                Limp {overallStats.limpPct}%
              </span>
            )}
            <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700">
              Fold {overallStats.foldPct}%
            </span>
          </>
        )}
      </div>

      {/* 13x13 Grid */}
      <div
        className="grid gap-[2px] select-none"
        style={{ gridTemplateColumns: "repeat(13, minmax(0, 1fr))" }}
      >
        {RANKS_DESC.map((_, rowIdx) =>
          RANKS_DESC.map((__, colIdx) => {
            const hand = getCanonicalCellKey(rowIdx, colIdx);
            const isHero = heroHand === hand;
            const isInspected = inspectedHand === hand;

            let bgGradient: string;
            let isDimmed = false;
            let titleText: string;

            if (isPostflopLive && activePostflopProj) {
              const cell = activePostflopProj.cells[hand];
              const pct = cell?.presencePct ?? 0;
              const fillColor = cell
                ? POSTFLOP_CATEGORY_COLORS[cell.category]
                : "#1e293b";
              bgGradient =
                pct <= 2
                  ? "#0f172a"
                  : `linear-gradient(90deg, ${fillColor} 0% ${pct}%, #1e293b ${pct}% 100%)`;
              isDimmed = pct < 15;
              titleText = cell
                ? `${hand}: ${cell.weightSum.toFixed(1)}/${cell.maxCombos} live combos (${cell.unblockedCombos} unblocked) — ${cell.categoryLabel}`
                : hand;
            } else {
              const s = summarizeFreqs(matrix[hand]);
              const p1 = s.allInPct;
              const p2 = p1 + s.raisePct;
              const p3 = p2 + s.callPct + s.checkPct;
              const p4 = p3 + s.limpPct;
              bgGradient = `linear-gradient(90deg,
                #e11d48 0% ${p1}%,
                #10b981 ${p1}% ${p2}%,
                #0284c7 ${p2}% ${p3}%,
                #d97706 ${p3}% ${p4}%,
                #1e293b ${p4}% 100%)`;
              isDimmed = s.foldPct > 85;
              titleText = `${hand} (${getHandComboWeight(hand)} combos): Raise ${s.raisePct.toFixed(0)}% | All-In ${s.allInPct.toFixed(0)}% | Call/Chk ${(s.callPct + s.checkPct).toFixed(0)}% | Limp ${s.limpPct.toFixed(0)}% | Fold ${s.foldPct.toFixed(0)}%`;
            }

            return (
              <button
                key={hand}
                type="button"
                onMouseEnter={() => setHoveredHand(hand)}
                onMouseLeave={() => setHoveredHand(null)}
                onClick={() => setSelectedHand(hand)}
                style={{ background: bgGradient }}
                className={[
                  "matrix-cell relative flex items-center justify-center rounded-[3px] font-mono font-semibold transition-transform focus:outline-none",
                  compact ? "h-5 text-[8.5px]" : "h-6 sm:h-7 text-[9px] sm:text-[10px]",
                  isDimmed
                    ? "matrix-cell-fold text-slate-400"
                    : "text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.9)]",
                  isHero
                    ? "ring-2 ring-amber-300 z-20 scale-105 shadow-[0_0_10px_rgba(251,191,36,0.7)]"
                    : isInspected
                    ? "ring-1 ring-white z-10 scale-105"
                    : "hover:ring-1 hover:ring-white/70 hover:z-10",
                ].join(" ")}
                title={titleText}
              >
                <span>{hand}</span>
              </button>
            );
          })
        )}
      </div>

      {/* Selected / Hovered Hand Inspector */}
      <div className="mt-2.5 pt-2.5 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <span className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 font-mono font-bold text-amber-300">
            {inspectedHand}
          </span>
          {heroHand === inspectedHand && (
            <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-400/40">
              Your Hand
            </span>
          )}
          {isPostflopLive && inspectedPostflop ? (
            <span className="text-[11px] text-slate-400 font-mono">
              {inspectedPostflop.weightSum.toFixed(1)} / {inspectedPostflop.maxCombos} live combos (
              {inspectedPostflop.unblockedCombos} unblocked)
            </span>
          ) : (
            <span className="text-[11px] text-slate-400 font-mono">
              {inspectedWeight} combos ({((inspectedWeight / TOTAL_HOLDEM_COMBOS) * 100).toFixed(2)}%)
            </span>
          )}
        </div>

        {isPostflopLive && inspectedPostflop ? (
          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
            <span className="text-emerald-300 font-semibold">
              {inspectedPostflop.categoryLabel}
            </span>
            <span className="text-slate-400">
              In Range: <strong>{inspectedPostflop.presencePct}%</strong>
            </span>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2.5 font-mono text-[11px]">
            {inspectedFreqs.allInPct > 0.05 && (
              <span className="text-rose-400">
                All-In: <strong>{inspectedFreqs.allInPct.toFixed(1)}%</strong>
              </span>
            )}
            <span className="text-emerald-400">
              Raise: <strong>{inspectedFreqs.raisePct.toFixed(1)}%</strong>
            </span>
            {(inspectedFreqs.callPct > 0.05 || inspectedFreqs.checkPct > 0.05) && (
              <span className="text-sky-400">
                {inspectedFreqs.checkPct > inspectedFreqs.callPct ? "Check" : "Call"}:{" "}
                <strong>
                  {(inspectedFreqs.callPct + inspectedFreqs.checkPct).toFixed(1)}%
                </strong>
              </span>
            )}
            {inspectedFreqs.limpPct > 0.05 && (
              <span className="text-amber-400">
                Limp: <strong>{inspectedFreqs.limpPct.toFixed(1)}%</strong>
              </span>
            )}
            <span className="text-slate-400">
              Fold: <strong>{inspectedFreqs.foldPct.toFixed(1)}%</strong>
            </span>
          </div>
        )}
      </div>

      {sourceTag && (
        <div className="mt-1.5 text-[10px] text-slate-500 font-mono flex items-center justify-between">
          <span>Source: {sourceTag}</span>
          <span>
            {isPostflopLive && activePostflopProj
              ? `Live Range: ${activePostflopProj.rangePctOfDeck}%`
              : `Range VPIP: ${overallStats.vpipPct}%`}
          </span>
        </div>
      )}
    </div>
  );
};

export interface MacroStatsPanelProps {
  gtoResult: GTODecisionResult;
  blockerScore?: number | null;
  toCall?: number;
  pot?: number;
  effectiveStackBB?: number;
  spotLabel?: string;
}

function advantageBadgeColor(adv?: "Hero" | "Villain" | "Equal"): string {
  if (adv === "Hero") return "text-emerald-400 bg-emerald-500/15 border-emerald-500/30";
  if (adv === "Villain") return "text-rose-400 bg-rose-500/15 border-rose-500/30";
  return "text-slate-300 bg-slate-800 border-slate-700";
}

export function isUnopenedPreflopRfi(street: string, spotId: string): boolean {
  return street === "PREFLOP" && /_rfi_/i.test(spotId) && !/facingrfi/i.test(spotId);
}

function explainSPR(spr: number): string {
  const thresh = getSprStackOffThreshold(spr);
  if (thresh === "TOP_PAIR_OR_DRAW") {
    return "Low SPR (pot-committed) — strong top pairs, overpairs, and big draws play for all-in.";
  }
  if (thresh === "TPTK_OVERPAIR") {
    return "Medium-low SPR — top pair with a strong kicker or an overpair is often strong enough to commit.";
  }
  if (thresh === "TWO_PAIR_PLUS") {
    return "Medium-deep SPR — strong top pairs play for value; two pair or sets play for stacks.";
  }
  return "Deep SPR — lots of room to play; avoid stacking off lightly with one pair.";
}

function explainPotOdds(potOdds: number | undefined, toCall?: number): string {
  if ((toCall !== undefined && toCall <= 0) || !potOdds || potOdds <= 0) {
    return "Nothing to call right now — checking is free.";
  }
  return `You need at least ${(potOdds * 100).toFixed(0)}% chance to win for a call to break even.`;
}

function explainMDF(mdf: number | undefined, street: string, spotId: string, toCall?: number): string {
  const isUnopenedPreflop = isUnopenedPreflopRfi(street, spotId);
  if (isUnopenedPreflop) {
    return "No one has raised yet — defend thresholds don't apply until you face a bet or raise.";
  }
  if ((toCall !== undefined && toCall <= 0) || mdf === undefined || mdf >= 0.999) {
    return "Not facing a bet right now — no minimum defense required.";
  }
  return `Continue (call or raise) with at least the top ${(mdf * 100).toFixed(0)}% of your range so Villain can't profitably bluff you with any two cards.`;
}

function explainBoardTexture(texture?: string): string {
  if (!texture) {
    return "No community cards dealt yet — preflop decisions are driven by position, stack depth, and starting-hand strength.";
  }
  const t = texture.toLowerCase();
  if (t.includes("monotone")) {
    return "Three or more cards share a suit — flushes are already possible, so betting slows down and sizes shrink.";
  }
  if (t.includes("paired")) {
    return "Paired boards are hard to hit — the player with the range advantage can c-bet small frequently.";
  }
  if (t.includes("wet") || t.includes("dynamic") || t.includes("connected")) {
    return "Lots of straight/flush draws possible — strong hands bet larger for protection while medium hands check more.";
  }
  return "Few draws on this board — the preflop aggressor can usually c-bet frequently using a smaller size.";
}

/**
 * Street-Adaptive Macro & GTO Mathematical Invariants card.
 * Dynamically adapts its cards for Preflop vs. Flop/Turn vs. River so every metric
 * answers the exact strategic question of the current street.
 */
export const MacroStatsPanel: React.FC<MacroStatsPanelProps> = ({
  gtoResult,
  blockerScore = null,
  toCall = 0,
  pot = 0,
  effectiveStackBB,
  spotLabel,
}) => {
  const isPreflop = gtoResult.street === "PREFLOP";
  const isRiver = gtoResult.street === "RIVER";
  const isUnopenedPreflop = isUnopenedPreflopRfi(gtoResult.street, gtoResult.spotId);
  const facingBet = toCall > 0;

  const heroRangeEq =
    gtoResult.heroRangeEquity !== undefined
      ? gtoResult.heroRangeEquity * 100
      : gtoResult.advice?.macroStats?.heroRangeEquity;
  const villainRangeEq =
    gtoResult.villainRangeEquity !== undefined
      ? gtoResult.villainRangeEquity * 100
      : gtoResult.advice?.macroStats?.villainRangeEquity;

  const eqAdv = gtoResult.equityAdvantage ?? gtoResult.advice?.macroStats?.equityAdvantage ?? "Equal";
  const nutAdv = gtoResult.nutAdvantage ?? gtoResult.advice?.macroStats?.nutAdvantage ?? "Equal";
  const potOddsPct =
    gtoResult.potOdds !== undefined ? `${(gtoResult.potOdds * 100).toFixed(1)}%` : "0.0%";
  const mdfDisplay = isUnopenedPreflop
    ? "N/A"
    : gtoResult.mdf !== undefined
    ? `${(gtoResult.mdf * 100).toFixed(1)}%`
    : "100.0%";
  const handEqPct =
    gtoResult.handEquity !== undefined
      ? `${(gtoResult.handEquity * 100).toFixed(1)}%`
      : null;

  const heroCats = gtoResult.advice?.rangeHandCategories;
  const villainCats = gtoResult.villainRangeCategories;
  const cbetPct = gtoResult.advice?.rangeOverallStrategy?.betRaise;

  // Dynamic math helpers by street
  const streetsLeft = gtoResult.street === "FLOP" ? 3 : gtoResult.street === "TURN" ? 2 : 1;
  const geoFrac =
    !isPreflop && !isRiver && gtoResult.spr > 0.3 && gtoResult.spr <= 8
      ? calcGeometricSizing(gtoResult.spr, streetsLeft)
      : null;

  // Alpha (bluff fold equity needed) when first to act
  const refBet = pot > 0 ? Math.max(1, pot * 0.5) : 2.5;
  const refPot = pot > 0 ? pot : 1.5;
  const alphaPct = Math.round(calcAlpha(refPot, refBet) * 100);

  // River bluff-to-value ratio
  const riverBetRef = facingBet ? toCall : Math.max(1, refPot * 0.75);
  const riverPotBefore = facingBet ? Math.max(1, refPot - toCall) : refPot;
  const riverBv = isRiver ? calcRiverBluffToValueRatio(riverPotBefore, riverBetRef) : 0;
  const riverBluffPct = Math.round((riverBv / (1 + riverBv)) * 100);
  const riverValuePct = 100 - riverBluffPct;

  const stackDepthLabel =
    effectiveStackBB !== undefined
      ? effectiveStackBB <= 20
        ? `${effectiveStackBB}bb (Short / Push-Fold Zone)`
        : effectiveStackBB <= 45
        ? `${effectiveStackBB}bb (Mid-Stack — tighter implied odds)`
        : `${effectiveStackBB}bb (Deep — full postflop playability)`
      : `SPR ${gtoResult.spr.toFixed(1)}`;

  return (
    <div className="bg-slate-950/90 border border-slate-800 rounded-xl p-3.5 text-slate-100 shadow-xl space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-xs font-bold uppercase tracking-wider text-indigo-400">
            {isPreflop
              ? "Preflop Macro & Stack Math"
              : isRiver
              ? "River Polarized Math & Showdown Stats"
              : `${gtoResult.street.charAt(0) + gtoResult.street.slice(1).toLowerCase()} Range, SPR & Pot Math`}
          </div>
          <div className="text-[11px] text-slate-400">
            {isPreflop
              ? "Tailored to preflop stack depth, pot odds, and fold equity"
              : isRiver
              ? "No cards left to come — focused on bluff-to-value ratios, blockers, and showdown equity"
              : "Live multi-street geometry, range/nut advantage, and hand breakdown"}
          </div>
        </div>
        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-300">
          {gtoResult.street}
        </span>
      </div>

      {/* PREFLOP LAYOUT (4 focused preflop cards — no empty "Postflop Only" or 50/50 bar!) */}
      {isPreflop ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="bg-slate-900/90 border border-slate-800 rounded-lg p-3 space-y-1">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[11px] font-bold uppercase text-slate-200">Effective Stack</span>
              <span className="text-sm font-mono font-bold text-amber-300">{stackDepthLabel}</span>
            </div>
            <p className="text-[11px] text-slate-400 leading-snug">
              Smaller stacks reduce implied odds for suited connectors/small pairs and reward high-card blockers and all-in fold equity.
            </p>
          </div>

          <div className="bg-slate-900/90 border border-slate-800 rounded-lg p-3 space-y-1">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[11px] font-bold uppercase text-slate-200">
                {isUnopenedPreflop ? "Steal Fold Equity" : "Pot Odds"}
              </span>
              <span className="text-base font-mono font-bold text-sky-300">
                {isUnopenedPreflop ? `${alphaPct}%` : potOddsPct}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 leading-snug">
              {isUnopenedPreflop
                ? `Opening to 2.5bb into 1.5bb blinds only needs everyone behind to fold ~${alphaPct}% of the time to profit immediately.`
                : explainPotOdds(gtoResult.potOdds, toCall)}
            </p>
          </div>

          <div className="bg-slate-900/90 border border-slate-800 rounded-lg p-3 space-y-1">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[11px] font-bold uppercase text-slate-200">MDF</span>
              <span className="text-base font-mono font-bold text-emerald-300">{mdfDisplay}</span>
            </div>
            <p className="text-[11px] text-slate-400 leading-snug">
              {explainMDF(gtoResult.mdf, gtoResult.street, gtoResult.spotId, toCall)}
            </p>
          </div>

          <div className="bg-slate-900/90 border border-slate-800 rounded-lg p-3 space-y-1">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[11px] font-bold uppercase text-slate-200">Spot Context</span>
              <span className="text-xs font-mono font-bold text-indigo-300">SPR {gtoResult.spr.toFixed(1)}</span>
            </div>
            <p className="text-[11px] text-slate-400 leading-snug">
              {spotLabel ?? "Preflop node"} — use the 13×13 matrix above to see which hands raise, call, or fold from this exact seat.
            </p>
          </div>
        </div>
      ) : (
        <>
          {/* FLOP / TURN / RIVER PRIMARY 4-CARD GRID */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {/* Card 1: SPR + Geometric Sizing (Flop/Turn) OR River Bluff-to-Value Ratio (River) */}
            {isRiver ? (
              <div className="bg-slate-900/90 border border-slate-800 rounded-lg p-3 space-y-1">
                <div className="flex items-baseline justify-between gap-2">
                  <div>
                    <span className="text-[11px] font-bold uppercase text-slate-200">Bluff : Value Ratio</span>
                    <span className="text-[10px] text-slate-400 ml-1.5">River Polarity</span>
                  </div>
                  <div className="text-sm font-mono font-bold text-amber-300">
                    {riverValuePct}% V : {riverBluffPct}% B
                  </div>
                </div>
                <p className="text-[11px] text-slate-400 leading-snug">
                  {facingBet
                    ? `Facing this river bet, a balanced opponent has roughly ${riverValuePct}% value and ${riverBluffPct}% bluffs — you need to beat their bluffs to hero-call.`
                    : `At a 75% pot river bet, GTO balances ~${riverValuePct}% value hands with ~${riverBluffPct}% bluffs so Villain's bluff-catchers are indifferent.`}
                </p>
              </div>
            ) : (
              <div className="bg-slate-900/90 border border-slate-800 rounded-lg p-3 space-y-1">
                <div className="flex items-baseline justify-between gap-2">
                  <div>
                    <span className="text-[11px] font-bold uppercase text-slate-200">SPR</span>
                    <span className="text-[10px] text-slate-400 ml-1.5">Stack-to-Pot Ratio</span>
                  </div>
                  <div className="text-base font-mono font-bold text-amber-300">
                    {gtoResult.spr.toFixed(2)}
                  </div>
                </div>
                <p className="text-[11px] text-slate-400 leading-snug">
                  {explainSPR(gtoResult.spr)}
                  {geoFrac !== null && Number.isFinite(geoFrac) && geoFrac > 0.2 && geoFrac <= 1.6
                    ? ` Geometric sizing: ~${Math.round(geoFrac * 100)}% pot across ${streetsLeft} streets gets stacks in cleanly.`
                    : ""}
                </p>
              </div>
            )}

            {/* Card 2: Pot Odds (facing bet) OR Bluff Fold Equity + C-Bet (first to act) */}
            <div className="bg-slate-900/90 border border-slate-800 rounded-lg p-3 space-y-1">
              <div className="flex items-baseline justify-between gap-2">
                <div>
                  <span className="text-[11px] font-bold uppercase text-slate-200">
                    {facingBet ? "Pot Odds" : "Bluff Fold Equity"}
                  </span>
                  <span className="text-[10px] text-slate-400 ml-1.5">
                    {facingBet ? "Break-Even Equity" : "50% Pot Alpha"}
                  </span>
                </div>
                <div className="text-base font-mono font-bold text-sky-300">
                  {facingBet ? potOddsPct : `${alphaPct}%`}
                </div>
              </div>
              <p className="text-[11px] text-slate-400 leading-snug">
                {facingBet
                  ? explainPotOdds(gtoResult.potOdds, toCall)
                  : `A half-pot bet only needs Villain to fold ${alphaPct}% of the time to break even immediately.${
                      !isRiver && cbetPct !== undefined ? ` Baseline c-bet here: ~${cbetPct}%.` : ""
                    }`}
              </p>
            </div>

            {/* Card 3: MDF (facing bet) OR Blocker Score (promoted on River) */}
            <div className="bg-slate-900/90 border border-slate-800 rounded-lg p-3 space-y-1">
              <div className="flex items-baseline justify-between gap-2">
                <div>
                  <span className="text-[11px] font-bold uppercase text-slate-200">
                    {isRiver && !facingBet ? "Card Blockers" : "MDF"}
                  </span>
                  <span className="text-[10px] text-slate-400 ml-1.5">
                    {isRiver && !facingBet ? "Card Removal" : "Min. Defense Freq"}
                  </span>
                </div>
                <div className="text-base font-mono font-bold text-emerald-300">
                  {isRiver && !facingBet
                    ? blockerScore !== null
                      ? `${blockerScore >= 0 ? "+" : ""}${(blockerScore * 100).toFixed(1)}%`
                      : "0.0%"
                    : mdfDisplay}
                </div>
              </div>
              <p className="text-[11px] text-slate-400 leading-snug">
                {isRiver && !facingBet
                  ? "Positive (+) means your cards block Villain's strongest calling hands (great for river bluffs); negative (−) means Villain keeps more value."
                  : explainMDF(gtoResult.mdf, gtoResult.street, gtoResult.spotId, toCall)}
              </p>
            </div>

            {/* Card 4: Hand Equity vs Villain Range + Blockers */}
            <div className="bg-slate-900/90 border border-slate-800 rounded-lg p-3 space-y-1">
              <div className="flex items-baseline justify-between gap-2">
                <div>
                  <span className="text-[11px] font-bold uppercase text-slate-200">Hand Equity</span>
                  <span className="text-[10px] text-slate-400 ml-1.5">vs. Villain Range</span>
                </div>
                <div className="text-base font-mono font-bold text-purple-300">
                  {handEqPct ?? "—"}
                </div>
              </div>
              <p className="text-[11px] text-slate-400 leading-snug">
                Your exact two cards&apos; win rate against Villain&apos;s surviving range
                {blockerScore !== null
                  ? ` (Blocker score: ${blockerScore >= 0 ? "+" : ""}${(blockerScore * 100).toFixed(1)}%).`
                  : "."}
              </p>
            </div>
          </div>

          {/* Range Equity, Nut Share & Board Texture */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="bg-slate-900/90 border border-slate-800 rounded-lg p-3 space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-bold text-slate-200">Hero vs. Villain Range Equity</span>
                <span className="font-mono text-slate-200">
                  {heroRangeEq !== undefined ? `${heroRangeEq.toFixed(1)}%` : "—"} /{" "}
                  {villainRangeEq !== undefined ? `${villainRangeEq.toFixed(1)}%` : "—"}
                </span>
              </div>
              {heroRangeEq !== undefined && villainRangeEq !== undefined && (
                <div className="h-2 w-full rounded-full overflow-hidden bg-slate-800 flex">
                  <div
                    className="bg-emerald-500 h-full"
                    style={{ width: `${Math.max(0, Math.min(100, heroRangeEq))}%` }}
                  />
                  <div
                    className="bg-rose-500 h-full"
                    style={{ width: `${Math.max(0, Math.min(100, villainRangeEq))}%` }}
                  />
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[10px]">
                <span className={`px-1.5 py-0.5 rounded border font-semibold ${advantageBadgeColor(eqAdv)}`}>
                  Equity Adv: {eqAdv}
                </span>
                <span className={`px-1.5 py-0.5 rounded border font-semibold ${advantageBadgeColor(nutAdv)}`}>
                  Nut Adv: {nutAdv}
                  {gtoResult.heroNutShare !== undefined && gtoResult.villainNutShare !== undefined
                    ? ` (${(gtoResult.heroNutShare * 100).toFixed(0)}% vs ${(gtoResult.villainNutShare * 100).toFixed(0)}%)`
                    : ""}
                </span>
              </div>
            </div>

            <div className="bg-slate-900/90 border border-slate-800 rounded-lg p-3 space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-bold text-slate-200">Board Texture</span>
                <span className="font-mono text-amber-300">
                  {gtoResult.boardTexture ?? "Postflop"}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 leading-snug">
                {explainBoardTexture(gtoResult.boardTexture)}
              </p>
            </div>
          </div>

          {/* Side-by-Side Hero vs Villain Range Composition (drops dead Draws bucket on River!) */}
          {heroCats && (
            <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-2.5 space-y-2">
              <div className="text-[10px] uppercase text-slate-400 font-semibold">
                {isRiver
                  ? "Showdown Range Breakdown (Hero vs. Villain — no draws left)"
                  : "Live Range Composition (Hero vs. Villain on this board)"}
              </div>
              <div className={`grid ${isRiver ? "grid-cols-4" : "grid-cols-5"} gap-1.5 text-center font-mono text-[10px]`}>
                {[
                  { label: "Over / 2P+", h: heroCats.overpairs, v: villainCats?.overpairs, color: "text-emerald-400" },
                  { label: "Top Pair", h: heroCats.topPairs, v: villainCats?.topPairs, color: "text-sky-400" },
                  { label: "Mid Pair", h: heroCats.midPairs, v: villainCats?.midPairs, color: "text-indigo-400" },
                  ...(!isRiver
                    ? [{ label: "Draws", h: heroCats.draws, v: villainCats?.draws, color: "text-amber-400" }]
                    : []),
                  { label: "Air", h: heroCats.air, v: villainCats?.air, color: "text-slate-400" },
                ].map((col) => (
                  <div key={col.label} className="bg-slate-950 rounded p-1.5 border border-slate-800">
                    <div className="text-slate-400">{col.label}</div>
                    <div className={`${col.color} font-bold`}>{col.h}%</div>
                    {col.v !== undefined && (
                      <div className="text-[9px] text-rose-400/90 mt-0.5">V: {col.v}%</div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default RangeMatrix13x13;
