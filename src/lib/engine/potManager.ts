import { PotContribution, ShowdownPayout, SidePot, UncalledReturn } from "./types";

/**
 * Extracts any uncalled excess bet from the highest contributor when only one
 * player has contributed above the second-highest contribution level.
 */
export function extractUncalledExcess(contributions: PotContribution[]): {
  adjustedContributions: PotContribution[];
  uncalledReturns: UncalledReturn[];
} {
  const sanitized = contributions.map(c => ({
    playerId: c.playerId,
    amount: Math.max(0, Math.round(c.amount)),
    folded: c.folded,
  }));

  const positive = sanitized.filter(c => c.amount > 0);
  if (positive.length === 0) {
    return { adjustedContributions: sanitized, uncalledReturns: [] };
  }

  let maxAmount = 0;
  let secondMaxAmount = 0;
  let maxCount = 0;

  for (const c of positive) {
    if (c.amount > maxAmount) {
      secondMaxAmount = maxAmount;
      maxAmount = c.amount;
      maxCount = 1;
    } else if (c.amount === maxAmount) {
      maxCount++;
    } else if (c.amount > secondMaxAmount) {
      secondMaxAmount = c.amount;
    }
  }

  if (maxCount === 1 && maxAmount > secondMaxAmount) {
    const excess = maxAmount - secondMaxAmount;
    const uncalledReturns: UncalledReturn[] = [];
    const adjustedContributions = sanitized.map(c => {
      if (c.amount === maxAmount && !c.folded) {
        uncalledReturns.push({ playerId: c.playerId, amount: excess });
        return { ...c, amount: secondMaxAmount };
      }
      return c;
    });
    return { adjustedContributions, uncalledReturns };
  }

  return { adjustedContributions: sanitized, uncalledReturns: [] };
}

function sameEligibleSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const setB = new Set(b);
  for (const id of a) {
    if (!setB.has(id)) return false;
  }
  return true;
}

/**
 * Calculates exact main and side pots from player contributions.
 * - Handles arbitrary 2–6+ player all-ins and folded dead money.
 * - Merges consecutive tiers that have identical eligible non-folded player sets
 *   (unless a single-contributor uncalled excess tier is encountered).
 * - Strictly conserves 100% of contributed chips: sum(pots.amount) === sum(contributions.amount).
 */
export function calculateSidePots(contributions: PotContribution[]): SidePot[] {
  const sanitized = contributions
    .map(c => ({
      playerId: c.playerId,
      amount: Math.max(0, Math.round(c.amount)),
      folded: c.folded,
    }))
    .filter(c => c.amount > 0);

  if (sanitized.length === 0) {
    return [];
  }

  const levels = Array.from(new Set(sanitized.map(c => c.amount))).sort((a, b) => a - b);
  const pots: SidePot[] = [];
  let prevLevel = 0;

  for (const level of levels) {
    const slice = level - prevLevel;
    prevLevel = level;
    if (slice <= 0) continue;

    const contributors = sanitized.filter(c => c.amount >= level);
    const tierAmount = slice * contributors.length;
    const eligiblePlayerIds = contributors.filter(c => !c.folded).map(c => c.playerId);
    const isUncalled = contributors.length === 1 && eligiblePlayerIds.length === 1;

    if (eligiblePlayerIds.length === 0) {
      // Edge case: only folded players contributed at this tier; attach dead money to last contested pot
      if (pots.length > 0) {
        pots[pots.length - 1].amount += tierAmount;
      }
      continue;
    }

    const prevPot = pots.length > 0 ? pots[pots.length - 1] : null;
    if (
      prevPot &&
      !prevPot.isUncalled &&
      !isUncalled &&
      sameEligibleSet(prevPot.eligiblePlayerIds, eligiblePlayerIds)
    ) {
      prevPot.amount += tierAmount;
    } else {
      const pot: SidePot = {
        amount: tierAmount,
        eligiblePlayerIds,
      };
      if (isUncalled) {
        pot.isUncalled = true;
      }
      pots.push(pot);
    }
  }

  return pots;
}

/**
 * Distributes main and side pots among eligible winners using deterministic
 * odd-chip allocation (closest seat left of the button receives odd chips first).
 */
export function distributeSidePots(
  sidePots: SidePot[],
  handScores: Map<string, number>,
  seatOrderFromLeftOfButton: string[],
  handNames?: Map<string, string>
): ShowdownPayout[] {
  const seatRank = new Map<string, number>();
  seatOrderFromLeftOfButton.forEach((id, idx) => seatRank.set(id, idx));

  const payouts: ShowdownPayout[] = [];

  sidePots.forEach((pot, potIndex) => {
    if (pot.amount <= 0 || pot.eligiblePlayerIds.length === 0) return;

    if (pot.eligiblePlayerIds.length === 1) {
      const onlyWinner = pot.eligiblePlayerIds[0];
      payouts.push({
        playerId: onlyWinner,
        amount: pot.amount,
        potIndex,
        handName: handNames?.get(onlyWinner),
        handScore: handScores.get(onlyWinner),
      });
      return;
    }

    let bestScore = -1;
    for (const pid of pot.eligiblePlayerIds) {
      const score = handScores.get(pid) ?? -1;
      if (score > bestScore) {
        bestScore = score;
      }
    }

    const winners = pot.eligiblePlayerIds
      .filter(pid => (handScores.get(pid) ?? -1) === bestScore)
      .sort((a, b) => (seatRank.get(a) ?? 999) - (seatRank.get(b) ?? 999));

    const baseShare = Math.floor(pot.amount / winners.length);
    const oddChips = pot.amount - baseShare * winners.length;

    winners.forEach((winnerId, idx) => {
      const award = baseShare + (idx < oddChips ? 1 : 0);
      if (award > 0) {
        payouts.push({
          playerId: winnerId,
          amount: award,
          potIndex,
          handName: handNames?.get(winnerId),
          handScore: bestScore,
        });
      }
    });
  });

  return payouts;
}
