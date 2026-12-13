import { describe, expect, it } from "vitest";
import {
  applyAction,
  createTableState,
  getLegalActions,
  getPublicGameView,
  startNewHand,
  TableState,
} from "../index";

function totalChipsOnTable(state: TableState): number {
  const stackSum = state.players.reduce((sum, p) => sum + p.stack, 0);
  return state.handOver ? stackSum : stackSum + state.pot;
}

describe("gameEngine", () => {
  describe("initialization, defaults & seedable determinism", () => {
    it("defaults to $1/$2 blinds and $200 (100BB) starting stack, and supports configurable stacks", () => {
      const t100 = createTableState({ mode: "6max", smallBlind: 1, bigBlind: 2, startingStack: 200, seed: 42 });
      expect(t100.players).toHaveLength(6);
      expect(t100.players.every(p => p.stack === 200)).toBe(true);

      const t20 = createTableState({ mode: "1v1", smallBlind: 1, bigBlind: 2, startingStack: 40, seed: 42 });
      expect(t20.players).toHaveLength(2);
      expect(t20.players.every(p => p.stack === 40)).toBe(true);
    });

    it("produces identical decks and hole cards for identical seeds", () => {
      const a = startNewHand(createTableState({ mode: "6max", smallBlind: 1, bigBlind: 2, startingStack: 200, seed: 12345 }));
      const b = startNewHand(createTableState({ mode: "6max", smallBlind: 1, bigBlind: 2, startingStack: 200, seed: 12345 }));
      expect(a.players.map(p => p.holeCards)).toEqual(b.players.map(p => p.holeCards));
      expect(a.deck).toEqual(b.deck);
    });
  });

  describe("6-Max seat order, blinds, turn order & button rotation", () => {
    it("assigns BTN/SB/BB/UTG/HJ/CO, posts blinds, and enforces preflop & postflop turn order", () => {
      let state = createTableState({ mode: "6max", smallBlind: 1, bigBlind: 2, startingStack: 200, seed: 7 });
      state = startNewHand(state);

      expect(state.players.map(p => p.position)).toEqual(["BTN", "SB", "BB", "UTG", "HJ", "CO"]);
      expect(state.players[1].currentBet).toBe(1); // SB
      expect(state.players[2].currentBet).toBe(2); // BB
      expect(state.pot).toBe(3);
      expect(totalChipsOnTable(state)).toBe(1200);

      // Preflop first to act is UTG (seat 3)
      expect(state.players[state.activePlayerIndex].position).toBe("UTG");
      state = applyAction(state, { playerId: state.players[state.activePlayerIndex].id, action: "FOLD" });
      expect(state.players[state.activePlayerIndex].position).toBe("HJ");
      state = applyAction(state, { playerId: state.players[state.activePlayerIndex].id, action: "FOLD" });
      expect(state.players[state.activePlayerIndex].position).toBe("CO");
      state = applyAction(state, { playerId: state.players[state.activePlayerIndex].id, action: "FOLD" });
      expect(state.players[state.activePlayerIndex].position).toBe("BTN");
      state = applyAction(state, { playerId: state.players[state.activePlayerIndex].id, action: "CALL" });
      expect(state.players[state.activePlayerIndex].position).toBe("SB");
      state = applyAction(state, { playerId: state.players[state.activePlayerIndex].id, action: "CALL" });
      expect(state.players[state.activePlayerIndex].position).toBe("BB");

      // BB facing limp cannot fold
      const bbLegal = getLegalActions(state);
      expect(bbLegal.canFold).toBe(false);
      expect(bbLegal.canCheck).toBe(true);
      state = applyAction(state, { playerId: state.players[state.activePlayerIndex].id, action: "CHECK" });

      // Flop dealt: 3 cards, postflop first to act is SB
      expect(state.stage).toBe("FLOP");
      expect(state.board).toHaveLength(3);
      expect(state.pot).toBe(6);
      expect(state.players[state.activePlayerIndex].position).toBe("SB");
      expect(totalChipsOnTable(state)).toBe(1200);
    });

    it("rotates button clockwise on each new hand", () => {
      let state = createTableState({ mode: "6max", smallBlind: 1, bigBlind: 2, startingStack: 200, seed: 9 });
      state = startNewHand(state);
      expect(state.buttonSeatIndex).toBe(0);
      expect(state.players[0].position).toBe("BTN");

      state = startNewHand(state);
      expect(state.buttonSeatIndex).toBe(1);
      expect(state.players[1].position).toBe("BTN");
      expect(state.players[0].position).toBe("CO");
    });
  });

  describe("1v1 Heads-Up seat rules & turn order", () => {
    it("BTN_SB posts SB and acts FIRST preflop & LAST postflop; BB posts BB and acts SECOND preflop & FIRST postflop", () => {
      let state = createTableState({ mode: "1v1", smallBlind: 1, bigBlind: 2, startingStack: 200, seed: 99 });
      state = startNewHand(state);

      expect(state.players[0].position).toBe("BTN_SB");
      expect(state.players[1].position).toBe("BB");
      expect(state.players[0].currentBet).toBe(1);
      expect(state.players[1].currentBet).toBe(2);

      // Preflop: BTN_SB acts first
      expect(state.players[state.activePlayerIndex].position).toBe("BTN_SB");
      const sbLegal = getLegalActions(state);
      expect(sbLegal.canLimp).toBe(true);
      expect(sbLegal.canRaise).toBe(true);
      expect(sbLegal.minRaiseTo).toBe(4);

      state = applyAction(state, { playerId: state.players[0].id, action: "LIMP" });

      // Preflop: BB acts second, cannot fold when facing limp
      expect(state.players[state.activePlayerIndex].position).toBe("BB");
      const bbLegal = getLegalActions(state);
      expect(bbLegal.canFold).toBe(false);
      expect(bbLegal.canCheck).toBe(true);

      state = applyAction(state, { playerId: state.players[1].id, action: "CHECK" });

      // Postflop: BB acts FIRST, BTN_SB acts LAST
      expect(state.stage).toBe("FLOP");
      expect(state.players[state.activePlayerIndex].position).toBe("BB");
      state = applyAction(state, { playerId: state.players[1].id, action: "CHECK" });
      expect(state.players[state.activePlayerIndex].position).toBe("BTN_SB");
    });
  });

  describe("min-raise increments, postflop 1BB min-bet & illegal action validation", () => {
    it("tracks lastRaiseIncrement accurately and enforces 1BB postflop min-bet", () => {
      let state = startNewHand(
        createTableState({ mode: "1v1", smallBlind: 1, bigBlind: 2, startingStack: 200, seed: 11 })
      );

      // BTN_SB raises to 6 (raise increment = 6 - 2 = 4)
      state = applyAction(state, { playerId: state.players[0].id, action: "RAISE", amount: 6 });
      const bbLegal = getLegalActions(state);
      // Min re-raise must be 6 + 4 = 10 (NOT 6 + 2 = 8!)
      expect(bbLegal.minRaiseTo).toBe(10);

      // Under-raise to 8 must throw
      expect(() =>
        applyAction(state, { playerId: state.players[1].id, action: "RAISE", amount: 8 })
      ).toThrow();

      // Out-of-turn action must throw
      expect(() =>
        applyAction(state, { playerId: state.players[0].id, action: "CALL" })
      ).toThrow();

      // Fractional raise must throw
      expect(() =>
        applyAction(state, { playerId: state.players[1].id, action: "RAISE", amount: 10.5 })
      ).toThrow();

      // BB calls 6 -> Flop
      state = applyAction(state, { playerId: state.players[1].id, action: "CALL" });
      expect(state.stage).toBe("FLOP");

      // Postflop min-bet must be 1BB ($2), not $4
      const flopLegal = getLegalActions(state);
      expect(flopLegal.canBet).toBe(true);
      expect(flopLegal.minBetTo).toBe(2);

      state = applyAction(state, { playerId: state.players[1].id, action: "BET", amount: 2 });
      expect(state.currentBet).toBe(2);
    });

    it("does not reopen raising after an incomplete all-in raise", () => {
      let state = createTableState({ mode: "6max", smallBlind: 1, bigBlind: 2, startingStack: 200, seed: 55 });
      // Give HJ a short stack of $12
      state = {
        ...state,
        players: state.players.map((p, idx) => (idx === 4 ? { ...p, stack: 12 } : p)),
      };
      state = startNewHand(state);

      // UTG (seat 3) raises to 10 (increment = 8, so full re-raise would need 18)
      state = applyAction(state, { playerId: state.players[3].id, action: "RAISE", amount: 10 });
      // HJ (seat 4, stack 12) jams ALL_IN for 12 (incomplete raise of only +2 < 8)
      state = applyAction(state, { playerId: state.players[4].id, action: "ALL_IN" });
      // CO, BTN, SB, BB fold
      for (const seat of [5, 0, 1, 2]) {
        state = applyAction(state, { playerId: state.players[seat].id, action: "FOLD" });
      }
      // Back to UTG: already acted and only faced an incomplete all-in raise -> cannot re-raise, can call or fold
      expect(state.activePlayerIndex).toBe(3);
      const utgLegal = getLegalActions(state);
      expect(utgLegal.canRaise).toBe(false);
      expect(utgLegal.canCall).toBe(true);
      expect(utgLegal.callAmount).toBe(2);
    });
  });

  describe("all-in runouts, uncalled excess & river pot conservation", () => {
    it("terminates immediately on 6-max multiway all-in without infinite loops and conserves all chips", () => {
      let state = startNewHand(
        createTableState({ mode: "6max", smallBlind: 1, bigBlind: 2, startingStack: 200, seed: 77 })
      );
      const initialTotal = totalChipsOnTable(state);
      expect(initialTotal).toBe(1200);

      // Every player jams all-in preflop
      while (!state.handOver) {
        const actor = state.players[state.activePlayerIndex];
        state = applyAction(state, { playerId: actor.id, action: "ALL_IN" });
      }

      expect(state.handOver).toBe(true);
      expect(state.stage).toBe("ENDED");
      expect(state.board).toHaveLength(5);
      expect(state.pot).toBe(1200);
      expect(totalChipsOnTable(state)).toBe(initialTotal);
    });

    it("returns uncalled excess on unequal short-stack all-in (zero phantom chips)", () => {
      let state = createTableState({ mode: "1v1", smallBlind: 1, bigBlind: 2, startingStack: 200, seed: 33 });
      state = {
        ...state,
        players: state.players.map((p, idx) => (idx === 1 ? { ...p, stack: 50 } : p)),
      };
      state = startNewHand(state);
      const initialTotal = totalChipsOnTable(state);
      expect(initialTotal).toBe(250);

      // BTN_SB (200) jams all-in, BB (50) calls all-in
      state = applyAction(state, { playerId: state.players[0].id, action: "ALL_IN" });
      state = applyAction(state, { playerId: state.players[1].id, action: "CALL" });

      expect(state.handOver).toBe(true);
      expect(state.board).toHaveLength(5);
      expect(state.uncalledReturns).toEqual([{ playerId: state.players[0].id, amount: 150 }]);
      expect(state.pot).toBe(100);
      expect(totalChipsOnTable(state)).toBe(initialTotal);
    });

    it("conserves full pot including River bets at showdown (regression for stale-pot bug)", () => {
      let state = startNewHand(
        createTableState({ mode: "1v1", smallBlind: 1, bigBlind: 2, startingStack: 200, seed: 2026 })
      );
      const initialTotal = totalChipsOnTable(state);
      expect(initialTotal).toBe(400);

      // Preflop: BTN_SB raises to 6, BB calls (pot = 12)
      state = applyAction(state, { playerId: state.players[0].id, action: "RAISE", amount: 6 });
      state = applyAction(state, { playerId: state.players[1].id, action: "CALL" });
      expect(state.pot).toBe(12);

      // Flop: BB checks, BTN_SB bets 8, BB calls (pot = 28)
      state = applyAction(state, { playerId: state.players[1].id, action: "CHECK" });
      state = applyAction(state, { playerId: state.players[0].id, action: "BET", amount: 8 });
      state = applyAction(state, { playerId: state.players[1].id, action: "CALL" });
      expect(state.pot).toBe(28);

      // Turn: BB checks, BTN_SB checks (pot = 28)
      state = applyAction(state, { playerId: state.players[1].id, action: "CHECK" });
      state = applyAction(state, { playerId: state.players[0].id, action: "CHECK" });
      expect(state.pot).toBe(28);

      // River: BB bets 20, BTN_SB calls 20 -> total pot MUST be 68!
      state = applyAction(state, { playerId: state.players[1].id, action: "BET", amount: 20 });
      state = applyAction(state, { playerId: state.players[0].id, action: "CALL" });

      expect(state.handOver).toBe(true);
      expect(state.pot).toBe(68);
      const totalPaid = state.payouts.reduce((s, p) => s + p.amount, 0);
      expect(totalPaid).toBe(68);
      expect(totalChipsOnTable(state)).toBe(initialTotal);
    });
  });

  describe("strict information-set isolation & immutability", () => {
    it("never exposes unshown opponent hole cards or deck in getPublicGameView", () => {
      const state = startNewHand(
        createTableState({ mode: "6max", smallBlind: 1, bigBlind: 2, startingStack: 200, seed: 404 })
      );

      const heroView = getPublicGameView(state, "hero");
      expect("deck" in heroView).toBe(false);
      expect(heroView.viewerHoleCards).toHaveLength(2);
      for (const p of heroView.players) {
        if (p.id === "hero") {
          expect(p.holeCards).toHaveLength(2);
        } else {
          expect(p.holeCards).toBeNull();
        }
      }

      // If everyone folds to BB, BB wins without showing cards
      let foldState = state;
      for (let i = 0; i < 5; i++) {
        const actor = foldState.players[foldState.activePlayerIndex];
        foldState = applyAction(foldState, { playerId: actor.id, action: "FOLD" });
      }
      expect(foldState.handOver).toBe(true);
      const afterFoldView = getPublicGameView(foldState, "hero");
      const bbPlayer = afterFoldView.players.find(p => p.position === "BB")!;
      expect(bbPlayer.holeCards).toBeNull();
    });

    it("does not mutate previous TableState on applyAction", () => {
      const before = startNewHand(
        createTableState({ mode: "1v1", smallBlind: 1, bigBlind: 2, startingStack: 200, seed: 1 })
      );
      const snapshot = JSON.stringify(before);
      const after = applyAction(before, { playerId: before.players[0].id, action: "RAISE", amount: 6 });
      expect(JSON.stringify(before)).toBe(snapshot);
      expect(after.pot).toBe(8);
    });
  });

  describe("Tier-5 Regressions — Non-Finite Config & Short All-In Reopen Rules", () => {
    it("rejects NaN and Infinity in createTableState config", () => {
      expect(() =>
        createTableState({ mode: "6max", smallBlind: Number.NaN, bigBlind: 2, startingStack: 200 })
      ).toThrow();
      expect(() =>
        createTableState({ mode: "6max", smallBlind: 1, bigBlind: Number.NaN, startingStack: 200 })
      ).toThrow();
      expect(() =>
        createTableState({ mode: "6max", smallBlind: 1, bigBlind: 2, startingStack: Number.NaN })
      ).toThrow();
      expect(() =>
        createTableState({ mode: "6max", smallBlind: 1, bigBlind: 2, startingStack: Number.POSITIVE_INFINITY })
      ).toThrow();
      expect(() =>
        createTableState({ mode: "1v1", smallBlind: Number.POSITIVE_INFINITY, bigBlind: 2, startingStack: 200 })
      ).toThrow();
    });

    it("does NOT block raise reopen when a player checks postflop and faces a short opening all-in bet (< bigBlind)", () => {
      let state = createTableState({
        mode: "6max",
        smallBlind: 1,
        bigBlind: 2,
        startingStack: 200,
        seed: 901,
      });
      state = startNewHand(state, 901);

      // Fold UTG, HJ, CO; BTN calls, SB calls, BB checks -> 3-way Flop (SB, BB, BTN)
      while (state.stage === "PREFLOP") {
        const actor = state.players[state.activePlayerIndex];
        if (actor.position === "UTG" || actor.position === "HJ" || actor.position === "CO") {
          state = applyAction(state, { playerId: actor.id, action: "FOLD" });
        } else if (actor.position === "BTN" || actor.position === "SB") {
          state = applyAction(state, { playerId: actor.id, action: "CALL" });
        } else {
          state = applyAction(state, { playerId: actor.id, action: "CHECK" });
        }
      }
      expect(state.stage).toBe("FLOP");

      // Set BB stack to 1 (< bigBlind = 2) on the flop
      state = {
        ...state,
        players: state.players.map((p) =>
          p.position === "BB" ? { ...p, stack: 1 } : p
        ),
      };

      // SB checks, BB goes ALL_IN for 1 (< bigBlind), BTN calls 1
      const sbActor = state.players[state.activePlayerIndex];
      expect(sbActor.position).toBe("SB");
      state = applyAction(state, { playerId: sbActor.id, action: "CHECK" });

      const bbActor = state.players[state.activePlayerIndex];
      expect(bbActor.position).toBe("BB");
      state = applyAction(state, { playerId: bbActor.id, action: "ALL_IN" });

      const btnActor = state.players[state.activePlayerIndex];
      expect(btnActor.position).toBe("BTN");
      state = applyAction(state, { playerId: btnActor.id, action: "CALL" });

      // Action returns to SB: SB only checked and MUST be allowed to RAISE!
      const backToSb = state.players[state.activePlayerIndex];
      expect(backToSb.position).toBe("SB");
      const legal = getLegalActions(state);
      expect(legal.canRaise).toBe(true);
      expect(legal.legalActions).toContain("RAISE");
    });

    it("reopens raising when cumulative incomplete all-in raises reach >= lastRaiseIncrement", () => {
      let state = createTableState({
        mode: "6max",
        smallBlind: 1,
        bigBlind: 2,
        startingStack: 200,
        seed: 902,
      });
      state = startNewHand(state, 902);

      // Give HJ stack=14 and CO stack=18
      state = {
        ...state,
        players: state.players.map((p) =>
          p.position === "HJ" ? { ...p, stack: 14 } : p.position === "CO" ? { ...p, stack: 18 } : p
        ),
      };

      // UTG raises to 10 (increment = 8), HJ jams 14 (+4 < 8), CO jams 18 (+4, cumulative +8 >= 8)
      const utg = state.players[state.activePlayerIndex];
      expect(utg.position).toBe("UTG");
      state = applyAction(state, { playerId: utg.id, action: "RAISE", amount: 10 });

      const hj = state.players[state.activePlayerIndex];
      expect(hj.position).toBe("HJ");
      state = applyAction(state, { playerId: hj.id, action: "ALL_IN" });

      const co = state.players[state.activePlayerIndex];
      expect(co.position).toBe("CO");
      state = applyAction(state, { playerId: co.id, action: "ALL_IN" });

      // BTN, SB, BB fold back to UTG
      while (state.players[state.activePlayerIndex].position !== "UTG") {
        const actor = state.players[state.activePlayerIndex];
        state = applyAction(state, { playerId: actor.id, action: "FOLD" });
      }

      const utgLegal = getLegalActions(state);
      expect(utgLegal.canRaise).toBe(true);
      expect(utgLegal.legalActions).toContain("RAISE");
    });
  });
});
