# ♠️ GTO Poker Trainer

[![Live Demo](https://img.shields.io/badge/Play%20Live%20Demo-Vercel-10b981?style=for-the-badge&logo=vercel&logoColor=white)](https://gto-poker-trainer-zeta.vercel.app)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&logo=react&logoColor=black)](https://react.dev/)
[![Tests](https://img.shields.io/badge/Tests-127%20Passing-22c55e?style=for-the-badge&logo=vitest&logoColor=white)](#verification--testing)
[![Offline PWA](https://img.shields.io/badge/Offline%20PWA-Airplane%20Mode%20Ready-0ea5e9?style=for-the-badge)](#offline--mobile-pwa)

An **offline-ready, 100% client-side No-Limit Texas Hold'em GTO Poker Trainer** supporting both **6-Max Ring** and **1v1 Heads-Up** play at configurable stack depths (`20BB`, `40BB`, `100BB`). Every rule, preflop equilibrium chart, 1,326-combo Bayesian postflop range model, bot decision policy, Hero EV-loss grader, and synthesized sound effect runs locally in pure TypeScript — zero backend or API key required.

👉 **[Try the Live App → gto-poker-trainer-zeta.vercel.app](https://gto-poker-trainer-zeta.vercel.app)**

---

## Screenshots

### 6-Max Ring Table (On-Felt Blind/Bet Chips, Dealer Puck & Live Action Pills)
![GTO Poker Trainer — 6-Max Table View](docs/screenshots/table-view.png)

### Per-Action Solver Audit & Plain-English Coaching
![GTO Poker Trainer — Solver Audit & Plain-English Breakdown](docs/screenshots/solver-audit.png)

### Interactive 13×13 GTO Range Matrix
![GTO Poker Trainer — 13x13 GTO Range Matrix](docs/screenshots/range-matrix.png)

---

## Engineering & Poker Highlights

- **Unified 6-Max & 1v1 Poker Engine (`src/lib/engine/`)**
  - Exact multiway side pots, uncalled-bet returns, WSOP min-raise/reopen rules, and strict **`PublicGameView`** information-set isolation (bots and coach never see hidden opponent hole cards).
  - Zero-allocation bitmask/LUT hand evaluator benchmarked at **~4.87M evaluations/sec**.
- **31 Solver-Calibrated Preflop GTO Matrices (`src/lib/gto/preflop/`)**
  - 169-hand mixed-strategy matrices across **6-Max 100bb** (24 nodes) and **1v1 Heads-Up 100bb** (7 nodes, including mixed SB limps & BB iso-raises), calibrated against published **GTO Wizard NL500**, **RangeConverter 100bb**, and **HRC** short-stack Nash push/fold benchmarks.
  - Multi-stack scaling (`<=15bb` push/fold, `20bb`, `40bb`, `100bb+`), dynamic MDF open-size scaling, and `>=65%` stack all-in clamping.
- **Bayesian Postflop GTO Engine (`src/lib/gto/postflop/`)**
  - 1,326-combo `Float32Array` Bayesian range tracker updated on every action, live hand-vs-range equity & range/nut advantage calculator, board-texture c-bet solver, and exact mathematical invariants (Pot Odds, HU & Multiway MDF, River Bluff:Value, Geometric Sizing, SPR, Card-Removal Blockers).
- **Beginner-Friendly Coaching & Grading (`src/lib/gto/pipeline/`, `src/components/gto/`)**
  - Defaults to **Beginner Mode** (`5%` pot Mistake / `10%` pot Blunder, `±25%` sizing snap) with a 1-tap **Pro Mode** (`2.5%` / `7.5%`, `±15%` sizing snap + RNG roll).
  - Evaluates Hero's exact made hand (e.g., *Straight, Queen-High*), translates solver output into plain English, includes a collapsible **`Explain Terms`** live-math glossary, and calls out **Bad Beats / Coolers** in Post-Hand Review so learners separate decision quality from short-term variance.
  - Synthesized Web Audio feedback cues (Optimal chime, Mistake drop, Blunder tone, check knocks, clay chip cascades) with iOS Safari/Chrome playback unlock.
- **Offline / Mobile PWA (`vite.config.ts`, `src/lib/offlineManager.ts`)**
  - Auto-generated Service Worker precaches 100% of app assets and automatically preloads a 100-hand Flight Pack on startup for full Airplane-Mode play on iOS/Android Home Screen.

---

## Tech Stack

- **Core:** TypeScript 5.8, React 19, Vite 6, Tailwind CSS v4
- **UI & Audio:** `motion/react`, `lucide-react`, Web Audio API (zero audio asset dependencies)
- **Testing:** Vitest 5 (82 unit/simulation tests + 45 isolated 4-tier E2E tests)
- **Deployment:** Vercel Static SPA + custom Vite offline PWA Service Worker plugin

---

## Verification & Testing

```bash
npm install
npm run lint                                    # Strict TypeScript type-check (tsc --noEmit)
npm test                                        # 82 unit & 200-hand Monte Carlo simulation tests
npx vitest run --config vitest.e2e.config.ts    # 45 opaque-box E2E tests (Tiers 1–4)
npm run build                                   # Production SPA + auto-generated sw.js
```

## Architecture & Source of Truth

See [`docs/GTO_ARCHITECTURE.md`](docs/GTO_ARCHITECTURE.md) for the full solver calibration benchmarks, legacy-vs-upgraded comparison, and data-to-action conversion pipeline.
