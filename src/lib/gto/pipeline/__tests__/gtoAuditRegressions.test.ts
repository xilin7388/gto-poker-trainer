import { describe, expect, it } from "vitest";
import type { ActionType, Card, Rank, Suit } from "../../../../types";
import {
  applyAction,
  createTableState,
  getPublicGameView,
  startNewHand,
  type TableState,
} from "../../../engine";
import {
  buildPlainEnglishCoaching,
  evaluateGTOContext,
  gradeHeroAction,
  sampleBotAction,
} from "../index";
import {
  classifyBoardTexture,
  createUniformRange,
  projectRangeToMatrix13x13,
} from "../../postflop";
import { lookupPreflopStrategy } from "../../preflop";
import { isUnopenedPreflopRfi } from "../../../../components/gto/RangeMatrix13x13";

function c(str: string): Card {
  const rank = str[0] as Rank;
  const suit = str[1] as Suit;
  const rankMap: Record<Rank, number> = {
    "2": 2, "3": 3, "4": 4, "5": 5, "6": 6, "7": 7, "8": 8,
    "9": 9, T: 10, J: 11, Q: 12, K: 13, A: 14,
  };
  return { rank, suit, value: rankMap[rank] };
}

function sumTableChips(state: TableState): number {
  const playerChips = state.players.reduce((acc, p) => acc + p.stack, 0);
  return state.handOver ? playerChips : state.pot + playerChips;
}

describe("200-Hand Audit Regression Suite (P0 & P1 Fixes)", () => {
  it("P0-6: caps 4-bet sizing at <=26bb for 75bb-100bb facing 3-bet (fixes Hand #65 $48/24.1bb & 32bb/76bb blowups)", () => {
    const res75 = lookupPreflopStrategy({
      mode: "6max",
      heroPos: "BTN",
      villainPos: "SB",
      scenario: "FACING_3BET",
      hand: "AA",
      effectiveStackBB: 75,
      facingBetBB: 11, // $22 3-bet
    });
    expect(res75.sizingBB).toBeLessThanOrEqual(26);
    expect(res75.sizingBB).toBeGreaterThanOrEqual(22);

    const resOop = lookupPreflopStrategy({
      mode: "6max",
      heroPos: "UTG",
      villainPos: "BTN",
      scenario: "FACING_3BET",
      hand: "AA",
      effectiveStackBB: 100,
      facingBetBB: 10,
    });
    expect(resOop.sizingBB).toBeLessThanOrEqual(26);
  });

  it("P0-6: detects 6-Max Cold vs 3-Bet (BB facing BTN open + SB 3-bet) and tightens A4s instead of 90% continue", () => {
    let state = createTableState({
      mode: "6max",
      smallBlind: 1,
      bigBlind: 2,
      startingStack: 150, // 75bb
      seed: 6501,
    });
    state = startNewHand(state, 6501);

    // Fold UTG, HJ, CO; BTN raises to $5; SB 3-bets to $22; BB holds A4s
    while (!state.handOver) {
      const actor = state.players[state.activePlayerIndex];
      if (actor.position === "UTG" || actor.position === "HJ" || actor.position === "CO") {
        state = applyAction(state, { playerId: actor.id, action: "FOLD" });
      } else if (actor.position === "BTN") {
        state = applyAction(state, { playerId: actor.id, action: "RAISE", amount: 5 });
      } else if (actor.position === "SB") {
        state = applyAction(state, { playerId: actor.id, action: "RAISE", amount: 22 });
      } else if (actor.position === "BB") {
        state = {
          ...state,
          players: state.players.map((p) =>
            p.id === actor.id ? { ...p, holeCards: [c("AS"), c("4S")] } : p
          ),
        };
        const view = getPublicGameView(state, actor.id);
        const gto = evaluateGTOContext(view, { seed: 6501 });
        expect(gto.spotId).toContain("_cold");
        expect(gto.freqs.FOLD ?? 0).toBeGreaterThanOrEqual(0.5);
        expect(gto.explanation).toContain("Cold vs 3-Bet");
        break;
      }
    }
  });

  it("P0-1: does NOT cross-map ALL_IN <-> RAISE when not covered (100bb shove reports 0% freq)", () => {
    let state = createTableState({
      mode: "1v1",
      smallBlind: 1,
      bigBlind: 2,
      startingStack: 200,
      seed: 9101,
    });
    state = startNewHand(state, 9101);
    const sb = state.players[state.activePlayerIndex];
    state = {
      ...state,
      players: state.players.map((p) =>
        p.id === sb.id ? { ...p, holeCards: [c("KS"), c("9D")] } : p
      ),
    };
    const view = getPublicGameView(state, sb.id);
    const gto = evaluateGTOContext(view, { seed: 9101 });
    expect(gto.recommendedAction).toBe("RAISE");

    const grade = gradeHeroAction(
      view,
      { playerId: sb.id, action: "ALL_IN", amount: 200 },
      gto,
      { strictness: "beginner" }
    );
    expect(grade.actionFrequency).toBe(0);
    expect(grade.tier).toBe("BLUNDER");

    const coaching = buildPlainEnglishCoaching(
      view,
      { playerId: sb.id, action: "ALL_IN", amount: 200 },
      gto,
      grade
    );
    expect(coaching.headline).not.toContain("Valid mixed line");
  });

  it("P0-2: Beginner Mode applies BB floor so tiny -0.20bb preflop mistakes are not labeled BLUNDER", () => {
    let state = createTableState({
      mode: "6max",
      smallBlind: 1,
      bigBlind: 2,
      startingStack: 200,
      seed: 9102,
    });
    state = startNewHand(state, 9102);
    const utg = state.players[state.activePlayerIndex];
    const view = getPublicGameView(state, utg.id);
    const syntheticGto = {
      street: "PREFLOP" as const,
      spotId: "6max_100bb_rfi_UTG",
      recommendedAction: "FOLD" as const,
      recommendedSizingBB: 0,
      freqs: { FOLD: 0.98, RAISE: 0.02 },
      evByActionBB: { FOLD: 0, RAISE: -0.22 },
      potOdds: 0,
      mdf: 1,
      spr: 66.67,
      explanation: "Synthetic preflop test.",
      sourceTag: "test",
    };
    const grade = gradeHeroAction(
      view,
      { playerId: utg.id, action: "RAISE", amount: 5 },
      syntheticGto,
      { strictness: "beginner" }
    );
    expect(grade.tier).not.toBe("BLUNDER");
  });

  it("P0-4: isUnopenedPreflopRfi distinguishes unopened RFI from FACING_RFI", () => {
    expect(isUnopenedPreflopRfi("PREFLOP", "6max_100bb_rfi_UTG")).toBe(true);
    expect(isUnopenedPreflopRfi("PREFLOP", "hu_100bb_rfi_BTN_SB")).toBe(true);
    expect(isUnopenedPreflopRfi("PREFLOP", "6max_100bb_facingRfi_BB_vs_BTN")).toBe(false);
    expect(isUnopenedPreflopRfi("PREFLOP", "hu_100bb_facingRfi_BB_vs_BTN_SB")).toBe(false);
    expect(isUnopenedPreflopRfi("FLOP", "postflop_6max_flop_BB_OOP_2way")).toBe(false);
  });

  it("P0-8: caps opponent all-in excess in preflop/postflop SPR, Pot Odds, and MDF math", () => {
    let state = createTableState({
      mode: "1v1",
      smallBlind: 1,
      bigBlind: 2,
      startingStack: 200,
      seed: 9108,
    });
    state = startNewHand(state, 9108);
    // Give SB $973 and BB $27, then SB shoves all-in
    const sb = state.players[state.activePlayerIndex];
    const bbPlayer = state.players.find((p) => p.id !== sb.id)!;
    state = {
      ...state,
      players: state.players.map((p) =>
        p.id === sb.id ? { ...p, stack: 972 } : { ...p, stack: 25 }
      ),
    };
    state = applyAction(state, { playerId: sb.id, action: "ALL_IN" });
    const bbView = getPublicGameView(state, bbPlayer.id);
    const gto = evaluateGTOContext(bbView, { seed: 9108 });
    // Effective pot is $27+$27 = $54 (toCall $25 into $29 effective pot -> potOdds ~46.3%, MDF ~7.4%+, NOT 1.2%!)
    expect(gto.mdf).toBeGreaterThan(0.05);
    expect(gto.spr).toBeGreaterThan(0.5);
  });

  it("P1-7: classifies Turn/River 3-flush board (8♥ 2♥ 3♣ A♥) as MONOTONE", () => {
    const tex = classifyBoardTexture([c("8H"), c("2H"), c("3C"), c("AH")]);
    expect(tex.suitTexture).toBe("MONOTONE");
    expect(tex.textureTag.toLowerCase()).toContain("monotone");
  });

  it("P1-1 / P1-3 / P1-9: plainEnglishCoach uses Title Case gerund headings, clean grammar, and no River implied-odds/c-bet contradictions", () => {
    let state = createTableState({
      mode: "1v1",
      smallBlind: 1,
      bigBlind: 2,
      startingStack: 200,
      seed: 9110,
    });
    state = startNewHand(state, 9110);
    const sb = state.players[state.activePlayerIndex];
    const bbPlayer = state.players.find((p) => p.id !== sb.id)!;
    state = applyAction(state, { playerId: sb.id, action: "RAISE", amount: 5 });
    state = applyAction(state, { playerId: bbPlayer.id, action: "CALL" });
    // Advance to river
    state = applyAction(state, { playerId: bbPlayer.id, action: "CHECK" });
    state = applyAction(state, { playerId: sb.id, action: "CHECK" });
    state = applyAction(state, { playerId: bbPlayer.id, action: "CHECK" });
    state = applyAction(state, { playerId: sb.id, action: "CHECK" });
    expect(state.stage).toBe("RIVER");

    const view = getPublicGameView(state, bbPlayer.id);
    const gto = evaluateGTOContext(view, { seed: 9110 });
    expect(gto.explanation).not.toContain("Baseline c-bet");

    const grade = gradeHeroAction(
      view,
      { playerId: bbPlayer.id, action: "CHECK" },
      gto,
      { strictness: "beginner" }
    );
    const coaching = buildPlainEnglishCoaching(
      view,
      { playerId: bbPlayer.id, action: "CHECK" },
      gto,
      grade
    );
    expect(coaching.whyHeading).not.toMatch(/Why (FOLD|CHECK|CALL|BET|RAISE) /);
    expect(coaching.whyHeading).not.toContain("Right Call");
    for (const b of coaching.whyBullets) {
      expect(b.body).not.toContain("a Two Pair");
      expect(b.body).not.toContain("future cards");
    }
  });

  it("Sizing Feedback: betting 2x too big postflop grades MISTAKE and gives distinct oversized coaching vs exact GTO bet", () => {
    let state = createTableState({
      mode: "1v1",
      smallBlind: 1,
      bigBlind: 2,
      startingStack: 200,
      seed: 9201,
    });
    state = startNewHand(state, 9201);
    const sb = state.players[state.activePlayerIndex];
    const bbPlayer = state.players.find((p) => p.id !== sb.id)!;
    state = applyAction(state, { playerId: sb.id, action: "RAISE", amount: 10 });
    state = applyAction(state, { playerId: bbPlayer.id, action: "CALL" });
    // Flop pot = $20 (10bb)
    const view = getPublicGameView(state, bbPlayer.id);
    const syntheticGto = {
      street: "FLOP" as const,
      spotId: "postflop_1v1_flop_BB_OOP_2way",
      recommendedAction: "BET" as const,
      recommendedSizingBB: 3.0, // $6 (30% pot)
      freqs: { BET: 0.78, CHECK: 0.22 },
      evByActionBB: { BET: 5.2, CHECK: 4.9 },
      potOdds: 0,
      mdf: 1,
      spr: 9.5,
      handEquity: 0.68,
      explanation: "Synthetic flop bet spot.",
      sourceTag: "test",
    };

    const exactGrade = gradeHeroAction(
      view,
      { playerId: bbPlayer.id, action: "BET", amount: 6 },
      syntheticGto,
      { strictness: "beginner" }
    );
    const exactCoach = buildPlainEnglishCoaching(
      view,
      { playerId: bbPlayer.id, action: "BET", amount: 6 },
      syntheticGto,
      exactGrade
    );
    expect(exactGrade.tier).toBe("OPTIMAL");
    expect(exactCoach.headline).toContain("Nice flop play");

    const doubleGrade = gradeHeroAction(
      view,
      { playerId: bbPlayer.id, action: "BET", amount: 12 },
      syntheticGto,
      { strictness: "beginner" }
    );
    const doubleCoach = buildPlainEnglishCoaching(
      view,
      { playerId: bbPlayer.id, action: "BET", amount: 12 },
      syntheticGto,
      doubleGrade
    );
    expect(doubleGrade.tier).not.toBe("OPTIMAL");
    expect(doubleCoach.headline).toContain("Right action, too big");
    expect(doubleCoach.headline).toContain("2.0×");
    expect(doubleCoach.whyBullets[0].title.toLowerCase()).toContain("too large");
    expect(doubleCoach.headline).not.toBe(exactCoach.headline);

    const halfGrade = gradeHeroAction(
      view,
      { playerId: bbPlayer.id, action: "BET", amount: 3 },
      syntheticGto,
      { strictness: "beginner" }
    );
    const halfCoach = buildPlainEnglishCoaching(
      view,
      { playerId: bbPlayer.id, action: "BET", amount: 3 },
      syntheticGto,
      halfGrade
    );
    expect(halfCoach.headline).toContain("Right action, too small");
    expect(halfCoach.whyBullets[0].title.toLowerCase()).toContain("too small");
  });

  it("Sizing Feedback: raising 2x too big preflop produces oversized raise coaching instead of generic Well played", () => {
    let state = createTableState({
      mode: "6max",
      smallBlind: 1,
      bigBlind: 2,
      startingStack: 200,
      seed: 9202,
    });
    state = startNewHand(state, 9202);
    const utg = state.players[state.activePlayerIndex];
    state = {
      ...state,
      players: state.players.map((p) =>
        p.id === utg.id ? { ...p, holeCards: [c("AS"), c("AH")] } : p
      ),
    };
    const view = getPublicGameView(state, utg.id);
    const gto = evaluateGTOContext(view, { seed: 9202 });
    expect(gto.recommendedAction).toBe("RAISE");

    const bigGrade = gradeHeroAction(
      view,
      { playerId: utg.id, action: "RAISE", amount: 12 },
      gto,
      { strictness: "beginner" }
    );
    const bigCoach = buildPlainEnglishCoaching(
      view,
      { playerId: utg.id, action: "RAISE", amount: 12 },
      gto,
      bigGrade
    );
    expect(bigCoach.headline).toContain("Right action, too big");
    expect(bigCoach.whyBullets[0].title.toLowerCase()).toContain("too large");
  });

  it("Stack Awareness: postflop sizing caps cleanly against a short-stacked opponent's effective stack", () => {
    let state = createTableState({
      mode: "1v1",
      smallBlind: 1,
      bigBlind: 2,
      startingStack: 200,
      seed: 9203,
    });
    state = startNewHand(state, 9203);
    const sb = state.players[state.activePlayerIndex];
    const bbPlayer = state.players.find((p) => p.id !== sb.id)!;
    state = applyAction(state, { playerId: sb.id, action: "RAISE", amount: 10 });
    state = applyAction(state, { playerId: bbPlayer.id, action: "CALL" });
    // Hero (BB) has $190, Villain (SB) only has $16 left -> effectiveStack = $16
    state = {
      ...state,
      players: state.players.map((p) =>
        p.id === sb.id ? { ...p, stack: 16 } : { ...p, holeCards: [c("AS"), c("AH")] }
      ),
    };
    const view = getPublicGameView(state, bbPlayer.id);
    expect(view.effectiveStack).toBe(16);
    const gto = evaluateGTOContext(view, { seed: 9203 });
    expect(gto.recommendedSizingBB * view.bigBlind).toBeLessThanOrEqual(16.5);
  });
});

describe("1,000-Hand Headless Fuzz & GTO Invariant Simulation (500 6-Max + 500 1v1)", () => {
  it("simulates 500 6-Max Ring hands across 100BB/40BB/20BB/10BB with zero invariant violations", () => {
    const stackDepths = [100, 40, 20, 10];
    let totalDecisions = 0;

    for (let h = 0; h < 500; h++) {
      const stackBB = stackDepths[h % stackDepths.length];
      const seed = 100000 + h * 137;
      let state = createTableState({
        mode: "6max",
        smallBlind: 1,
        bigBlind: 2,
        startingStack: stackBB * 2,
        seed,
      });
      state = startNewHand(state, seed);
      const initialChips = sumTableChips(state);

      let safety = 0;
      while (!state.handOver && safety < 120) {
        safety++;
        const actor = state.players[state.activePlayerIndex];
        const view = getPublicGameView(state, actor.id);
        const gto = evaluateGTOContext(view, { seed: seed + safety * 19, mcSamples: 60 });

        // Invariant 1: Legal & finite frequencies summing to 1.0
        const freqVals = Object.values(gto.freqs).filter((v): v is number => typeof v === "number");
        const freqSum = freqVals.reduce((a, b) => a + b, 0);
        expect(freqSum).toBeGreaterThan(0.99);
        expect(freqSum).toBeLessThan(1.01);
        expect(Number.isFinite(gto.spr)).toBe(true);
        expect(gto.spr).toBeGreaterThanOrEqual(0);

        // Invariant 2: Legal sizing bounds on postflop BET/RAISE
        if (view.stage !== "PREFLOP" && (gto.recommendedAction === "BET" || gto.recommendedAction === "RAISE")) {
          const recChips = Math.round(gto.recommendedSizingBB * view.bigBlind);
          const minTo = gto.recommendedAction === "BET"
            ? (view.legalActions?.minBetTo ?? view.bigBlind)
            : (view.legalActions?.minRaiseTo ?? view.bigBlind);
          const maxTo = view.legalActions?.maxBetTo ?? Number.POSITIVE_INFINITY;
          expect(recChips).toBeGreaterThanOrEqual(minTo - 1);
          expect(recChips).toBeLessThanOrEqual(maxTo + 1);
        }

        // Invariant 3: River never mentions Baseline c-bet
        if (view.stage === "RIVER") {
          expect(gto.explanation).not.toContain("Baseline c-bet");
        }

        // Invariant 4: Passive preflop recommendations never print "at X.Xbb sizing"
        if (view.stage === "PREFLOP" && (gto.recommendedAction === "FOLD" || gto.recommendedAction === "CALL" || gto.recommendedAction === "CHECK" || gto.recommendedAction === "LIMP")) {
          expect(gto.explanation).not.toContain("sizing.");
        }

        const decision = sampleBotAction(view, { seed: seed + safety * 31 });
        const heroInput = {
          playerId: actor.id,
          action: decision.action as ActionType,
          amount: decision.totalBet ?? decision.amount,
        };

        // Audit Hero (seat 0) decisions with both Beginner & Pro grading + plainEnglishCoach
        if (actor.seatIndex === 0) {
          totalDecisions++;
          const strictness = h % 2 === 0 ? "beginner" : "pro";
          const grade = gradeHeroAction(view, heroInput, gto, { strictness });
          expect(Number.isFinite(grade.evLossBB)).toBe(true);
          expect(grade.evLossBB).toBeGreaterThanOrEqual(0);

          const coaching = buildPlainEnglishCoaching(view, heroInput, gto, grade);
          expect(coaching.headline.length).toBeGreaterThan(10);
          expect(coaching.whyHeading).not.toMatch(/Why (FOLD|CHECK|CALL|BET|RAISE) /);
          expect(coaching.whyHeading).not.toContain("Right Call");
          if (grade.tier !== "OPTIMAL") {
            expect(coaching.headline).not.toContain("Valid mixed line");
          }
          for (const b of coaching.whyBullets) {
            expect(b.body).not.toContain("a Two Pair");
            if (view.stage === "RIVER") {
              expect(b.body).not.toContain("future cards");
              expect(b.body).not.toContain("implied odds");
            }
          }
        }

        state = applyAction(state, heroInput);
        expect(sumTableChips(state)).toBe(initialChips);
      }

      expect(state.handOver).toBe(true);
      expect(sumTableChips(state)).toBe(initialChips);
    }

    expect(totalDecisions).toBeGreaterThan(400);
  }, 30000);

  it("simulates 500 1v1 Heads-Up hands across 100BB/40BB/20BB/10BB with zero invariant violations", () => {
    const stackDepths = [100, 40, 20, 10];
    let totalDecisions = 0;

    for (let h = 0; h < 500; h++) {
      const stackBB = stackDepths[h % stackDepths.length];
      const seed = 200000 + h * 149;
      let state = createTableState({
        mode: "1v1",
        smallBlind: 1,
        bigBlind: 2,
        startingStack: stackBB * 2,
        seed,
      });
      state = startNewHand(state, seed);
      const initialChips = sumTableChips(state);

      let safety = 0;
      while (!state.handOver && safety < 120) {
        safety++;
        const actor = state.players[state.activePlayerIndex];
        const view = getPublicGameView(state, actor.id);
        const gto = evaluateGTOContext(view, { seed: seed + safety * 23, mcSamples: 60 });

        // Invariant 1: 1v1 BB facing limp NEVER folds
        if (view.stage === "PREFLOP" && actor.position === "BB" && view.toCall === 0) {
          expect(gto.freqs.FOLD ?? 0).toBe(0);
        }

        // Invariant 2: Legal & finite frequencies summing to 1.0
        const freqVals = Object.values(gto.freqs).filter((v): v is number => typeof v === "number");
        const freqSum = freqVals.reduce((a, b) => a + b, 0);
        expect(freqSum).toBeGreaterThan(0.99);
        expect(freqSum).toBeLessThan(1.01);

        const decision = sampleBotAction(view, { seed: seed + safety * 37 });
        const heroInput = {
          playerId: actor.id,
          action: decision.action as ActionType,
          amount: decision.totalBet ?? decision.amount,
        };

        if (actor.seatIndex === 0) {
          totalDecisions++;
          const strictness = h % 2 === 0 ? "beginner" : "pro";
          const grade = gradeHeroAction(view, heroInput, gto, { strictness });
          const coaching = buildPlainEnglishCoaching(view, heroInput, gto, grade);
          expect(coaching.headline).not.toContain("multiway pot");
          expect(coaching.headline).not.toContain("to the blinds");
          expect(coaching.headline).not.toContain("Button/SB (1v1) in heads-up (1v1)");
          expect(coaching.whyHeading).not.toMatch(/Why (FOLD|CHECK|CALL|BET|RAISE) /);
          if (grade.tier !== "OPTIMAL") {
            expect(coaching.headline).not.toContain("Valid mixed line");
          }
          for (const b of coaching.whyBullets) {
            expect(b.body).not.toContain("a Two Pair");
            if (view.stage === "RIVER") {
              expect(b.body).not.toContain("future cards");
              expect(b.body).not.toContain("implied odds");
            }
          }
        }

        state = applyAction(state, heroInput);
        expect(sumTableChips(state)).toBe(initialChips);
      }

      expect(state.handOver).toBe(true);
      expect(sumTableChips(state)).toBe(initialChips);
    }

    expect(totalDecisions).toBeGreaterThan(500);
  }, 30000);

  it("Postflop Live 13x13 Projection: removes dead board cards, conserves combos, and omits DRAW on River", () => {
    const flopBoard: Card[] = [c("AS"), c("KH"), c("7D")];
    const flopProj = projectRangeToMatrix13x13(createUniformRange(), flopBoard);

    // 49 remaining cards => C(49, 2) = 1,176 unblocked combos
    expect(flopProj.totalUnblockedDeckCombos).toBe(1176);
    expect(Math.round(flopProj.totalLiveCombos)).toBe(1176);
    expect(flopProj.rangePctOfDeck).toBe(100);

    // AA has As on board -> only 3 combos remain (AhAd, AhAc, AdAc), classified as MONSTER (Set of Aces)
    expect(flopProj.cells["AA"].unblockedCombos).toBe(3);
    expect(Math.round(flopProj.cells["AA"].weightSum)).toBe(3);
    expect(flopProj.cells["AA"].category).toBe("MONSTER");

    // AKs has As and Kh on board -> AcKc and AdKd survive (2 combos), classified as MONSTER (Two Pair)
    expect(flopProj.cells["AKs"].unblockedCombos).toBe(2);
    expect(flopProj.cells["AKs"].category).toBe("MONSTER");

    // On a 5-card River board, no hand may be categorized as DRAW
    const riverBoard: Card[] = [c("AS"), c("KH"), c("7D"), c("2C"), c("9S")];
    const riverProj = projectRangeToMatrix13x13(createUniformRange(), riverBoard);
    // 47 remaining cards => C(47, 2) = 1,081 unblocked combos
    expect(riverProj.totalUnblockedDeckCombos).toBe(1081);
    for (const cell of Object.values(riverProj.cells)) {
      expect(cell.category).not.toBe("DRAW");
    }
  });

  it("Postflop evaluateGTOContext returns finite heroNutShare, villainNutShare, and villainRangeCategories", () => {
    let state = createTableState({
      mode: "1v1",
      smallBlind: 1,
      bigBlind: 2,
      startingStack: 200,
      seed: 4242,
    });
    state = startNewHand(state, 4242);
    // Play preflop to reach Flop (call + check)
    let safety = 0;
    while (state.stage === "PREFLOP" && !state.handOver && safety < 10) {
      safety++;
      const actor = state.players[state.activePlayerIndex];
      const view = getPublicGameView(state, actor.id);
      const action: ActionType = view.toCall > 0 ? "CALL" : "CHECK";
      state = applyAction(state, { playerId: actor.id, action });
    }
    expect(state.stage).toBe("FLOP");
    const actor = state.players[state.activePlayerIndex];
    const flopView = getPublicGameView(state, actor.id);
    const res = evaluateGTOContext(flopView, { seed: 4242, mcSamples: 80 });

    expect(typeof res.heroNutShare).toBe("number");
    expect(typeof res.villainNutShare).toBe("number");
    expect(res.heroNutShare).toBeGreaterThanOrEqual(0);
    expect(res.heroNutShare).toBeLessThanOrEqual(1);
    expect(res.villainNutShare).toBeGreaterThanOrEqual(0);
    expect(res.villainNutShare).toBeLessThanOrEqual(1);
    expect(res.villainRangeCategories).toBeDefined();
    const vCat = res.villainRangeCategories!;
    const sum = vCat.overpairs + vCat.topPairs + vCat.midPairs + vCat.draws + vCat.air;
    expect(sum).toBeGreaterThanOrEqual(99);
    expect(sum).toBeLessThanOrEqual(101);
  });

  it("6-Max SB vs BB Q7o limp scales 0.5bb complete EV loss realistically (<=0.14bb) and avoids 'multiway pot' copy", () => {
    let state = createTableState({
      mode: "6max",
      smallBlind: 1,
      bigBlind: 2,
      startingStack: 180,
      seed: 7878,
    });
    state = startNewHand(state, 7878);
    // Fold UTG, HJ, CO, BTN so it's folded to SB vs BB
    for (let i = 0; i < 4; i++) {
      const actor = state.players[state.activePlayerIndex];
      state = applyAction(state, { playerId: actor.id, action: "FOLD" });
    }
    const sbPlayer = state.players[state.activePlayerIndex];
    expect(sbPlayer.position).toBe("SB");
    // Give SB Q♣ 7♦
    const patched: TableState = {
      ...state,
      players: state.players.map((p) =>
        p.id === sbPlayer.id ? { ...p, holeCards: [c("QC"), c("7D")] } : p
      ),
    };
    const sbView = getPublicGameView(patched, sbPlayer.id);
    const gto = evaluateGTOContext(sbView, { seed: 7878 });
    const limpInput = { playerId: sbPlayer.id, action: "LIMP" as ActionType, amount: 2 };
    const grade = gradeHeroAction(sbView, limpInput, gto, { strictness: "beginner" });
    expect(grade.evLossBB).toBeGreaterThan(0);
    expect(grade.evLossBB).toBeLessThanOrEqual(0.14);

    // Raising a 100%-fold hand must lose strictly MORE EV than limping it (never closer to optimal!)
    const raiseInput = { playerId: sbPlayer.id, action: "RAISE" as ActionType, amount: 5 };
    const raiseGrade = gradeHeroAction(sbView, raiseInput, gto, { strictness: "beginner" });
    expect(raiseGrade.evLossBB).toBeGreaterThan(grade.evLossBB);
    expect(raiseGrade.tier).not.toBe("OPTIMAL");

    const coaching = buildPlainEnglishCoaching(sbView, limpInput, gto, grade);
    expect(coaching.headline).not.toContain("multiway pot");
  });

  it("All-Action Messaging & EV Consistency Audit: zero badge/headline/EV contradictions across 160 hands (Beginner & Pro)", () => {
    const stacks = [100, 40, 20, 10] as const;
    const violations: string[] = [];

    for (const mode of ["6max", "1v1"] as const) {
      for (let h = 0; h < 80; h++) {
        const stackBB = stacks[h % stacks.length];
        const seed = (mode === "6max" ? 500000 : 700000) + h * 173;
        let state = createTableState({
          mode,
          smallBlind: 1,
          bigBlind: 2,
          startingStack: stackBB * 2,
          seed,
        });
        state = startNewHand(state, seed);

        let safety = 0;
        while (!state.handOver && safety < 80) {
          safety++;
          const actor = state.players[state.activePlayerIndex];
          const view = getPublicGameView(state, actor.id);
          const gto = evaluateGTOContext(view, { seed: seed + safety * 19, mcSamples: 40 });

          if (actor.seatIndex === 0 && view.legalActions) {
            const la = view.legalActions;
            const bb = view.bigBlind;
            const candidates: Array<{ action: ActionType; amount?: number }> = [];
            if (la.canFold) candidates.push({ action: "FOLD" });
            if (la.canCheck) candidates.push({ action: "CHECK" });
            if (la.canCall) {
              const isLimp = view.stage === "PREFLOP" && view.currentBet === bb && view.toCall > 0;
              candidates.push({ action: isLimp ? "LIMP" : "CALL", amount: view.currentBet });
            }
            if (la.canBet) {
              const gtoAmt = Math.max(la.minBetTo, Math.min(la.maxBetTo, Math.round(gto.recommendedSizingBB * bb) || la.minBetTo));
              candidates.push({ action: "BET", amount: gtoAmt });
              const bigAmt = Math.min(la.maxBetTo, Math.max(la.minBetTo, gtoAmt * 2));
              if (bigAmt > gtoAmt * 1.45) candidates.push({ action: "BET", amount: bigAmt });
            }
            if (la.canRaise) {
              const gtoAmt = Math.max(la.minRaiseTo, Math.min(la.maxBetTo, Math.round(gto.recommendedSizingBB * bb) || la.minRaiseTo));
              candidates.push({ action: "RAISE", amount: gtoAmt });
            }
            if (la.canAllIn) candidates.push({ action: "ALL_IN", amount: la.allInTo });

            for (const strictness of ["beginner", "pro"] as const) {
              for (const cand of candidates) {
                const inp = { playerId: actor.id, action: cand.action, amount: cand.amount };
                const grade = gradeHeroAction(view, inp, gto, { strictness });
                const coaching = buildPlainEnglishCoaching(view, inp, gto, grade);
                const isClose =
                  (grade.tier === "OPTIMAL" || grade.tier === "INACCURACY") &&
                  cand.action !== grade.optimalAction &&
                  grade.actionFrequency < 0.1;
                const badge = isClose ? "CLOSE" : grade.tier === "INACCURACY" ? "OPTIMAL" : grade.tier;
                const hl = coaching.headline;
                const allBodies = coaching.whyBullets.map((b) => `${b.title}: ${b.body}`).join(" | ");
                const allAdj = coaching.quickAdjustments.map((b) => `${b.title}: ${b.body}`).join(" | ");

                if (badge === "OPTIMAL" && /^(Right action, too big|Right action, too small|Right action, off-tree|Close in EV, but off-strategy|Too tight|Don't fold)/i.test(hl)) {
                  violations.push(`OPTIMAL_SCOLD: ${hl}`);
                }
                if (badge === "CLOSE" && /^(Valid mixed|Well played|Nice |Solid play|Good play|Good discipline)/i.test(hl)) {
                  violations.push(`CLOSE_PRAISE: ${hl}`);
                }
                if ((badge === "MISTAKE" || badge === "BLUNDER") && /^(Valid mixed|Well played|Nice |Solid play|Good play|Good discipline)/i.test(hl)) {
                  violations.push(`MISTAKE_PRAISE: ${hl}`);
                }
                if (grade.optimalAction === "FOLD" && /enough equity to continue profitably/i.test(allBodies)) {
                  violations.push(`FOLD_EQUITY_CONTRADICTION: ${allBodies}`);
                }
                if (view.stage === "RIVER" && /future cards|implied odds|later streets/i.test(`${hl} ${allBodies} ${allAdj}`)) {
                  violations.push(`RIVER_FUTURE_STREETS: ${allBodies}`);
                }
                if (view.players.filter((p) => !p.folded).length <= 2 && /multiway|players behind/i.test(`${hl} ${allBodies} ${allAdj}`)) {
                  violations.push(`HU_MULTIWAY: ${hl} | ${allBodies} | ${allAdj}`);
                }
              }
            }
          }

          const decision = sampleBotAction(view, { seed: seed + safety * 31 });
          state = applyAction(state, {
            playerId: actor.id,
            action: decision.action,
            amount: decision.totalBet ?? decision.amount,
          });
        }
      }
    }

    expect(violations).toEqual([]);
  }, 30000);
});
