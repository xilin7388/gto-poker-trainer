import { describe, expect, it } from "vitest";
import type { Card, Rank, Suit } from "../../../../types";
import {
  applyAction,
  createTableState,
  getPublicGameView,
  startNewHand,
  type TableState,
} from "../../../engine";
import {
  createPrng,
  evaluateGTOContext,
  gradeHeroAction,
  reconstructPlayerRange,
  sampleBotAction,
  sampleCategorical,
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

function sumTableChips(state: TableState): number {
  const playerChips = state.players.reduce((acc, p) => acc + p.stack, 0);
  return state.handOver ? playerChips : state.pot + playerChips;
}

describe("Deterministic PRNG & Categorical Sampler", () => {
  it("replays identical sequences for identical seeds", () => {
    const r1 = createPrng(20261212);
    const r2 = createPrng(20261212);
    for (let i = 0; i < 25; i++) {
      expect(r1()).toBe(r2());
    }

    const s1 = sampleCategorical({ FOLD: 0.2, CALL: 0.5, RAISE: 0.3 }, createPrng(77));
    const s2 = sampleCategorical({ FOLD: 0.2, CALL: 0.5, RAISE: 0.3 }, createPrng(77));
    expect(s1).toEqual(s2);
  });
});

describe("Bot Policy Simulation (200+ Seeded 6-Max & 1v1 HU Hands)", () => {
  it("plays 200 seeded 6-Max 100bb hands with 100% legality, chip conservation, and realistic VPIP", () => {
    let state = createTableState({
      mode: "6max",
      smallBlind: 1,
      bigBlind: 2,
      startingStack: 200,
      seed: 1001,
    });

    let totalPreflopRfiSpots = 0;
    let totalPreflopOpens = 0;
    let totalActions = 0;

    for (let h = 0; h < 200; h++) {
      state = startNewHand(state, 1001 + h);
      const initialChips = sumTableChips(state);
      let steps = 0;

      while (!state.handOver) {
        steps++;
        expect(steps).toBeLessThanOrEqual(80);
        const actor = state.players[state.activePlayerIndex];
        const view = getPublicGameView(state, actor.id);
        const decision = sampleBotAction(view, { seed: 5000 + h * 100 + steps });

        // Never fold when checking is free
        if (view.toCall === 0) {
          expect(decision.action).not.toBe("FOLD");
        }

        if (state.stage === "PREFLOP" && state.currentBet === state.config.bigBlind && actor.position !== "BB") {
          totalPreflopRfiSpots++;
          if (decision.action === "RAISE" || decision.action === "ALL_IN") {
            totalPreflopOpens++;
          }
        }

        state = applyAction(state, {
          playerId: actor.id,
          action: decision.action,
          amount: decision.amount,
        });
        totalActions++;
      }

      expect(sumTableChips(state)).toBe(initialChips);
    }

    expect(totalActions).toBeGreaterThan(500);
    const openRate = totalPreflopOpens / Math.max(1, totalPreflopRfiSpots);
    // Genuine 6-max RFI open rate across all seats should be well above legacy ~4% and below 60%
    expect(openRate).toBeGreaterThan(0.12);
    expect(openRate).toBeLessThan(0.55);
  }, 20_000);

  it("plays 200 seeded 1v1 HU 100bb hands with 100% chip conservation and mixed raise/limp/fold", () => {
    let state = createTableState({
      mode: "1v1",
      smallBlind: 1,
      bigBlind: 2,
      startingStack: 200,
      seed: 2002,
    });

    let sbDecisions = 0;
    let sbRaises = 0;
    let sbLimps = 0;
    let sbFolds = 0;

    for (let h = 0; h < 200; h++) {
      state = startNewHand(state, 2002 + h);
      const initialChips = sumTableChips(state);
      let steps = 0;

      while (!state.handOver) {
        steps++;
        expect(steps).toBeLessThanOrEqual(80);
        const actor = state.players[state.activePlayerIndex];
        const view = getPublicGameView(state, actor.id);
        const decision = sampleBotAction(view, { seed: 9000 + h * 100 + steps });

        if (view.toCall === 0) {
          expect(decision.action).not.toBe("FOLD");
        }

        if (state.stage === "PREFLOP" && steps === 1 && actor.position === "BTN_SB") {
          sbDecisions++;
          if (decision.action === "RAISE" || decision.action === "ALL_IN") sbRaises++;
          else if (decision.action === "LIMP" || decision.action === "CALL") sbLimps++;
          else if (decision.action === "FOLD") sbFolds++;
        }

        state = applyAction(state, {
          playerId: actor.id,
          action: decision.action,
          amount: decision.amount,
        });
      }

      expect(sumTableChips(state)).toBe(initialChips);
    }

    expect(sbDecisions).toBe(200);
    // Eliminates legacy HU "never-fold" bug AND verifies true HU mixed raise + limp + fold!
    expect(sbFolds).toBeGreaterThan(0);
    expect(sbLimps).toBeGreaterThan(10);
    expect(sbRaises).toBeGreaterThan(60);
    const vpip = (sbRaises + sbLimps) / sbDecisions;
    expect(vpip).toBeGreaterThan(0.70);
    expect(vpip).toBeLessThan(0.98);
  }, 20_000);
});

describe("Hero 4-Tier Grader & Zero Hidden-Card Leakage", () => {
  it("grades folding AA preflop as BLUNDER, raising AA as OPTIMAL, and free BB check as OPTIMAL", () => {
    let state = createTableState({
      mode: "1v1",
      smallBlind: 1,
      bigBlind: 2,
      startingStack: 200,
      seed: 42,
    });
    state = startNewHand(state, 42);

    const sb = state.players[state.activePlayerIndex];
    // Force SB hole cards to AA
    const forcedState: TableState = {
      ...state,
      players: state.players.map((p) =>
        p.id === sb.id ? { ...p, holeCards: [c("AS"), c("AH")] } : p
      ),
    };
    const sbView = getPublicGameView(forcedState, sb.id);
    const gto = evaluateGTOContext(sbView, { seed: 42 });

    const foldGrade = gradeHeroAction(sbView, { playerId: sb.id, action: "FOLD" }, gto);
    expect(foldGrade.tier).toBe("BLUNDER");
    expect(foldGrade.evLossBB).toBeGreaterThanOrEqual(2.0);

    const raiseGrade = gradeHeroAction(
      sbView,
      { playerId: sb.id, action: "RAISE", amount: Math.round(gto.recommendedSizingBB * 2) },
      gto
    );
    expect(raiseGrade.tier).toBe("OPTIMAL");
    expect(raiseGrade.evLossBB).toBeLessThan(0.5);

    // Sizing snapping within ±15% pot
    const snappedRaiseGrade = gradeHeroAction(
      sbView,
      {
        playerId: sb.id,
        action: "RAISE",
        amount: Math.round(gto.recommendedSizingBB * 2) + 0.2,
      },
      gto
    );
    expect(snappedRaiseGrade.tier).toBe("OPTIMAL");

    // SB limps -> BB free check should be OPTIMAL
    const afterLimp = applyAction(forcedState, { playerId: sb.id, action: "LIMP" });
    const bbPlayer = afterLimp.players[afterLimp.activePlayerIndex];
    const bbForced: TableState = {
      ...afterLimp,
      players: afterLimp.players.map((p) =>
        p.id === bbPlayer.id ? { ...p, holeCards: [c("9D"), c("4C")] } : p
      ),
    };
    const bbView = getPublicGameView(bbForced, bbPlayer.id);
    const bbCheckGrade = gradeHeroAction(bbView, { playerId: bbPlayer.id, action: "CHECK" });
    expect(bbCheckGrade.tier).toBe("OPTIMAL");

    // Folding when toCall === 0 is always BLUNDER
    const bbIllegalFoldGrade = gradeHeroAction(bbView, { playerId: bbPlayer.id, action: "FOLD" });
    expect(bbIllegalFoldGrade.tier).toBe("BLUNDER");
  });

  it("produces bit-for-bit identical GTO & bot decisions when opponent hidden cards are swapped", () => {
    let state = createTableState({
      mode: "1v1",
      smallBlind: 1,
      bigBlind: 2,
      startingStack: 200,
      seed: 333,
    });
    state = startNewHand(state, 333);

    // Advance to flop cleanly
    const sb = state.players[state.activePlayerIndex];
    state = applyAction(state, { playerId: sb.id, action: "LIMP" });
    const bb = state.players[state.activePlayerIndex];
    state = applyAction(state, { playerId: bb.id, action: "CHECK" });
    expect(state.stage).toBe("FLOP");

    const actor = state.players[state.activePlayerIndex];
    const villain = state.players.find((p) => p.id !== actor.id)!;

    // Pick two completely different villain hands disjoint from board & actor cards
    const used = new Set(
      [...state.board, ...actor.holeCards].map((x) => `${x.rank}${x.suit}`)
    );
    const candidates = [
      c("2H"), c("3D"), c("4C"), c("5S"), c("TH"), c("JD"), c("QC"), c("KS"),
    ].filter((card) => !used.has(`${card.rank}${card.suit}`));

    const stateA: TableState = {
      ...state,
      players: state.players.map((p) =>
        p.id === villain.id ? { ...p, holeCards: [candidates[0], candidates[1]] } : p
      ),
    };
    const stateB: TableState = {
      ...state,
      players: state.players.map((p) =>
        p.id === villain.id ? { ...p, holeCards: [candidates[2], candidates[3]] } : p
      ),
    };

    const viewA = getPublicGameView(stateA, actor.id);
    const viewB = getPublicGameView(stateB, actor.id);

    const gtoA = evaluateGTOContext(viewA, { seed: 777 });
    const gtoB = evaluateGTOContext(viewB, { seed: 777 });
    expect(gtoA).toEqual(gtoB);

    const botA = sampleBotAction(viewA, { seed: 777 });
    const botB = sampleBotAction(viewB, { seed: 777 });
    expect(botA).toEqual(botB);
  });
});

describe("M3 Iteration 2 Regression Suite (Math, Sizing, Grading, Nash EV & 3B Ranges)", () => {
  it("computes exact potOdds, MDF, and callEV facing a 100% pot-sized bet ($20 into $20)", () => {
    let state = createTableState({
      mode: "1v1",
      smallBlind: 1,
      bigBlind: 2,
      startingStack: 200,
      seed: 101,
    });
    state = startNewHand(state, 101);

    // Preflop: BTN_SB raises to $10, BB calls -> pot = $20 on flop
    const sb = state.players[state.activePlayerIndex];
    state = applyAction(state, { playerId: sb.id, action: "RAISE", amount: 10 });
    const bbPlayer = state.players[state.activePlayerIndex];
    state = applyAction(state, { playerId: bbPlayer.id, action: "CALL" });
    expect(state.stage).toBe("FLOP");
    expect(state.pot).toBe(20);

    // Check down to River so pot before river bet is exactly $20
    state = applyAction(state, { playerId: state.players[state.activePlayerIndex].id, action: "CHECK" });
    state = applyAction(state, { playerId: state.players[state.activePlayerIndex].id, action: "CHECK" });
    expect(state.stage).toBe("TURN");
    state = applyAction(state, { playerId: state.players[state.activePlayerIndex].id, action: "CHECK" });
    state = applyAction(state, { playerId: state.players[state.activePlayerIndex].id, action: "CHECK" });
    expect(state.stage).toBe("RIVER");
    expect(state.pot).toBe(20);

    // BB bets $20 (100% pot) -> view.pot = 40, view.toCall = 20
    const riverActor = state.players[state.activePlayerIndex];
    state = applyAction(state, { playerId: riverActor.id, action: "BET", amount: 20 });
    expect(state.pot).toBe(40);

    const hero = state.players[state.activePlayerIndex];
    const view = getPublicGameView(state, hero.id);
    expect(view.pot).toBe(40);
    expect(view.toCall).toBe(20);

    const gto = evaluateGTOContext(view, { seed: 101 });
    expect(gto.potOdds).toBeCloseTo(0.3333, 3);
    expect(gto.mdf).toBeCloseTo(0.5, 3);
    expect(gto.handEquity).toBeDefined();

    const expectedCallEV = (gto.handEquity as number) * 20 - (1 - (gto.handEquity as number)) * 10;
    expect(gto.evByActionBB.CALL).toBeDefined();
    expect(Math.abs((gto.evByActionBB.CALL as number) - expectedCallEV)).toBeLessThanOrEqual(0.02);

    // Nash EV consistency: EV(recommendedAction) >= EV(otherAction) for all legal actions
    const recEV = gto.evByActionBB[gto.recommendedAction] ?? 0;
    const maxGap = Math.min(0.15, (view.pot / view.bigBlind) * 0.01) + 0.002;
    for (const [act, freq] of Object.entries(gto.freqs)) {
      const ev = gto.evByActionBB[act as keyof typeof gto.evByActionBB];
      if (typeof ev === "number") {
        expect(recEV).toBeGreaterThanOrEqual(ev - 0.001);
        if ((freq ?? 0) >= 0.10 && (gto.freqs[gto.recommendedAction] ?? 0) >= 0.10) {
          expect(Math.abs(recEV - ev)).toBeLessThanOrEqual(maxGap);
        }
      }
    }
  });

  it("incurs zero sizing penalty on a postflop 3-bet (hero.currentBet > 0) when matching recommendedSizingBB", () => {
    let state = createTableState({
      mode: "1v1",
      smallBlind: 1,
      bigBlind: 2,
      startingStack: 200,
      seed: 202,
    });
    state = startNewHand(state, 202);

    const sb = state.players[state.activePlayerIndex];
    state = applyAction(state, { playerId: sb.id, action: "RAISE", amount: 6 });
    const bbPlayer = state.players[state.activePlayerIndex];
    state = applyAction(state, { playerId: bbPlayer.id, action: "CALL" });
    expect(state.stage).toBe("FLOP");

    // BB bets $10, SB raises to $30 -> BB now faces $20 with hero.currentBet === 10
    state = applyAction(state, { playerId: bbPlayer.id, action: "BET", amount: 10 });
    state = applyAction(state, { playerId: sb.id, action: "RAISE", amount: 30 });

    const hero = state.players[state.activePlayerIndex];
    expect(hero.id).toBe(bbPlayer.id);
    expect(hero.currentBet).toBe(10);

    const view = getPublicGameView(state, hero.id);
    const gto = evaluateGTOContext(view, { seed: 202 });
    const exactRaiseChips = Math.round(gto.recommendedSizingBB * view.bigBlind);

    const grade = gradeHeroAction(
      view,
      { playerId: hero.id, action: "RAISE", amount: exactRaiseChips },
      gto
    );
    expect(grade.explanation).not.toContain("Sizing deviated");
  });

  it("covers all 4 GTOGradeTiers and never masks severe off-tree sizing penalties as OPTIMAL", () => {
    let state = createTableState({
      mode: "1v1",
      smallBlind: 1,
      bigBlind: 2,
      startingStack: 200,
      seed: 303,
    });
    state = startNewHand(state, 303);
    const sb = state.players[state.activePlayerIndex];
    const bbPlayer = state.players.find((p) => p.id !== sb.id)!;
    state = applyAction(state, { playerId: sb.id, action: "RAISE", amount: 10 });
    state = applyAction(state, { playerId: bbPlayer.id, action: "CALL" });
    // Now on flop, pot = 20 ($20 = 10bb), BB to act
    const view = getPublicGameView(state, bbPlayer.id);

    const syntheticGto = {
      street: "FLOP" as const,
      spotId: "test_grader_tiers",
      recommendedAction: "BET" as const,
      recommendedSizingBB: 5.0, // $10 (50% pot)
      freqs: { BET: 0.85, CHECK: 0.06, CALL: 0.02, FOLD: 0.07 },
      evByActionBB: { BET: 5.0, CHECK: 4.82, CALL: 4.55, FOLD: 0.0 },
      potOdds: 0,
      mdf: 1,
      spr: 9.5,
      explanation: "Synthetic GTO test node.",
      sourceTag: "test",
    };

    // 1. OPTIMAL: exact sizing on 85% action
    const optGrade = gradeHeroAction(
      view,
      { playerId: bbPlayer.id, action: "BET", amount: 10 },
      syntheticGto
    );
    expect(optGrade.tier).toBe("OPTIMAL");

    // 2. INACCURACY: 6% freq, 1.8% pot EV loss (0.18bb / 10bb)
    const inaccGrade = gradeHeroAction(
      view,
      { playerId: bbPlayer.id, action: "CHECK" },
      syntheticGto
    );
    expect(inaccGrade.tier).toBe("INACCURACY");

    // 3. MISTAKE: 2% freq, 4.5% pot EV loss (0.45bb / 10bb)
    const mistakeGrade = gradeHeroAction(
      view,
      { playerId: bbPlayer.id, action: "CALL" },
      syntheticGto
    );
    expect(mistakeGrade.tier).toBe("MISTAKE");

    // 4. BLUNDER: severe EV loss (5.0bb / 50% pot) even when freq >= 0.10 or < 0.035
    const blunderGto = {
      ...syntheticGto,
      freqs: { BET: 0.85, CHECK: 0.15 },
      evByActionBB: { BET: 5.0, CHECK: 2.0 },
    };
    const blunderGrade = gradeHeroAction(
      view,
      { playerId: bbPlayer.id, action: "CHECK" },
      blunderGto
    );
    expect(blunderGrade.tier).toBe("BLUNDER");

    // 5. Severe off-tree sizing penalty on 85% GTO action (betting $40 into $20 when GTO is $10 -> 150% pot deviation)
    // Must NEVER be masked as OPTIMAL!
    const offTreeSizingGrade = gradeHeroAction(
      view,
      { playerId: bbPlayer.id, action: "BET", amount: 40 },
      syntheticGto
    );
    expect(offTreeSizingGrade.tier).not.toBe("OPTIMAL");
    expect(["MISTAKE", "BLUNDER"]).toContain(offTreeSizingGrade.tier);
    expect(offTreeSizingGrade.explanation).toContain("Sizing deviated");
  });

  it("narrows caller's postflop range in a 3-bet pot using FACING_3BET (much narrower than uniform)", () => {
    let state = createTableState({
      mode: "1v1",
      smallBlind: 1,
      bigBlind: 2,
      startingStack: 200,
      seed: 404,
    });
    state = startNewHand(state, 404);

    // BTN_SB opens to $5 (2.5bb), BB 3-bets to $18 (9bb), BTN_SB calls
    const sb = state.players[state.activePlayerIndex];
    state = applyAction(state, { playerId: sb.id, action: "RAISE", amount: 5 });
    const bbPlayer = state.players[state.activePlayerIndex];
    state = applyAction(state, { playerId: bbPlayer.id, action: "RAISE", amount: 18 });
    state = applyAction(state, { playerId: sb.id, action: "CALL" });
    expect(state.stage).toBe("FLOP");

    const view = getPublicGameView(state, bbPlayer.id);
    const sbRange = reconstructPlayerRange(view, sb.id);
    let sbCombos = 0;
    for (let i = 0; i < sbRange.length; i++) sbCombos += sbRange[i];

    // Uniform flop range is 1,176 combos; BTN_SB RFI is ~700+ combos;
    // after calling a 3-bet (RFI conditioned by FACING_3BET call), range must be significantly narrower
    expect(sbCombos).toBeGreaterThan(20);
    expect(sbCombos).toBeLessThan(650);
  });
});

describe("M3 Iteration 3 Regression Suite (ALL_IN Sizing Blunder & Short-Stack Nash Shove)", () => {
  it("grades 100bb preflop open-shove with AA (with or without amount) as BLUNDER", () => {
    // 6-Max UTG 100bb open-shove with AA
    let sixMax = createTableState({
      mode: "6max",
      smallBlind: 1,
      bigBlind: 2,
      startingStack: 200,
      seed: 505,
    });
    sixMax = startNewHand(sixMax, 505);
    const utg = sixMax.players[sixMax.activePlayerIndex];
    const utgForced: TableState = {
      ...sixMax,
      players: sixMax.players.map((p) =>
        p.id === utg.id ? { ...p, holeCards: [c("AS"), c("AH")] } : p
      ),
    };
    const utgView = getPublicGameView(utgForced, utg.id);
    const utgGto = evaluateGTOContext(utgView, { seed: 505 });
    expect(utgGto.recommendedAction).toBe("RAISE");

    const utgWithAmount = gradeHeroAction(
      utgView,
      { playerId: utg.id, action: "ALL_IN", amount: 200 },
      utgGto
    );
    expect(utgWithAmount.tier).toBe("BLUNDER");
    expect(utgWithAmount.evLossPctPot).toBeGreaterThanOrEqual(7.5);
    expect(utgWithAmount.explanation).toContain("Sizing deviated");

    const utgWithoutAmount = gradeHeroAction(
      utgView,
      { playerId: utg.id, action: "ALL_IN" },
      utgGto
    );
    expect(utgWithoutAmount.tier).toBe("BLUNDER");
    expect(utgWithoutAmount.evLossPctPot).toBeGreaterThanOrEqual(7.5);
    expect(utgWithoutAmount.explanation).toContain("Sizing deviated");

    // 1v1 HU BTN_SB 100bb open-shove with AA
    let hu = createTableState({
      mode: "1v1",
      smallBlind: 1,
      bigBlind: 2,
      startingStack: 200,
      seed: 506,
    });
    hu = startNewHand(hu, 506);
    const sb = hu.players[hu.activePlayerIndex];
    const sbForced: TableState = {
      ...hu,
      players: hu.players.map((p) =>
        p.id === sb.id ? { ...p, holeCards: [c("AS"), c("AH")] } : p
      ),
    };
    const sbView = getPublicGameView(sbForced, sb.id);
    const sbGto = evaluateGTOContext(sbView, { seed: 506 });

    const huWithAmount = gradeHeroAction(
      sbView,
      { playerId: sb.id, action: "ALL_IN", amount: 200 },
      sbGto
    );
    expect(huWithAmount.tier).toBe("BLUNDER");

    const huWithoutAmount = gradeHeroAction(
      sbView,
      { playerId: sb.id, action: "ALL_IN" },
      sbGto
    );
    expect(huWithoutAmount.tier).toBe("BLUNDER");
  });

  it("grades a postflop 19.5x-pot open-shove with AA as BLUNDER", () => {
    let state = createTableState({
      mode: "1v1",
      smallBlind: 1,
      bigBlind: 2,
      startingStack: 200,
      seed: 606,
    });
    state = startNewHand(state, 606);

    // BTN_SB opens to $5 (2.5bb), BB calls -> Flop pot = $10, stacks = $195
    const sb = state.players[state.activePlayerIndex];
    state = applyAction(state, { playerId: sb.id, action: "RAISE", amount: 5 });
    const bbPlayer = state.players[state.activePlayerIndex];
    state = applyAction(state, { playerId: bbPlayer.id, action: "CALL" });
    expect(state.stage).toBe("FLOP");
    expect(state.pot).toBe(10);

    // BB checks to BTN_SB, BTN_SB holds AA on dry K83r board and shoves $195 into $10 pot
    state = applyAction(state, { playerId: bbPlayer.id, action: "CHECK" });
    const actor = state.players[state.activePlayerIndex];
    expect(actor.id).toBe(sb.id);
    expect(actor.stack).toBe(195);

    const forcedFlop: TableState = {
      ...state,
      board: [c("KD"), c("8C"), c("3S")],
      players: state.players.map((p) =>
        p.id === actor.id ? { ...p, holeCards: [c("AS"), c("AH")] } : p
      ),
    };
    const flopView = getPublicGameView(forcedFlop, actor.id);
    const gto = evaluateGTOContext(flopView, { seed: 606 });
    expect(gto.recommendedAction).toBe("BET");

    const shoveGrade = gradeHeroAction(
      flopView,
      { playerId: actor.id, action: "ALL_IN", amount: 195 },
      gto
    );
    expect(shoveGrade.tier).toBe("BLUNDER");
    expect(shoveGrade.evLossPctPot).toBeGreaterThanOrEqual(7.5);
    expect(shoveGrade.explanation).toContain("Sizing deviated");

    const shoveNoAmountGrade = gradeHeroAction(
      flopView,
      { playerId: actor.id, action: "ALL_IN" },
      gto
    );
    expect(shoveNoAmountGrade.tier).toBe("BLUNDER");
  });

  it("grades a legitimate short-stack 10bb Nash ALL_IN shove with AA as OPTIMAL with 0 EV loss", () => {
    let state = createTableState({
      mode: "1v1",
      smallBlind: 1,
      bigBlind: 2,
      startingStack: 20, // 10bb effective
      seed: 707,
    });
    state = startNewHand(state, 707);

    const sb = state.players[state.activePlayerIndex];
    const forcedState: TableState = {
      ...state,
      players: state.players.map((p) =>
        p.id === sb.id ? { ...p, holeCards: [c("AS"), c("AH")] } : p
      ),
    };
    const sbView = getPublicGameView(forcedState, sb.id);
    const gto = evaluateGTOContext(sbView, { seed: 707 });
    expect(
      gto.recommendedAction === "ALL_IN" || (gto.freqs.ALL_IN ?? 0) >= 0.10
    ).toBe(true);

    const withAmount = gradeHeroAction(
      sbView,
      { playerId: sb.id, action: "ALL_IN", amount: 20 },
      gto
    );
    expect(withAmount.tier).toBe("OPTIMAL");
    expect(withAmount.evLossBB).toBe(0);

    const withoutAmount = gradeHeroAction(
      sbView,
      { playerId: sb.id, action: "ALL_IN" },
      gto
    );
    expect(withoutAmount.tier).toBe("OPTIMAL");
    expect(withoutAmount.evLossBB).toBe(0);
  });
});

describe("Tier-5 Regression Suite — Covered-Stack CALL vs ALL_IN Exact Parity", () => {
  it("grades CALL and ALL_IN identically when covered on postflop A7s on K72r (hero.stack === toCall)", () => {
    let state = createTableState({
      mode: "1v1",
      smallBlind: 1,
      bigBlind: 2,
      startingStack: 100,
      seed: 808,
    });
    state = startNewHand(state, 808);

    // BTN_SB opens to $10, BB calls -> Flop pot = $20, both stacks = $90
    const sb = state.players[state.activePlayerIndex];
    state = applyAction(state, { playerId: sb.id, action: "RAISE", amount: 10 });
    const bbPlayer = state.players[state.activePlayerIndex];
    state = applyAction(state, { playerId: bbPlayer.id, action: "CALL" });
    expect(state.stage).toBe("FLOP");

    // Force K♠ 7♦ 2♣ board and A♠ 7♠ for BTN_SB, then BB jams $90 all-in
    state = {
      ...state,
      board: [c("KS"), c("7D"), c("2C")],
      players: state.players.map((p) =>
        p.id === sb.id ? { ...p, holeCards: [c("AS"), c("7S")] } : p
      ),
    };
    state = applyAction(state, { playerId: bbPlayer.id, action: "ALL_IN" });

    const heroView = getPublicGameView(state, sb.id);
    expect(heroView.toCall).toBe(90);
    expect(heroView.legalActions?.canRaise).toBe(false);
    expect(heroView.legalActions?.legalActions).toEqual(["FOLD", "CALL", "ALL_IN"]);

    const gto = evaluateGTOContext(heroView, { seed: 808 });
    expect(gto.evByActionBB.ALL_IN).toBeUndefined();

    const gCall = gradeHeroAction(heroView, { playerId: sb.id, action: "CALL" }, gto);
    const gAllIn = gradeHeroAction(
      heroView,
      { playerId: sb.id, action: "ALL_IN", amount: heroView.legalActions?.allInTo },
      gto
    );

    expect(gAllIn.tier).toBe(gCall.tier);
    expect(gAllIn.evLossBB).toBe(gCall.evLossBB);
    expect(gAllIn.actionFrequency).toBe(gCall.actionFrequency);
  });

  it("grades CALL and ALL_IN identically when covered on preflop 20bb facing jam (AA, KK, JJ)", () => {
    for (const [card1, card2] of [
      ["AS", "AH"],
      ["KS", "KH"],
      ["JS", "JH"],
    ] as const) {
      let state = createTableState({
        mode: "1v1",
        smallBlind: 1,
        bigBlind: 2,
        startingStack: 40, // 20bb
        seed: 809,
      });
      state = startNewHand(state, 809);

      const sb = state.players[state.activePlayerIndex];
      const bbPlayer = state.players.find((p) => p.id !== sb.id)!;
      state = {
        ...state,
        players: state.players.map((p) =>
          p.id === bbPlayer.id ? { ...p, holeCards: [c(card1), c(card2)] } : p
        ),
      };
      // SB open-jams 20bb; BB is covered (stack === toCall === 38)
      state = applyAction(state, { playerId: sb.id, action: "ALL_IN" });

      const bbView = getPublicGameView(state, bbPlayer.id);
      expect(bbView.legalActions?.canRaise).toBe(false);

      const gto = evaluateGTOContext(bbView, { seed: 809 });
      const gCall = gradeHeroAction(bbView, { playerId: bbPlayer.id, action: "CALL" }, gto);
      const gAllIn = gradeHeroAction(
        bbView,
        { playerId: bbPlayer.id, action: "ALL_IN", amount: bbView.legalActions?.allInTo },
        gto
      );

      expect(gAllIn.tier).toBe(gCall.tier);
      expect(gAllIn.evLossBB).toBe(gCall.evLossBB);
      expect(gAllIn.actionFrequency).toBe(gCall.actionFrequency);
    }
  });
});


