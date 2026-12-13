# GTO Poker Trainer

A solver-backed **No-Limit Texas Hold'em GTO Poker Trainer** supporting both **6-Max Ring** and **1v1 Heads-Up** play at configurable stack depths (`20BB`, `40BB`, `100BB`). All poker rules, 169-hand preflop mixed-strategy matrices, 1,326-combo Bayesian postflop range tracking, bot policies, and Hero EV-loss grading run **100% client-side in pure TypeScript**.

## Key Features

- **Unified 6-Max Ring & 1v1 Heads-Up Engine (`src/lib/engine/`)**: Full Texas Hold'em rules with exact multiway side pots, uncalled-bet returns, `lastRaiseIncrement` min-raise tracking, and strict information-set isolation (`PublicGameView` never exposes hidden hole cards).
- **Solver-Calibrated Preflop GTO Matrices (`src/lib/gto/preflop/`)**: 169-hand mixed-strategy charts for 6-Max 100bb, 1v1 HU 100bb (including mixed SB limps and BB iso-raises), and multi-stack regimes (`10–100bb+`) with dynamic MDF open-size scaling and 65% stack all-in clamping.
- **Bayesian Postflop GTO Engine (`src/lib/gto/postflop/`)**: 1,326-combo `Float32Array` Bayesian range tracker, live hand-vs-range equity & range/nut advantage, board-texture c-bet solver, and exact mathematical invariants (Pot Odds, HU & Multiway MDF, River Bluff:Value, Geometric Sizing, SPR, Card-Removal Blockers).
- **Per-Action GTO Audit Gate & Interactive 13×13 Range Matrix (`src/components/gto/`)**: Grades every Hero decision on GTO Wizard's 4-tier scale (`OPTIMAL`, `INACCURACY`, `MISTAKE`, `BLUNDER`) with Continue / Undo, interactive 13×13 frequency grid, and live Macro Stats.
- **Post-Hand Review & Time-Travel Replayer**: 0–100 GTO accuracy score, structured Markdown review cards, and **Redo from Step** to replay any Hero decision from its exact immutable state snapshot.

## Tech Stack

- **Frontend**: React 19, TypeScript 5.8, Vite 6, Tailwind CSS v4, `motion/react`, `lucide-react`, Web Audio API
- **Testing**: Vitest 5 (Unit + isolated 4-Tier Opaque-Box E2E suite)
- **Optional Sidecar**: Express + `@google/genai` (`server.ts`, leak-free public-info coaching)

## Local Setup & Commands

```bash
npm install
```

| Command | Description |
|---|---|
| `npm run dev` | Start local Vite + Express dev server on `http://localhost:3000` |
| `npm run lint` | Run strict TypeScript type-checking (`tsc --noEmit`) |
| `npm test` | Run all unit & integration tests (`vitest run`) |
| `npx vitest run --config vitest.e2e.config.ts` | Run the 4-tier opaque-box E2E verification suite |
| `npm run build` | Build production SPA (`dist/`) and bundled Node server (`dist/server.cjs`) |

## Deployment (Vercel Static SPA)

The production app builds to a static Vite bundle (`dist/`) with `npm run build` and runs 100% client-side on Vercel without requiring any backend server or API key. Setting `GEMINI_API_KEY` is strictly optional for local sidecar narrative coaching via `server.ts`.

## Architecture & Source of Truth

See [`docs/GTO_ARCHITECTURE.md`](docs/GTO_ARCHITECTURE.md) for the complete solver source-of-truth benchmarks, legacy vs. upgraded comparison, and data-to-action conversion pipeline.
