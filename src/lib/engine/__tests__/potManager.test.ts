import { describe, expect, it } from "vitest";
import {
  calculateSidePots,
  distributeSidePots,
  extractUncalledExcess,
} from "../potManager";

describe("potManager", () => {
  it("calculates simple 2-way equal pot", () => {
    const pots = calculateSidePots([
      { playerId: "A", amount: 50, folded: false },
      { playerId: "B", amount: 50, folded: false },
    ]);
    expect(pots).toEqual([
      { amount: 100, eligiblePlayerIds: ["A", "B"] },
    ]);
  });

  it("extracts uncalled excess when one player contributes more than everyone else", () => {
    const { adjustedContributions, uncalledReturns } = extractUncalledExcess([
      { playerId: "A", amount: 100, folded: false },
      { playerId: "B", amount: 40, folded: false },
    ]);
    expect(uncalledReturns).toEqual([{ playerId: "A", amount: 60 }]);
    expect(adjustedContributions).toEqual([
      { playerId: "A", amount: 40, folded: false },
      { playerId: "B", amount: 40, folded: false },
    ]);

    const pots = calculateSidePots(adjustedContributions);
    expect(pots).toEqual([{ amount: 80, eligiblePlayerIds: ["A", "B"] }]);
  });

  it("calculates 3-way and 4-way unequal all-ins with folded dead money", () => {
    // A: 20 (all-in), B: 50 (all-in), C: 100 (all-in), D: 100 (all-in), E: 10 (folded)
    const contributions = [
      { playerId: "A", amount: 20, folded: false },
      { playerId: "B", amount: 50, folded: false },
      { playerId: "C", amount: 100, folded: false },
      { playerId: "D", amount: 100, folded: false },
      { playerId: "E", amount: 10, folded: true },
    ];
    const pots = calculateSidePots(contributions);
    // Main pot: E(10) + A(20) + B(20) + C(20) + D(20) = 90, eligible: A, B, C, D
    // Side pot 1: (50-20) * 3 = 90, eligible: B, C, D
    // Side pot 2: (100-50) * 2 = 100, eligible: C, D
    expect(pots).toEqual([
      { amount: 90, eligiblePlayerIds: ["A", "B", "C", "D"] },
      { amount: 90, eligiblePlayerIds: ["B", "C", "D"] },
      { amount: 100, eligiblePlayerIds: ["C", "D"] },
    ]);

    const totalIn = contributions.reduce((s, c) => s + c.amount, 0);
    const totalOut = pots.reduce((s, p) => s + p.amount, 0);
    expect(totalOut).toBe(totalIn);
  });

  it("awards main pot to best eligible short stack and side pot to best deeper stack", () => {
    const pots = calculateSidePots([
      { playerId: "short", amount: 30, folded: false },
      { playerId: "mid", amount: 80, folded: false },
      { playerId: "deep", amount: 80, folded: false },
    ]);
    // Main: 90 [short, mid, deep], Side: 100 [mid, deep]
    const scores = new Map<string, number>([
      ["short", 900], // strongest hand
      ["mid", 500],
      ["deep", 700],  // second strongest
    ]);
    const payouts = distributeSidePots(pots, scores, ["short", "mid", "deep"]);
    expect(payouts).toEqual([
      { playerId: "short", amount: 90, potIndex: 0, handName: undefined, handScore: 900 },
      { playerId: "deep", amount: 100, potIndex: 1, handName: undefined, handScore: 700 },
    ]);
  });

  it("distributes odd chips deterministically to the winner closest left of the button", () => {
    const pots = [{ amount: 101, eligiblePlayerIds: ["BTN", "SB", "BB"] }];
    const scores = new Map<string, number>([
      ["BTN", 500],
      ["SB", 500],
      ["BB", 100],
    ]);
    // Order left of button: SB, BB, BTN -> SB gets the odd chip (51), BTN gets 50
    const payouts = distributeSidePots(pots, scores, ["SB", "BB", "BTN"]);
    expect(payouts).toEqual([
      { playerId: "SB", amount: 51, potIndex: 0, handName: undefined, handScore: 500 },
      { playerId: "BTN", amount: 50, potIndex: 0, handName: undefined, handScore: 500 },
    ]);

    // 3-way split of 100: 34, 33, 33 -> SB gets 34, BB gets 33, BTN gets 33
    const threeWayScores = new Map<string, number>([
      ["BTN", 500],
      ["SB", 500],
      ["BB", 500],
    ]);
    const threeWayPayouts = distributeSidePots(
      [{ amount: 100, eligiblePlayerIds: ["BTN", "SB", "BB"] }],
      threeWayScores,
      ["SB", "BB", "BTN"]
    );
    expect(threeWayPayouts.map(p => [p.playerId, p.amount])).toEqual([
      ["SB", 34],
      ["BB", 33],
      ["BTN", 33],
    ]);
  });
});
