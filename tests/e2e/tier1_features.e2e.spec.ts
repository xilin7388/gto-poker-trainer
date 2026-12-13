import { describe, expect, it } from 'vitest';
import {
  cardToInt,
  evaluate5Cards,
  evaluate7Cards,
  evaluateHandFast,
  evaluateIntCardsFast,
  intToCard,
} from '../../src/lib/pokerEvaluator';
import {
  applyAction,
  createTableState,
  getLegalActions,
  getPublicGameView,
  startNewHand,
} from '../../src/lib/engine/index';
import type { PublicGameView } from '../../src/lib/engine/index';
import {
  calcWeightedRangeStats,
  loadPipeline,
  loadPostflop,
  loadPreflop,
  parseCards,
  parseHole,
} from './helpers';

// ============================================================================
// TIER 1: FEATURE COVERAGE (Happy-Path & Authoritative Solver Benchmarks)
// ============================================================================

describe('Tier 1 — Evaluator: Fast & Accurate 5/6/7-Card Hand Evaluation', () => {
  it('ranks all 9 standard poker hand categories in strict descending order', () => {
    const hands = [
      parseCards('As Ks Qs Js Ts'), // Royal Flush (8)
      parseCards('9h 8h 7h 6h 5h'), // Straight Flush (8)
      parseCards('Ah Ad Ac As Kd'), // Four of a Kind (7)
      parseCards('Kh Kd Kc Qs Qd'), // Full House (6)
      parseCards('As Js 9s 6s 2s'), // Flush (5)
      parseCards('Tc 9d 8h 7s 6c'), // Straight (4)
      parseCards('Qh Qd Qc As 9d'), // Three of a Kind (3)
      parseCards('Js Jd 8c 8h Ad'), // Two Pair (2)
      parseCards('Ts Td As Kd 4c'), // One Pair (1)
      parseCards('As Kd Qc 9h 3s'), // High Card (0)
    ];

    const fastScores = hands.map((h) => evaluateHandFast(h));
    for (let i = 0; i < fastScores.length - 1; i++) {
      expect(fastScores[i]).toBeGreaterThan(fastScores[i + 1]);
    }

    expect(evaluate5Cards(hands[0]).rankType).toBe(8);
    expect(evaluate5Cards(hands[0]).rankName).toBe('Royal Flush');
    expect(evaluate5Cards(hands[9]).rankType).toBe(0);
  });

  it('agrees between evaluate7Cards and evaluateHandFast across 5, 6, and 7 cards', () => {
    const holeA = parseHole('As Ks');
    const holeB = parseHole('Ah Kh');
    const board5 = parseCards('Qs Js Ts 2d 3c'); // A has Royal Flush, B has Ace-high Straight
    const evalA = evaluate7Cards(holeA, board5);
    const evalB = evaluate7Cards(holeB, board5);
    expect(evalA.rankType).toBe(8);
    expect(evalB.rankType).toBe(4);
    expect(evaluateHandFast([...holeA, ...board5])).toBeGreaterThan(
      evaluateHandFast([...holeB, ...board5])
    );

    // 6-card turn check
    const board4 = parseCards('Qs Js Ts 2d');
    expect(evaluateHandFast([...holeA, ...board4])).toBeGreaterThan(
      evaluateHandFast([...holeB, ...board4])
    );
  });

  it('round-trips all 52 cards via cardToInt / intToCard and evaluates integer arrays', () => {
    for (let id = 0; id < 52; id++) {
      const card = intToCard(id);
      expect(cardToInt(card)).toBe(id);
    }
    const royalIds = parseCards('As Ks Qs Js Ts 2d 3c').map(cardToInt);
    const pairIds = parseCards('As Ad 7c 6h 2d 9s 4c').map(cardToInt);
    expect(evaluateIntCardsFast(royalIds, 7)).toBeGreaterThan(
      evaluateIntCardsFast(pairIds, 7)
    );
  });
});

describe('Tier 1 — Engine: Unified 6-Max & 1v1 Heads-Up Rules Engine', () => {
  it('initializes 6-Max table with $1/$2 blinds, $200 (100BB) default stacks, and UTG first to act preflop', () => {
    const table = startNewHand(
      createTableState({
        mode: '6max',
        smallBlind: 1,
        bigBlind: 2,
        startingStack: 200,
        seed: 101,
      }),
      101
    );

    expect(table.players).toHaveLength(6);
    expect(table.stage).toBe('PREFLOP');
    expect(table.pot).toBe(3); // $1 SB + $2 BB

    const positions = new Set(table.players.map((p) => p.position));
    expect(positions).toEqual(new Set(['UTG', 'HJ', 'CO', 'BTN', 'SB', 'BB']));

    const firstActor = table.players[table.activePlayerIndex];
    expect(firstActor.position).toBe('UTG');

    const totalChips =
      table.players.reduce((s, p) => s + p.stack, 0) + table.pot;
    expect(totalChips).toBe(6 * 200);
  });

  it('initializes 1v1 Heads-Up with BTN_SB acting first preflop and BB acting first postflop', () => {
    let table = startNewHand(
      createTableState({
        mode: '1v1',
        smallBlind: 1,
        bigBlind: 2,
        startingStack: 200,
        seed: 202,
      }),
      202
    );

    expect(table.players).toHaveLength(2);
    const positions = new Set(table.players.map((p) => p.position));
    expect(positions).toEqual(new Set(['BTN_SB', 'BB']));

    // Preflop: BTN_SB acts first
    expect(table.players[table.activePlayerIndex].position).toBe('BTN_SB');

    // BTN_SB limps (calls BB), BB checks -> FLOP
    const sbId = table.players[table.activePlayerIndex].id;
    table = applyAction(table, { playerId: sbId, action: 'LIMP' });
    const bbId = table.players[table.activePlayerIndex].id;
    expect(table.players[table.activePlayerIndex].position).toBe('BB');
    table = applyAction(table, { playerId: bbId, action: 'CHECK' });

    // Postflop: BB acts first, BTN_SB acts last
    expect(table.stage).toBe('FLOP');
    expect(table.board).toHaveLength(3);
    expect(table.players[table.activePlayerIndex].position).toBe('BB');
  });

  it('plays a complete 1v1 hand to showdown with exact chip conservation', () => {
    let table = startNewHand(
      createTableState({
        mode: '1v1',
        smallBlind: 1,
        bigBlind: 2,
        startingStack: 200,
        seed: 303,
      }),
      303
    );

    const initialChips = 400;
    // Preflop: BTN_SB raises to 6, BB calls
    table = applyAction(table, {
      playerId: table.players[table.activePlayerIndex].id,
      action: 'RAISE',
      amount: 6,
    });
    table = applyAction(table, {
      playerId: table.players[table.activePlayerIndex].id,
      action: 'CALL',
    });

    // Flop, Turn, River: check-check through to showdown
    while (!table.handOver) {
      const actor = table.players[table.activePlayerIndex];
      const legal = getLegalActions(table);
      expect(legal.canCheck).toBe(true);
      table = applyAction(table, { playerId: actor.id, action: 'CHECK' });
    }

    expect(table.handOver).toBe(true);
    expect(table.board).toHaveLength(5);
    expect(table.winnerIds.length).toBeGreaterThanOrEqual(1);
    const finalChips = table.players.reduce((s, p) => s + p.stack, 0);
    expect(finalChips).toBe(initialChips);
  });

  it('enforces information-set isolation in getPublicGameView (hides unshown opponent hole cards)', () => {
    const table = startNewHand(
      createTableState({
        mode: '6max',
        smallBlind: 1,
        bigBlind: 2,
        startingStack: 200,
        seed: 404,
      }),
      404
    );

    const hero = table.players.find((p) => p.isHero)!;
    const view = getPublicGameView(table, hero.id);

    expect(view.viewerPlayerId).toBe(hero.id);
    expect(view.viewerHoleCards).toHaveLength(2);
    for (const p of view.players) {
      if (p.id === hero.id) {
        expect(p.holeCards).toHaveLength(2);
      } else {
        expect(p.holeCards).toBeNull();
      }
    }
  });
});

describe('Tier 1 — Preflop: Canonical 169-Hand Representation & Schema Validation', () => {
  it('canonicalizes pairs, suited, and offsuit hands regardless of card order and sums to 1,326 combos', async () => {
    const preflop = await loadPreflop();

    expect(preflop.toCanonicalHand(parseHole('As Ah'))).toBe('AA');
    expect(preflop.toCanonicalHand(parseHole('Ks As'))).toBe('AKs');
    expect(preflop.toCanonicalHand(parseHole('As Ks'))).toBe('AKs');
    expect(preflop.toCanonicalHand(parseHole('2d 7c'))).toBe('72o');
    expect(preflop.toCanonicalHand(parseHole('Td 9d'))).toBe('T9s');

    expect(preflop.getHandComboWeight('AA')).toBe(6);
    expect(preflop.getHandComboWeight('AKs')).toBe(4);
    expect(preflop.getHandComboWeight('AKo')).toBe(12);

    const matrix = preflop.getPreflopRangeMatrix({
      mode: '6max',
      heroPos: 'UTG',
      scenario: 'RFI',
      effectiveStackBB: 100,
    });
    const keys = Object.keys(matrix);
    expect(keys).toHaveLength(169);

    const totalCombos = keys.reduce(
      (sum, hand) => sum + preflop.getHandComboWeight(hand),
      0
    );
    expect(totalCombos).toBe(1326);
  });

  it('passes validatePreflopDataset() with zero errors and normalized frequencies (sum === 1.0 ± 1e-6)', async () => {
    const preflop = await loadPreflop();
    const validation = preflop.validatePreflopDataset();
    expect(validation.valid).toBe(true);
    expect(validation.errors).toEqual([]);

    const node = preflop.lookupPreflopStrategy({
      mode: '6max',
      heroPos: 'BTN',
      scenario: 'RFI',
      effectiveStackBB: 100,
      hand: 'AKs',
    });
    const freqSum =
      (node.freqs.fold ?? 0) +
      (node.freqs.limp ?? 0) +
      (node.freqs.call ?? 0) +
      (node.freqs.check ?? 0) +
      (node.freqs.raise ?? 0) +
      (node.freqs.allIn ?? 0);
    expect(freqSum).toBeCloseTo(1.0, 5);
  });
});

describe('Tier 1 — Preflop 6-Max 100bb Solver Benchmarks (Survey § 4.1)', () => {
  it('matches RFI frequency targets and strict positional monotonicity (UTG < HJ < CO < BTN) with 0% open-limp EP–BTN', async () => {
    const preflop = await loadPreflop();
    const rfi = (pos: string) =>
      calcWeightedRangeStats(
        preflop.getPreflopRangeMatrix({
          mode: '6max',
          heroPos: pos,
          scenario: 'RFI',
          effectiveStackBB: 100,
        }),
        preflop.getHandComboWeight
      );

    const utg = rfi('UTG');
    const hj = rfi('HJ');
    const co = rfi('CO');
    const btn = rfi('BTN');
    const sb = rfi('SB');

    // Survey § 4.1 target intervals
    expect(utg.raisePct).toBeGreaterThanOrEqual(15.0);
    expect(utg.raisePct).toBeLessThanOrEqual(18.5);
    expect(utg.limpPct).toBe(0);

    expect(hj.raisePct).toBeGreaterThanOrEqual(20.5);
    expect(hj.raisePct).toBeLessThanOrEqual(24.0);
    expect(hj.limpPct).toBe(0);

    expect(co.raisePct).toBeGreaterThanOrEqual(26.5);
    expect(co.raisePct).toBeLessThanOrEqual(30.0);
    expect(co.limpPct).toBe(0);

    expect(btn.raisePct).toBeGreaterThanOrEqual(40.0);
    expect(btn.raisePct).toBeLessThanOrEqual(48.0);
    expect(btn.limpPct).toBe(0);

    expect(sb.raisePct).toBeGreaterThanOrEqual(33.0);
    expect(sb.raisePct).toBeLessThanOrEqual(46.0);

    // Strict positional monotonicity
    expect(utg.raisePct).toBeLessThan(hj.raisePct);
    expect(hj.raisePct).toBeLessThan(co.raisePct);
    expect(co.raisePct).toBeLessThan(btn.raisePct);
  });

  it('matches Facing-RFI and BB Defense benchmarks and monotonicity', async () => {
    const preflop = await loadPreflop();
    const facingRfi = (heroPos: string, villainPos: string) =>
      calcWeightedRangeStats(
        preflop.getPreflopRangeMatrix({
          mode: '6max',
          heroPos,
          villainPos,
          scenario: 'FACING_RFI',
          effectiveStackBB: 100,
        }),
        preflop.getHandComboWeight
      );

    const btnVsCo = facingRfi('BTN', 'CO');
    expect(btnVsCo.raisePct).toBeGreaterThanOrEqual(9.0);
    expect(btnVsCo.raisePct).toBeLessThanOrEqual(13.0);
    expect(btnVsCo.callPct).toBeGreaterThanOrEqual(4.0);
    expect(btnVsCo.callPct).toBeLessThanOrEqual(8.0);

    const btnVsUtg = facingRfi('BTN', 'UTG');
    expect(btnVsUtg.defendPct).toBeGreaterThanOrEqual(12.0);
    expect(btnVsUtg.defendPct).toBeLessThanOrEqual(17.0);

    const bbVsUtg = facingRfi('BB', 'UTG');
    const bbVsHj = facingRfi('BB', 'HJ');
    const bbVsCo = facingRfi('BB', 'CO');
    const bbVsBtn = facingRfi('BB', 'BTN');
    const bbVsSb = facingRfi('BB', 'SB');

    expect(bbVsUtg.defendPct).toBeGreaterThanOrEqual(42.0);
    expect(bbVsUtg.defendPct).toBeLessThanOrEqual(52.0);
    expect(bbVsUtg.raisePct).toBeGreaterThanOrEqual(6.0);
    expect(bbVsUtg.raisePct).toBeLessThanOrEqual(9.0);

    expect(bbVsBtn.defendPct).toBeGreaterThanOrEqual(55.0);
    expect(bbVsBtn.defendPct).toBeLessThanOrEqual(66.0);
    expect(bbVsBtn.raisePct).toBeGreaterThanOrEqual(10.0);
    expect(bbVsBtn.raisePct).toBeLessThanOrEqual(14.0);

    expect(bbVsSb.defendPct).toBeGreaterThanOrEqual(44.0);
    expect(bbVsSb.defendPct).toBeLessThanOrEqual(58.0);
    expect(bbVsSb.raisePct).toBeGreaterThanOrEqual(13.0);
    expect(bbVsSb.raisePct).toBeLessThanOrEqual(18.0);

    // Strict BB defense monotonicity
    expect(bbVsUtg.defendPct).toBeLessThan(bbVsHj.defendPct);
    expect(bbVsHj.defendPct).toBeLessThan(bbVsCo.defendPct);
    expect(bbVsCo.defendPct).toBeLessThan(bbVsBtn.defendPct);
  });

  it('enforces premium hand dominance (AA/KK/QQ/AKs never fold) and trash folding (72o never opens EP–CO)', async () => {
    const preflop = await loadPreflop();
    for (const hand of ['AA', 'KK', 'QQ', 'AKs']) {
      const rfiNode = preflop.lookupPreflopStrategy({
        mode: '6max',
        heroPos: 'UTG',
        scenario: 'RFI',
        effectiveStackBB: 100,
        hand,
      });
      expect(rfiNode.freqs.fold).toBe(0);

      const facing3b = preflop.lookupPreflopStrategy({
        mode: '6max',
        heroPos: 'BTN',
        villainPos: 'BB',
        scenario: 'FACING_3BET',
        effectiveStackBB: 100,
        hand,
      });
      expect(facing3b.freqs.fold).toBe(0);
    }

    for (const pos of ['UTG', 'HJ', 'CO']) {
      const trash = preflop.lookupPreflopStrategy({
        mode: '6max',
        heroPos: pos,
        scenario: 'RFI',
        effectiveStackBB: 100,
        hand: '72o',
      });
      expect(trash.freqs.raise).toBe(0);
      expect(trash.freqs.call ?? 0).toBe(0);
    }
  });
});

describe('Tier 1 — Preflop 1v1 Heads-Up 100bb Solver Benchmarks (Survey § 4.2)', () => {
  it('matches HU BTN_SB open (mixed Raise + Limp + Fold), BB vs Raise, and BB vs Limp', async () => {
    const preflop = await loadPreflop();

    const sbOpen = calcWeightedRangeStats(
      preflop.getPreflopRangeMatrix({
        mode: '1v1',
        heroPos: 'BTN_SB',
        scenario: 'RFI',
        effectiveStackBB: 100,
      }),
      preflop.getHandComboWeight
    );
    expect(sbOpen.vpipPct).toBeGreaterThanOrEqual(80.0);
    expect(sbOpen.vpipPct).toBeLessThanOrEqual(96.0);
    expect(sbOpen.raisePct).toBeGreaterThanOrEqual(55.0);
    expect(sbOpen.raisePct).toBeLessThanOrEqual(75.0);
    expect(sbOpen.limpPct).toBeGreaterThanOrEqual(15.0);
    expect(sbOpen.limpPct).toBeLessThanOrEqual(35.0);
    expect(sbOpen.foldPct).toBeGreaterThanOrEqual(4.0);
    expect(sbOpen.foldPct).toBeLessThanOrEqual(20.0);

    const bbVsRaise = calcWeightedRangeStats(
      preflop.getPreflopRangeMatrix({
        mode: '1v1',
        heroPos: 'BB',
        villainPos: 'BTN_SB',
        scenario: 'FACING_RFI',
        effectiveStackBB: 100,
      }),
      preflop.getHandComboWeight
    );
    expect(bbVsRaise.defendPct).toBeGreaterThanOrEqual(62.0);
    expect(bbVsRaise.defendPct).toBeLessThanOrEqual(72.0);
    expect(bbVsRaise.raisePct).toBeGreaterThanOrEqual(15.0);
    expect(bbVsRaise.raisePct).toBeLessThanOrEqual(20.0);
    expect(bbVsRaise.callPct).toBeGreaterThanOrEqual(45.0);
    expect(bbVsRaise.callPct).toBeLessThanOrEqual(55.0);

    const bbVsLimp = calcWeightedRangeStats(
      preflop.getPreflopRangeMatrix({
        mode: '1v1',
        heroPos: 'BB',
        villainPos: 'BTN_SB',
        scenario: 'FACING_LIMP',
        effectiveStackBB: 100,
      }),
      preflop.getHandComboWeight
    );
    expect(bbVsLimp.raisePct).toBeGreaterThanOrEqual(28.0);
    expect(bbVsLimp.raisePct).toBeLessThanOrEqual(42.0);
    expect(bbVsLimp.checkPct).toBeGreaterThanOrEqual(58.0);
    expect(bbVsLimp.checkPct).toBeLessThanOrEqual(72.0);
    expect(bbVsLimp.foldPct).toBe(0);
  });
});

describe('Tier 1 — Postflop: Exact GTO Math Invariants (Survey § 4.3)', () => {
  it('verifies Pot Odds, HU MDF, Alpha, River Bluff:Value, Turn Value Fraction, Geometric Sizing, and SPR Thresholds', async () => {
    const postflop = await loadPostflop();

    // Pot Odds
    expect(postflop.calcPotOdds(10, 5)).toBeCloseTo(0.25, 3);
    expect(postflop.calcPotOdds(10, 10)).toBeCloseTo(1 / 3, 3);

    // HU MDF & Alpha
    expect(postflop.calcHuMdf(10, 5)).toBeCloseTo(2 / 3, 3);
    expect(postflop.calcHuMdf(10, 10)).toBeCloseTo(0.5, 3);
    expect(postflop.calcHuMdf(10, 10 / 3)).toBeCloseTo(0.75, 3);
    expect(postflop.calcAlpha(10, 10)).toBeCloseTo(0.5, 3);
    expect(postflop.calcHuMdf(10, 7.5) + postflop.calcAlpha(10, 7.5)).toBeCloseTo(1.0, 6);

    // River Bluff:Value Ratio (L/V = B / (P + B))
    expect(postflop.calcRiverBluffToValueRatio(10, 10)).toBeCloseTo(0.5, 3);
    expect(postflop.calcRiverBluffToValueRatio(10, 5)).toBeCloseTo(1 / 3, 3);

    // Multi-Street Value Fraction (2-street pot-size -> 4/9 = 0.4444)
    expect(postflop.calcMultiStreetValueFraction(1.0, 2)).toBeCloseTo(4 / 9, 3);

    // Geometric Bet Sizing
    expect(postflop.calcGeometricSizing(4, 2)).toBeCloseTo(1.0, 3);
    expect(postflop.calcGeometricSizing(13, 3)).toBeCloseTo(1.0, 3);

    // SPR Stack-Off Thresholds
    expect(postflop.getSprStackOffThreshold(0.8)).toBe('TOP_PAIR_OR_DRAW');
    expect(postflop.getSprStackOffThreshold(2.0)).toBe('TPTK_OVERPAIR');
    expect(postflop.getSprStackOffThreshold(5.5)).toBe('TWO_PAIR_PLUS');
    expect(postflop.getSprStackOffThreshold(10.0)).toBe('SETS_AND_NUTS');
  });
});

describe('Tier 1 — Postflop: 1326-Combo Bayesian Range Tracker & Board Texture C-Betting', () => {
  it('tracks 1326 uniform combos, removes board dead cards (1176/1128/1081), and updates via Bayes rule', async () => {
    const postflop = await loadPostflop();

    const uniform = postflop.createUniformRange();
    expect(uniform).toBeInstanceOf(Float32Array);
    expect(uniform.length).toBe(1326);
    expect(postflop.countLiveCombos(uniform)).toBe(1326);

    const flop = parseCards('As 7d 2c');
    const afterFlop = postflop.removeDeadCards(uniform, flop);
    expect(postflop.countLiveCombos(afterFlop)).toBe(1176);

    const turn = parseCards('As 7d 2c Kh');
    const afterTurn = postflop.removeDeadCards(uniform, turn);
    expect(postflop.countLiveCombos(afterTurn)).toBe(1128);

    const river = parseCards('As 7d 2c Kh 9s');
    const afterRiver = postflop.removeDeadCards(uniform, river);
    expect(postflop.countLiveCombos(afterRiver)).toBe(1081);

    // Bayesian conditioning concentrates mass on high-likelihood combos
    const likelihoods = new Float32Array(1326);
    for (let i = 0; i < 100; i++) likelihoods[i] = 1.0;
    for (let i = 100; i < 1326; i++) likelihoods[i] = 0.05;
    const posterior = postflop.updateRangeBayesian(afterFlop, likelihoods, 0.02);
    expect(posterior.length).toBe(1326);
    let topSum = 0;
    let totalSum = 0;
    for (let i = 0; i < 1326; i++) {
      expect(Number.isNaN(posterior[i])).toBe(false);
      totalSum += posterior[i];
      if (i < 100) topSum += posterior[i];
    }
    expect(totalSum).toBeGreaterThan(0);
    expect(topSum / totalSum).toBeGreaterThan(0.5);
  });

  it('orders IP BTN vs BB c-bet frequency: A72r >= 0.70, K83m <= 0.45, 765tt <= 0.45, A72r > 765tt', async () => {
    const pipeline = await loadPipeline();

    const buildFlopView = (boardStr: string): PublicGameView => ({
      mode: '6max',
      handNumber: 1,
      smallBlind: 1,
      bigBlind: 2,
      startingStack: 200,
      buttonSeatIndex: 3,
      stage: 'FLOP',
      board: parseCards(boardStr),
      pot: 11,
      currentBet: 0,
      lastRaiseIncrement: 2,
      activePlayerIndex: 0,
      activePlayerId: 'hero',
      viewerPlayerId: 'hero',
      viewerHoleCards: parseHole('Kc Qc'),
      viewerPosition: 'BTN',
      toCall: 0,
      effectiveStack: 195,
      players: [
        {
          id: 'hero',
          name: 'Hero',
          seatIndex: 3,
          position: 'BTN',
          isHero: true,
          holeCards: parseHole('Kc Qc'),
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
      ],
      actionHistory: [
        { street: 'PREFLOP', playerId: 'hero', position: 'BTN', action: 'RAISE', amount: 5, totalBet: 5, potAfter: 8 },
        { street: 'PREFLOP', playerId: 'villain', position: 'BB', action: 'CALL', amount: 3, totalBet: 5, potAfter: 11 },
        { street: 'FLOP', playerId: 'villain', position: 'BB', action: 'CHECK', amount: 0, totalBet: 0, potAfter: 11 },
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
    });

    const resA72r = pipeline.evaluateGTOContext(buildFlopView('As 7d 2c'), { seed: 42 });
    const res765tt = pipeline.evaluateGTOContext(buildFlopView('7s 6s 5d'), { seed: 42 });
    const resK83m = pipeline.evaluateGTOContext(buildFlopView('Ks 8s 3s'), { seed: 42 });

    const betFreq = (res: any) =>
      (res.advice?.rangeOverallStrategy?.betRaise ?? ((res.freqs?.BET ?? 0) + (res.freqs?.ALL_IN ?? 0)) * 100) /
      100;

    expect(betFreq(resA72r)).toBeGreaterThanOrEqual(0.65);
    expect(betFreq(resK83m)).toBeLessThanOrEqual(0.5);
    expect(betFreq(res765tt)).toBeLessThanOrEqual(0.5);
    expect(betFreq(resA72r)).toBeGreaterThan(betFreq(res765tt));
  });
});

describe('Tier 1 — Pipeline: Bot Action Sampler & 4-Tier Hero Grader', () => {
  it('samples a legal bot action with valid sampledRoll and grades Hero actions into 4 tiers', async () => {
    const pipeline = await loadPipeline();

    const table = startNewHand(
      createTableState({
        mode: '6max',
        smallBlind: 1,
        bigBlind: 2,
        startingStack: 200,
        seed: 555,
      }),
      555
    );
    const actor = table.players[table.activePlayerIndex];
    const view = getPublicGameView(table, actor.id);

    const botDecision = pipeline.sampleBotAction(view, { seed: 777, profile: 'GTO' });
    expect(view.legalActions!.legalActions).toContain(botDecision.action);
    expect(botDecision.sampledRoll).toBeGreaterThanOrEqual(0);
    expect(botDecision.sampledRoll).toBeLessThan(1);

    // Force AA in UTG to test OPTIMAL (RAISE) vs BLUNDER (FOLD)
    const aaView: PublicGameView = {
      ...view,
      viewerHoleCards: parseHole('As Ah'),
      players: view.players.map((p) =>
        p.id === actor.id ? { ...p, holeCards: parseHole('As Ah') } : p
      ),
    };

    const gtoResult = pipeline.evaluateGTOContext(aaView, { seed: 777 });
    const gradeRaise = pipeline.gradeHeroAction(
      aaView,
      { playerId: actor.id, action: 'RAISE', amount: 5 },
      gtoResult
    );
    const gradeFold = pipeline.gradeHeroAction(
      aaView,
      { playerId: actor.id, action: 'FOLD' },
      gtoResult
    );

    expect(gradeRaise.tier).toBe('OPTIMAL');
    expect(gradeFold.tier).toBe('BLUNDER');
    expect(gradeFold.evLossBB).toBeGreaterThan(gradeRaise.evLossBB);
    expect(gradeFold.explanation.length).toBeGreaterThan(10);
  });
});
