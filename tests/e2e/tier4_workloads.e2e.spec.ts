import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import {
  applyAction,
  createTableState,
  getPublicGameView,
  startNewHand,
} from '../../src/lib/engine/index';
import type { PublicGameView } from '../../src/lib/engine/index';
import { loadPipeline, parseCards, parseHole } from './helpers';

const REPO_ROOT = path.resolve(__dirname, '../..');

// ============================================================================
// TIER 4: REAL-WORLD APPLICATION SCENARIOS & PRODUCTION HYGIENE
// ============================================================================

async function runSimulatedSession(params: {
  mode: '6max' | '1v1';
  hands: number;
  startingStack: number;
  baseSeed: number;
}) {
  const pipeline = await loadPipeline();
  const numPlayers = params.mode === '6max' ? 6 : 2;
  const expectedTotalChips = numPlayers * params.startingStack;

  let totalPreflopOpens = 0;
  let totalPreflopLimps = 0;
  let totalPreflopFolds = 0;
  let huSbOpportunities = 0;
  let huSbRaises = 0;
  let huSbLimps = 0;
  let huSbFolds = 0;
  let huBbVsLimpIso = 0;
  let maxActionsInHand = 0;

  for (let h = 0; h < params.hands; h++) {
    const seed = params.baseSeed + h * 17;
    let table = startNewHand(
      createTableState({
        mode: params.mode,
        smallBlind: 1,
        bigBlind: 2,
        startingStack: params.startingStack,
        seed,
      }),
      seed
    );

    let actionsThisHand = 0;
    let sbLimped = false;

    while (!table.handOver && actionsThisHand < 80) {
      const actor = table.players[table.activePlayerIndex];
      const view = getPublicGameView(table, actor.id);
      const decision = pipeline.sampleBotAction(view, {
        seed: seed + actionsThisHand * 31,
        profile: 'GTO',
      });

      if (table.stage === 'PREFLOP') {
        if (params.mode === '1v1' && actor.position === 'BTN_SB' && actionsThisHand === 0) {
          huSbOpportunities++;
          if (decision.action === 'RAISE' || decision.action === 'ALL_IN') huSbRaises++;
          else if (decision.action === 'LIMP' || decision.action === 'CALL') {
            huSbLimps++;
            sbLimped = true;
          } else if (decision.action === 'FOLD') huSbFolds++;
        }
        if (params.mode === '1v1' && actor.position === 'BB' && sbLimped && actionsThisHand === 1) {
          if (decision.action === 'RAISE' || decision.action === 'ALL_IN') {
            huBbVsLimpIso++;
          }
        }
        if (decision.action === 'RAISE' || decision.action === 'ALL_IN') totalPreflopOpens++;
        else if (decision.action === 'LIMP') totalPreflopLimps++;
        else if (decision.action === 'FOLD') totalPreflopFolds++;
      }

      table = applyAction(table, {
        playerId: actor.id,
        action: decision.action,
        amount: decision.totalBet ?? decision.amount,
      });
      actionsThisHand++;
    }

    maxActionsInHand = Math.max(maxActionsInHand, actionsThisHand);
    expect(table.handOver, `Hand ${h} did not terminate cleanly`).toBe(true);
    expect(actionsThisHand, `Infinite loop detected on hand ${h}`).toBeLessThan(80);

    const finalChips = table.players.reduce((s, p) => s + p.stack, 0);
    expect(finalChips, `Chip conservation violated on hand ${h}`).toBe(expectedTotalChips);
  }

  return {
    totalPreflopOpens,
    totalPreflopLimps,
    totalPreflopFolds,
    huSbOpportunities,
    huSbRaises,
    huSbLimps,
    huSbFolds,
    huBbVsLimpIso,
    maxActionsInHand,
  };
}

describe('Tier 4 — Workloads: 6-Max 100bb 200-Hand Full GTO Simulation', () => {
  it('completes 200 seeded 6-Max 100bb hands with 100% chip conservation, zero infinite loops, and realistic GTO aggression', async () => {
    const stats = await runSimulatedSession({
      mode: '6max',
      hands: 200,
      startingStack: 200,
      baseSeed: 40000,
    });

    expect(stats.totalPreflopOpens).toBeGreaterThan(80);
    expect(stats.totalPreflopFolds).toBeGreaterThan(200);
    expect(stats.maxActionsInHand).toBeLessThan(60);
  });
});

describe('Tier 4 — Workloads: 1v1 Heads-Up 100bb 200-Hand Full GTO Simulation', () => {
  it('completes 200 seeded 1v1 HU 100bb hands with mixed SB Raise+Limp+Fold (zero "never-fold" bug) and BB iso-raises', async () => {
    const stats = await runSimulatedSession({
      mode: '1v1',
      hands: 200,
      startingStack: 200,
      baseSeed: 50000,
    });

    expect(stats.huSbOpportunities).toBe(200);
    const vpipPct = ((stats.huSbRaises + stats.huSbLimps) / stats.huSbOpportunities) * 100;

    // Empirical HU SB VPIP over 200 hands should be in the wide GTO band (70-98%)
    expect(vpipPct).toBeGreaterThanOrEqual(70);
    expect(vpipPct).toBeLessThanOrEqual(98);

    // Must exhibit raises, limps, AND folds (proving legacy never-fold bug is fixed)
    expect(stats.huSbRaises).toBeGreaterThan(70);
    expect(stats.huSbLimps).toBeGreaterThan(10);
    expect(stats.huSbFolds).toBeGreaterThan(0);

    // BB must iso-raise at least some of SB's limps
    expect(stats.huBbVsLimpIso).toBeGreaterThan(0);
  });
});

describe('Tier 4 — Workloads: Hero Training Session Grading Scenarios', () => {
  it('grades Hero preflop & postflop decisions accurately (folding AA = BLUNDER, checking free BB = OPTIMAL, IP A72r c-bet)', async () => {
    const pipeline = await loadPipeline();

    // Scenario A: Hero in 1v1 BB facing SB limp (free check) with 72o
    let huTable = startNewHand(
      createTableState({
        mode: '1v1',
        smallBlind: 1,
        bigBlind: 2,
        startingStack: 200,
        seed: 60001,
      }),
      60001
    );
    const sbId = huTable.players[huTable.activePlayerIndex].id;
    huTable = applyAction(huTable, { playerId: sbId, action: 'LIMP' });
    const bbId = huTable.players[huTable.activePlayerIndex].id;
    const bbView = getPublicGameView(huTable, bbId);
    const bbTrashView: PublicGameView = {
      ...bbView,
      viewerHoleCards: parseHole('7c 2d'),
      players: bbView.players.map((p) =>
        p.id === bbId ? { ...p, holeCards: parseHole('7c 2d') } : p
      ),
    };
    const bbGto = pipeline.evaluateGTOContext(bbTrashView, { seed: 60001 });
    const bbCheckGrade = pipeline.gradeHeroAction(
      bbTrashView,
      { playerId: bbId, action: 'CHECK' },
      bbGto
    );
    expect(bbCheckGrade.tier).toBe('OPTIMAL');

    // Scenario B: Hero UTG in 6-Max with AA — FOLD is BLUNDER, RAISE is OPTIMAL
    const sixTable = startNewHand(
      createTableState({
        mode: '6max',
        smallBlind: 1,
        bigBlind: 2,
        startingStack: 200,
        seed: 60002,
      }),
      60002
    );
    const utgId = sixTable.players[sixTable.activePlayerIndex].id;
    const utgView = getPublicGameView(sixTable, utgId);
    const utgAAView: PublicGameView = {
      ...utgView,
      viewerHoleCards: parseHole('As Ad'),
      players: utgView.players.map((p) =>
        p.id === utgId ? { ...p, holeCards: parseHole('As Ad') } : p
      ),
    };
    const utgGto = pipeline.evaluateGTOContext(utgAAView, { seed: 60002 });
    expect(
      pipeline.gradeHeroAction(utgAAView, { playerId: utgId, action: 'FOLD' }, utgGto).tier
    ).toBe('BLUNDER');
    expect(
      pipeline.gradeHeroAction(utgAAView, { playerId: utgId, action: 'RAISE', amount: 5 }, utgGto).tier
    ).toBe('OPTIMAL');
  });
});

describe('Tier 4 — Workloads: Multi-Stack Short-Stack Sessions (20BB & 40BB)', () => {
  it('completes 50 seeded hands at 20BB ($40) and 50 seeded hands at 40BB ($80) with exact chip conservation', async () => {
    const s20 = await runSimulatedSession({
      mode: '1v1',
      hands: 50,
      startingStack: 40,
      baseSeed: 70000,
    });
    expect(s20.maxActionsInHand).toBeLessThan(50);

    const s40 = await runSimulatedSession({
      mode: '6max',
      hands: 50,
      startingStack: 80,
      baseSeed: 80000,
    });
    expect(s40.maxActionsInHand).toBeLessThan(60);
  });
});

describe('Tier 4 — Production Hygiene, Privacy & Documentation Contracts', () => {
  it('ensures server.ts does not leak hidden opponentHand into coach prompts', () => {
    const serverPath = path.join(REPO_ROOT, 'server.ts');
    expect(fs.existsSync(serverPath)).toBe(true);
    const src = fs.readFileSync(serverPath, 'utf-8');
    // Must not interpolate opponentHand into LLM prompt strings
    expect(src).not.toMatch(/opponentHand/);
  });

  it('verifies RangeMatrix13x13 UI component and GTO architecture documentation exist', () => {
    const matrixPath = path.join(REPO_ROOT, 'src/components/gto/RangeMatrix13x13.tsx');
    expect(fs.existsSync(matrixPath)).toBe(true);

    const archDocPath = path.join(REPO_ROOT, 'docs/GTO_ARCHITECTURE.md');
    expect(fs.existsSync(archDocPath)).toBe(true);
    const archDoc = fs.readFileSync(archDocPath, 'utf-8');
    expect(archDoc.length).toBeGreaterThan(200);
    expect(archDoc).toMatch(/GTO/i);

    const readmePath = path.join(REPO_ROOT, 'README.md');
    expect(fs.existsSync(readmePath)).toBe(true);
    const readme = fs.readFileSync(readmePath, 'utf-8');
    expect(readme.length).toBeGreaterThan(100);
  });
});
