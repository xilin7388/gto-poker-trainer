import { describe, expect, it } from "vitest";
import type { Card, Position6Max, PreflopFrequencies } from "../../../../types";
import {
  ALL_169_HANDS,
  TOTAL_HOLDEM_COMBOS,
  InvalidHandError,
  GTOConfigError,
  toCanonicalHand,
  getHandComboWeight,
  getCanonicalHandGridCoords,
  computeRangeFrequency,
  validatePreflopDataset,
  lookupPreflopStrategy,
  getPreflopRangeMatrix,
  applyAllInClamping,
  computeMdfScale,
  parseRangeWeights,
  SIX_MAX_100BB_SPOTS,
  HEADS_UP_100BB_SPOTS,
} from "../index";

function makeCard(rank: Card["rank"], suit: Card["suit"]): Card {
  const rankMap: Record<Card["rank"], number> = {
    "2": 2,
    "3": 3,
    "4": 4,
    "5": 5,
    "6": 6,
    "7": 7,
    "8": 8,
    "9": 9,
    T: 10,
    J: 11,
    Q: 12,
    K: 13,
    A: 14,
  };
  return { rank, suit, value: rankMap[rank] };
}

function sumFreqs(f: PreflopFrequencies): number {
  return (
    (f.fold ?? 0) +
    (f.limp ?? 0) +
    (f.call ?? 0) +
    (f.check ?? 0) +
    (f.raise ?? 0) +
    (f.allIn ?? 0)
  );
}

describe("Canonical 169-Hand Representation & Combinatorics", () => {
  it("enumerates all 169 unique canonical hands summing to exactly 1,326 combos", () => {
    expect(ALL_169_HANDS).toHaveLength(169);
    expect(new Set(ALL_169_HANDS).size).toBe(169);

    let totalCombos = 0;
    let pairCount = 0;
    let suitedCount = 0;
    let offsuitCount = 0;

    for (const hand of ALL_169_HANDS) {
      const w = getHandComboWeight(hand);
      totalCombos += w;
      if (w === 6) pairCount++;
      else if (w === 4) suitedCount++;
      else if (w === 12) offsuitCount++;
    }

    expect(pairCount).toBe(13);
    expect(suitedCount).toBe(78);
    expect(offsuitCount).toBe(78);
    expect(totalCombos).toBe(TOTAL_HOLDEM_COMBOS);
    expect(totalCombos).toBe(1326);
  });

  it("maps arbitrary 2-card hands to canonical keys and rejects duplicates/invalid cards", () => {
    expect(toCanonicalHand([makeCard("A", "S"), makeCard("K", "S")])).toBe("AKs");
    expect(toCanonicalHand([makeCard("2", "H"), makeCard("A", "H")])).toBe("A2s");
    expect(toCanonicalHand([makeCard("K", "D"), makeCard("A", "C")])).toBe("AKo");
    expect(toCanonicalHand([makeCard("Q", "H"), makeCard("Q", "S")])).toBe("QQ");
    expect(toCanonicalHand([makeCard("2", "C"), makeCard("7", "D")])).toBe("72o");

    expect(() =>
      toCanonicalHand([makeCard("A", "S"), makeCard("A", "S")])
    ).toThrow(InvalidHandError);

    expect(() =>
      toCanonicalHand([
        { rank: "X" as Card["rank"], suit: "S", value: 15 },
        makeCard("K", "S"),
      ])
    ).toThrow(InvalidHandError);
  });

  it("maps all 169 hands bijectively to 13x13 grid coordinates", () => {
    const seen = new Set<string>();
    for (const hand of ALL_169_HANDS) {
      const { row, col } = getCanonicalHandGridCoords(hand);
      expect(row).toBeGreaterThanOrEqual(0);
      expect(row).toBeLessThan(13);
      expect(col).toBeGreaterThanOrEqual(0);
      expect(col).toBeLessThan(13);
      seen.add(`${row},${col}`);

      if (hand.length === 2) expect(row).toBe(col);
      else if (hand.endsWith("s")) expect(row).toBeLessThan(col);
      else expect(row).toBeGreaterThan(col);
    }
    expect(seen.size).toBe(169);
    expect(getCanonicalHandGridCoords("AA")).toEqual({ row: 0, col: 0 });
    expect(getCanonicalHandGridCoords("AKs")).toEqual({ row: 0, col: 1 });
    expect(getCanonicalHandGridCoords("AKo")).toEqual({ row: 1, col: 0 });
    expect(getCanonicalHandGridCoords("22")).toEqual({ row: 12, col: 12 });
  });
});

describe("Dataset Schema Integrity", () => {
  it("validates every single 6-Max and 1v1 HU preflop matrix with zero errors", () => {
    const result = validatePreflopDataset();
    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
  });
});

describe("Section 4.1 — 6-Max 100bb Solver Benchmarks & Invariants", () => {
  it("matches all 5 RFI frequency targets (0% limp from UTG–BTN)", () => {
    const utg = getPreflopRangeMatrix({ mode: "6max", heroPos: "UTG", scenario: "RFI" });
    const hj = getPreflopRangeMatrix({ mode: "6max", heroPos: "HJ", scenario: "RFI" });
    const co = getPreflopRangeMatrix({ mode: "6max", heroPos: "CO", scenario: "RFI" });
    const btn = getPreflopRangeMatrix({ mode: "6max", heroPos: "BTN", scenario: "RFI" });
    const sb = getPreflopRangeMatrix({ mode: "6max", heroPos: "SB", scenario: "RFI" });

    const rfiUTG = computeRangeFrequency(utg, "raise");
    const rfiHJ = computeRangeFrequency(hj, "raise");
    const rfiCO = computeRangeFrequency(co, "raise");
    const rfiBTN = computeRangeFrequency(btn, "raise");
    const rfiSB = computeRangeFrequency(sb, "raise");

    expect(rfiUTG).toBeGreaterThanOrEqual(0.15);
    expect(rfiUTG).toBeLessThanOrEqual(0.185);

    expect(rfiHJ).toBeGreaterThanOrEqual(0.205);
    expect(rfiHJ).toBeLessThanOrEqual(0.24);

    expect(rfiCO).toBeGreaterThanOrEqual(0.265);
    expect(rfiCO).toBeLessThanOrEqual(0.30);

    expect(rfiBTN).toBeGreaterThanOrEqual(0.40);
    expect(rfiBTN).toBeLessThanOrEqual(0.48);

    expect(rfiSB).toBeGreaterThanOrEqual(0.33);
    expect(rfiSB).toBeLessThanOrEqual(0.46);

    // 0% open-limp from UTG–BTN
    for (const m of [utg, hj, co, btn]) {
      expect(computeRangeFrequency(m, "limp")).toBe(0);
    }

    // Strict positional monotonicity: RFI(UTG) < RFI(HJ) < RFI(CO) < RFI(BTN)
    expect(rfiUTG).toBeLessThan(rfiHJ);
    expect(rfiHJ).toBeLessThan(rfiCO);
    expect(rfiCO).toBeLessThan(rfiBTN);

    // Default sizings: 2.5bb EP-BTN, 3.0bb SB
    expect(
      lookupPreflopStrategy({ mode: "6max", heroPos: "UTG", scenario: "RFI", hand: "AA" }).sizingBB
    ).toBe(2.5);
    expect(
      lookupPreflopStrategy({ mode: "6max", heroPos: "SB", scenario: "RFI", hand: "AA" }).sizingBB
    ).toBe(3.0);
  });

  it("covers all 15 Facing-RFI matchups and hits every Section 4.1 benchmark interval", () => {
    const matchups: Array<[Position6Max, Position6Max]> = [
      ["HJ", "UTG"],
      ["CO", "UTG"],
      ["CO", "HJ"],
      ["BTN", "UTG"],
      ["BTN", "HJ"],
      ["BTN", "CO"],
      ["SB", "UTG"],
      ["SB", "HJ"],
      ["SB", "CO"],
      ["SB", "BTN"],
      ["BB", "UTG"],
      ["BB", "HJ"],
      ["BB", "CO"],
      ["BB", "BTN"],
      ["BB", "SB"],
    ];

    for (const [heroPos, villainPos] of matchups) {
      const m = getPreflopRangeMatrix({
        mode: "6max",
        heroPos,
        villainPos,
        scenario: "FACING_RFI",
      });
      expect(Object.keys(m)).toHaveLength(169);
    }

    // BTN vs CO: 3-bet 9%–13%, Call 4%–8%
    const btnVsCo = getPreflopRangeMatrix({
      mode: "6max",
      heroPos: "BTN",
      villainPos: "CO",
      scenario: "FACING_RFI",
    });
    const btnVsCo3B = computeRangeFrequency(btnVsCo, "raise");
    const btnVsCoCall = computeRangeFrequency(btnVsCo, "call");
    expect(btnVsCo3B).toBeGreaterThanOrEqual(0.09);
    expect(btnVsCo3B).toBeLessThanOrEqual(0.13);
    expect(btnVsCoCall).toBeGreaterThanOrEqual(0.04);
    expect(btnVsCoCall).toBeLessThanOrEqual(0.08);

    // BTN vs UTG: total continue 12%–17%
    const btnVsUtg = getPreflopRangeMatrix({
      mode: "6max",
      heroPos: "BTN",
      villainPos: "UTG",
      scenario: "FACING_RFI",
    });
    const btnVsUtgCont =
      computeRangeFrequency(btnVsUtg, "raise") + computeRangeFrequency(btnVsUtg, "call");
    expect(btnVsUtgCont).toBeGreaterThanOrEqual(0.12);
    expect(btnVsUtgCont).toBeLessThanOrEqual(0.17);

    // BB Defense vs UTG, HJ, CO, BTN, SB
    const bbVsUtg = getPreflopRangeMatrix({
      mode: "6max",
      heroPos: "BB",
      villainPos: "UTG",
      scenario: "FACING_RFI",
    });
    const bbVsHj = getPreflopRangeMatrix({
      mode: "6max",
      heroPos: "BB",
      villainPos: "HJ",
      scenario: "FACING_RFI",
    });
    const bbVsCo = getPreflopRangeMatrix({
      mode: "6max",
      heroPos: "BB",
      villainPos: "CO",
      scenario: "FACING_RFI",
    });
    const bbVsBtn = getPreflopRangeMatrix({
      mode: "6max",
      heroPos: "BB",
      villainPos: "BTN",
      scenario: "FACING_RFI",
    });
    const bbVsSb = getPreflopRangeMatrix({
      mode: "6max",
      heroPos: "BB",
      villainPos: "SB",
      scenario: "FACING_RFI",
    });

    const defUtg3B = computeRangeFrequency(bbVsUtg, "raise");
    const defUtg = defUtg3B + computeRangeFrequency(bbVsUtg, "call");
    expect(defUtg).toBeGreaterThanOrEqual(0.42);
    expect(defUtg).toBeLessThanOrEqual(0.52);
    expect(defUtg3B).toBeGreaterThanOrEqual(0.06);
    expect(defUtg3B).toBeLessThanOrEqual(0.09);

    const defHj =
      computeRangeFrequency(bbVsHj, "raise") + computeRangeFrequency(bbVsHj, "call");
    const defCo =
      computeRangeFrequency(bbVsCo, "raise") + computeRangeFrequency(bbVsCo, "call");

    const defBtn3B = computeRangeFrequency(bbVsBtn, "raise");
    const defBtn = defBtn3B + computeRangeFrequency(bbVsBtn, "call");
    expect(defBtn).toBeGreaterThanOrEqual(0.55);
    expect(defBtn).toBeLessThanOrEqual(0.66);
    expect(defBtn3B).toBeGreaterThanOrEqual(0.10);
    expect(defBtn3B).toBeLessThanOrEqual(0.14);

    const defSb3B = computeRangeFrequency(bbVsSb, "raise");
    const defSb = defSb3B + computeRangeFrequency(bbVsSb, "call");
    expect(defSb).toBeGreaterThanOrEqual(0.44);
    expect(defSb).toBeLessThanOrEqual(0.58);
    expect(defSb3B).toBeGreaterThanOrEqual(0.13);
    expect(defSb3B).toBeLessThanOrEqual(0.18);

    // Strict BB defense monotonicity: UTG < HJ < CO < BTN
    expect(defUtg).toBeLessThan(defHj);
    expect(defHj).toBeLessThan(defCo);
    expect(defCo).toBeLessThan(defBtn);
  });

  it("enforces dominance invariants: AA/KK/QQ/AKs never fold at RFI, Facing RFI, Facing 3-Bet; 72o never raises/calls UTG–CO", () => {
    const premiums = ["AA", "KK", "QQ", "AKs"];

    for (const spot of SIX_MAX_100BB_SPOTS) {
      if (
        spot.scenario === "RFI" ||
        spot.scenario === "FACING_RFI" ||
        spot.scenario === "FACING_3BET"
      ) {
        for (const hand of premiums) {
          expect(spot.matrix[hand].fold, `${spot.spotId} ${hand} fold`).toBe(0);
        }
      }

      if (
        (spot.scenario === "RFI" || spot.scenario === "FACING_RFI") &&
        (spot.heroPos === "UTG" || spot.heroPos === "HJ" || spot.heroPos === "CO")
      ) {
        expect(spot.matrix["72o"].raise, `${spot.spotId} 72o raise`).toBe(0);
        expect(spot.matrix["72o"].call ?? 0, `${spot.spotId} 72o call`).toBe(0);
      }
    }
  });
});

describe("Section 4.2 — 1v1 Heads-Up 100bb Solver Benchmarks & Mode Isolation", () => {
  it("matches HU BTN/SB Open targets (VPIP 80–96%, Raise 55–75%, Limp 15–35%, Fold 4–20%) with balanced limp traps", () => {
    const huOpen = getPreflopRangeMatrix({
      mode: "1v1",
      heroPos: "BTN_SB",
      scenario: "RFI",
    });

    const raisePct = computeRangeFrequency(huOpen, "raise");
    const limpPct = computeRangeFrequency(huOpen, "limp");
    const foldPct = computeRangeFrequency(huOpen, "fold");
    const vpipPct = raisePct + limpPct;

    expect(vpipPct).toBeGreaterThanOrEqual(0.80);
    expect(vpipPct).toBeLessThanOrEqual(0.96);
    expect(raisePct).toBeGreaterThanOrEqual(0.55);
    expect(raisePct).toBeLessThanOrEqual(0.75);
    expect(limpPct).toBeGreaterThanOrEqual(0.15);
    expect(limpPct).toBeLessThanOrEqual(0.35);
    expect(foldPct).toBeGreaterThanOrEqual(0.04);
    expect(foldPct).toBeLessThanOrEqual(0.20);

    // Balanced limp traps present
    expect(huOpen["AA"].limp).toBeGreaterThan(0);
    expect(huOpen["KK"].limp).toBeGreaterThan(0);
    expect(huOpen["AA"].fold).toBe(0);
    expect(huOpen["KK"].fold).toBe(0);
  });

  it("matches HU BB vs SB Raise targets (Defend 62–72%, 3-bet 15–20%, Call 45–55%)", () => {
    const bbVsRaise = getPreflopRangeMatrix({
      mode: "1v1",
      heroPos: "BB",
      villainPos: "BTN_SB",
      scenario: "FACING_RFI",
    });

    const threeBetPct = computeRangeFrequency(bbVsRaise, "raise");
    const callPct = computeRangeFrequency(bbVsRaise, "call");
    const defendPct = threeBetPct + callPct;

    expect(defendPct).toBeGreaterThanOrEqual(0.62);
    expect(defendPct).toBeLessThanOrEqual(0.72);
    expect(threeBetPct).toBeGreaterThanOrEqual(0.15);
    expect(threeBetPct).toBeLessThanOrEqual(0.20);
    expect(callPct).toBeGreaterThanOrEqual(0.45);
    expect(callPct).toBeLessThanOrEqual(0.55);
  });

  it("matches HU BB vs SB Limp targets (Iso 28–42%, Check 58–72%, Fold === 0.0 strictly for all 169 hands)", () => {
    const bbVsLimp = getPreflopRangeMatrix({
      mode: "1v1",
      heroPos: "BB",
      villainPos: "BTN_SB",
      scenario: "FACING_LIMP",
    });

    const isoPct = computeRangeFrequency(bbVsLimp, "raise");
    const checkPct = computeRangeFrequency(bbVsLimp, "check");

    expect(isoPct).toBeGreaterThanOrEqual(0.28);
    expect(isoPct).toBeLessThanOrEqual(0.42);
    expect(checkPct).toBeGreaterThanOrEqual(0.58);
    expect(checkPct).toBeLessThanOrEqual(0.72);

    for (const hand of ALL_169_HANDS) {
      expect(bbVsLimp[hand].fold, `HU BB vs Limp ${hand} fold`).toBe(0);
    }
  });

  it("supports HU 3-Bet, Iso-Raise, 4-Bet, and 5-Bet Jam trees and enforces strict mode isolation", () => {
    const vs3b = lookupPreflopStrategy({
      mode: "1v1",
      heroPos: "BTN_SB",
      villainPos: "BB",
      scenario: "FACING_3BET",
      hand: "AA",
    });
    expect(vs3b.freqs.fold).toBe(0);
    expect(vs3b.freqs.raise).toBeGreaterThan(0);

    const vsIso = lookupPreflopStrategy({
      mode: "1v1",
      heroPos: "BTN_SB",
      villainPos: "BB",
      scenario: "FACING_ISO",
      hand: "AA",
    });
    expect(vsIso.freqs.raise).toBe(1);

    const vs4b = lookupPreflopStrategy({
      mode: "1v1",
      heroPos: "BB",
      villainPos: "BTN_SB",
      scenario: "FACING_4BET",
      hand: "KK",
    });
    expect(vs4b.freqs.allIn).toBeGreaterThan(0.5);

    const vs5b = lookupPreflopStrategy({
      mode: "1v1",
      heroPos: "BTN_SB",
      villainPos: "BB",
      scenario: "FACING_5BET_JAM",
      hand: "AA",
    });
    expect(vs5b.freqs.call).toBe(1);

    // Strict mode isolation
    expect(() =>
      lookupPreflopStrategy({
        mode: "6max",
        heroPos: "BTN_SB",
        scenario: "RFI",
        hand: "AA",
      })
    ).toThrow(GTOConfigError);

    expect(() =>
      lookupPreflopStrategy({
        mode: "1v1",
        heroPos: "UTG",
        scenario: "RFI",
        hand: "AA",
      })
    ).toThrow(GTOConfigError);
  });
});

describe("Nash-Consistent EVs (evByActionBB)", () => {
  it("gives equal EV (within 0.01 bb) to all actions mixed with freq >= 0.05 and strictly lower EV to 0%-frequency actions", () => {
    const allSpots = [...SIX_MAX_100BB_SPOTS, ...HEADS_UP_100BB_SPOTS];

    for (const spot of allSpots) {
      for (const hand of ALL_169_HANDS) {
        const node = lookupPreflopStrategy({
          mode: spot.mode,
          heroPos: spot.heroPos,
          villainPos: spot.villainPos,
          scenario: spot.scenario,
          hand,
        });

        const entries = Object.entries(node.evByActionBB) as Array<
          [keyof PreflopFrequencies, number]
        >;
        const mixedEVs: number[] = [];
        const zeroEVs: number[] = [];

        for (const [action, ev] of entries) {
          const f = node.freqs[action] ?? 0;
          if (f >= 0.05) mixedEVs.push(ev);
          else if (f === 0) zeroEVs.push(ev);
        }

        expect(mixedEVs.length).toBeGreaterThan(0);
        const optimalEV = mixedEVs[0];
        for (const ev of mixedEVs) {
          expect(Math.abs(ev - optimalEV)).toBeLessThanOrEqual(0.01);
        }
        for (const zeroEV of zeroEVs) {
          expect(zeroEV).toBeLessThan(optimalEV);
        }

        // BB facing limp must never include fold in evByActionBB
        if (spot.scenario === "FACING_LIMP") {
          expect(node.evByActionBB.fold).toBeUndefined();
        }
      }
    }
  });
});

describe("Multi-Stack Adjustments (<=15bb, 20bb, 40bb, 100bb+), MDF Scaling & All-In Clamping", () => {
  it("switches to Nash Push/Fold at <=15bb with positional scaling and 0% fold facing limp", () => {
    const hu10 = getPreflopRangeMatrix({
      mode: "1v1",
      heroPos: "BTN_SB",
      scenario: "RFI",
      effectiveStackBB: 10,
    });
    const hu10Shove = computeRangeFrequency(hu10, "allIn");
    expect(hu10Shove).toBeGreaterThan(0.55);
    expect(hu10Shove).toBeLessThan(0.75);
    expect(computeRangeFrequency(hu10, "raise")).toBe(0);

    const utg10 = computeRangeFrequency(
      getPreflopRangeMatrix({
        mode: "6max",
        heroPos: "UTG",
        scenario: "RFI",
        effectiveStackBB: 10,
      }),
      "allIn"
    );
    const btn10 = computeRangeFrequency(
      getPreflopRangeMatrix({
        mode: "6max",
        heroPos: "BTN",
        scenario: "RFI",
        effectiveStackBB: 10,
      }),
      "allIn"
    );
    const sb10 = computeRangeFrequency(
      getPreflopRangeMatrix({
        mode: "6max",
        heroPos: "SB",
        scenario: "RFI",
        effectiveStackBB: 10,
      }),
      "allIn"
    );
    expect(utg10).toBeLessThan(btn10);
    expect(btn10).toBeLessThan(sb10);

    const bbLimp10 = getPreflopRangeMatrix({
      mode: "1v1",
      heroPos: "BB",
      villainPos: "BTN_SB",
      scenario: "FACING_LIMP",
      effectiveStackBB: 10,
    });
    for (const h of ALL_169_HANDS) {
      expect(bbLimp10[h].fold).toBe(0);
    }
  });

  it("applies 20bb hybrid open+jam and 40bb medium-stack tightening of implied-odds hands", () => {
    const btn20SmallPair = lookupPreflopStrategy({
      mode: "6max",
      heroPos: "BTN",
      scenario: "RFI",
      hand: "44",
      effectiveStackBB: 20,
    });
    expect(btn20SmallPair.sizingBB).toBe(2.0);
    expect(btn20SmallPair.freqs.allIn).toBeGreaterThan(0);

    const btn20AA = lookupPreflopStrategy({
      mode: "6max",
      heroPos: "BTN",
      scenario: "RFI",
      hand: "AA",
      effectiveStackBB: 20,
    });
    expect(btn20AA.freqs.raise).toBe(1);

    // 40bb tightens implied-odds calls (e.g. 54s in BB vs UTG) compared to 100bb
    const bb54s100 = lookupPreflopStrategy({
      mode: "6max",
      heroPos: "BB",
      villainPos: "UTG",
      scenario: "FACING_RFI",
      hand: "54s",
      effectiveStackBB: 100,
    });
    const bb54s40 = lookupPreflopStrategy({
      mode: "6max",
      heroPos: "BB",
      villainPos: "UTG",
      scenario: "FACING_RFI",
      hand: "54s",
      effectiveStackBB: 40,
    });
    expect(bb54s40.freqs.call!).toBeLessThan(bb54s100.freqs.call!);
    expect(bb54s40.sizingBB).toBeLessThan(bb54s100.sizingBB);
  });

  it("dynamically scales defense frequency via MDF for non-standard open sizes while preserving premium no-fold", () => {
    expect(computeMdfScale(4.0, 2.5)).toBeCloseTo(4.0 / 5.5, 4);
    expect(computeMdfScale(2.0, 2.5)).toBeCloseTo(4.0 / 3.5, 4);

    const vs25 = getPreflopRangeMatrix({
      mode: "6max",
      heroPos: "BB",
      villainPos: "BTN",
      scenario: "FACING_RFI",
      openSizeBB: 2.5,
    });
    const vs40 = getPreflopRangeMatrix({
      mode: "6max",
      heroPos: "BB",
      villainPos: "BTN",
      scenario: "FACING_RFI",
      openSizeBB: 4.0,
    });
    const vs20 = getPreflopRangeMatrix({
      mode: "6max",
      heroPos: "BB",
      villainPos: "BTN",
      scenario: "FACING_RFI",
      openSizeBB: 2.0,
    });

    const def25 = computeRangeFrequency(vs25, "call") + computeRangeFrequency(vs25, "raise");
    const def40 = computeRangeFrequency(vs40, "call") + computeRangeFrequency(vs40, "raise");
    const def20 = computeRangeFrequency(vs20, "call") + computeRangeFrequency(vs20, "raise");

    expect(def40).toBeLessThan(def25);
    expect(def20).toBeGreaterThanOrEqual(def25);

    // Premiums still never fold vs 4bb open
    for (const h of ["AA", "KK", "QQ", "AKs"]) {
      expect(vs40[h].fold).toBe(0);
    }
  });

  it("clamps raises >= 65% of effective stack into allIn and preserves probability sum === 1.0", () => {
    const clamped = applyAllInClamping(
      { fold: 0.2, call: 0.3, raise: 0.5 },
      14,
      20
    );
    expect(clamped.clampedToAllIn).toBe(true);
    expect(clamped.freqs.raise).toBe(0);
    expect(clamped.freqs.allIn).toBeCloseTo(0.5, 6);
    expect(clamped.sizingBB).toBe(20);
    expect(sumFreqs(clamped.freqs)).toBeCloseTo(1.0, 6);

    // End-to-end lookup: 25bb facing 3-bet (4-bet sizing >= 65% of 25bb -> allIn)
    const node = lookupPreflopStrategy({
      mode: "6max",
      heroPos: "BTN",
      villainPos: "BB",
      scenario: "FACING_3BET",
      hand: "AA",
      effectiveStackBB: 25,
    });
    expect(node.freqs.raise).toBe(0);
    expect(node.freqs.allIn).toBe(1);
    expect(node.sizingBB).toBe(25);
  });
});

describe("M2 Iteration 2 Regressions — Boundary MDF, BTN Monotonicity, Guards & Legal EV Keys", () => {
  it("widens tight ranges strictly at the boundary on smaller-than-reference bets (HJ vs UTG 2bb & Facing 4B 18bb)", () => {
    const hjVsUtg2bb = getPreflopRangeMatrix({
      mode: "6max",
      heroPos: "HJ",
      villainPos: "UTG",
      scenario: "FACING_RFI",
      openSizeBB: 2.0,
    });
    const hjCont =
      computeRangeFrequency(hjVsUtg2bb, "call") +
      computeRangeFrequency(hjVsUtg2bb, "raise") +
      computeRangeFrequency(hjVsUtg2bb, "allIn");
    expect(hjCont).toBeLessThan(0.12);
    expect(hjVsUtg2bb["K9o"].call).toBe(0);
    expect(hjVsUtg2bb["K9o"].fold).toBe(1);

    const facing4b18bb = getPreflopRangeMatrix({
      mode: "6max",
      heroPos: "BTN",
      villainPos: "CO",
      scenario: "FACING_4BET",
      facingBetBB: 18,
    });
    const f4bCont =
      computeRangeFrequency(facing4b18bb, "call") +
      computeRangeFrequency(facing4b18bb, "raise") +
      computeRangeFrequency(facing4b18bb, "allIn");
    expect(f4bCont).toBeLessThan(0.06);
    expect(facing4b18bb["K9o"].call).toBe(0);
    expect(facing4b18bb["K9o"].fold).toBe(1);
  });

  it("tightens defense strictly monotonically across [2, 3.5, 5, 10, 25]bb with zero plateau while AA/KK/QQ/AKs never fold", () => {
    const spots: Array<{
      mode: "6max" | "1v1";
      heroPos: "BB" | "BTN" | "SB";
      villainPos: "BTN" | "UTG" | "CO" | "BTN_SB";
    }> = [
      { mode: "6max", heroPos: "BB", villainPos: "BTN" },
      { mode: "6max", heroPos: "BB", villainPos: "UTG" },
      { mode: "6max", heroPos: "BTN", villainPos: "UTG" },
      { mode: "6max", heroPos: "SB", villainPos: "CO" },
      { mode: "1v1", heroPos: "BB", villainPos: "BTN_SB" },
    ];
    const openSizes = [2, 3.5, 5, 10, 25];

    for (const s of spots) {
      let prevDefend = Infinity;
      for (const openSizeBB of openSizes) {
        const m = getPreflopRangeMatrix({
          mode: s.mode,
          heroPos: s.heroPos,
          villainPos: s.villainPos,
          scenario: "FACING_RFI",
          openSizeBB,
        });
        const defend = 1 - computeRangeFrequency(m, "fold");
        expect(
          defend,
          `${s.mode} ${s.heroPos} vs ${s.villainPos} @ ${openSizeBB}bb`
        ).toBeLessThan(prevDefend);
        prevDefend = defend;

        for (const premium of ["AA", "KK", "QQ", "AKs"]) {
          expect(m[premium].fold).toBe(0);
        }
      }
    }
  });

  it("enforces strict BTN Facing-RFI monotonicity: Cont(BTN vs UTG) < Cont(BTN vs HJ) < Cont(BTN vs CO)", () => {
    const btnVsUtg = getPreflopRangeMatrix({
      mode: "6max",
      heroPos: "BTN",
      villainPos: "UTG",
      scenario: "FACING_RFI",
    });
    const btnVsHj = getPreflopRangeMatrix({
      mode: "6max",
      heroPos: "BTN",
      villainPos: "HJ",
      scenario: "FACING_RFI",
    });
    const btnVsCo = getPreflopRangeMatrix({
      mode: "6max",
      heroPos: "BTN",
      villainPos: "CO",
      scenario: "FACING_RFI",
    });

    const contUtg =
      computeRangeFrequency(btnVsUtg, "raise") + computeRangeFrequency(btnVsUtg, "call");
    const contHj =
      computeRangeFrequency(btnVsHj, "raise") + computeRangeFrequency(btnVsHj, "call");
    const contCo3B = computeRangeFrequency(btnVsCo, "raise");
    const contCoCall = computeRangeFrequency(btnVsCo, "call");
    const contCo = contCo3B + contCoCall;

    expect(contUtg).toBeGreaterThanOrEqual(0.12);
    expect(contUtg).toBeLessThanOrEqual(0.17);
    expect(contCo3B).toBeGreaterThanOrEqual(0.09);
    expect(contCo3B).toBeLessThanOrEqual(0.13);
    expect(contCoCall).toBeGreaterThanOrEqual(0.04);
    expect(contCoCall).toBeLessThanOrEqual(0.08);

    expect(contUtg).toBeLessThan(contHj);
    expect(contHj).toBeLessThan(contCo);
  });

  it("throws GTOConfigError on invalid openSizeBB/facingBetBB, self-matchups, and impossible HU BB FACING_3BET/FACING_ISO", () => {
    for (const badSize of [-5, 0, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() =>
        lookupPreflopStrategy({
          mode: "6max",
          heroPos: "BB",
          villainPos: "BTN",
          scenario: "FACING_RFI",
          hand: "AA",
          openSizeBB: badSize,
        })
      ).toThrow(GTOConfigError);

      expect(() =>
        lookupPreflopStrategy({
          mode: "6max",
          heroPos: "BTN",
          villainPos: "CO",
          scenario: "FACING_4BET",
          hand: "AA",
          facingBetBB: badSize,
        })
      ).toThrow(GTOConfigError);
    }

    // Self-matchups
    expect(() =>
      lookupPreflopStrategy({
        mode: "1v1",
        heroPos: "BB",
        villainPos: "BB",
        scenario: "FACING_RFI",
        hand: "AA",
      })
    ).toThrow(GTOConfigError);

    expect(() =>
      lookupPreflopStrategy({
        mode: "6max",
        heroPos: "BTN",
        villainPos: "BTN",
        scenario: "FACING_3BET",
        hand: "AA",
      })
    ).toThrow(GTOConfigError);

    // Impossible HU positions
    expect(() =>
      lookupPreflopStrategy({
        mode: "1v1",
        heroPos: "BB",
        villainPos: "BTN_SB",
        scenario: "FACING_3BET",
        hand: "AA",
      })
    ).toThrow(GTOConfigError);

    expect(() =>
      lookupPreflopStrategy({
        mode: "1v1",
        heroPos: "BB",
        villainPos: "BTN_SB",
        scenario: "FACING_ISO",
        hand: "AA",
      })
    ).toThrow(GTOConfigError);
  });

  it("emits only legal-action keys in evByActionBB on FACING_4BET, FACING_5BET_JAM, and clamped all-in spots", () => {
    const f4b6max = lookupPreflopStrategy({
      mode: "6max",
      heroPos: "BTN",
      villainPos: "CO",
      scenario: "FACING_4BET",
      hand: "AA",
    });
    expect(Object.keys(f4b6max.evByActionBB).sort()).toEqual(["allIn", "call", "fold"]);
    expect(f4b6max.evByActionBB.raise).toBeUndefined();

    const f5bHu = lookupPreflopStrategy({
      mode: "1v1",
      heroPos: "BTN_SB",
      villainPos: "BB",
      scenario: "FACING_5BET_JAM",
      hand: "AA",
    });
    expect(Object.keys(f5bHu.evByActionBB).sort()).toEqual(["call", "fold"]);
    expect(f5bHu.evByActionBB.raise).toBeUndefined();
    expect(f5bHu.evByActionBB.allIn).toBeUndefined();

    const f5b6maxShort = lookupPreflopStrategy({
      mode: "6max",
      heroPos: "BTN",
      villainPos: "CO",
      scenario: "FACING_5BET_JAM",
      hand: "KK",
      effectiveStackBB: 25,
    });
    expect(Object.keys(f5b6maxShort.evByActionBB).sort()).toEqual(["call", "fold"]);

    const clamped3b = lookupPreflopStrategy({
      mode: "6max",
      heroPos: "BTN",
      villainPos: "BB",
      scenario: "FACING_3BET",
      hand: "AA",
      effectiveStackBB: 25,
    });
    expect(Object.keys(clamped3b.evByActionBB).sort()).toEqual(["allIn", "call", "fold"]);
    expect(clamped3b.evByActionBB.raise).toBeUndefined();
  });
});

describe("Tier-5 Regressions — MDF All-In Sizing Preservation & Strict parseRangeWeights", () => {
  it("preserves sizingBB === effectiveStackBB and omits raise EV when MDF scaling runs on FACING_4BET or <=25bb FACING_3BET", () => {
    const f3b20SixMax = lookupPreflopStrategy({
      mode: "6max",
      heroPos: "BTN",
      villainPos: "BB",
      scenario: "FACING_3BET",
      hand: "AA",
      effectiveStackBB: 20,
      facingBetBB: 6.0,
    });
    expect(f3b20SixMax.sizingBB).toBe(20);
    expect(f3b20SixMax.freqs.allIn).toBe(1);
    expect(f3b20SixMax.freqs.raise).toBe(0);
    expect(f3b20SixMax.evByActionBB.raise).toBeUndefined();

    const f4b100SixMax = lookupPreflopStrategy({
      mode: "6max",
      heroPos: "BTN",
      villainPos: "CO",
      scenario: "FACING_4BET",
      hand: "AA",
      effectiveStackBB: 100,
      facingBetBB: 12.0,
    });
    expect(f4b100SixMax.sizingBB).toBe(100);
    expect(f4b100SixMax.freqs.raise).toBe(0);
    expect(f4b100SixMax.evByActionBB.raise).toBeUndefined();

    const f3b20Hu = lookupPreflopStrategy({
      mode: "1v1",
      heroPos: "BTN_SB",
      villainPos: "BB",
      scenario: "FACING_3BET",
      hand: "AA",
      effectiveStackBB: 20,
      facingBetBB: 5.5,
    });
    expect(f3b20Hu.sizingBB).toBe(20);
    expect(f3b20Hu.freqs.allIn).toBe(1);
    expect(f3b20Hu.freqs.raise).toBe(0);
    expect(f3b20Hu.evByActionBB.raise).toBeUndefined();
  });

  it("rejects malformed tokens (empty weights, extra colons, multi-dash ranges) in parseRangeWeights", () => {
    expect(() => parseRangeWeights("AA:")).toThrow(InvalidHandError);
    expect(() => parseRangeWeights("AA:  ")).toThrow(InvalidHandError);
    expect(() => parseRangeWeights("AA:0.5:0.2")).toThrow(InvalidHandError);
    expect(() => parseRangeWeights("AA-KK-QQ")).toThrow(InvalidHandError);
    expect(() => parseRangeWeights("AA-")).toThrow(InvalidHandError);
    expect(() => parseRangeWeights("-AA")).toThrow(InvalidHandError);
  });
});


