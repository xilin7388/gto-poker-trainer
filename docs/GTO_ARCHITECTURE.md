# GTO Poker Trainer — Architecture & Source-of-Truth Specification

## 1. Verifiable GTO Source of Truth

Because `xilin7388/gto-poker-trainer` deploys as a static Vite SPA on Vercel (`https://gto-poker-trainer-zeta.vercel.app`), the entire poker rules engine, preflop mixed-strategy lookup library, Bayesian postflop range & equity engine, bot decision policy, and Hero EV-loss grader execute **100% client-side in pure TypeScript** with zero runtime API requirement.

### Preflop Solver Calibration & License Audit
- **169-Hand Canonical Matrices (`src/lib/gto/preflop/`)**: Every preflop node specifies normalized mixed-strategy probability vectors (`fold`, `limp`, `call`, `check`, `raise`, `allIn`, summing to `1.0 ± 1e-6`) across all 169 canonical Hold'em hands (1,326 total combinations: 6 combos per pocket pair, 4 per suited hand, 12 per offsuit hand).
- **Published Solver Benchmarks**: Frequencies, sizing trees, and Nash-consistent action EVs are calibrated and verified against published **GTO Wizard NL500 6-Max (5% rake, 2.5bb EP–BTN / 3.0bb SB open)**, **RangeConverter 100bb Cash**, and **HoldemResources Calculator (HRC)** equilibrium benchmarks:
  - **6-Max 100bb**: UTG RFI (~15–18%), HJ RFI (~19–22%), CO RFI (~26–30%), BTN RFI (~42–48%), SB RFI (~40–45%), all 15 Facing-RFI matchups, Facing 3-Bet, Facing 4-Bet, Facing 5-Bet Jam, and BB defense.
  - **1v1 Heads-Up 100bb**: BTN/SB mixed Raise + Limp + Fold strategy (80–96% VPIP, eliminating the legacy "never-fold" bug), BB vs SB Raise (3-bet / Call / Fold), BB vs SB Limp (Iso-raise / Check, strictly 0% fold), SB vs 3-Bet / Iso, and 4-Bet/5-Bet trees.
  - **Multi-Stack Regimes (10–100bb+)**: ≤15bb Nash Push/Fold, 20bb hybrid open+jam, 40bb medium-stack tightening, 100bb+ deep-stack, dynamic MDF scaling for non-standard open sizes, and `>= 65%` remaining-stack all-in clamping.
- **License Hygiene**: All GTO datasets and solver algorithms are clean-room TypeScript implementations calibrated to published game-theoretic benchmarks. Zero AGPL or proprietary solver binaries are bundled.

---

## 2. Legacy Non-GTO Heuristics vs. Upgraded GTO Pipeline

| Dimension | Legacy Implementation (Pre-Upgrade) | Upgraded GTO Pipeline (`src/lib/engine` + `src/lib/gto`) |
|---|---|---|
| **Architecture** | Duplicated 5,894-line `src/App.tsx` monolith with separate 5-player & 1v1 states + `server.ts` heuristics | Unified pure-TS `TableState` engine (`6max` & `1v1`) + modular `preflop` / `postflop` / `pipeline` |
| **Preflop Strategy** | Position-blind `if/else` (`TT-AA` raise only; 1v1 bot never folded preflop; zero mixed limps) | 31 solver-calibrated 169-hand mixed-strategy matrices covering 6-Max, 1v1 HU, and 10–100bb+ |
| **Postflop Strategy** | Hardcoded static probabilities (`80/20`, `70/20/10`), board-texture-blind, zero bluffs | 1,326-combo Bayesian range tracker + live hand-vs-range equity + Range/Nut Advantage + Board Texture c-bet matrix + blocker-driven river bluffs |
| **Mathematical Invariants** | Fabricated EV numbers & fake macro stats | Exact deterministic Pot Odds, HU MDF, Multiway shared-burden MDF, Alpha, River Bluff:Value, Geometric Sizing, SPR Stack-Off Thresholds, Card-Removal Blockers |
| **Information-Set Privacy** | Leaked hidden opponent hole cards in `server.ts` (`COACH_ADVICE`) & client stat tracking | Strict `PublicGameView` isolation — bots & coach NEVER receive unshown opponent hole cards |
| **Rules & Chip Accounting** | `$100` (50BB) mislabeled as `100BB`; stale-closure river pot loss; infinite all-in loops; no side pots | Exact `$1/$2` `$200` (100BB) default + `20BB`/`40BB`/`100BB` selector, multiway side pots, uncalled excess returns, `lastRaiseIncrement` min-raise tracking |
| **Hero Grading** | Ad-hoc heuristic comments | GTO Wizard 4-tier framework (`OPTIMAL`, `INACCURACY`, `MISTAKE`, `BLUNDER`), Nash-consistent EVs, ±15% pot sizing snapping |

---

## 3. Data-to-Action Conversion Pipeline

```
TableState (src/lib/engine/gameEngine.ts)
  │
  ├─ getPublicGameView(state, viewerId)  ──► PublicGameView (hidden cards strictly nulled)
  │
  ▼
evaluateGTOContext(publicView, { seed, mcSamples })  (src/lib/gto/pipeline/gtoService.ts)
  ├─ PREFLOP:
  │    1. Infer PreflopQuery (mode, heroPos, villainPos, scenario, effectiveStackBB, openSizeBB)
  │    2. lookupPreflopStrategy(query) -> 169-hand matrix + multi-stack + MDF + all-in clamp
  │    3. Mask strictly onto LegalActionSpec & normalize (sum === 1.0)
  │
  └─ POSTFLOP (FLOP / TURN / RIVER):
       1. reconstructPlayerRange(view, playerId) -> 1,326-combo Float32Array via Bayes' rule (ε = 0.02)
       2. removeDeadCards(range, board) & computeHandVsRangeEquity / computeRangeAdvantage
       3. classifyBoardTexture(board) -> getSolverCbetBaseline (IP/OOP, PFA, multiway tightening)
       4. Apply exact math invariants (Pot Odds, MDF, SPR, Geometric Sizing, River B:V, Blockers)
       5. Enforce Nash indifference bounds on evByActionBB
  │
  ├──► sampleBotAction(publicView, { seed, profile })  (Mulberry32 PRNG + legal/all-in clamping)
  │      └─► applyAction(tableState, botAction)
  │
  └──► gradeHeroAction(publicView, heroAction, gtoResult)  (4-tier EV-loss & frequency grading)
         └─► GTOAuditPanel (Solver Audit | 13×13 Range Matrix | Macro Stats)
```

---

## 4. Verification Benchmarks & Test Commands

Every mathematical invariant, preflop matrix benchmark, postflop board-texture ordering, information-set isolation guarantee, and 200+ hand 6-Max/HU simulation is verified by automated unit and opaque-box E2E tests:

- **TypeScript Type Check**: `npm run lint` (`tsc --noEmit`)
- **Unit & Integration Tests**: `npm test` (`vitest run` — 82 tests across Engine, Preflop, Postflop, and Pipeline)
- **4-Tier Opaque-Box E2E Suite**: `npx vitest run --config vitest.e2e.config.ts` (45 tests covering feature contracts, boundary invariants, pairwise combinations, 200-hand 6-Max & HU workloads, and privacy/hygiene checks)
- **Production Build**: `npm run build` (`vite build && esbuild server.ts ...`)
