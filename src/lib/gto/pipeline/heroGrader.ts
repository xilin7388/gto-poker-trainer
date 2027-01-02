import type {
  ActionType,
  GTODecisionResult,
  GTOGradeTier,
  HeroActionGrade,
} from "../../../types";
import type { PlayerActionInput, PublicGameView } from "../../engine/types";
import { getHandStrengthScore, toCanonicalHand } from "../preflop";
import { evaluateGTOContext } from "./gtoService";

function resolveMatchedAction(
  heroAction: ActionType,
  gto: GTODecisionResult
): ActionType {
  if (gto.freqs[heroAction] !== undefined || gto.evByActionBB[heroAction] !== undefined) {
    return heroAction;
  }

  // Equivalent action fallbacks (only LIMP <-> CALL and BET <-> RAISE;
  // NEVER cross-map ALL_IN <-> RAISE/BET unless covered, handled by caller!)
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
    heroAction.action === "ALL_IN" &&
    actionFrequency === 0 &&
    typeof gto.evByActionBB.RAISE === "number" &&
    (gto.recommendedAction === "RAISE" || gto.recommendedAction === "BET")
  ) {
    // Allow sizing check to quantify off-tree over-shove cleanly against primary raise EV
    heroEV = gto.evByActionBB.RAISE;
  } else if (
    (matchedAction === "BET" || matchedAction === "RAISE") &&
    actionFrequency > 0 &&
    typeof gto.evByActionBB.RAISE === "number"
  ) {
    heroEV = gto.evByActionBB.RAISE;
  } else if (
    heroAction.action === "LIMP" &&
    view.stage === "PREFLOP" &&
    view.toCall > 0 &&
    view.toCall <= bb * 0.5
  ) {
    // Cheap 0.5bb Small Blind complete: real raked 6-Max solver EV loss is ~0.06-0.16bb
    // depending on hand playability (not a flat 0.25bb early-position limp penalty).
    const strength =
      view.viewerHoleCards && view.viewerHoleCards.length === 2
        ? getHandStrengthScore(
            toCanonicalHand([view.viewerHoleCards[0], view.viewerHoleCards[1]])
          )
        : 35;
    const weakness = Math.max(0.15, Math.min(1, (85 - strength) / 85));
    const sbLimpLossBB = Number((0.06 + weakness * 0.1).toFixed(2));
    heroEV = bestEV - sbLimpLossBB;
  } else {
    // Estimate EV penalty from frequency gap when action is absent from tree
    heroEV = bestEV - Math.max(0.25, potBB * 0.08 * (1 - actionFrequency));
  }

  // Sizing snapping (±25% pot in Beginner mode, ±15% pot in Pro mode)
  const sizingTolerance = isBeginner ? 0.25 : 0.15;
  let sizingPenaltyBB = 0;
  let sizingSnappedNote = "";
  let allInDiffPctPot = 0;
  const isAggressiveOptimal =
    gto.recommendedAction === "BET" ||
    gto.recommendedAction === "RAISE" ||
    gto.recommendedAction === "ALL_IN";
  const isAllInSizingCheck =
    !isCoveredCallAction &&
    heroAction.action === "ALL_IN" &&
    gto.recommendedAction !== "ALL_IN" &&
    (gto.freqs.ALL_IN ?? 0) < 0.10;
  const isBetOrRaise =
    isAggressiveOptimal &&
    (heroAction.action === "BET" || heroAction.action === "RAISE");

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
      const sizeRatio = gtoSizingChips > 0 ? effectiveAmount / gtoSizingChips : 1;
      const minSnapRatio = isBeginner ? 0.72 : 0.80;
      const maxSnapRatio = isBeginner ? 1.38 : 1.25;
      const withinRatioSnap = sizeRatio >= minSnapRatio && sizeRatio <= maxSnapRatio;
      const ratioExcess =
        sizeRatio > maxSnapRatio
          ? sizeRatio - maxSnapRatio
          : sizeRatio < minSnapRatio
          ? (minSnapRatio - sizeRatio) * 1.4
          : 0;
      if (isAllInSizingCheck) {
        allInDiffPctPot = diffPctPot;
      }

      if (diffPctPot <= sizingTolerance && withinRatioSnap) {
        // Snaps cleanly within both pot-diff and ratio tolerance -> zero penalty
        sizingPenaltyBB = 0;
        if (diffPctPot > 0.02 || Math.abs(sizeRatio - 1) > 0.08) {
          sizingSnappedNote = ` Sizing snapped within ±${Math.round(sizingTolerance * 100)}% pot of GTO ${gto.recommendedSizingBB.toFixed(1)}bb.`;
        }
      } else if (isAggressiveOptimal || isAllInSizingCheck) {
        // Proportional EV penalty driven by both pot-diff and sizing-ratio distortion (e.g. 2x too big)
        const potExcess = Math.max(0, diffPctPot - sizingTolerance);
        const ratioPenaltyPct = Math.min(0.065, ratioExcess * 0.08);
        const potPenaltyPct = Math.min(0.14, potExcess * 0.16);
        sizingPenaltyBB = potBB * Math.max(potPenaltyPct, ratioPenaltyPct);
        if ((sizeRatio >= 1.75 || sizeRatio <= 0.55) && !isAllInSizingCheck) {
          // Ensure a ~2x oversized or ~0.5x undersized bet registers as MISTAKE (~5.5% pot), not OPTIMAL or bogus BLUNDER
          const minSizingFloor = Math.min(potBB * 0.06, Math.max(0.25, potBB * 0.055));
          sizingPenaltyBB = Math.max(sizingPenaltyBB, minSizingFloor);
        }
        sizingSnappedNote = ` Sizing deviated by ${(diffPctPot * 100).toFixed(0)}% pot (${sizeRatio.toFixed(1)}× GTO ${gto.recommendedSizingBB.toFixed(1)}bb).`;
      }
    }
  }

  const evLossBB = Number(Math.max(0, bestEV - heroEV + sizingPenaltyBB).toFixed(3));
  const evLossPctPot = Number(((evLossBB / potBB) * 100).toFixed(2));
  const isSevereAllInOverShove = isAllInSizingCheck && allInDiffPctPot >= 1.5;

  // Grade classification: Beginner (5% Mistake / 10% Blunder + BB floors) vs Pro (GTO Wizard 2.5% / 7.5%)
  let tier: GTOGradeTier;
  if (isBeginner) {
    if (
      (evLossPctPot >= 10.0 && evLossBB >= 0.75) ||
      (evLossBB >= 4.0 && evLossPctPot >= 5.0) ||
      isSevereAllInOverShove
    ) {
      tier = "BLUNDER";
    } else if (
      (evLossPctPot >= 5.0 && evLossBB >= 0.25) ||
      (sizingPenaltyBB > 0 && evLossPctPot >= 3.5 && evLossBB >= 0.20)
    ) {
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
      : heroAction.action === optimalAction
      ? `${tier}: Played ${heroAction.action} at off-tree sizing (${(actionFrequency * 100).toFixed(1)}% GTO freq, -${evLossBB.toFixed(2)}bb / -${evLossPctPot.toFixed(1)}% pot).`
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
