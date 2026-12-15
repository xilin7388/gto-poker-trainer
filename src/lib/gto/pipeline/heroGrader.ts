import type {
  ActionType,
  GTODecisionResult,
  GTOGradeTier,
  HeroActionGrade,
} from "../../../types";
import type { PlayerActionInput, PublicGameView } from "../../engine/types";
import { evaluateGTOContext } from "./gtoService";

function resolveMatchedAction(
  heroAction: ActionType,
  gto: GTODecisionResult
): ActionType {
  if (gto.freqs[heroAction] !== undefined || gto.evByActionBB[heroAction] !== undefined) {
    return heroAction;
  }

  // Equivalent action fallbacks (e.g. LIMP <-> CALL, BET <-> RAISE, ALL_IN <-> RAISE)
  if (heroAction === "LIMP" && (gto.freqs.CALL !== undefined || gto.evByActionBB.CALL !== undefined)) {
    return "CALL";
  }
  if (heroAction === "CALL" && (gto.freqs.LIMP !== undefined || gto.evByActionBB.LIMP !== undefined)) {
    return "LIMP";
  }
  if (heroAction === "BET" && (gto.freqs.RAISE !== undefined || gto.evByActionBB.RAISE !== undefined)) {
    return "RAISE";
  }
  if (heroAction === "RAISE" && (gto.freqs.BET !== undefined || gto.evByActionBB.BET !== undefined)) {
    return "BET";
  }
  if (heroAction === "ALL_IN") {
    if (gto.freqs.RAISE !== undefined || gto.evByActionBB.RAISE !== undefined) {
      return "RAISE";
    }
    if (gto.freqs.BET !== undefined || gto.evByActionBB.BET !== undefined) {
      return "BET";
    }
  }
  if (heroAction === "RAISE" && (gto.freqs.ALL_IN !== undefined || gto.evByActionBB.ALL_IN !== undefined)) {
    return "ALL_IN";
  }

  return heroAction;
}

/**
 * Grades a Hero decision against the GTO strategy vector and Nash-consistent action EVs
 * using GTO Wizard's 4-tier framework:
 * - OPTIMAL:    actionFreq >= 10% OR evLossPctPot < 1.0% (and not a severe blunder)
 * - INACCURACY: actionFreq in [3.5%, 10%) OR evLossPctPot in [1.0%, 2.5%)
 * - MISTAKE:    actionFreq < 3.5% AND evLossPctPot in [2.5%, 7.5%)
 * - BLUNDER:    evLossPctPot >= 7.5% OR evLossBB >= 2.0bb
 *
 * Non-exact Hero bet/raise sizings within ±15% pot of the GTO sizing snap cleanly
 * to the tree sizing with zero sizing penalty.
 */
export interface GradeHeroOptions {
  strictness?: "beginner" | "pro";
}

export function gradeHeroAction(
  view: PublicGameView,
  heroAction: PlayerActionInput,
  gtoResult?: GTODecisionResult,
  options?: GradeHeroOptions
): HeroActionGrade {
  const isBeginner = options?.strictness === "beginner";
  const gto = gtoResult ?? evaluateGTOContext(view);
  const bb = Math.max(view.bigBlind, 1);
  const potChips = Math.max(view.pot, bb * 1.5);
  const potBB = potChips / bb;

  // Special guard: folding when checking is free is always a BLUNDER
  if (heroAction.action === "FOLD" && view.toCall === 0) {
    const bestEV = Math.max(0, ...Object.values(gto.evByActionBB).filter((v): v is number => typeof v === "number"));
    const evLossBB = Number(Math.max(2.0, bestEV).toFixed(3));
    const evLossPctPot = Number(((evLossBB / potBB) * 100).toFixed(2));
    return {
      tier: "BLUNDER",
      evLossBB,
      evLossPctPot,
      freqDiffPct: Number(((gto.freqs[gto.recommendedAction] ?? 1) * 100).toFixed(1)),
      actionFrequency: 0,
      optimalAction: gto.recommendedAction,
      optimalSizingBB: gto.recommendedSizingBB,
      explanation: `BLUNDER: Folding when checking is free (toCall = 0) forfeits 100% of your equity. ${gto.explanation}`,
    };
  }

  const heroPlayer = view.players.find((p) => p.id === heroAction.playerId);
  const isCoveredCallSpot =
    view.toCall > 0 &&
    (view.legalActions?.canRaise === false ||
      (heroPlayer !== undefined && heroPlayer.stack <= view.toCall));
  const isCoveredCallAction =
    isCoveredCallSpot &&
    (heroAction.action === "CALL" || heroAction.action === "ALL_IN");

  const matchedAction = resolveMatchedAction(heroAction.action, gto);
  const actionFrequency = isCoveredCallAction
    ? Math.min(1, (gto.freqs.CALL ?? 0) + (gto.freqs.ALL_IN ?? 0))
    : (gto.freqs[matchedAction] ?? 0);
  const optimalAction = gto.recommendedAction;
  const optimalFreq = gto.freqs[optimalAction] ?? 0;
  const freqDiffPct = Number((Math.max(0, optimalFreq - actionFrequency) * 100).toFixed(1));

  // Compute best EV and Hero EV (with safe fallback for optional allIn/raise keys)
  const evValues = Object.values(gto.evByActionBB).filter(
    (v): v is number => typeof v === "number" && Number.isFinite(v)
  );
  const bestEV = evValues.length > 0 ? Math.max(...evValues) : 0;

  let heroEV: number;
  if (isCoveredCallAction) {
    const callEv =
      typeof gto.evByActionBB.CALL === "number" && Number.isFinite(gto.evByActionBB.CALL)
        ? gto.evByActionBB.CALL
        : undefined;
    const allInEv =
      typeof gto.evByActionBB.ALL_IN === "number" && Number.isFinite(gto.evByActionBB.ALL_IN)
        ? gto.evByActionBB.ALL_IN
        : undefined;
    if (callEv !== undefined && allInEv !== undefined) {
      heroEV = Math.max(callEv, allInEv);
    } else if (callEv !== undefined) {
      heroEV = callEv;
    } else if (allInEv !== undefined) {
      heroEV = allInEv;
    } else {
      heroEV = bestEV - Math.max(0.25, potBB * 0.08 * (1 - actionFrequency));
    }
  } else if (typeof gto.evByActionBB[matchedAction] === "number") {
    heroEV = gto.evByActionBB[matchedAction] as number;
  } else if (matchedAction === "FOLD") {
    heroEV = 0;
  } else if (
    (matchedAction === "ALL_IN" || matchedAction === "RAISE" || matchedAction === "BET") &&
    typeof gto.evByActionBB.RAISE === "number"
  ) {
    heroEV = gto.evByActionBB.RAISE;
  } else if (
    (matchedAction === "ALL_IN" || matchedAction === "RAISE" || matchedAction === "BET") &&
    typeof gto.evByActionBB.ALL_IN === "number"
  ) {
    heroEV = gto.evByActionBB.ALL_IN;
  } else {
    // Estimate EV penalty from frequency gap when action is absent from tree
    heroEV = bestEV - Math.max(0.25, potBB * 0.08 * (1 - actionFrequency));
  }

  // Sizing snapping (±25% pot in Beginner mode, ±15% pot in Pro mode)
  const sizingTolerance = isBeginner ? 0.25 : 0.15;
  let sizingPenaltyBB = 0;
  let sizingSnappedNote = "";
  const isAllInSizingCheck =
    !isCoveredCallAction &&
    heroAction.action === "ALL_IN" &&
    gto.recommendedAction !== "ALL_IN" &&
    (gto.freqs.ALL_IN ?? 0) < 0.10;
  const isBetOrRaise =
    heroAction.action === "BET" || heroAction.action === "RAISE";

  if ((isBetOrRaise || isAllInSizingCheck) && gto.recommendedSizingBB > 0) {
    const effectiveAmount =
      typeof heroAction.amount === "number" && heroAction.amount > 0
        ? heroAction.amount
        : isAllInSizingCheck
          ? (view.legalActions?.allInTo ??
            ((heroPlayer?.currentBet ?? 0) + (heroPlayer?.stack ?? 0)))
          : 0;

    if (effectiveAmount > 0) {
      const gtoSizingChips = Math.round(gto.recommendedSizingBB * bb);
      const diffPctPot = Math.abs(effectiveAmount - gtoSizingChips) / potChips;

      if (diffPctPot <= sizingTolerance) {
        // Snaps cleanly within tolerance -> zero penalty
        sizingPenaltyBB = 0;
        if (diffPctPot > 0.02) {
          sizingSnappedNote = ` Sizing snapped within ±${Math.round(sizingTolerance * 100)}% pot of GTO ${gto.recommendedSizingBB.toFixed(1)}bb.`;
        }
      } else {
        // Mild proportional EV penalty for sizing far off-tree
        const excess = diffPctPot - sizingTolerance;
        sizingPenaltyBB = Math.min(potBB * 0.12, potBB * excess * 0.15);
        sizingSnappedNote = ` Sizing deviated by ${(diffPctPot * 100).toFixed(0)}% pot from GTO ${gto.recommendedSizingBB.toFixed(1)}bb.`;
      }
    }
  }

  const evLossBB = Number(Math.max(0, bestEV - heroEV + sizingPenaltyBB).toFixed(3));
  const evLossPctPot = Number(((evLossBB / potBB) * 100).toFixed(2));

  // Grade classification: Beginner (5% Mistake / 10% Blunder) vs Pro (GTO Wizard 2.5% / 7.5%)
  let tier: GTOGradeTier;
  if (isBeginner) {
    if (evLossPctPot >= 10.0 || (evLossBB >= 4.0 && evLossPctPot >= 5.0)) {
      tier = "BLUNDER";
    } else if (evLossPctPot >= 5.0) {
      tier = "MISTAKE";
    } else if (sizingPenaltyBB > 0 && evLossPctPot >= 3.5) {
      tier = "MISTAKE";
    } else {
      tier = "OPTIMAL";
    }
  } else {
    if (evLossPctPot >= 7.5 || evLossBB >= 2.0) {
      tier = "BLUNDER";
    } else if (sizingPenaltyBB > 0) {
      if (evLossPctPot >= 2.5) {
        tier = "MISTAKE";
      } else if (evLossPctPot >= 1.0) {
        tier = "INACCURACY";
      } else {
        tier = "OPTIMAL";
      }
    } else if (actionFrequency >= 0.10 || evLossPctPot < 1.0) {
      tier = "OPTIMAL";
    } else if (actionFrequency >= 0.035 || evLossPctPot < 2.5) {
      tier = "INACCURACY";
    } else {
      tier = "MISTAKE";
    }
  }

  const tierSummary =
    tier === "OPTIMAL"
      ? `OPTIMAL (${(actionFrequency * 100).toFixed(0)}% GTO freq, -${evLossBB.toFixed(2)}bb).`
      : `${tier}: Played ${heroAction.action} (${(actionFrequency * 100).toFixed(1)}% GTO freq, -${evLossBB.toFixed(2)}bb / -${evLossPctPot.toFixed(1)}% pot) instead of ${optimalAction} (${(optimalFreq * 100).toFixed(0)}%).`;

  return {
    tier,
    evLossBB,
    evLossPctPot,
    freqDiffPct,
    actionFrequency: Number(actionFrequency.toFixed(4)),
    optimalAction,
    optimalSizingBB: gto.recommendedSizingBB,
    explanation: `${tierSummary}${sizingSnappedNote} ${gto.explanation}`,
  };
}
