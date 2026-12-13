import { describe, expect, it } from "vitest";
import type { Card, Rank, Suit } from "../../../../types";
import { getPreflopRangeMatrix } from "../../preflop";
import {
  analyzeHeroDrawsAndMadeHand,
  calcAlpha,
  calcBlockerScore,
  calcGeometricSizing,
  calcHuMdf,
  calcMultiStreetValueFraction,
  calcMultiwayMdf,
  calcPotOdds,
  calcRiverBluffToValueRatio,
  classifyBoardTexture,
  computeHandVsRangeEquity,
  computeRangeAdvantage,
  countLiveCombos,
  createRangeFromPreflopMatrix,
  createUniformRange,
  getSolverCbetBaseline,
  getSprStackOffThreshold,
  removeDeadCards,
  solvePostflopSpot,
  updateRangeBayesian,
} from "../index";

function c(str: string): Card {
  const rank = str[0] as Rank;
  const suit = str[1] as Suit;
  const rankMap: Record<Rank, number> = {
    "2": 2, "3": 3, "4": 4, "5": 5, "6": 6, "7": 7, "8": 8,
    "9": 9, T: 10, J: 11, Q: 12, K: 13, A: 14,
  };
  return { rank, suit, value: rankMap[rank] };
}

describe("Postflop GTO Math Invariants (Survey 3 § 4.3)", () => {
  it("computes exact Pot Odds within ±0.001 and guards invalid inputs", () => {
    expect(calcPotOdds(10, 5)).toBeCloseTo(0.25, 3);
    expect(calcPotOdds(10, 10)).toBeCloseTo(0.3333, 3);
    expect(calcPotOdds(10, 0)).toBe(0);
    expect(calcPotOdds(10, -5)).toBe(0);
    expect(calcPotOdds(0, 5)).toBe(0);
  });

  it("computes exact HU MDF within ±0.001", () => {
    expect(calcHuMdf(10, 5)).toBeCloseTo(0.6667, 3);
    expect(calcHuMdf(10, 10)).toBeCloseTo(0.5, 3);
    expect(calcHuMdf(10, 3.333)).toBeCloseTo(0.75, 3);
    expect(calcHuMdf(10, 0)).toBe(1);
    expect(calcHuMdf(0, 5)).toBe(0);
  });

  it("computes exact Multiway shared-burden MDF within ±0.001", () => {
    // 3-way (N=2 defenders) facing pot bet -> 0.2929
    expect(calcMultiwayMdf(10, 10, 2)).toBeCloseTo(0.2929, 3);
    // 9-way (N=8 defenders) facing 10% pot bet -> 0.2589 (GTO Wizard 26%)
    expect(calcMultiwayMdf(10, 1, 8)).toBeCloseTo(0.2589, 3);
    // Fallback to HU MDF when N=1
    expect(calcMultiwayMdf(10, 5, 1)).toBeCloseTo(calcHuMdf(10, 5), 6);
    // Guard invalid defenders
    expect(calcMultiwayMdf(10, 5, 0)).toBe(0);
  });

  it("computes Alpha, River Bluff:Value Ratio, Multi-Street Value Fraction, and Geometric Sizing", () => {
    expect(calcAlpha(10, 10)).toBeCloseTo(0.5, 3);
    expect(calcAlpha(10, 5)).toBeCloseTo(0.3333, 3);

    // River Bluff:Value ratio L/V = B / (P + B)
    expect(calcRiverBluffToValueRatio(10, 10)).toBeCloseTo(0.5, 3);
    expect(calcRiverBluffToValueRatio(10, 5)).toBeCloseTo(0.3333, 3);

    // Turn 2-street pot-size value fraction -> 4/9 = 0.4444
    expect(calcMultiStreetValueFraction(1.0, 2)).toBeCloseTo(0.4444, 3);
    expect(calcMultiStreetValueFraction(1.0, 0)).toBe(0);

    // Geometric bet sizing: SPR=4, n=2 -> 1.000; SPR=13, n=3 -> 1.000
    expect(calcGeometricSizing(4, 2)).toBeCloseTo(1.0, 3);
    expect(calcGeometricSizing(13, 3)).toBeCloseTo(1.0, 3);
    expect(calcGeometricSizing(0, 2)).toBe(0);
    expect(calcGeometricSizing(4, 0)).toBe(0);
  });

  it("classifies SPR stack-off thresholds accurately", () => {
    expect(getSprStackOffThreshold(0.8)).toBe("TOP_PAIR_OR_DRAW");
    expect(getSprStackOffThreshold(1.0)).toBe("TOP_PAIR_OR_DRAW");
    expect(getSprStackOffThreshold(2.5)).toBe("TPTK_OVERPAIR");
    expect(getSprStackOffThreshold(3.0)).toBe("TPTK_OVERPAIR");
    expect(getSprStackOffThreshold(5.5)).toBe("TWO_PAIR_PLUS");
    expect(getSprStackOffThreshold(8.0)).toBe("SETS_AND_NUTS");
    expect(getSprStackOffThreshold(14.0)).toBe("SETS_AND_NUTS");
  });

  it("computes positive card-removal blocker score for Ace of flush suit on a 3-flush river", () => {
    const villainRange = createUniformRange();
    const board = [c("KS"), c("8S"), c("3S"), c("2D"), c("9H")];
    const aceSpadeBlocker = calcBlockerScore([c("AS"), c("4C")], villainRange, board);
    const noSpadeBlocker = calcBlockerScore([c("4H"), c("4C")], villainRange, board);

    expect(aceSpadeBlocker).toBeGreaterThan(0);
    expect(aceSpadeBlocker).toBeGreaterThan(noSpadeBlocker);
  });
});

describe("1326-Combo Bayesian Range Tracker", () => {
  it("tracks exact dead-card combo counts across flop, turn, and river", () => {
    const uniform = createUniformRange();
    expect(uniform.length).toBe(1326);
    expect(countLiveCombos(uniform)).toBe(1326);

    const board3 = [c("AS"), c("7D"), c("2C")];
    const board4 = [...board3, c("KH")];
    const board5 = [...board4, c("9S")];
    const hero = [c("QC"), c("JD")];

    expect(countLiveCombos(removeDeadCards(uniform, board3))).toBe(1176);
    expect(countLiveCombos(removeDeadCards(uniform, board4))).toBe(1128);
    expect(countLiveCombos(removeDeadCards(uniform, board5))).toBe(1081);

    expect(countLiveCombos(removeDeadCards(uniform, [...board3, ...hero]))).toBe(1081);
    expect(countLiveCombos(removeDeadCards(uniform, [...board4, ...hero]))).toBe(1035);
    expect(countLiveCombos(removeDeadCards(uniform, [...board5, ...hero]))).toBe(990);
  });

  it("builds range from M2 preflop matrix and applies epsilon-smoothing on 0%-frequency off-tree actions", () => {
    const utgMatrix = getPreflopRangeMatrix({
      mode: "6max",
      heroPos: "UTG",
      scenario: "RFI",
      effectiveStackBB: 100,
    });
    const utgRange = createRangeFromPreflopMatrix(utgMatrix, "raise");
    const pct = countLiveCombos(utgRange) / 1326;
    expect(pct).toBeGreaterThanOrEqual(0.15);
    expect(pct).toBeLessThanOrEqual(0.185);

    // Off-tree 0%-likelihood action must NOT collapse to 0 or NaN
    const zeroLikelihood = new Float32Array(1326);
    const smoothed = updateRangeBayesian(utgRange, zeroLikelihood, 0.02);
    const live = countLiveCombos(smoothed);
    expect(Number.isFinite(live)).toBe(true);
    expect(live).toBeGreaterThan(0);
    for (let i = 0; i < smoothed.length; i++) {
      expect(Number.isNaN(smoothed[i])).toBe(false);
    }
  });
});

describe("Board Texture Classifier & Solver C-Bet Baseline (Survey 3 § 4.3)", () => {
  it("enforces exact flop texture c-bet ordering: A72r >= 0.70, K83m <= 0.45, 765tt <= 0.45", () => {
    const a72r = classifyBoardTexture([c("AS"), c("7D"), c("2C")]);
    const k83m = classifyBoardTexture([c("KS"), c("8S"), c("3S")]);
    const b765tt = classifyBoardTexture([c("7S"), c("6S"), c("5D")]);

    expect(a72r.highCardTier).toBe("A_HIGH");
    expect(a72r.suitTexture).toBe("RAINBOW");
    expect(a72r.connectivity).toBe("DRY");

    expect(k83m.suitTexture).toBe("MONOTONE");
    expect(b765tt.highCardTier).toBe("LOW");
    expect(b765tt.connectivity).toBe("WET");

    const baseA72r = getSolverCbetBaseline({
      texture: a72r,
      isIP: true,
      isPFR: true,
      rangeAdv: "Hero",
      nutAdv: "Hero",
      activePlayers: 2,
    });
    const baseK83m = getSolverCbetBaseline({
      texture: k83m,
      isIP: true,
      isPFR: true,
      rangeAdv: "Hero",
      nutAdv: "Equal",
      activePlayers: 2,
    });
    const base765tt = getSolverCbetBaseline({
      texture: b765tt,
      isIP: true,
      isPFR: true,
      rangeAdv: "Villain",
      nutAdv: "Villain",
      activePlayers: 2,
    });

    expect(baseA72r.cbetFreq).toBeGreaterThanOrEqual(0.70);
    expect(baseK83m.cbetFreq).toBeLessThanOrEqual(0.45);
    expect(base765tt.cbetFreq).toBeLessThanOrEqual(0.45);
    expect(baseA72r.cbetFreq).toBeGreaterThan(base765tt.cbetFreq);
  });

  it("enforces OOP vs condensed IP check frequency >= 0.60 and multiway tightening", () => {
    const q94r = classifyBoardTexture([c("QS"), c("9D"), c("4C")]);
    const utgVsBtn = getSolverCbetBaseline({
      texture: q94r,
      isIP: false,
      isPFR: true,
      rangeAdv: "Equal",
      nutAdv: "Equal",
      activePlayers: 2,
      isCondensedVillain: true,
      heroPos: "UTG",
      villainPos: "BTN",
    });
    expect(utgVsBtn.checkFreq).toBeGreaterThanOrEqual(0.60);

    const a72r = classifyBoardTexture([c("AS"), c("7D"), c("2C")]);
    const hu = getSolverCbetBaseline({
      texture: a72r,
      isIP: true,
      isPFR: true,
      rangeAdv: "Hero",
      nutAdv: "Hero",
      activePlayers: 2,
    });
    const mw3 = getSolverCbetBaseline({
      texture: a72r,
      isIP: true,
      isPFR: true,
      rangeAdv: "Hero",
      nutAdv: "Hero",
      activePlayers: 3,
    });
    expect(mw3.allowRangeBet).toBe(false);
    expect(mw3.cbetFreq).toBeLessThan(hu.cbetFreq);
    expect(Math.max(...mw3.preferredSizingsPctPot)).toBeLessThanOrEqual(0.5);
  });
});

describe("Made-Hand & Draw Analysis (Survey 2 Bug Fixes) + Equity Engine", () => {
  it("never demotes AA on a double-paired board (7-7-2-2-K) or Nut Flush on a 5-flush board to air", () => {
    const doublePaired = [c("7S"), c("7D"), c("2C"), c("2H"), c("KD")];
    const aaAnalysis = analyzeHeroDrawsAndMadeHand([c("AS"), c("AH")], doublePaired);
    expect(aaAnalysis.madeCategory).not.toBe("AIR");
    expect(aaAnalysis.isStrongMadeHand).toBe(true);

    const fiveFlushBoard = [c("KS"), c("QS"), c("JS"), c("9S"), c("4S")];
    const nutFlushAnalysis = analyzeHeroDrawsAndMadeHand([c("AS"), c("2C")], fiveFlushBoard);
    expect(nutFlushAnalysis.madeCategory).toBe("MONSTER");
    expect(nutFlushAnalysis.isNutted).toBe(true);
    expect(nutFlushAnalysis.heroContributesToFlush).toBe(true);
  });

  it("never flags board-only flush/straight draws when Hero does not contribute", () => {
    // 4 spades on board, Hero holds Ah Kd (zero spades)
    const board4Flush = [c("QS"), c("9S"), c("5S"), c("2S")];
    const noFd = analyzeHeroDrawsAndMadeHand([c("AH"), c("KD")], board4Flush);
    expect(noFd.hasFlushDraw).toBe(false);
    expect(noFd.hasNutFlushDraw).toBe(false);

    // 4-to-a-straight on board (9-8-7-6), Hero holds Ah Ac (does not contribute)
    const board4Straight = [c("9S"), c("8D"), c("7C"), c("6H")];
    const noSd = analyzeHeroDrawsAndMadeHand([c("AH"), c("AC")], board4Straight);
    expect(noSd.hasOesd).toBe(false);
    expect(noSd.hasGutshot).toBe(false);

    // Now Hero holds As 3s on Ks 9s 4d -> genuine Nut Flush Draw
    const nfd = analyzeHeroDrawsAndMadeHand([c("AS"), c("3S")], [c("KS"), c("9S"), c("4D")]);
    expect(nfd.hasFlushDraw).toBe(true);
    expect(nfd.hasNutFlushDraw).toBe(true);
  });

  it("computes deterministic hand-vs-range equity and range advantage", () => {
    const uniform = createUniformRange();
    const riverBoard = [c("KH"), c("7D"), c("2C"), c("4S"), c("9H")];
    const aaRiverEq = computeHandVsRangeEquity([c("AS"), c("AD")], uniform, riverBoard);
    expect(aaRiverEq).toBeGreaterThan(0.85);

    const flopBoard = [c("AS"), c("KD"), c("4C")];
    const eq1 = computeHandVsRangeEquity([c("QS"), c("QH")], uniform, flopBoard, { seed: 999 });
    const eq2 = computeHandVsRangeEquity([c("QS"), c("QH")], uniform, flopBoard, { seed: 999 });
    expect(eq1).toBe(eq2);

    const utgRange = createRangeFromPreflopMatrix(
      getPreflopRangeMatrix({ mode: "6max", heroPos: "UTG", scenario: "RFI" }),
      "raise"
    );
    const bbCallRange = createRangeFromPreflopMatrix(
      getPreflopRangeMatrix({
        mode: "6max",
        heroPos: "BB",
        villainPos: "UTG",
        scenario: "FACING_RFI",
      }),
      "call"
    );
    const adv = computeRangeAdvantage(utgRange, bbCallRange, flopBoard, { seed: 42 });
    expect(adv.heroRangeEquity).toBeGreaterThan(0.53);
    expect(adv.equityAdvantage).toBe("Hero");
  });

  it("classifies 5c 2d on 5s 6d 7c 8h 9s as Board Straight (Split) and Tc 2d as STRAIGHT", () => {
    const straightBoard = [c("5S"), c("6D"), c("7C"), c("8H"), c("9S")];
    const boardOnly = analyzeHeroDrawsAndMadeHand([c("5C"), c("2D")], straightBoard);
    expect(boardOnly.isPlayingBoardOnly).toBe(true);
    expect(boardOnly.heroContributesToStraight).toBe(false);
    expect(boardOnly.isNutted).toBe(false);
    expect(boardOnly.madeCategory).toBe("MID_PAIR");
    expect(boardOnly.label).toBe("Board Straight (Split)");

    const improved = analyzeHeroDrawsAndMadeHand([c("TC"), c("2D")], straightBoard);
    expect(improved.isPlayingBoardOnly).toBe(false);
    expect(improved.heroContributesToStraight).toBe(true);
    expect(improved.isNutted).toBe(true);
    expect(improved.madeCategory).toBe("STRAIGHT");
  });

  it("preserves AA equity > 0.90 after 4x off-tree (eps=0.02) and 4x low-frequency (0.05) Bayesian updates", () => {
    const board = [c("AS"), c("7D"), c("2C"), c("QH"), c("9S")];
    const heroAA = [c("AH"), c("AC")];
    const deadRemoved = removeDeadCards(createUniformRange(), board);

    // 4x repeated off-tree (0% likelihood, eps = 0.02) updates
    const zeroLik = new Float32Array(1326);
    let rOffTree = deadRemoved;
    for (let i = 0; i < 4; i++) {
      rOffTree = updateRangeBayesian(rOffTree, zeroLik, 0.02);
    }
    const eqOffTree = computeHandVsRangeEquity(heroAA, rOffTree, board);
    expect(eqOffTree).toBeGreaterThan(0.90);

    // Mixed 0.1 prior + 3x off-tree updates
    const mixedPrior = new Float32Array(deadRemoved.length);
    for (let i = 0; i < deadRemoved.length; i++) mixedPrior[i] = deadRemoved[i] * 0.1;
    let rMixed = mixedPrior;
    for (let i = 0; i < 3; i++) {
      rMixed = updateRangeBayesian(rMixed, zeroLik, 0.02);
    }
    expect(computeHandVsRangeEquity(heroAA, rMixed, board)).toBeGreaterThan(0.90);

    // 4x low-frequency (0.05) likelihood updates from 0.1 prior
    const lowFreqLik = new Float32Array(1326).fill(0.05);
    let rLowFreq = mixedPrior;
    for (let i = 0; i < 4; i++) {
      rLowFreq = updateRangeBayesian(rLowFreq, lowFreqLik, 0.02);
    }
    const eqLowFreq = computeHandVsRangeEquity(heroAA, rLowFreq, board);
    expect(eqLowFreq).toBeGreaterThan(0.90);
  });

  it("handles paired high-card board in calcBlockerScore without classifying unpaired air as value", () => {
    const uniform = createUniformRange();
    const pairedBoard = [c("KH"), c("KD"), c("5C")];
    const kingBlocker = calcBlockerScore([c("KC"), c("2D")], uniform, pairedBoard);
    const airNoBlocker = calcBlockerScore([c("7C"), c("3D")], uniform, pairedBoard);
    expect(kingBlocker).toBeGreaterThan(0);
    expect(kingBlocker).toBeGreaterThan(airNoBlocker);
  });
});

describe("Tier-5 Regressions — Non-Negative FOLD EV, Board-Made Monsters & Infinity Weights", () => {
  it("never produces negative evByActionBB.FOLD on Turn NFD facing 4x pot overbet against a strong value range", () => {
    const turnBoard = [c("KS"), c("7S"), c("2D"), c("9C")];
    const heroNfd = [c("AS"), c("3S")];
    const strongVillainRange = createRangeFromPreflopMatrix(
      getPreflopRangeMatrix({
        mode: "6max",
        heroPos: "UTG",
        scenario: "RFI",
      }),
      "raise"
    );
    const heroRange = createUniformRange();

    // Pot before bet = 20 chips (10bb), Villain bets 80 chips (4x pot) -> pot = 100, toCall = 80
    const mockTurnView = {
      mode: "1v1" as const,
      handNumber: 1,
      stage: "TURN" as const,
      bigBlind: 2,
      smallBlind: 1,
      startingStack: 200,
      pot: 100,
      currentBet: 80,
      lastRaiseIncrement: 80,
      toCall: 80,
      effectiveStack: 120,
      buttonSeatIndex: 0,
      activePlayerIndex: 0,
      activePlayerId: "hero",
      board: turnBoard,
      players: [
        {
          id: "hero",
          name: "Hero",
          seatIndex: 0,
          position: "BTN_SB" as const,
          isHero: true,
          holeCards: heroNfd,
          stack: 120,
          currentBet: 0,
          totalCommitted: 10,
          folded: false,
          allIn: false,
          actedThisStreet: false,
          shownCards: false,
        },
        {
          id: "bot_1",
          name: "Villain",
          seatIndex: 1,
          position: "BB" as const,
          isHero: false,
          holeCards: null,
          stack: 120,
          currentBet: 80,
          totalCommitted: 90,
          folded: false,
          allIn: false,
          actedThisStreet: true,
          shownCards: false,
        },
      ],
      viewerPlayerId: "hero",
      viewerPosition: "BTN_SB" as const,
      viewerHoleCards: heroNfd,
      legalActions: {
        playerId: "hero",
        canFold: true,
        canCheck: false,
        canCall: true,
        callAmount: 80,
        canLimp: false,
        canBet: false,
        canRaise: true,
        minBetTo: 0,
        minRaiseTo: 120,
        maxBetTo: 120,
        canAllIn: true,
        allInTo: 120,
        legalActions: ["FOLD", "CALL", "RAISE", "ALL_IN"] as ("FOLD" | "CALL" | "RAISE" | "ALL_IN")[],
      },
      actionHistory: [],
      sidePots: [],
      uncalledReturns: [],
      payouts: [],
      winnerIds: [],
      handOver: false,
    };

    const result = solvePostflopSpot(
      mockTurnView,
      { heroRange, villainRange: strongVillainRange },
      { seed: 123 }
    );

    expect(result.evByActionBB.FOLD).toBe(0);
    expect(result.evByActionBB.FOLD!).toBeGreaterThanOrEqual(0);
    expect(result.recommendedAction).toBe("FOLD");
  });

  it("classifies board-made Full House, Quads, and Straight Flush as non-nutted and avoids 90% value-betting 3h4d on KKK99", () => {
    const fhBoard = [c("KS"), c("KH"), c("KD"), c("9C"), c("9S")];
    const fhAnalysis = analyzeHeroDrawsAndMadeHand([c("3H"), c("4D")], fhBoard);
    expect(fhAnalysis.isPlayingBoardOnly).toBe(true);
    expect(fhAnalysis.isNutted).toBe(false);
    expect(fhAnalysis.isStrongMadeHand).toBe(false);
    expect(fhAnalysis.madeCategory).toBe("MID_PAIR");
    expect(fhAnalysis.label).toBe("Board Full House (Split)");

    const quadsBoard = [c("7S"), c("7H"), c("7D"), c("7C"), c("2S")];
    const lowQuads = analyzeHeroDrawsAndMadeHand([c("3H"), c("4D")], quadsBoard);
    expect(lowQuads.isNutted).toBe(false);
    expect(lowQuads.isStrongMadeHand).toBe(false);
    expect(lowQuads.madeCategory).toBe("AIR");

    const aceQuads = analyzeHeroDrawsAndMadeHand([c("AH"), c("4D")], quadsBoard);
    expect(aceQuads.isNutted).toBe(true);
    expect(aceQuads.madeCategory).toBe("MONSTER");

    const sfBoard = [c("AS"), c("KS"), c("QS"), c("JS"), c("TS")];
    const sfAnalysis = analyzeHeroDrawsAndMadeHand([c("2C"), c("3D")], sfBoard);
    expect(sfAnalysis.isPlayingBoardOnly).toBe(true);
    expect(sfAnalysis.isNutted).toBe(false);
    expect(sfAnalysis.isStrongMadeHand).toBe(false);
    expect(sfAnalysis.madeCategory).toBe("MID_PAIR");
    expect(sfAnalysis.label).toBe("Board Straight Flush (Split)");

    // solvePostflopSpot must NOT value-bet 90% with 3h4d on KKK99
    const uniform = createUniformRange();
    const riverView = {
      mode: "1v1" as const,
      handNumber: 2,
      stage: "RIVER" as const,
      bigBlind: 2,
      smallBlind: 1,
      startingStack: 200,
      pot: 20,
      currentBet: 0,
      lastRaiseIncrement: 2,
      toCall: 0,
      effectiveStack: 190,
      buttonSeatIndex: 0,
      activePlayerIndex: 0,
      activePlayerId: "hero",
      board: fhBoard,
      players: [
        {
          id: "hero",
          name: "Hero",
          seatIndex: 0,
          position: "BTN_SB" as const,
          isHero: true,
          holeCards: [c("3H"), c("4D")],
          stack: 190,
          currentBet: 0,
          totalCommitted: 10,
          folded: false,
          allIn: false,
          actedThisStreet: false,
          shownCards: false,
        },
        {
          id: "bot_1",
          name: "Villain",
          seatIndex: 1,
          position: "BB" as const,
          isHero: false,
          holeCards: null,
          stack: 190,
          currentBet: 0,
          totalCommitted: 10,
          folded: false,
          allIn: false,
          actedThisStreet: true,
          shownCards: false,
        },
      ],
      viewerPlayerId: "hero",
      viewerPosition: "BTN_SB" as const,
      viewerHoleCards: [c("3H"), c("4D")],
      legalActions: {
        playerId: "hero",
        canFold: false,
        canCheck: true,
        canCall: false,
        callAmount: 0,
        canLimp: false,
        canBet: true,
        canRaise: false,
        minBetTo: 2,
        minRaiseTo: 0,
        maxBetTo: 190,
        canAllIn: true,
        allInTo: 190,
        legalActions: ["CHECK", "BET", "ALL_IN"] as ("CHECK" | "BET" | "ALL_IN")[],
      },
      actionHistory: [],
      sidePots: [],
      uncalledReturns: [],
      payouts: [],
      winnerIds: [],
      handOver: false,
    };

    const riverRes = solvePostflopSpot(
      riverView,
      { heroRange: uniform, villainRange: uniform },
      { seed: 456 }
    );
    expect(riverRes.freqs.BET ?? 0).toBeLessThan(0.5);
  });

  it("ignores Infinity weights in Float32Array ranges without leaking NaN", () => {
    const board = [c("KS"), c("7D"), c("2C")];
    const hero = [c("AS"), c("AH")];
    const poisonedRange = createUniformRange();
    poisonedRange[0] = Number.POSITIVE_INFINITY;
    poisonedRange[10] = Number.POSITIVE_INFINITY;

    const blocker = calcBlockerScore(hero, poisonedRange, board);
    expect(Number.isFinite(blocker)).toBe(true);

    const eq = computeHandVsRangeEquity(hero, poisonedRange, board, { seed: 42 });
    expect(Number.isFinite(eq)).toBe(true);
    expect(eq).toBeGreaterThan(0.5);

    const adv = computeRangeAdvantage(poisonedRange, createUniformRange(), board, { seed: 42 });
    expect(Number.isFinite(adv.heroRangeEquity)).toBe(true);
    expect(Number.isFinite(adv.villainRangeEquity)).toBe(true);
    expect(Number.isFinite(adv.heroNutShare)).toBe(true);
    expect(Number.isFinite(adv.villainNutShare)).toBe(true);
  });
});

