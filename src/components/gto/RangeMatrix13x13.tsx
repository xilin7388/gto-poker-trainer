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

export interface RangeMatrix13x13Props {
  matrix: Record<CanonicalHand, PreflopFrequencies>;
  heroHand?: CanonicalHand | null;
  spotLabel?: string;
  sourceTag?: string;
  compact?: boolean;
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

/**
 * Interactive 13x13 canonical Hold'em range matrix.
 * Color-codes every cell proportionally by All-In (rose), Raise (emerald),
 * Call/Check (sky), Limp (amber), and Fold (slate), highlights Hero's hand,
 * and shows exact hover/selected frequencies + combo weight.
 */
export const RangeMatrix13x13: React.FC<RangeMatrix13x13Props> = ({
  matrix,
  heroHand = null,
  spotLabel,
  sourceTag,
  compact = false,
}) => {
  const [selectedHand, setSelectedHand] = useState<CanonicalHand | null>(
    heroHand
  );
  const [hoveredHand, setHoveredHand] = useState<CanonicalHand | null>(null);

  useEffect(() => {
    setSelectedHand(heroHand ?? null);
  }, [heroHand]);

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

  const inspectedFreqs = summarizeFreqs(matrix[inspectedHand]);
  const inspectedWeight = getHandComboWeight(inspectedHand);

  return (
    <div className="bg-slate-950/90 border border-slate-800 rounded-xl p-3 text-slate-100 shadow-xl">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
        <div>
          <div className="text-xs font-bold uppercase tracking-wider text-emerald-400">
            13×13 GTO Range Matrix
          </div>
          {spotLabel && (
            <div className="text-[11px] text-slate-400 font-mono">
              {spotLabel}
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono">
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
        </div>
      </div>

      {/* 13x13 Grid */}
      <div
        className="grid gap-[2px] select-none"
        style={{ gridTemplateColumns: "repeat(13, minmax(0, 1fr))" }}
      >
        {RANKS_DESC.map((_, rowIdx) =>
          RANKS_DESC.map((__, colIdx) => {
            const hand = getCanonicalCellKey(rowIdx, colIdx);
            const s = summarizeFreqs(matrix[hand]);
            const isHero = heroHand === hand;
            const isInspected = inspectedHand === hand;

            // Build horizontal proportional gradient: All-In | Raise | Call/Check | Limp | Fold
            const p1 = s.allInPct;
            const p2 = p1 + s.raisePct;
            const p3 = p2 + s.callPct + s.checkPct;
            const p4 = p3 + s.limpPct;
            const bgGradient = `linear-gradient(90deg,
              #e11d48 0% ${p1}%,
              #10b981 ${p1}% ${p2}%,
              #0284c7 ${p2}% ${p3}%,
              #d97706 ${p3}% ${p4}%,
              #1e293b ${p4}% 100%)`;

            return (
              <button
                key={hand}
                type="button"
                onMouseEnter={() => setHoveredHand(hand)}
                onMouseLeave={() => setHoveredHand(null)}
                onClick={() => setSelectedHand(hand)}
                style={{ background: bgGradient }}
                className={[
                  "relative flex items-center justify-center rounded-[3px] font-mono font-semibold transition-transform focus:outline-none",
                  compact ? "h-5 text-[8.5px]" : "h-6 sm:h-7 text-[9px] sm:text-[10px]",
                  s.foldPct > 85 ? "text-slate-400" : "text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.9)]",
                  isHero
                    ? "ring-2 ring-amber-300 z-20 scale-105 shadow-[0_0_10px_rgba(251,191,36,0.7)]"
                    : isInspected
                    ? "ring-1 ring-white z-10 scale-105"
                    : "hover:ring-1 hover:ring-white/70 hover:z-10",
                ].join(" ")}
                title={`${hand} (${getHandComboWeight(hand)} combos): Raise ${s.raisePct.toFixed(0)}% | All-In ${s.allInPct.toFixed(0)}% | Call/Chk ${(s.callPct + s.checkPct).toFixed(0)}% | Limp ${s.limpPct.toFixed(0)}% | Fold ${s.foldPct.toFixed(0)}%`}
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
          <span className="text-[11px] text-slate-400 font-mono">
            {inspectedWeight} combos ({((inspectedWeight / TOTAL_HOLDEM_COMBOS) * 100).toFixed(2)}%)
          </span>
        </div>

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
      </div>

      {sourceTag && (
        <div className="mt-1.5 text-[10px] text-slate-500 font-mono flex items-center justify-between">
          <span>Source: {sourceTag}</span>
          <span>Range VPIP: {overallStats.vpipPct}%</span>
        </div>
      )}
    </div>
  );
};

export interface MacroStatsPanelProps {
  gtoResult: GTODecisionResult;
  blockerScore?: number | null;
}

function advantageBadgeColor(adv?: "Hero" | "Villain" | "Equal"): string {
  if (adv === "Hero") return "text-emerald-400 bg-emerald-500/15 border-emerald-500/30";
  if (adv === "Villain") return "text-rose-400 bg-rose-500/15 border-rose-500/30";
  return "text-slate-300 bg-slate-800 border-slate-700";
}

/**
 * Live Macro & GTO Mathematical Invariants card.
 * Displays strictly computed solver/engine metrics (zero fabricated constants).
 */
export const MacroStatsPanel: React.FC<MacroStatsPanelProps> = ({
  gtoResult,
  blockerScore = null,
}) => {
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
  const mdfPct =
    gtoResult.mdf !== undefined ? `${(gtoResult.mdf * 100).toFixed(1)}%` : "100.0%";
  const handEqPct =
    gtoResult.handEquity !== undefined
      ? `${(gtoResult.handEquity * 100).toFixed(1)}%`
      : null;

  const cats = gtoResult.advice?.rangeHandCategories;

  return (
    <div className="bg-slate-950/90 border border-slate-800 rounded-xl p-3.5 text-slate-100 shadow-xl space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs font-bold uppercase tracking-wider text-indigo-400">
          Macro &amp; GTO Math Stats
        </div>
        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-300">
          {gtoResult.street} · {gtoResult.spotId}
        </span>
      </div>

      {/* Primary Numeric Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div className="bg-slate-900/90 border border-slate-800 rounded-lg p-2.5">
          <div className="text-[10px] uppercase text-slate-400">SPR</div>
          <div className="text-base font-mono font-bold text-amber-300">
            {gtoResult.spr.toFixed(2)}
          </div>
        </div>

        <div className="bg-slate-900/90 border border-slate-800 rounded-lg p-2.5">
          <div className="text-[10px] uppercase text-slate-400">Pot Odds</div>
          <div className="text-base font-mono font-bold text-sky-300">
            {potOddsPct}
          </div>
        </div>

        <div className="bg-slate-900/90 border border-slate-800 rounded-lg p-2.5">
          <div className="text-[10px] uppercase text-slate-400">MDF</div>
          <div className="text-base font-mono font-bold text-emerald-300">
            {mdfPct}
          </div>
        </div>

        <div className="bg-slate-900/90 border border-slate-800 rounded-lg p-2.5">
          <div className="text-[10px] uppercase text-slate-400">
            {handEqPct ? "Hand Equity" : "Blocker Score"}
          </div>
          <div className="text-base font-mono font-bold text-purple-300">
            {handEqPct ??
              (blockerScore !== null
                ? `${blockerScore >= 0 ? "+" : ""}${(blockerScore * 100).toFixed(1)}%`
                : "N/A")}
          </div>
        </div>
      </div>

      {/* Range Equity & Advantages */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div className="bg-slate-900/90 border border-slate-800 rounded-lg p-2.5 space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-400">Hero vs Villain Range Equity</span>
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
          <div className="flex items-center gap-2 pt-1 text-[10px]">
            <span className={`px-1.5 py-0.5 rounded border font-semibold ${advantageBadgeColor(eqAdv)}`}>
              Equity Adv: {eqAdv}
            </span>
            <span className={`px-1.5 py-0.5 rounded border font-semibold ${advantageBadgeColor(nutAdv)}`}>
              Nut Adv: {nutAdv}
            </span>
          </div>
        </div>

        <div className="bg-slate-900/90 border border-slate-800 rounded-lg p-2.5 space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-400">Board Texture</span>
            <span className="font-mono text-amber-300">
              {gtoResult.boardTexture ?? "Preflop (No Board)"}
            </span>
          </div>
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-400">Card-Removal Blocker Score</span>
            <span className="font-mono text-slate-200">
              {blockerScore !== null
                ? `${blockerScore >= 0 ? "+" : ""}${(blockerScore * 100).toFixed(1)}%`
                : "Preflop / N/A"}
            </span>
          </div>
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-400">Engine Source</span>
            <span className="font-mono text-slate-400 truncate max-w-[180px]">
              {gtoResult.sourceTag}
            </span>
          </div>
        </div>
      </div>

      {/* Optional Postflop Range Composition */}
      {cats && (
        <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-2.5">
          <div className="text-[10px] uppercase text-slate-400 mb-1.5">
            Hero Range Composition
          </div>
          <div className="grid grid-cols-5 gap-1.5 text-center font-mono text-[10px]">
            <div className="bg-slate-950 rounded p-1.5 border border-slate-800">
              <div className="text-slate-400">Overpairs</div>
              <div className="text-emerald-400 font-bold">{cats.overpairs}%</div>
            </div>
            <div className="bg-slate-950 rounded p-1.5 border border-slate-800">
              <div className="text-slate-400">Top Pair</div>
              <div className="text-sky-400 font-bold">{cats.topPairs}%</div>
            </div>
            <div className="bg-slate-950 rounded p-1.5 border border-slate-800">
              <div className="text-slate-400">Mid Pair</div>
              <div className="text-indigo-400 font-bold">{cats.midPairs}%</div>
            </div>
            <div className="bg-slate-950 rounded p-1.5 border border-slate-800">
              <div className="text-slate-400">Draws</div>
              <div className="text-amber-400 font-bold">{cats.draws}%</div>
            </div>
            <div className="bg-slate-950 rounded p-1.5 border border-slate-800">
              <div className="text-slate-400">Air</div>
              <div className="text-slate-400 font-bold">{cats.air}%</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default RangeMatrix13x13;
