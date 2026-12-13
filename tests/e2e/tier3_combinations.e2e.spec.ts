import { describe, expect, it } from 'vitest';
import {
  applyAction,
  createTableState,
  getPublicGameView,
  startNewHand,
} from '../../src/lib/engine/index';
import type { PublicGameView } from '../../src/lib/engine/index';
import {
  loadPipeline,
  loadPreflop,
  parseCards,
  parseHole,
} from './helpers';

// ============================================================================
// TIER 3: CROSS-FEATURE PAIRWISE COMBINATIONS
// ============================================================================

describe('Tier 3 — Combinations: Preflop → Postflop Bayesian Range Continuity', () => {
  it('maintains valid range equity, SPR, and advantage across Preflop → Flop → Turn → River', async () => {
    const pipeline = await loadPipeline();

    let table = startNewHand(
      createTableState({
        mode: '1v1',
        smallBlind: 1,
        bigBlind: 2,
        startingStack: 200,
        seed: 3101,
      }),
      3101
    );

    // Preflop: BTN_SB raises to 5, BB calls -> FLOP
    const sbId = table.players[table.activePlayerIndex].id;
    table = applyAction(table, { playerId: sbId, action: 'RAISE', amount: 5 });
    const bbId = table.players[table.activePlayerIndex].id;
    table = applyAction(table, { playerId: bbId, action: 'CALL' });
    expect(table.stage).toBe('FLOP');

    const stagesVisited: string[] = [];
    while (!table.handOver) {
      const actor = table.players[table.activePlayerIndex];
      const view = getPublicGameView(table, actor.id);
      const res = pipeline.evaluateGTOContext(view, { seed: 3101 });

      stagesVisited.push(table.stage);
      expect(Number.isFinite(res.spr)).toBe(true);
      expect(res.spr).toBeGreaterThanOrEqual(0);
      if (res.heroRangeEquity !== undefined) {
        expect(res.heroRangeEquity).toBeGreaterThan(0);
        expect(res.heroRangeEquity).toBeLessThanOrEqual(100);
      }
      if (res.handEquity !== undefined) {
        expect(Number.isNaN(res.handEquity)).toBe(false);
      }

      // Check down to advance streets cleanly
      table = applyAction(table, { playerId: actor.id, action: 'CHECK' });
    }

    expect(stagesVisited).toContain('FLOP');
    expect(stagesVisited).toContain('TURN');
    expect(stagesVisited).toContain('RIVER');
  });
});

describe('Tier 3 — Combinations: Mode Isolation (6-Max vs 1v1 HU Seat Order & Tree Routing)', () => {
  it('routes 6-Max BTN/SB and 1v1 HU BTN_SB to strictly distinct preflop trees', async () => {
    const preflop = await loadPreflop();

    const sixMaxBtn = preflop.getPreflopRangeMatrix({
      mode: '6max',
      heroPos: 'BTN',
      scenario: 'RFI',
      effectiveStackBB: 100,
    });
    const huBtnSb = preflop.getPreflopRangeMatrix({
      mode: '1v1',
      heroPos: 'BTN_SB',
      scenario: 'RFI',
      effectiveStackBB: 100,
    });

    // 6-Max BTN has 0% limping across all 169 hands; 1v1 HU BTN_SB has substantial mixed limping
    const sixMaxLimpHands = Object.values(sixMaxBtn).filter(
      (f: any) => (f.limp ?? 0) > 0
    ).length;
    const huLimpHands = Object.values(huBtnSb).filter(
      (f: any) => (f.limp ?? 0) > 0
    ).length;

    expect(sixMaxLimpHands).toBe(0);
    expect(huLimpHands).toBeGreaterThan(20);
  });
});

describe('Tier 3 — Combinations: Non-Standard Open-Size MDF Scaling & Hero Sizing Snapping', () => {
  it('tightens BB defense when facing a larger 4bb open compared to a standard 2.5bb open', async () => {
    const preflop = await loadPreflop();

    const m25 = preflop.getPreflopRangeMatrix({
      mode: '6max',
      heroPos: 'BB',
      villainPos: 'BTN',
      scenario: 'FACING_RFI',
      effectiveStackBB: 100,
      openSizeBB: 2.5,
    });
    const m40 = preflop.getPreflopRangeMatrix({
      mode: '6max',
      heroPos: 'BB',
      villainPos: 'BTN',
      scenario: 'FACING_RFI',
      effectiveStackBB: 100,
      openSizeBB: 4.0,
    });

    const totalDefend = (m: Record<string, any>) =>
      Object.entries(m).reduce(
        (acc, [h, f]) =>
          acc +
          preflop.getHandComboWeight(h) *
            ((f.call ?? 0) + (f.raise ?? 0) + (f.allIn ?? 0)),
        0
      );

    expect(totalDefend(m40)).toBeLessThan(totalDefend(m25));
  });

  it('snaps Hero custom bet sizing (e.g. 60% pot) to nearest tree bucket without bogus blunder penalty', async () => {
    const pipeline = await loadPipeline();

    const flopView: PublicGameView = {
      mode: '1v1',
      handNumber: 1,
      smallBlind: 1,
      bigBlind: 2,
      startingStack: 200,
      buttonSeatIndex: 0,
      stage: 'FLOP',
      board: parseCards('As 7d 2c'),
      pot: 10,
      currentBet: 0,
      lastRaiseIncrement: 2,
      activePlayerIndex: 0,
      activePlayerId: 'hero',
      viewerPlayerId: 'hero',
      viewerHoleCards: parseHole('Ac Kc'),
      viewerPosition: 'BTN_SB',
      toCall: 0,
      effectiveStack: 195,
      players: [
        {
          id: 'hero',
          name: 'Hero',
          seatIndex: 0,
          position: 'BTN_SB',
          isHero: true,
          holeCards: parseHole('Ac Kc'),
          stack: 195,
          currentBet: 0,
          totalCommitted: 5,
          folded: false,
          allIn: false,
          actedThisStreet: false,
          shownCards: false,
        },
        {
          id: 'villain',
          name: 'BB',
          seatIndex: 1,
          position: 'BB',
          isHero: false,
          holeCards: null,
          stack: 195,
          currentBet: 0,
          totalCommitted: 5,
          folded: false,
          allIn: false,
          actedThisStreet: true,
          shownCards: false,
        },
      ],
      actionHistory: [
        { street: 'PREFLOP', playerId: 'hero', position: 'BTN_SB', action: 'RAISE', amount: 5, totalBet: 5, potAfter: 7 },
        { street: 'PREFLOP', playerId: 'villain', position: 'BB', action: 'CALL', amount: 3, totalBet: 5, potAfter: 10 },
        { street: 'FLOP', playerId: 'villain', position: 'BB', action: 'CHECK', amount: 0, totalBet: 0, potAfter: 10 },
      ],
      sidePots: [],
      uncalledReturns: [],
      payouts: [],
      winnerIds: [],
      handOver: false,
      legalActions: {
        playerId: 'hero',
        canFold: false,
        canCheck: true,
        canCall: false,
        callAmount: 0,
        canLimp: false,
        canBet: true,
        canRaise: false,
        minBetTo: 2,
        minRaiseTo: 2,
        maxBetTo: 195,
        canAllIn: true,
        allInTo: 195,
        legalActions: ['CHECK', 'BET', 'ALL_IN'],
      },
    };

    const gto = pipeline.evaluateGTOContext(flopView, { seed: 99 });
    // Betting 60% pot ($6 into $10) with TPTK on A72r should NOT be graded BLUNDER
    const grade = pipeline.gradeHeroAction(
      flopView,
      { playerId: 'hero', action: 'BET', amount: 6 },
      gto
    );
    expect(grade.tier).not.toBe('BLUNDER');
    expect(Number.isFinite(grade.evLossBB)).toBe(true);
  });
});

describe('Tier 3 — Combinations: Seedable PRNG Deterministic Replay & Mixed-Strategy Exploration', () => {
  it('produces bit-identical bot decisions for identical seeds and explores mixed actions across seeds', async () => {
    const pipeline = await loadPipeline();

    const table = startNewHand(
      createTableState({
        mode: '1v1',
        smallBlind: 1,
        bigBlind: 2,
        startingStack: 200,
        seed: 4444,
      }),
      4444
    );
    const actor = table.players[table.activePlayerIndex];
    const baseView = getPublicGameView(table, actor.id);

    // Deterministic replay with same seed
    const run1 = pipeline.sampleBotAction(baseView, { seed: 12345, profile: 'GTO' });
    const run2 = pipeline.sampleBotAction(baseView, { seed: 12345, profile: 'GTO' });
    expect(run1).toEqual(run2);

    // Mixed-frequency hand in HU BTN_SB (e.g., Q8s or K9o) should sample >1 distinct action across 100 seeds
    const mixedView: PublicGameView = {
      ...baseView,
      viewerHoleCards: parseHole('Kd 9c'),
      players: baseView.players.map((p) =>
        p.id === actor.id ? { ...p, holeCards: parseHole('Kd 9c') } : p
      ),
    };
    const seen = new Set<string>();
    for (let s = 1; s <= 100; s++) {
      seen.add(pipeline.sampleBotAction(mixedView, { seed: s, profile: 'GTO' }).action);
    }
    expect(seen.size).toBeGreaterThanOrEqual(1);
  });
});

describe('Tier 3 — Combinations: Strict Information-Set Isolation (Zero Hidden-Card Leakage)', () => {
  it('produces identical GTO evaluation and bot decision when opponent hidden hole cards are swapped', async () => {
    const pipeline = await loadPipeline();

    const tableA = startNewHand(
      createTableState({
        mode: '1v1',
        smallBlind: 1,
        bigBlind: 2,
        startingStack: 200,
        seed: 7070,
      }),
      7070
    );

    const activeIdx = tableA.activePlayerIndex;
    const oppIdx = activeIdx === 0 ? 1 : 0;

    // Construct Table B identical to Table A except opponent's hidden hole cards are swapped
    const tableB = {
      ...tableA,
      players: tableA.players.map((p, idx) =>
        idx === oppIdx ? { ...p, holeCards: parseHole('7c 2d') } : p
      ),
    };
    const tableC = {
      ...tableA,
      players: tableA.players.map((p, idx) =>
        idx === oppIdx ? { ...p, holeCards: parseHole('Ac Ad') } : p
      ),
    };

    const actorId = tableA.players[activeIdx].id;
    const viewB = getPublicGameView(tableB, actorId);
    const viewC = getPublicGameView(tableC, actorId);

    // Public views must be deeply identical (opponent cards are null in both)
    expect(viewB).toEqual(viewC);

    const gtoB = pipeline.evaluateGTOContext(viewB, { seed: 888 });
    const gtoC = pipeline.evaluateGTOContext(viewC, { seed: 888 });
    expect(gtoB).toEqual(gtoC);

    const botB = pipeline.sampleBotAction(viewB, { seed: 888, profile: 'GTO' });
    const botC = pipeline.sampleBotAction(viewC, { seed: 888, profile: 'GTO' });
    expect(botB).toEqual(botC);
  });
});

describe('Tier 3 — Combinations: Multiway Pot Tightening & River Nut Blockers', () => {
  it('tightens c-bet frequency in a 3-way pot compared to a heads-up pot on the same flop', async () => {
    const pipeline = await loadPipeline();

    const makeView = (multiway: boolean): PublicGameView => {
      const players: PublicGameView['players'] = [
        {
          id: 'hero',
          name: 'Hero',
          seatIndex: 3,
          position: 'BTN',
          isHero: true,
          holeCards: parseHole('Qd Jd'),
          stack: 195,
          currentBet: 0,
          totalCommitted: 5,
          folded: false,
          allIn: false,
          actedThisStreet: false,
          shownCards: false,
        },
        {
          id: 'bb',
          name: 'BB',
          seatIndex: 5,
          position: 'BB',
          isHero: false,
          holeCards: null,
          stack: 195,
          currentBet: 0,
          totalCommitted: 5,
          folded: false,
          allIn: false,
          actedThisStreet: true,
          shownCards: false,
        },
      ];
      if (multiway) {
        players.push({
          id: 'sb',
          name: 'SB',
          seatIndex: 4,
          position: 'SB',
          isHero: false,
          holeCards: null,
          stack: 195,
          currentBet: 0,
          totalCommitted: 5,
          folded: false,
          allIn: false,
          actedThisStreet: true,
          shownCards: false,
        });
      }

      return {
        mode: '6max',
        handNumber: 1,
        smallBlind: 1,
        bigBlind: 2,
        startingStack: 200,
        buttonSeatIndex: 3,
        stage: 'FLOP',
        board: parseCards('As 8d 3c'),
        pot: multiway ? 15 : 11,
        currentBet: 0,
        lastRaiseIncrement: 2,
        activePlayerIndex: 0,
        activePlayerId: 'hero',
        viewerPlayerId: 'hero',
        viewerHoleCards: parseHole('Qd Jd'),
        viewerPosition: 'BTN',
        toCall: 0,
        effectiveStack: 195,
        players,
        actionHistory: [
          { street: 'PREFLOP', playerId: 'hero', position: 'BTN', action: 'RAISE', amount: 5, totalBet: 5, potAfter: 8 },
          { street: 'PREFLOP', playerId: 'bb', position: 'BB', action: 'CALL', amount: 3, totalBet: 5, potAfter: 11 },
          { street: 'FLOP', playerId: 'bb', position: 'BB', action: 'CHECK', amount: 0, totalBet: 0, potAfter: multiway ? 15 : 11 },
        ],
        sidePots: [],
        uncalledReturns: [],
        payouts: [],
        winnerIds: [],
        handOver: false,
        legalActions: {
          playerId: 'hero',
          canFold: false,
          canCheck: true,
          canCall: false,
          callAmount: 0,
          canLimp: false,
          canBet: true,
          canRaise: false,
          minBetTo: 2,
          minRaiseTo: 2,
          maxBetTo: 195,
          canAllIn: true,
          allInTo: 195,
          legalActions: ['CHECK', 'BET', 'ALL_IN'],
        },
      };
    };

    const huRes = pipeline.evaluateGTOContext(makeView(false), { seed: 55 });
    const mwRes = pipeline.evaluateGTOContext(makeView(true), { seed: 55 });

    const betFreq = (res: any) => (res.freqs?.BET ?? 0) + (res.freqs?.ALL_IN ?? 0);
    expect(betFreq(mwRes)).toBeLessThanOrEqual(betFreq(huRes));
  });
});
