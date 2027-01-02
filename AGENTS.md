---
description: Plain-English poker UI, hand-naming, jargon-hygiene, beginner grading, and mobile UX rules for GTO Poker Trainer
---
# GTO Poker Trainer — UI & Coaching Guardrails

Whenever editing UI copy, solver rationales, post-hand reviews, or table components in this repository, always follow these rules:

## 1. Always Name Hero's Made Hand
- Whenever displaying Hero's hole cards alongside a board (Post-Hand Review recap, Solver Audit rationale, Replayer, or table), always include the plain-English evaluated hand name next to the cards — e.g., `T♦️ A♥️ (Pair of Aces)` or `T♣️ 8♣️ (Straight, Queen-High)`. Never force the player to decode raw cards alone.
- At showdown, always display the winning hand name prominently in both the center winner pill and the winning seat card (`pay.handName`).

## 2. Zero Internal Solver Jargon in User-Facing Copy
- Never expose internal enums, spot IDs, or debug tags (such as `FACING_RFI`, `6max_100bb_rfi_UTG`, `SETS_AND_NUTS`, `Engine Source`, or raw `grade.explanation` debug strings) in the GTO Takeaway, Solver Rationale, 13×13 Matrix header, or Macro Stats panels.
- Keep takeaways concise and human-readable: showing `% GTO freq` (e.g., `0.0% GTO freq`) is helpful, but strip noisy secondary stats (`SPR`, `Pot Odds`, `MDF`, `Blocker score`, etc.) out of takeaway prose and keep them inside the dedicated **Macro Stats** tab or behind the **`Explain Terms`** toggle.

## 3. Plain-English Definitions & Street-Accurate Advice
- Every math metric displayed (`SPR`, `Pot Odds`, `MDF`, `Hand Equity`, `Range Equity`) must include a plain-English explanation or live breakdown behind `Explain Terms`.
- Never display street-inapplicable advice:
  - On the **River**, omit all Flop/Turn "future cards" or "protection bet" language.
  - On unopened **Preflop (RFI)** spots, hide/mark `MDF` as `N/A`.
  - When Hero holds a strong value hand (Two Pair+), frame card blockers around blocking Villain's monsters—never tell a Straight/Flush to "bluff."

## 4. Beginner-Friendly Grading & Process-vs-Result Framing
- Default to **Beginner Mode** (`<5%` pot = `OPTIMAL`, `5–10%` pot = `MISTAKE`, `10%+` pot = `BLUNDER`, `±25%` pot sizing tolerance, `RNG` pill hidden), with an optional **Pro Mode** (`2.5%` / `7.5%`, `±15%` sizing tolerance, `RNG` shown) toggle in Settings.
- Present a clean 3-tier grade UX (`OPTIMAL`, `MISTAKE`, `BLUNDER`) by treating `INACCURACY` as `OPTIMAL` across badges, logs, reviews, and audio cues—keeping `CLOSE (ALT LINE)` only when Hero chooses a `<5%` off-strategy action with low EV loss.
- Never praise an off-strategy (`<5%` freq) or `MISTAKE`/`BLUNDER` play as "Nice play" or "Valid mixed line."
- When Hero makes an optimal late-street/all-in play and still loses at showdown, explicitly call it out in the Post-Hand Takeaway as a **Bad Beat / Cooler (Right Play, Unlucky Result)**.

## 5. Sizing Clarity & Mobile-First Layout
- Always display **both `$` and `bb`** side-by-side when comparing Hero's bet/raise against GTO sizing (e.g., `BET to $10 (5.0bb)` vs `GTO Optimal: BET to $7 (3.3bb)`).
- **Compact Pot & Chip Visuals (No Denomination Clutter):** Never render multi-column chip denomination breakdowns (`$5×4`, `$1×3`) or tall vertical chip stacks on the felt. Represent the pot cleanly with a minimal text-only **total pot pill** (`Pot: $X · Ybb`) above the board so the center felt stays uncluttered and never overlaps community cards, bet pills, or Hero's hole cards.
- **Zero-`NaN` UI Numeric Formatting:** Never pass unguarded fields into `Math.max(x, 1)` or divide for `bb`/`%` display (`Math.max(undefined, 1)` returns `NaN`). Always read big blind from `tableState.config.bigBlind` (or `publicView.bigBlind`) with a finite positive fallback (`Number.isFinite(bb) && bb > 0 ? bb : BIG_BLIND`) so UI badges never render `NaN`, `Infinity`, or `undefined`.
- Keep mobile (`< 640px`) zero-scroll for core play: 1-row slim header with expandable settings drawer, portrait table coordinates with zero overlaps, and pinned `44px+` Undo/Continue modal footer buttons.
