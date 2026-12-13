import { describe, expect, it } from 'vitest';
import {
  evaluate5Cards,
  evaluate7Cards,
  evaluateHandFast,
} from '../../src/lib/pokerEvaluator';
import {
  applyAction,
  calculateSidePots,
  createTableState,
  distributeSidePots,
  extractUncalledExcess,
  getLegalActions,
  getPublicGameView,
  startNewHand,
} from '../../src/lib/engine/index';
import type { PublicGameView } from '../../src/lib/engine/index';
import {
  loadPipeline,
  loadPostflop,
  loadPreflop,
  parseCards,
  parseHole,
} from './helpers';

// ============================================================================
// TIER 2: BOUNDARY & CORNER CASES
// ============================================================================

describe('Tier 2 — Evaluator: Wheel Straight Flush, <5-Card Boards, Double-Paired & 5-Flush Boards', () => {
  it('ranks Steel Wheel (5-high straight flush) strictly below 6-high straight flush and above quads', () => {
    const steelWheel = parseCards('As 2s 3s 4s 5s');
    const sixHighSF = parseCards('6s 5s 4s 3s 2s');
    const quads = parseCards('Ah Ad Ac As Kd');

    const evalWheel = evaluate5Cards(steelWheel);
    const evalSix = evaluate5Cards(sixHighSF);
    expect(evalWheel.rankType).toBe(8);
    expect(evalWheel.tiebreakers[0]).toBe(5);
    expect(evalSix.tiebreakers[0]).toBe(6);

    expect(evaluateHandFast(sixHighSF)).toBeGreaterThan(evaluateHandFast(steelWheel));
    expect(evaluateHandFast(steelWheel)).toBeGreaterThan(evaluateHandFast(quads));
  });

  it('accurately evaluates <5-card holdings (pairs, two-pair, trips, quads — M1 paired-board bugfix)', () => {
    // 2 cards: pocket pair
    expect(evaluate7Cards(parseHole('As Ah'), []).rankType).toBe(1);
    // 3 cards: trips
    expect(evaluate7Cards(parseHole('Ks Kd'), parseCards('Kc')).rankType).toBe(3);
    // 4 cards: two pair
    expect(evaluate7Cards(parseHole('Qs Qd'), parseCards('7c 7h')).rankType).toBe(2);
    // 4 cards: quads
    expect(evaluate7Cards(parseHole('Js Jd'), parseCards('Jc Jh')).rankType).toBe(7);
  });

  it('evaluates AA on a double-paired board (Ks Kd 7c 7h 2s) as Aces-and-Kings Two Pair (beats KQ/77-less hands)', () => {
    const board = parseCards('Ks Kd 7c 7h 2s');
    const aaEval = evaluate7Cards(parseHole('As Ah'), board);
    const jjEval = evaluate7Cards(parseHole('Js Jd'), board);

    expect(aaEval.rankType).toBe(2); // Two Pair: Aces and Kings
    expect(aaEval.tiebreakers[0]).toBe(14);
    expect(aaEval.tiebreakers[1]).toBe(13);
    expect(evaluateHandFast([...parseHole('As Ah'), ...board])).toBeGreaterThan(
      evaluateHandFast([...parseHole('Js Jd'), ...board])
    );
  });

  it('evaluates Nut Flush (As 2c) on a 5-spade board (Ks Qs Js 9s 4s) strictly above non-spade hands', () => {
    const board = parseCards('Ks Qs Js 9s 4s');
    const nutFlush = evaluate7Cards(parseHole('As 2c'), board);
    const boardFlush = evaluate7Cards(parseHole('Ad Kd'), board);

    expect(nutFlush.rankType).toBe(5);
    expect(nutFlush.tiebreakers[0]).toBe(14);
    expect(evaluateHandFast([...parseHole('As 2c'), ...board])).toBeGreaterThan(
      evaluateHandFast([...parseHole('Ad Kd'), ...board])
    );
  });
});

describe('Tier 2 — Engine: Side Pots, Uncalled Excess, Odd Chips, Incomplete All-In & Stack Depths', () => {
  it('computes multiway side pots (20 / 50 / 100) and extracts uncalled excess accurately', () => {
    const contributions = [
      { playerId: 'p1', amount: 20, folded: false },
      { playerId: 'p2', amount: 50, folded: false },
      { playerId: 'p3', amount: 100, folded: false },
    ];
    const { uncalledReturns, adjustedContributions } =
      extractUncalledExcess(contributions);
    expect(uncalledReturns).toEqual([{ playerId: 'p3', amount: 50 }]);

    const sidePots = calculateSidePots(adjustedContributions);
    expect(sidePots).toHaveLength(2);
    expect(sidePots[0]).toEqual({
      amount: 60, // 20 * 3
      eligiblePlayerIds: ['p1', 'p2', 'p3'],
    });
    expect(sidePots[1]).toEqual({
      amount: 60, // 30 * 2
      eligiblePlayerIds: ['p2', 'p3'],
    });
  });

  it('distributes odd chips cleanly on a split pot without losing or creating chips', () => {
    const pots = [{ amount: 15, eligiblePlayerIds: ['p1', 'p2'] }];
    const handScores = new Map<string, number>([
      ['p1', 1000],
      ['p2', 1000],
    ]);
    const handNames = new Map<string, string>([
      ['p1', 'Flush'],
      ['p2', 'Flush'],
    ]);
    const seatOrder = ['p1', 'p2'];
    const payouts = distributeSidePots(pots, handScores, seatOrder, handNames);
    const totalPaid = payouts.reduce((s, p) => s + p.amount, 0);
    expect(totalPaid).toBe(15);
    expect(payouts.map((p) => p.amount).sort((a, b) => a - b)).toEqual([7, 8]);
  });

  it('blocks betting reopen when a short-stack all-in is smaller than the previous full raise increment', () => {
    // 3 players in 6-max where UTG raises to 10 (increment 8), HJ shoves all-in for 14 (+4 < 8),
    // remaining players fold back to UTG -> UTG may CALL or FOLD, NOT re-raise!
    let table = startNewHand(
      createTableState({
        mode: '6max',
        smallBlind: 1,
        bigBlind: 2,
        startingStack: 200,
        seed: 909,
      }),
      909
    );

    const utgIdx = table.activePlayerIndex;
    const utgId = table.players[utgIdx].id;
    const hjIdx = (utgIdx + 1) % 6;

    // Make HJ short-stacked at 14 chips
    table = {
      ...table,
      players: table.players.map((p, idx) =>
        idx === hjIdx ? { ...p, stack: 14 } : p
      ),
    };

    // UTG raises to 10 (increment = 8)
    table = applyAction(table, { playerId: utgId, action: 'RAISE', amount: 10 });
    // HJ jams all-in for 14 (incomplete raise: +4 < 8)
    const hjId = table.players[table.activePlayerIndex].id;
    table = applyAction(table, { playerId: hjId, action: 'ALL_IN' });

    // CO, BTN, SB, BB all fold
    while (table.players[table.activePlayerIndex].id !== utgId) {
      const actorId = table.players[table.activePlayerIndex].id;
      table = applyAction(table, { playerId: actorId, action: 'FOLD' });
    }

    const utgLegal = getLegalActions(table);
    expect(utgLegal.canCall).toBe(true);
    expect(utgLegal.canRaise).toBe(false);
  });

  it('supports configurable stack depths (20BB=$40, 40BB=$80, 100BB=$200) and terminates multiway all-in runouts safely', () => {
    for (const bb of [20, 40, 100]) {
      let table = startNewHand(
        createTableState({
          mode: '6max',
          smallBlind: 1,
          bigBlind: 2,
          startingStack: bb * 2,
          seed: 1000 + bb,
        }),
        1000 + bb
      );
      const totalChips = 6 * bb * 2;

      // Everyone shoves all-in! Must terminate without infinite loop.
      let steps = 0;
      while (!table.handOver && steps < 30) {
        const actor = table.players[table.activePlayerIndex];
        const legal = getLegalActions(table);
        const action = legal.canAllIn
          ? 'ALL_IN'
          : legal.canCall
          ? 'CALL'
          : 'CHECK';
        table = applyAction(table, { playerId: actor.id, action });
        steps++;
      }

      expect(table.handOver).toBe(true);
      expect(steps).toBeLessThan(30);
      expect(table.board).toHaveLength(5);
      const finalChips = table.players.reduce((s, p) => s + p.stack, 0);
      expect(finalChips).toBe(totalChips);
    }
  });
});

describe('Tier 2 — Preflop: Multi-Stack Regimes, All-In Clamping, BB vs Limp & Invalid Inputs', () => {
  it('switches to Push/Fold at <=15bb and clamps raise to allIn when sizing >= 65% of effective stack', async () => {
    const preflop = await loadPreflop();

    // 10bb HU SB push/fold regime
    const shortNode = preflop.lookupPreflopStrategy({
      mode: '1v1',
      heroPos: 'BTN_SB',
      scenario: 'RFI',
      effectiveStackBB: 10,
      hand: 'A5o',
    });
    expect((shortNode.freqs.allIn ?? 0) + (shortNode.freqs.raise ?? 0)).toBeGreaterThan(0);

    // 20bb facing 3-bet (sizing would exceed 65% of 20bb stack -> must clamp to allIn)
    const clampNode = preflop.lookupPreflopStrategy({
      mode: '6max',
      heroPos: 'BTN',
      villainPos: 'BB',
      scenario: 'FACING_3BET',
      effectiveStackBB: 20,
      hand: 'AA',
    });
    expect(clampNode.freqs.allIn ?? 0).toBeGreaterThan(0);
    expect(clampNode.freqs.fold).toBe(0);
  });

  it('guarantees BB facing limp has fold === 0% for every single one of the 169 hands', async () => {
    const preflop = await loadPreflop();
    const matrix = preflop.getPreflopRangeMatrix({
      mode: '1v1',
      heroPos: 'BB',
      villainPos: 'BTN_SB',
      scenario: 'FACING_LIMP',
      effectiveStackBB: 100,
    });
    for (const [hand, freqs] of Object.entries(matrix) as Array<[string, any]>) {
      expect(freqs.fold, `BB facing limp should never fold ${hand}`).toBe(0);
    }
  });

  it('rejects duplicate cards in toCanonicalHand', async () => {
    const preflop = await loadPreflop();
    expect(() => preflop.toCanonicalHand(parseHole('As As'))).toThrow();
  });
});

describe('Tier 2 — Postflop: Multiway MDF, Bayesian Epsilon-Smoothing, Hero Dead-Cards & Monotone/Double-Paired Overrides', () => {
  it('computes exact Multiway Shared-Burden MDF (3-way pot-bet = 0.2929, 9-way 10%-bet = 0.2589)', async () => {
    const postflop = await loadPostflop();

    // 3-way pot -> 2 defenders facing 100% pot bet
    expect(postflop.calcMultiwayMdf(10, 10, 2)).toBeCloseTo(0.2929, 3);
    // 9-way pot -> 8 defenders facing 10% pot bet (GTO Wizard 26% benchmark)
    expect(postflop.calcMultiwayMdf(10, 1, 8)).toBeCloseTo(0.2589, 3);
    // 2-way (1 defender) matches HU MDF
    expect(postflop.calcMultiwayMdf(10, 5, 1)).toBeCloseTo(
      postflop.calcHuMdf(10, 5),
      6
    );
  });

  it('prevents NaN collapse via epsilon-smoothing when Villain takes a 0%-frequency off-tree action', async () => {
    const postflop = await loadPostflop();
    const prior = postflop.createUniformRange();
    const allZeroLikelihoods = new Float32Array(1326); // every combo has 0% likelihood

    const posterior = postflop.updateRangeBayesian(prior, allZeroLikelihoods, 0.02);
    let sum = 0;
    for (let i = 0; i < 1326; i++) {
      expect(Number.isNaN(posterior[i])).toBe(false);
      expect(Number.isFinite(posterior[i])).toBe(true);
      sum += posterior[i];
    }
    expect(sum).toBeGreaterThan(0);
  });

  it('removes both Hero hole cards and board dead cards (1081 flop / 1035 turn / 990 river opponent combos)', async () => {
    const postflop = await loadPostflop();
    const uniform = postflop.createUniformRange();
    const heroCards = parseHole('As Ks');

    const flopDead = [...heroCards, ...parseCards('Ah 7d 2c')]; // 5 dead -> C(47,2) = 1081
    expect(postflop.countLiveCombos(postflop.removeDeadCards(uniform, flopDead))).toBe(1081);

    const turnDead = [...heroCards, ...parseCards('Ah 7d 2c 9s')]; // 6 dead -> C(46,2) = 1035
    expect(postflop.countLiveCombos(postflop.removeDeadCards(uniform, turnDead))).toBe(1035);

    const riverDead = [...heroCards, ...parseCards('Ah 7d 2c 9s 4h')]; // 7 dead -> C(45,2) = 990
    expect(postflop.countLiveCombos(postflop.removeDeadCards(uniform, riverDead))).toBe(990);
  });

  it('never demotes AA on a double-paired board or Nut Flush on a 5-flush board to air in evaluateGTOContext', async () => {
    const pipeline = await loadPipeline();

    const makeRiverFacingBet = (
      heroHoleStr: string,
      boardStr: string
    ): PublicGameView => ({
      mode: '1v1',
      handNumber: 1,
      smallBlind: 1,
      bigBlind: 2,
      startingStack: 200,
      buttonSeatIndex: 0,
      stage: 'RIVER',
      board: parseCards(boardStr),
      pot: 30,
      currentBet: 10,
      lastRaiseIncrement: 10,
      activePlayerIndex: 0,
      activePlayerId: 'hero',
      viewerPlayerId: 'hero',
      viewerHoleCards: parseHole(heroHoleStr),
      viewerPosition: 'BTN_SB',
      toCall: 10,
      effectiveStack: 180,
      players: [
        {
          id: 'hero',
          name: 'Hero',
          seatIndex: 0,
          position: 'BTN_SB',
          isHero: true,
          holeCards: parseHole(heroHoleStr),
          stack: 180,
          currentBet: 0,
          totalCommitted: 10,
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
          stack: 170,
          currentBet: 10,
          totalCommitted: 20,
          folded: false,
          allIn: false,
          actedThisStreet: true,
          shownCards: false,
        },
      ],
      actionHistory: [
        { street: 'PREFLOP', playerId: 'hero', position: 'BTN_SB', action: 'RAISE', amount: 5, totalBet: 5, potAfter: 7 },
        { street: 'PREFLOP', playerId: 'villain', position: 'BB', action: 'CALL', amount: 3, totalBet: 5, potAfter: 10 },
        { street: 'RIVER', playerId: 'villain', position: 'BB', action: 'BET', amount: 10, totalBet: 10, potAfter: 30 },
      ],
      sidePots: [],
      uncalledReturns: [],
      payouts: [],
      winnerIds: [],
      handOver: false,
      legalActions: {
        playerId: 'hero',
        canFold: true,
        canCheck: false,
        canCall: true,
        callAmount: 10,
        canLimp: false,
        canBet: false,
        canRaise: true,
        minBetTo: 20,
        minRaiseTo: 20,
        maxBetTo: 180,
        canAllIn: true,
        allInTo: 180,
        legalActions: ['FOLD', 'CALL', 'RAISE', 'ALL_IN'],
      },
    });

    // AA on double-paired Ks Kd 7c 7h 2s facing 33% pot bet: must NOT fold!
    const aaRes = pipeline.evaluateGTOContext(
      makeRiverFacingBet('As Ah', 'Ks Kd 7c 7h 2s'),
      { seed: 42 }
    );
    expect(aaRes.recommendedAction).not.toBe('FOLD');
    expect(aaRes.handEquity ?? 1).toBeGreaterThan(0.5);

    // Nut Flush (As 2c) on 5-spade board Ks Qs Js 9s 4s: absolute nuts, must NOT fold!
    const nutFlushRes = pipeline.evaluateGTOContext(
      makeRiverFacingBet('As 2c', 'Ks Qs Js 9s 4s'),
      { seed: 42 }
    );
    expect(nutFlushRes.recommendedAction).not.toBe('FOLD');
    expect(nutFlushRes.handEquity ?? 1).toBeGreaterThan(0.85);
  });
});
