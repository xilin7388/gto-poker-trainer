import type {
  ActionType,
  CanonicalHand,
  GTODecisionResult,
  HeroActionGrade,
  Position,
  Position6Max,
  PreflopFrequencies,
} from "../../../types";
import type { PlayerActionInput, PublicGameView } from "../../engine/types";
import { evaluate7Cards } from "../../pokerEvaluator";
import {
  getPreflopRangeMatrix,
  toCanonicalHand,
  type PreflopScenario,
} from "../preflop";

export interface CoachingBullet {
  title: string;
  body: string;
}

export interface PlainEnglishCoaching {
  headline: string;
  whyHeading: string;
  whyBullets: CoachingBullet[];
  quickAdjustments: CoachingBullet[];
}

const RANK_ORDER = "23456789TJQKA";

const POSITIONS_6MAX_ORDER: Position6Max[] = ["UTG", "HJ", "CO", "BTN", "SB", "BB"];

const POSITION_NAMES: Record<Position, string> = {
  UTG: "UTG (Under the Gun)",
  HJ: "HJ (Hijack)",
  CO: "CO (Cutoff)",
  BTN: "BTN (Button)",
  SB: "SB (Small Blind)",
  BB: "BB (Big Blind)",
  BTN_SB: "Button / Small Blind (Heads-Up)",
};

function rankValue(r: string): number {
  return RANK_ORDER.indexOf(r);
}

interface ParsedHand {
  canonical: CanonicalHand;
  r1: string;
  r2: string;
  v1: number;
  v2: number;
  isPair: boolean;
  isSuited: boolean;
  isOffsuit: boolean;
  gap: number;
  isBroadway: boolean;
  isAce: boolean;
  isKing: boolean;
}

function parseCanonical(hand: CanonicalHand): ParsedHand {
  const r1 = hand[0];
  const r2 = hand[1];
  const suffix = hand[2] ?? "";
  const v1 = rankValue(r1);
  const v2 = rankValue(r2);
  return {
    canonical: hand,
    r1,
    r2,
    v1,
    v2,
    isPair: r1 === r2,
    isSuited: suffix === "s",
    isOffsuit: suffix === "o",
    gap: Math.abs(v1 - v2),
    isBroadway: v1 >= rankValue("T") && v2 >= rankValue("T"),
    isAce: r1 === "A",
    isKing: r1 === "K",
  };
}

function formatDollarBB(sizingBB?: number, bb?: number): string {
  if (!sizingBB || sizingBB <= 0) return "";
  if (bb && bb > 0) {
    const dollars = Math.round(sizingBB * bb);
    return `$${dollars} (${(dollars / bb).toFixed(1)}bb)`;
  }
  return `${sizingBB.toFixed(1)}bb`;
}

function formatActionPlain(action: ActionType, sizingBB?: number, bb?: number): string {
  const amt = formatDollarBB(sizingBB, bb);
  switch (action) {
    case "FOLD":
      return "fold";
    case "CHECK":
      return "check";
    case "CALL":
      return "call";
    case "LIMP":
      return "limp";
    case "BET":
      return amt ? `bet ${amt}` : "bet";
    case "RAISE":
      return amt ? `raise to ${amt}` : "raise";
    case "ALL_IN":
      return amt ? `go all-in (${amt})` : "go all-in";
    default:
      return String(action).toLowerCase();
  }
}

function withIndefiniteArticle(handName: string): string {
  const lower = handName.toLowerCase();
  if (
    lower.startsWith("two pair") ||
    lower.startsWith("trips") ||
    lower.startsWith("high card") ||
    lower.includes("three of a kind") ||
    lower.includes("four of a kind")
  ) {
    return handName;
  }
  return /^[aeiou]/i.test(handName) ? `an ${handName}` : `a ${handName}`;
}

type SizingStatus = "NONE" | "EXACT" | "SLIGHTLY_BIG" | "OVERSIZED" | "SLIGHTLY_SMALL" | "UNDERSIZED";

interface SizingAnalysis {
  status: SizingStatus;
  ratio: number;
  heroDollars: number;
  gtoDollars: number;
  heroPctPot: number;
  gtoPctPot: number;
}

function analyzeHeroSizing(
  heroAction: PlayerActionInput,
  gtoResult: GTODecisionResult,
  bb: number,
  potChips: number
): SizingAnalysis {
  const isAgg = heroAction.action === "BET" || heroAction.action === "RAISE";
  const gtoDollars =
    gtoResult.recommendedSizingBB > 0
      ? Math.round(gtoResult.recommendedSizingBB * bb)
      : 0;
  const heroDollars =
    isAgg && typeof heroAction.amount === "number" && heroAction.amount > 0
      ? Math.round(heroAction.amount)
      : 0;

  if (!isAgg || gtoDollars <= 0 || heroDollars <= 0) {
    return { status: "NONE", ratio: 1, heroDollars, gtoDollars, heroPctPot: 0, gtoPctPot: 0 };
  }

  const ratio = heroDollars / gtoDollars;
  const safePot = Math.max(potChips, bb);
  const heroPctPot = Math.round((heroDollars / safePot) * 100);
  const gtoPctPot = Math.round((gtoDollars / safePot) * 100);

  let status: SizingStatus = "EXACT";
  if (ratio >= 1.45) {
    status = "OVERSIZED";
  } else if (ratio <= 0.65) {
    status = "UNDERSIZED";
  } else if (ratio >= 1.18) {
    status = "SLIGHTLY_BIG";
  } else if (ratio <= 0.85) {
    status = "SLIGHTLY_SMALL";
  }

  return { status, ratio, heroDollars, gtoDollars, heroPctPot, gtoPctPot };
}

function formatStackContext(view: PublicGameView, bb: number): string {
  const hero = view.players.find((p) => p.id === view.viewerPlayerId);
  if (!hero) return "";
  const heroTotal = hero.stack + hero.currentBet;
  const villains = view.players.filter((p) => !p.folded && p.id !== view.viewerPlayerId);
  if (villains.length === 0) return "";
  const maxVillainTotal = Math.max(...villains.map((v) => v.stack + v.currentBet));
  const effChips = Math.min(heroTotal, maxVillainTotal);
  const effBB = Math.max(1, Math.round(effChips / bb));
  const isUneven = Math.abs(heroTotal - maxVillainTotal) >= bb * 10;
  if (isUneven) {
    return ` At ${effBB}bb effective (your $${heroTotal} vs Villain's $${maxVillainTotal} stack),`;
  }
  return ` At ${effBB}bb effective,`;
}

function getPlayersBehind6Max(pos: Position): Position6Max[] {
  const idx = POSITIONS_6MAX_ORDER.indexOf(pos as Position6Max);
  if (idx < 0) return [];
  return POSITIONS_6MAX_ORDER.slice(idx + 1);
}

function inferScenarioFromSpotId(spotId: string): PreflopScenario {
  const s = spotId.toLowerCase();
  if (s.includes("5bet") || s.includes("jam")) return "FACING_5BET_JAM";
  if (s.includes("4bet")) return "FACING_4BET";
  if (s.includes("3bet")) return "FACING_3BET";
  if (s.includes("iso")) return "FACING_ISO";
  if (s.includes("limp")) return "FACING_LIMP";
  if (s.includes("vs_") || s.includes("facing_rfi") || s.includes("facingrfi")) return "FACING_RFI";
  return "RFI";
}

function getDominatorsDescription(h: ParsedHand): string {
  if (h.isAce && !h.isPair) {
    if (h.v2 <= rankValue("9")) {
      return "stronger Aces (AT, AJ, AQ, AK)";
    }
    if (h.r2 === "T") return "better Aces (AJ, AQ, AK)";
    if (h.r2 === "J") return "AQ and AK";
  }
  if (h.isKing && !h.isPair) {
    if (h.v2 <= rankValue("9")) return "better Kings (KT–AK) and Ace-high hands";
    return "AK, KQ, and pocket pairs";
  }
  if (h.r1 === "Q" && !h.isPair) {
    return "better Queens (KQ, AQ) and stronger broadways";
  }
  if (h.r1 === "J" && !h.isPair) {
    return "better Jacks (AJ, KJ, QJ) and overpairs";
  }
  return "stronger broadways and pocket pairs";
}

function safeLookupMatrix(params: {
  mode: "6max" | "1v1";
  heroPos: Position;
  scenario: PreflopScenario;
  effectiveStackBB: number;
}): Record<CanonicalHand, PreflopFrequencies> | null {
  try {
    return getPreflopRangeMatrix(params);
  } catch {
    return null;
  }
}

function buildPreflopCoaching(
  view: PublicGameView,
  heroAction: PlayerActionInput,
  gtoResult: GTODecisionResult,
  grade: HeroActionGrade,
  hand: ParsedHand,
  heroPos: Position,
  effStackBB: number
): PlainEnglishCoaching {
  const bb = Math.max(view.bigBlind, 1);
  const optimal = grade.optimalAction;
  const optFreqPct = Math.round((gtoResult.freqs[optimal] ?? 0) * 100);
  const heroFreqPct = Math.round(grade.actionFrequency * 100);
  const scenario = inferScenarioFromSpotId(gtoResult.spotId);
  const isColdFacing3Bet = gtoResult.spotId.toLowerCase().includes("_cold");
  const is6Max = view.mode === "6max";
  const isIPPre = heroPos === "BTN" || heroPos === "BTN_SB";
  const isFacingAllIn =
    scenario === "FACING_5BET_JAM" ||
    (view.toCall > 0 && view.legalActions?.canRaise === false);
  const behind = is6Max ? getPlayersBehind6Max(heroPos) : [];
  const openDollar =
    gtoResult.recommendedSizingBB > 0
      ? formatDollarBB(gtoResult.recommendedSizingBB, bb)
      : formatDollarBB(2.5, bb);
  const heroBetAmtText =
    heroAction.amount && heroAction.amount > 0
      ? `$${heroAction.amount} (${(heroAction.amount / bb).toFixed(1)}bb)`
      : openDollar;
  const heroActionPlain =
    heroAction.amount && (heroAction.action === "BET" || heroAction.action === "RAISE")
      ? `${heroAction.action === "BET" ? "bet" : "raise to"} $${heroAction.amount} (${(heroAction.amount / bb).toFixed(1)}bb)`
      : formatActionPlain(heroAction.action);

  const whyBullets: CoachingBullet[] = [];
  const quickAdjustments: CoachingBullet[] = [];

  // 1. Headline
  let headline = "";
  const posShort = heroPos === "BTN_SB" ? "the Button/SB" : heroPos;
  const modeLabel = is6Max ? "6-max" : "heads-up (1v1)";
  const isGoodTier = grade.tier === "OPTIMAL" || grade.tier === "INACCURACY";
  const canPraiseMixed = isGoodTier && grade.actionFrequency >= 0.1;
  const stackCtx = formatStackContext(view, bb);

  if (optimal === "FOLD") {
    const clearWord = optFreqPct >= 90 ? "a clear fold" : `mostly a fold (${optFreqPct}%)`;
    if (heroAction.action !== "FOLD" && canPraiseMixed) {
      headline = `Valid mixed line — ${hand.canonical} from ${posShort} uses ${heroActionPlain} ${heroFreqPct}% of the time (primary GTO play is fold at ${optFreqPct}%).`;
    } else if (heroAction.action !== "FOLD" && isGoodTier) {
      headline = `Close in EV, but off-strategy — you chose ${heroActionPlain} (${heroFreqPct}% GTO, -${grade.evLossBB.toFixed(2)}bb), while ${hand.canonical} from ${posShort} favors folding (${optFreqPct}% GTO).`;
    } else if (heroAction.action === "LIMP") {
      const isHeadsUpBlinds = !is6Max || heroPos === "SB" || behind.length <= 1;
      headline = isHeadsUpBlinds
        ? `${hand.canonical} from ${posShort} in ${modeLabel} is ${clearWord}. Completing for ${formatDollarBB(view.toCall / bb, bb)} lets the Big Blind check back in position or iso-raise you out of the pot.`
        : `${hand.canonical} from ${posShort} in ${modeLabel} is ${clearWord}. Don't limp it either — limping invites a multiway pot with a hand that struggles to realize equity.`;
    } else if (heroAction.action === "RAISE" || heroAction.action === "BET" || heroAction.action === "ALL_IN") {
      headline = `${hand.canonical} from ${posShort} in ${modeLabel} is ${clearWord}. Raising here mostly gets called or re-raised by stronger hands that dominate you.`;
    } else if (heroAction.action === "CALL") {
      headline = `${hand.canonical} from ${posShort} in ${modeLabel} is ${clearWord}. Calling puts chips in behind a stronger range.`;
    } else {
      headline = isIPPre
        ? `Good discipline — ${hand.canonical} from ${posShort} in ${modeLabel} is ${clearWord}. Save your chips for a better hand.`
        : `Good discipline — ${hand.canonical} from ${posShort} in ${modeLabel} is ${clearWord}. Save your chips for a better spot, preferably in position.`;
    }
  } else if (optimal === "RAISE" || optimal === "ALL_IN") {
    const optText = formatActionPlain(optimal, gtoResult.recommendedSizingBB, bb);
    const heroMatched = heroAction.action === optimal || (heroAction.action === "BET" && optimal === "RAISE");
    const sizing = heroMatched && optimal === "RAISE"
      ? analyzeHeroSizing(heroAction, gtoResult, bb, view.pot)
      : { status: "NONE" as SizingStatus, ratio: 1, heroDollars: 0, gtoDollars: 0, heroPctPot: 0, gtoPctPot: 0 };
    if (heroMatched && !isGoodTier && sizing.status === "OVERSIZED") {
      headline = `Right action, too big — ${hand.canonical} from ${posShort} wants to raise (${optFreqPct}% GTO), but ${heroBetAmtText} is ${sizing.ratio.toFixed(1)}× larger than the GTO size of ${openDollar}.`;
      whyBullets.push({
        title: "Why your raise size is too large",
        body: `Raising to ${heroBetAmtText} instead of ${openDollar} risks extra chips to win the same pot and folds out weaker hands you dominate.${stackCtx ? `${stackCtx} sticking` : " Sticking"} close to ${openDollar} keeps worse hands calling while keeping the pot manageable.`,
      });
    } else if (heroMatched && !isGoodTier && sizing.status === "UNDERSIZED") {
      headline = `Right action, too small — ${hand.canonical} from ${posShort} wants to raise (${optFreqPct}% GTO), but ${heroBetAmtText} is smaller than the GTO size of ${openDollar}.`;
      whyBullets.push({
        title: "Why your raise size is too small",
        body: `Raising to ${heroBetAmtText} instead of ${openDollar} gives opponents cheap pot odds to call profitably with speculative hands.${stackCtx ? `${stackCtx} sizing` : " Sizing"} up to ${openDollar} denies equity and builds value cleanly.`,
      });
    } else if (heroMatched && isGoodTier) {
      const sizeNote =
        sizing.status === "SLIGHTLY_BIG" || sizing.status === "OVERSIZED"
          ? ` (${heroBetAmtText} is slightly larger than GTO ${openDollar}, still within tolerance)`
          : sizing.status === "SLIGHTLY_SMALL" || sizing.status === "UNDERSIZED"
          ? ` (${heroBetAmtText} is slightly smaller than GTO ${openDollar}, still within tolerance)`
          : "";
      headline = `Well played — ${hand.canonical} from ${posShort} is a profitable ${optText} (${optFreqPct}% GTO) at ${effStackBB}bb${sizeNote}.`;
    } else if (heroMatched && !isGoodTier) {
      headline = `Right action, off-tree sizing — ${hand.canonical} prefers to ${optText} (${optFreqPct}% GTO) instead of ${heroActionPlain}.`;
    } else if (!heroMatched && canPraiseMixed) {
      headline = `Valid mixed line — ${hand.canonical} from ${posShort} uses ${heroActionPlain} ${heroFreqPct}% of the time (primary GTO play is ${optText} at ${optFreqPct}%).`;
    } else if (!heroMatched && isGoodTier) {
      headline = `Close in EV, but off-strategy — you chose ${heroActionPlain} (${heroFreqPct}% GTO, -${grade.evLossBB.toFixed(2)}bb), while ${hand.canonical} from ${posShort} favors ${optText} (${optFreqPct}% GTO).`;
    } else if (heroAction.action === "LIMP") {
      headline = is6Max && heroPos !== "SB"
        ? `${hand.canonical} from ${posShort} wants to ${optText}, not limp. Raising builds the pot with a strong holding and denies free equity to the blinds.`
        : `${hand.canonical} from ${posShort} wants to ${optText}, not limp. Raising builds the pot and denies a free flop to the Big Blind.`;
    } else if (heroAction.action === "FOLD") {
      headline = `Too tight — ${hand.canonical} from ${posShort} is strong enough to ${optText} (${optFreqPct}% GTO) rather than folding.`;
    } else {
      headline = `${hand.canonical} from ${posShort} prefers to ${optText} (${optFreqPct}% GTO) instead of ${heroActionPlain} (${heroFreqPct}% GTO).`;
    }
  } else if (optimal === "CALL" || optimal === "CHECK") {
    const optText = formatActionPlain(optimal);
    const heroMatched = heroAction.action === optimal;
    if (heroMatched && isGoodTier) {
      headline = `Solid play — ${hand.canonical} from ${posShort} is a standard ${optText} (${optFreqPct}% GTO) in this spot.`;
    } else if (!heroMatched && canPraiseMixed) {
      headline = `Valid mixed line — ${hand.canonical} from ${posShort} uses ${heroActionPlain} ${heroFreqPct}% of the time (primary GTO play is ${optText} at ${optFreqPct}%).`;
    } else if (!heroMatched && isGoodTier) {
      headline = `Close in EV, but off-strategy — you chose ${heroActionPlain} (${heroFreqPct}% GTO, -${grade.evLossBB.toFixed(2)}bb), while ${hand.canonical} from ${posShort} favors ${optText} (${optFreqPct}% GTO).`;
    } else if (heroAction.action === "FOLD") {
      headline = `Don't fold ${hand.canonical} here — you have enough equity and playability to ${optText} (${optFreqPct}% GTO).`;
    } else {
      headline = `${hand.canonical} from ${posShort} plays best as a ${optText} (${optFreqPct}% GTO) instead of ${heroActionPlain} (${heroFreqPct}% GTO) — keeping the pot controlled against a strong range.`;
    }
  } else if (optimal === "LIMP") {
    if (heroAction.action === "LIMP" || heroAction.action === "CALL") {
      headline = `Good play — in ${modeLabel} at ${effStackBB}bb, ${hand.canonical} on ${posShort} mixes in a limp (${optFreqPct}% GTO) to realize equity cheaply and protect your limping range.`;
    } else if (canPraiseMixed) {
      headline = `Valid mixed line — ${hand.canonical} uses ${heroActionPlain} ${heroFreqPct}% of the time here, while limping is the primary play (${optFreqPct}% GTO).`;
    } else if (isGoodTier) {
      headline = `Close in EV, but off-strategy — you chose ${heroActionPlain} (${heroFreqPct}% GTO, -${grade.evLossBB.toFixed(2)}bb), while ${hand.canonical} on ${posShort} favors limping (${optFreqPct}% GTO).`;
    } else if (heroAction.action === "FOLD") {
      headline = `Too tight — in ${modeLabel} at ${effStackBB}bb, ${hand.canonical} shouldn't fold; limp (${optFreqPct}% GTO) to see a flop cheaply.`;
    } else {
      headline = `In ${modeLabel} at ${effStackBB}bb, ${hand.canonical} on ${posShort} prefers to limp (${optFreqPct}% GTO) rather than ${heroActionPlain} (${heroFreqPct}% GTO).`;
    }
  } else {
    headline = `${hand.canonical} from ${posShort}: GTO favors ${formatActionPlain(optimal, gtoResult.recommendedSizingBB, bb)} (${optFreqPct}%).`;
  }

  // 2. Why Heading (natural Title Case gerund, never "Right Call" on Fold or ALL-CAPS)
  const whyHeading =
    optimal === "FOLD"
      ? "Why Folding Is the Right Play"
      : optimal === "ALL_IN"
      ? "Why Going All-In Is the Right Play"
      : optimal === "RAISE"
      ? "Why Raising Is the Right Play"
      : optimal === "CALL"
      ? "Why Calling Is the Right Play"
      : optimal === "CHECK"
      ? "Why Checking Fits Here"
      : optimal === "LIMP"
      ? "Why Limping Fits Here"
      : "Why This Play Fits Here";

  // 3. Position / scenario bullet
  if (is6Max && scenario === "RFI") {
    if (behind.length >= 4) {
      whyBullets.push({
        title: "Position disadvantage",
        body: `You are acting early from ${POSITION_NAMES[heroPos]} with ${behind.length} players left behind you (${behind.join(", ")}) who can wake up with strong hands or 3-bet you, leaving you out of position postflop most of the time.`,
      });
    } else if (behind.length === 3) {
      whyBullets.push({
        title: "Late-middle position (CO)",
        body: `With only 3 players left (${behind.join(", ")}), your opening range widens noticeably — though you still face the Button and both blinds.`,
      });
    } else if (heroPos === "BTN") {
      whyBullets.push({
        title: "Maximum positional advantage",
        body: `On the Button you only have the blinds left to act and you'll have position on every postflop street, letting you profitably open a wide range.`,
      });
    } else if (heroPos === "SB") {
      whyBullets.push({
        title: "Blind vs. Blind dynamics",
        body: `Only the Big Blind is left behind you, but you'll be out of position for the entire hand — so 6-max GTO prefers a raise-or-fold strategy rather than open-limping.`,
      });
    }
  } else if (!is6Max && scenario === "FACING_LIMP") {
    whyBullets.push({
      title: "Facing a Button limp (BB)",
      body: `You can check your option for a free flop or raise to isolate weaker limps — never fold when checking is free.`,
    });
  } else if (!is6Max && (scenario === "RFI" || scenario === "FACING_RFI")) {
    whyBullets.push({
      title: "Heads-Up (1v1) ranges are much wider",
      body:
        heroPos === "BTN_SB"
          ? `With only one opponent, you have position postflop and can profitably play most hands via a mix of raises and limps — folding only the very weakest offsuit holdings.`
          : `In the Big Blind you already have 1bb invested and get great pot odds to defend against a wide Button opening range.`,
    });
  } else if (isColdFacing3Bet) {
    whyBullets.push({
      title: "Cold facing an open + 3-bet",
      body: `You haven't invested a raise yet and already face both an opener and a 3-bettor showing real strength. Calling cold or 4-betting requires a very tight, high-equity range.`,
    });
  } else if (scenario === "FACING_RFI") {
    whyBullets.push({
      title: "Facing an open-raise",
      body: `The opener already showed strength. ${
        heroPos === "BB"
          ? "In the Big Blind you get a discount to close the action, so suited and connected hands defend well, while weak dominated offsuit hands still fold."
          : "With players still behind you who could squeeze, you need a tighter, higher-equity range to continue."
      }`,
    });
  } else if (scenario === "FACING_3BET" || scenario === "FACING_4BET" || scenario === "FACING_5BET_JAM") {
    whyBullets.push({
      title: isFacingAllIn ? "Facing an all-in shove" : "Narrow, polarized re-raising ranges",
      body: isFacingAllIn
        ? `Facing an all-in removes any fold equity on your side — your decision comes down purely to hand equity against Villain's shoving range and the pot odds offered.`
        : `Once the pot is 3-bet or 4-bet, opponent ranges are heavily weighted toward premium pairs and big broadways — hands with poor equity or domination issues bleed chips quickly.`,
    });
  }

  // 4. Hand-specific playability & domination bullet
  if (optimal === "FOLD") {
    if (hand.isOffsuit && (hand.isAce || hand.isKing || hand.r1 === "Q" || hand.r1 === "J")) {
      whyBullets.push({
        title: "Dominated kicker",
        body: `Playing ${hand.canonical} here frequently runs into ${getDominatorsDescription(hand)} that dominate your kicker — when you flop top pair, you often lose a big pot to a better kicker.`,
      });
      whyBullets.push({
        title: "Weak postflop playability",
        body: `Offsuit ${hand.isAce ? "aces" : "broadways"} with medium or low kickers can't make flushes, rarely make straights, and create awkward top-pair spots${
          isIPPre ? " against strong ranges." : " out of position."
        }`,
      });
    } else if (hand.isPair) {
      whyBullets.push({
        title: "Reverse implied odds & set-mining",
        body: `Small pocket pairs (${hand.canonical}) struggle when they miss a set and face aggression across multiple streets${
          isIPPre ? "." : ", especially out of position or facing large raises."
        }`,
      });
    } else {
      whyBullets.push({
        title: "Low raw equity & poor realization",
        body: `${hand.canonical} makes weak pairs too often and doesn't have enough high-card strength or ${hand.isSuited ? "nut-potential" : "suited/straight connectivity"} to justify putting chips in here.`,
      });
    }
  } else if (optimal === "RAISE" || optimal === "ALL_IN") {
    if (hand.isPair && hand.v1 >= rankValue("T")) {
      whyBullets.push({
        title: "Premium value hand",
        body: `${hand.canonical} is far ahead of opponent continuing ranges — ${
          isFacingAllIn
            ? "getting your chips in captures maximum value against worse pairs and broadways."
            : "raising builds the pot for value and charges weaker hands to see a flop."
        }`,
      });
    } else if (hand.isSuited && hand.isAce) {
      whyBullets.push({
        title: "Nut-flush potential & Ace blocker",
        body: `${hand.canonical} holds an Ace (blocking opponent AA/AK combos) and can flop nut-flush draws that play profitably across multiple streets.`,
      });
    } else if (hand.isSuited) {
      whyBullets.push({
        title: "Strong suited playability",
        body: `Being suited adds flush-draw equity and board coverage, allowing ${hand.canonical} to realize equity smoothly postflop.`,
      });
    } else if (hand.isBroadway) {
      whyBullets.push({
        title: "High-card strength & blockers",
        body: `${hand.canonical} makes strong top pairs and blocks opponents' premium broadway and pocket-pair holdings.`,
      });
    } else if (effStackBB <= 18 && (scenario === "RFI" || scenario === "FACING_LIMP") && !isFacingAllIn) {
      whyBullets.push({
        title: "Short-stack fold equity",
        body: `At ${effStackBB}bb effective, stealing the ${is6Max ? "blinds" : "Big Blind"} adds a large percentage to your stack — pushing or raising profitably exploits fold equity.`,
      });
    }
  } else if (optimal === "CALL") {
    whyBullets.push({
      title: "Strong equity realization as a call",
      body: isFacingAllIn
        ? `${hand.canonical} has enough raw equity against Villain's shoving range to call profitably at these pot odds.`
        : `${hand.canonical} plays well seeing a flop at this price — it keeps weaker hands in Villain's range without bloating the pot into a 3-bet/4-bet spot where you'd be dominated.`,
    });
  }

  // 5. Why Hero's specific deviation hurts (if not optimal)
  if (!isGoodTier) {
    if (heroAction.action === "LIMP" && is6Max) {
      const isSbVsBb = heroPos === "SB" || behind.length <= 1;
      whyBullets.push({
        title: isSbVsBb ? "Why limping from SB leaks in 6-max cash" : "Why limping hurts in 6-max",
        body: isSbVsBb
          ? `Completing from the Small Blind lets the Big Blind check back in position or iso-raise you out of the pot. In raked 6-max cash, hands too weak to raise to ${openDollar} usually fold.`
          : `Open-limping lets players behind isolate you with a raise or see a cheap multiway flop. Hands that aren't strong enough to raise to ${openDollar} should simply fold.`,
      });
    } else if (
      (heroAction.action === "RAISE" || heroAction.action === "BET") &&
      optimal === "FOLD"
    ) {
      whyBullets.push({
        title: "Why raising loses chips here",
        body: `Raising to ${heroBetAmtText} with ${hand.canonical} mostly gets called or re-raised by hands that crush you, while worse hands fold.`,
      });
    } else if (heroAction.action === "ALL_IN" && optimal !== "ALL_IN") {
      whyBullets.push({
        title: "Over-shoving risks too much",
        body: `Shoving all-in at ${effStackBB}bb only gets called by the very top of opponents' ranges, turning a manageable spot into a negative-EV jam.`,
      });
    }
  }

  // 6. Live Solver-Backed Quick Adjustments (suited twin + later position + table exploit)
  if (hand.isOffsuit && !hand.isPair) {
    const suitedTwin = `${hand.r1}${hand.r2}s` as CanonicalHand;
    const currentMat = safeLookupMatrix({
      mode: view.mode,
      heroPos,
      scenario,
      effectiveStackBB: effStackBB,
    });
    const twinFreqs = currentMat?.[suitedTwin];
    if (twinFreqs) {
      const twinContinue =
        (twinFreqs.raise ?? 0) +
        (twinFreqs.allIn ?? 0) +
        (twinFreqs.call ?? 0) +
        (twinFreqs.limp ?? 0);
      if (optimal === "FOLD" && twinContinue >= 0.4) {
        quickAdjustments.push({
          title: `Suited vs. offsuit (${suitedTwin} vs. ${hand.canonical})`,
          body: `${suitedTwin} is playable here (${Math.round(twinContinue * 100)}% continue) thanks to its flush equity, whereas ${hand.canonical} is a fold.`,
        });
      }
    }
  }

  if (is6Max && scenario === "RFI" && optimal === "FOLD" && (heroPos === "UTG" || heroPos === "HJ")) {
    const coMat = safeLookupMatrix({ mode: "6max", heroPos: "CO", scenario: "RFI", effectiveStackBB: effStackBB });
    const btnMat = safeLookupMatrix({ mode: "6max", heroPos: "BTN", scenario: "RFI", effectiveStackBB: effStackBB });
    const coRaise = (coMat?.[hand.canonical]?.raise ?? 0) + (coMat?.[hand.canonical]?.allIn ?? 0);
    const btnRaise = (btnMat?.[hand.canonical]?.raise ?? 0) + (btnMat?.[hand.canonical]?.allIn ?? 0);
    if (coRaise >= 0.5 && btnRaise >= 0.5) {
      quickAdjustments.push({
        title: "In later position",
        body: `If folded to you in the CO or BTN, ${hand.canonical} turns into a clear open-raise (${Math.round(btnRaise * 100)}% on the Button).`,
      });
    } else if (btnRaise >= 0.5) {
      quickAdjustments.push({
        title: "In later position",
        body: `If folded to you on the Button, ${hand.canonical} becomes a profitable open-raise (${Math.round(btnRaise * 100)}%).`,
      });
    }
  }

  if (is6Max && scenario === "RFI" && optimal === "FOLD") {
    const isSbVsBb = heroPos === "SB" || behind.length <= 1;
    quickAdjustments.push({
      title: isSbVsBb ? "Against a passive Big Blind" : "Against passive tables",
      body: isSbVsBb
        ? `If the Big Blind rarely iso-raises your limps or over-folds to steals, you can occasionally complete or widen opens — though strict raked 6-max GTO from SB still folds ${hand.canonical}.`
        : `If players behind rarely 3-bet and play very passively, you can occasionally widen your opens slightly — though strict GTO from ${heroPos} still folds ${hand.canonical} and waits for a better spot.`,
    });
  }

  return { headline, whyHeading, whyBullets, quickAdjustments };
}

function describeBoardTexturePlain(texture?: string): string {
  if (!texture) return "this board";
  const t = texture.toLowerCase();
  if (t.includes("monotone")) {
    return `a monotone (${texture}) board where flushes are already possible, so betting ranges tighten up and slow down`;
  }
  if (t.includes("paired")) {
    return `a paired (${texture}) board where fewer strong hands exist, favoring small, frequent continuation bets from the range-advantage player`;
  }
  if (t.includes("wet") || t.includes("dynamic") || t.includes("connected")) {
    return `a wet, draw-heavy (${texture}) board where equities shift dramatically on future cards — strong hands bet larger for protection while medium hands check more often`;
  }
  return `a dry, static (${texture}) board with few draws, where the player with the range advantage can bet frequently with smaller sizings`;
}

function buildPostflopCoaching(
  view: PublicGameView,
  heroAction: PlayerActionInput,
  gtoResult: GTODecisionResult,
  grade: HeroActionGrade,
  hand: ParsedHand | null,
  blockerScore: number | null
): PlainEnglishCoaching {
  const bb = Math.max(view.bigBlind, 1);
  const optimal = grade.optimalAction;
  const optFreqPct = Math.round((gtoResult.freqs[optimal] ?? 0) * 100);
  const isRiver = gtoResult.street === "RIVER";
  const street = gtoResult.street.charAt(0) + gtoResult.street.slice(1).toLowerCase();
  const baseHandLabel = hand ? hand.canonical : "Your hand";

  // Evaluate Hero's exact made hand on the board (e.g. "Straight, Queen-High")
  const evaluated =
    view.board.length >= 3 && view.viewerHoleCards && view.viewerHoleCards.length === 2
      ? evaluate7Cards(view.viewerHoleCards, view.board)
      : null;
  const madeHandDesc = evaluated?.rankName ?? null;
  const madeCategory = evaluated?.rankType ?? 0;
  const isStrongMadeHand = madeCategory >= 2; // Two Pair, Trips/Set, Straight, Flush, Full House+
  const isMonsterHand = madeCategory >= 4; // Straight, Flush, Full House, Quads, Straight Flush

  const handLabel = madeHandDesc
    ? `${baseHandLabel} (${madeHandDesc})`
    : baseHandLabel;

  const hero = view.players.find((p) => p.id === view.viewerPlayerId);
  const heroPos = hero?.position ?? view.viewerPosition ?? "Hero";
  const handEqPct =
    gtoResult.handEquity !== undefined ? Math.round(gtoResult.handEquity * 100) : null;
  const potOddsPct =
    gtoResult.potOdds !== undefined && gtoResult.potOdds > 0
      ? Math.round(gtoResult.potOdds * 100)
      : null;

  const optText = formatActionPlain(optimal, gtoResult.recommendedSizingBB, bb);
  const heroAmountStr =
    heroAction.amount && (heroAction.action === "BET" || heroAction.action === "RAISE")
      ? heroAction.action === "BET"
        ? ` $${heroAction.amount} (${(heroAction.amount / bb).toFixed(1)}bb)`
        : ` to $${heroAction.amount} (${(heroAction.amount / bb).toFixed(1)}bb)`
      : "";
  const heroText = `${formatActionPlain(heroAction.action)}${heroAmountStr}`;
  const heroMatchedOptimal = heroAction.action === optimal;
  const heroFreqPct = Math.round(grade.actionFrequency * 100);
  const isGoodTier = grade.tier === "OPTIMAL" || grade.tier === "INACCURACY";
  const postflopSizing =
    heroMatchedOptimal && (optimal === "BET" || optimal === "RAISE")
      ? analyzeHeroSizing(heroAction, gtoResult, bb, view.pot)
      : { status: "NONE" as SizingStatus, ratio: 1, heroDollars: 0, gtoDollars: 0, heroPctPot: 0, gtoPctPot: 0 };

  const stackCtx = formatStackContext(view, bb);
  let headline: string;
  if (heroMatchedOptimal && !isGoodTier && postflopSizing.status === "OVERSIZED") {
    headline = `Right action, too big — on the ${street.toLowerCase()}, ${handLabel} wants to ${optimal.toLowerCase()} (${optFreqPct}% GTO), but ${heroText} (${postflopSizing.heroPctPot}% pot) is ${postflopSizing.ratio.toFixed(1)}× larger than the GTO size of ${optText} (${postflopSizing.gtoPctPot}% pot).`;
  } else if (heroMatchedOptimal && !isGoodTier && postflopSizing.status === "UNDERSIZED") {
    headline = `Right action, too small — on the ${street.toLowerCase()}, ${handLabel} wants to ${optimal.toLowerCase()} (${optFreqPct}% GTO), but ${heroText} (${postflopSizing.heroPctPot}% pot) is much smaller than the GTO size of ${optText} (${postflopSizing.gtoPctPot}% pot).`;
  } else if (heroMatchedOptimal && isGoodTier) {
    const slightNote =
      postflopSizing.status === "SLIGHTLY_BIG" || postflopSizing.status === "OVERSIZED"
        ? ` — your ${heroText} is slightly larger than GTO ${optText}, still within tolerance`
        : postflopSizing.status === "SLIGHTLY_SMALL" || postflopSizing.status === "UNDERSIZED"
        ? ` — your ${heroText} is slightly smaller than GTO ${optText}, still within tolerance`
        : "";
    headline = `Nice ${street.toLowerCase()} play — with ${handLabel}, GTO favors ${optText} (${optFreqPct}%)${slightNote}.`;
  } else if (
    optimal === "ALL_IN" &&
    (heroAction.action === "RAISE" || heroAction.action === "BET") &&
    !isGoodTier
  ) {
    const allInDollars =
      view.legalActions?.allInTo ??
      ((hero?.currentBet ?? 0) + (hero?.stack ?? 0));
    headline = `With ${handLabel} on the ${street.toLowerCase()} from ${heroPos}, go all-in ($${allInDollars}) rather than ${heroText} — a partial raise leaves awkward chips behind instead of getting full value.`;
  } else if (!heroMatchedOptimal && isGoodTier && grade.actionFrequency >= 0.1) {
    headline = `Valid mixed ${street.toLowerCase()} line — ${handLabel} uses ${heroText} ${heroFreqPct}% of the time here (primary GTO play is ${optText} at ${optFreqPct}%).`;
  } else if (isGoodTier) {
    headline = `Close in EV, but off-strategy — you chose ${heroText} (${heroFreqPct}% GTO, -${grade.evLossBB.toFixed(2)}bb), while ${handLabel} favors ${optText} (${optFreqPct}% GTO).`;
  } else {
    headline = `On the ${street.toLowerCase()}, ${handLabel} plays best as ${optText} (${optFreqPct}% GTO) rather than ${heroText}.`;
  }

  const whyHeading =
    optimal === "ALL_IN"
      ? `Why Going All-In Fits This ${street}`
      : optimal === "CHECK"
      ? `Why Checking Fits This ${street}`
      : optimal === "FOLD"
      ? `Why Folding Fits This ${street}`
      : optimal === "CALL"
      ? `Why Calling Fits This ${street}`
      : optimal === "BET"
      ? `Why Betting Fits This ${street}`
      : optimal === "RAISE"
      ? `Why Raising Fits This ${street}`
      : `Why This Play Fits This ${street}`;
  const whyBullets: CoachingBullet[] = [];
  const quickAdjustments: CoachingBullet[] = [];

  // 0. Dedicated Sizing Bullet whenever Hero picked the right aggressive action at a penalized off-tree size
  if (!isGoodTier && postflopSizing.status === "OVERSIZED") {
    whyBullets.push({
      title: `Why ${heroText} is too large here`,
      body: `Betting ${postflopSizing.heroPctPot}% pot (${postflopSizing.ratio.toFixed(1)}× the GTO ${postflopSizing.gtoPctPot}% pot target) folds out weaker hands you beat while making Villain continue mostly with stronger hands or big draws.${stackCtx ? `${stackCtx} sizing` : " Sizing"} around ${optText} keeps worse hands calling and matches the ${gtoResult.spr.toFixed(1)} SPR cleanly.`,
    });
  } else if (!isGoodTier && postflopSizing.status === "UNDERSIZED") {
    whyBullets.push({
      title: `Why ${heroText} is too small here`,
      body: `Sizing down to ${postflopSizing.heroPctPot}% pot (vs GTO ${postflopSizing.gtoPctPot}% pot) gives Villain cheap pot odds to draw out or float profitably, leaving value and protection on the table.${stackCtx ? `${stackCtx} betting` : " Betting"} around ${optText} builds the pot properly for this ${gtoResult.spr.toFixed(1)} SPR.`,
    });
  }

  // 1. Explicit Made-Hand & Value/All-In Reasoning (especially for Straight/Flush/Two Pair+)
  if (madeHandDesc && isStrongMadeHand) {
    const madePhrase = withIndefiniteArticle(madeHandDesc);
    if (optimal === "ALL_IN") {
      whyBullets.push({
        title: `Strong made hand — ${madeHandDesc}`,
        body: `You hold ${madePhrase}${
          heroPos ? ` from ${heroPos}` : ""
        } at a low SPR (${gtoResult.spr.toFixed(1)}). ${
          isRiver
            ? "With no cards left to come, shoving all-in extracts maximum value from Villain's worse hands (two pair, sets, strong top pairs, and lower straights) instead of making a partial raise that commits your stack awkwardly."
            : "With stacks shallow relative to the pot, moving all-in maximizes value and denies equity cleanly."
        }`,
      });
    } else if (optimal === "BET" || optimal === "RAISE") {
      whyBullets.push({
        title: `Strong made hand — ${madeHandDesc}`,
        body: `You hold ${madePhrase}${
          heroPos ? ` from ${heroPos}` : ""
        }. ${
          isRiver
            ? "On the river, strong made hands bet or raise for thin-to-thick value against Villain's bluff-catchers and weaker two-pair/top-pair holdings."
            : "Betting/raising builds the pot for value while charging Villain's draws and weaker pairs."
        }`,
      });
    } else if (optimal === "CALL") {
      whyBullets.push({
        title: `Made hand — ${madeHandDesc}`,
        body: `You hold ${madePhrase}, which is strong enough to continue as a profitable call while keeping Villain's bluffs in their range.`,
      });
    }
  } else if (madeHandDesc && isRiver) {
    whyBullets.push({
      title: `Your river hand — ${madeHandDesc}`,
      body: `With ${madeHandDesc} and no cards left to come, your river decision comes down to whether you beat enough of Villain's value/bluff range to bet for value, bluff-catch, or fold.`,
    });
  }

  // 2. Hand equity vs pot odds
  if (handEqPct !== null) {
    if (potOddsPct !== null && view.toCall > 0) {
      const ahead = handEqPct >= potOddsPct;
      whyBullets.push({
        title: "Your hand equity vs. pot odds",
        body: `Your hand has roughly ${handEqPct}% equity against Villain's likely range, and calling requires ${potOddsPct}% to break even. ${
          ahead
            ? optimal === "FOLD"
              ? "Raw equity is right around the break-even mark, but out-of-position equity realization and reverse implied odds make calling lose money in practice — folding is the cleaner play."
              : isMonsterHand && optimal === "ALL_IN"
              ? "You are well ahead of Villain's range — not only is calling profitable, jamming for value captures even more EV."
              : "You have enough equity to continue profitably."
            : optimal !== "FOLD"
            ? isRiver
              ? "Even though raw equity is tight against the pot odds, range defense (MDF) and blocker effects keep calling/raising profitable here."
              : "Raw equity is slightly below direct pot odds, but implied odds, position, or range defense (MDF) make continuing profitable."
            : isRiver
            ? "With no cards left to come, calling loses money in the long run — folding is the disciplined play."
            : "You are getting worse odds than your hand's equity, which makes calling unprofitable unless you have strong implied odds."
        }`,
      });
    } else {
      whyBullets.push({
        title: "Hand strength vs. Villain's range",
        body:
          handEqPct >= 65
            ? optimal === "CHECK"
              ? `With ~${handEqPct}% equity against Villain's range, you're well ahead — checking here traps bluffs, protects your checking range, or controls pot size on a tricky board.`
              : `With ~${handEqPct}% equity against Villain's range, you have a strong value hand that wants to build the pot.`
            : handEqPct >= 40
            ? `With ~${handEqPct}% equity, you hold a medium-strength hand${
                isRiver ? " (bluff-catcher)" : " or solid draw"
              } — mixing checks and selective bets keeps your range protected.`
            : optimal === "FOLD"
            ? `With ~${handEqPct}% equity, your hand is far behind Villain's betting range — folding saves chips.`
            : `With ~${handEqPct}% equity, your hand is behind most of Villain's continuing range, so you either check/fold or use it selectively as a bluff with good blockers.`,
      });
    }
  }

  // 3. Board texture & range advantage (Flop & Turn ONLY — on the River there are no future cards or protection bets!)
  if (!isRiver) {
    const eqAdv = gtoResult.equityAdvantage ?? "Equal";
    const nutAdv = gtoResult.nutAdvantage ?? "Equal";
    whyBullets.push({
      title: "Board texture & range advantage",
      body: `This is ${describeBoardTexturePlain(gtoResult.boardTexture)}. ${
        eqAdv === "Hero"
          ? "Your overall range hits this board harder than Villain's, letting you apply pressure."
          : eqAdv === "Villain"
          ? "Villain's range connects better with this board overall, so you should play more defensively and check more often."
          : "Both ranges connect similarly with this board, so hand strength and position drive the decision."
      }${nutAdv === "Hero" ? " You also hold the nut advantage (more top-end monsters), supporting larger bet sizes." : ""}`,
    });
  }

  // 4. Card blockers (framed for value vs bluff so we never tell a Straight to "bluff" or Fold to "bluff")
  if (blockerScore !== null && Math.abs(blockerScore) >= 0.03) {
    const isValuePlay = isStrongMadeHand || (handEqPct !== null && handEqPct >= 55);
    if (isValuePlay) {
      if (blockerScore > 0) {
        whyBullets.push({
          title: "Helpful card blockers",
          body: `Your cards remove some of Villain's strongest nutted holdings (+${(blockerScore * 100).toFixed(1)}% blocker score), making it less likely you're running into a stronger monster when going for maximum value.`,
        });
      }
    } else if (optimal === "FOLD") {
      whyBullets.push({
        title: "Card blockers",
        body:
          blockerScore > 0
            ? `Even with a slight blocker effect (+${(blockerScore * 100).toFixed(1)}%), your hand lacks enough equity to profitably call down here.`
            : `Your cards unblock Villain's strongest value hands (${(blockerScore * 100).toFixed(1)}% blocker score), making calling down even less attractive.`,
      });
    } else {
      whyBullets.push({
        title: "Card blockers",
        body:
          blockerScore > 0
            ? `Your cards remove some of Villain's strongest calling hands (+${(blockerScore * 100).toFixed(1)}% blocker score), making bluffs or thin pressure more effective.`
            : `Your cards unblock Villain's strongest value hands (${(blockerScore * 100).toFixed(1)}% blocker score), so bluffing here gets called too often.`,
      });
    }
  }

  // 5. SPR Quick Adjustment (tailored to made hand on river)
  if (gtoResult.spr <= 3.5) {
    quickAdjustments.push({
      title: `Low SPR (${gtoResult.spr.toFixed(1)})`,
      body: isMonsterHand && madeHandDesc
        ? `With only ~${gtoResult.spr.toFixed(1)}× pot left behind and ${withIndefiniteArticle(madeHandDesc)}, committing all-in is clean and maximizes value.`
        : `With very little stack left compared to the pot, strong top pairs and overpairs are generally pot-committed and play for stacks.`,
    });
  } else if (gtoResult.spr >= 10 && !isRiver) {
    quickAdjustments.push({
      title: `Deep SPR (${gtoResult.spr.toFixed(1)})`,
      body: `Stacks are still very deep relative to the pot — avoid stacking off lightly with one-pair hands against heavy turn or river raises.`,
    });
  }

  return { headline, whyHeading, whyBullets, quickAdjustments };
}

/**
 * Generates a structured, plain-English poker coaching explanation grounded
 * directly in the live GTO strategy vector, preflop matrices, and postflop math.
 */
export function buildPlainEnglishCoaching(
  view: PublicGameView,
  heroAction: PlayerActionInput,
  gtoResult: GTODecisionResult,
  grade: HeroActionGrade,
  blockerScore: number | null = null
): PlainEnglishCoaching {
  const bb = Math.max(view.bigBlind, 1);
  const hero = view.players.find((p) => p.id === view.viewerPlayerId);
  const heroPos: Position =
    hero?.position ?? view.viewerPosition ?? (view.mode === "1v1" ? "BTN_SB" : "BTN");
  const effStackBB = Math.max(1, Math.round(view.effectiveStack / bb));

  const parsedHand =
    view.viewerHoleCards && view.viewerHoleCards.length === 2
      ? parseCanonical(toCanonicalHand([view.viewerHoleCards[0], view.viewerHoleCards[1]]))
      : null;

  if (gtoResult.street === "PREFLOP" && parsedHand) {
    return buildPreflopCoaching(
      view,
      heroAction,
      gtoResult,
      grade,
      parsedHand,
      heroPos,
      effStackBB
    );
  }

  return buildPostflopCoaching(
    view,
    heroAction,
    gtoResult,
    grade,
    parsedHand,
    blockerScore
  );
}
