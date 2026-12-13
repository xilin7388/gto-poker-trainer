import type { PreflopSpotDefinition } from "./schema";
import { buildPreflopMatrix } from "./canonical";

const SOURCE_TAG_HU = "GTO-1v1-HU-100bb-2.25bbOpen-MixedLimp";

/**
 * Solver-calibrated 1v1 Heads-Up 100bb Preflop GTO Matrices.
 * Covers:
 * - HU BTN/SB Open (mixed Raise 2.25bb + Limp + Fold; VPIP 80–96%, balanced limp traps)
 * - HU BB vs SB Raise (Defend 62–72%, 3-bet 15–20%, Call 45–55%)
 * - HU BB vs SB Limp (Iso-raise 28–42%, Check 58–72%, Fold === 0.0 strictly)
 * - HU SB vs BB 3-Bet (4-bet / Call / Fold)
 * - HU SB vs BB Iso-Raise (Limp-3bet / Limp-call / Limp-fold)
 * - HU Facing 4-Bet (5-bet jam / Call / Fold)
 * - HU Facing 5-Bet Jam (Call / Fold)
 */
export const HEADS_UP_100BB_SPOTS: readonly PreflopSpotDefinition[] = [
  // ==========================================================================
  // 1. HU BTN/SB OPEN (Raise 2.25bb + Mixed Limp + Fold)
  // Targets: VPIP 80-96%, Raise 55-75%, Limp 15-35%, Fold 4-20%
  // ==========================================================================
  {
    spotId: "hu_100bb_rfi_BTN_SB",
    mode: "1v1",
    scenario: "RFI",
    heroPos: "BTN_SB",
    baseStackBB: 100,
    defaultSizingBB: 2.25,
    legalActions: ["fold", "limp", "raise"],
    sourceTag: SOURCE_TAG_HU,
    matrix: buildPreflopMatrix({
      raise: [
        // Premium & medium pairs (trapping AA/KK/QQ mixes into limp range)
        "AA:0.75, KK:0.8, QQ:0.85, JJ-77, 66:0.75, 55:0.65, 44:0.55, 33:0.5, 22:0.45",
        // Suited Aces, Kings, Queens, Jacks
        "AKs-A8s, A7s:0.8, A6s:0.7, A5s-A3s, A2s:0.75",
        "KQs-K8s, K7s:0.75, K6s:0.8, K5s:0.7, K4s:0.6, K3s:0.5, K2s:0.45",
        "QJs-Q7s, Q6s:0.65, Q5s:0.55, Q4s:0.45, Q3s:0.35, Q2s:0.3",
        "JTs-J7s, J6s:0.55, J5s:0.45, J4s:0.35, J3s:0.3, J2s:0.25",
        // Suited connectors & gappers
        "T9s-T6s, T5s:0.45, T4s:0.35, T3s:0.3, T2s:0.2",
        "98s-96s, 95s:0.5, 94s:0.3, 93s:0.25, 92s:0.2",
        "87s-85s, 84s:0.4, 83s:0.25, 82s:0.2",
        "76s-74s, 73s:0.35, 72s:0.2",
        "65s-63s, 62s:0.3, 54s-52s, 43s:0.65, 42s:0.3, 32s:0.35",
        // Offsuit hands
        "AKo-A2o",
        "KQo-K6o, K5o:0.75, K4o:0.6, K3o:0.5, K2o:0.45",
        "QJo-Q7o, Q6o:0.6, Q5o:0.5, Q4o:0.4, Q3o:0.3, Q2o:0.25",
        "JTo-J7o, J6o:0.5, J5o:0.4, J4o:0.3, T9o-T7o, T6o:0.45, 98o-97o, 96o:0.4, 87o-86o, 76o:0.7, 75o:0.4, 65o:0.65, 54o:0.55",
      ].join(", "),
      limp: [
        // Balanced limp traps (protects limp range from relentless BB iso-raising)
        "AA:0.25, KK:0.2, QQ:0.15, 66:0.25, 55:0.35, 44:0.45, 33:0.5, 22:0.55",
        "A7s:0.2, A6s:0.3, A2s:0.25",
        "K7s:0.25, K6s:0.2, K5s:0.3, K4s:0.4, K3s:0.5, K2s:0.55",
        "Q6s:0.35, Q5s:0.45, Q4s:0.55, Q3s:0.65, Q2s:0.7",
        "J6s:0.45, J5s:0.55, J4s:0.65, J3s:0.7, J2s:0.75",
        "T5s:0.55, T4s:0.65, T3s:0.7, T2s:0.8",
        "95s:0.5, 94s:0.7, 93s:0.75, 92s:0.8",
        "84s:0.6, 83s:0.75, 82s:0.75, 73s:0.65, 72s:0.7, 62s:0.7, 43s:0.35, 42s:0.7, 32s:0.65",
        // Offsuit limps (medium equity + playable connected/high-card hands)
        "K5o:0.25, K4o:0.4, K3o:0.5, K2o:0.55",
        "Q6o:0.4, Q5o:0.5, Q4o:0.6, Q3o:0.7, Q2o:0.75",
        "J6o:0.5, J5o:0.6, J4o:0.7, J3o:0.7, J2o:0.55",
        "T6o:0.55, T5o:0.7, T4o:0.55, T3o:0.35, 96o:0.6, 95o:0.65, 94o:0.35",
        "85o:0.7, 84o:0.4, 76o:0.3, 75o:0.6, 74o:0.55, 65o:0.35, 64o:0.65, 63o:0.35, 54o:0.45, 53o:0.55, 43o:0.5",
      ].join(", "),
      includeKeys: ["fold", "limp", "raise"],
    }),
  },

  // ==========================================================================
  // 2. HU BB vs SB RAISE (2.25bb open -> 3B 9.0bb / Call / Fold)
  // Targets: Defend 62-72%, 3-bet 15-20%, Call 45-55%
  // ==========================================================================
  {
    spotId: "hu_100bb_facingRfi_BB_vs_BTN_SB",
    mode: "1v1",
    scenario: "FACING_RFI",
    heroPos: "BB",
    villainPos: "BTN_SB",
    baseStackBB: 100,
    defaultSizingBB: 9.0,
    referenceFacingSizeBB: 2.25,
    legalActions: ["fold", "call", "raise"],
    sourceTag: SOURCE_TAG_HU,
    matrix: buildPreflopMatrix({
      raise: [
        // Value 3-bets
        "AA-77, 66:0.45, 55:0.3",
        "AKs-A9s, A8s:0.45, A7s:0.3, A5s:0.75, A4s:0.7, A3s:0.5, A2s:0.35",
        "KQs-KTs, K9s:0.45, K6s:0.35, K5s:0.4, K4s:0.3, QJs-QTs, Q9s:0.4, Q6s:0.3, JTs:0.55, J9s:0.35, T9s:0.45, 98s:0.35, 87s:0.3, 76s:0.3, 65s:0.3, 54s:0.3",
        "AKo-ATo, A9o:0.35, KQo-KJo, KTo:0.4, QJo:0.45, QTo:0.25",
      ].join(", "),
      call: [
        "66:0.55, 55:0.7, 44-22",
        "A8s:0.55, A7s:0.7, A6s, A5s:0.25, A4s:0.3, A3s:0.5, A2s:0.65",
        "K9s:0.55, K8s-K7s, K6s:0.65, K5s:0.6, K4s:0.7, K3s-K2s",
        "Q9s:0.6, Q8s-Q7s, Q6s:0.7, Q5s-Q2s",
        "JTs:0.45, J9s:0.65, J8s-J2s",
        "T9s:0.55, T8s-T3s, T2s:0.7",
        "98s:0.65, 97s-94s, 93s:0.6, 87s:0.7, 86s-84s, 76s:0.7, 75s-74s, 65s:0.7, 64s-63s, 54s:0.7, 53s-52s, 43s-42s, 32s:0.7",
        "A9o:0.65, A8o-A2o",
        "KTo:0.6, K9o-K5o, K4o:0.75, K3o:0.55, K2o:0.35",
        "QJo:0.55, QTo:0.75, Q9o-Q7o, Q6o:0.55, JTo-J8o, J7o:0.6, T9o-T8o, T7o:0.5, 98o-97o, 87o, 86o:0.5, 76o, 65o:0.7, 54o:0.5",
      ].join(", "),
      includeKeys: ["fold", "call", "raise"],
    }),
  },

  // ==========================================================================
  // 3. HU BB vs SB LIMP (Iso-raise 3.75bb / Check — FOLD === 0.0 STRICTLY)
  // Targets: Iso-raise 28-42%, Check 58-72%, Fold === 0%
  // ==========================================================================
  {
    spotId: "hu_100bb_facingLimp_BB_vs_BTN_SB",
    mode: "1v1",
    scenario: "FACING_LIMP",
    heroPos: "BB",
    villainPos: "BTN_SB",
    baseStackBB: 100,
    defaultSizingBB: 3.75,
    referenceFacingSizeBB: 1.0,
    legalActions: ["check", "raise"],
    sourceTag: SOURCE_TAG_HU,
    matrix: buildPreflopMatrix({
      raise: [
        // Polarized value iso-raises
        "AA-66, 55:0.55, 44:0.35",
        "AKs-A7s, A6s:0.45, A5s-A2s:0.55",
        "KQs-K8s, K7s:0.45, K5s-K2s:0.45",
        "QJs-Q8s, Q7s:0.35, Q5s-Q2s:0.4",
        "JTs-J8s, J7s:0.35, J4s-J2s:0.3",
        "T9s-T8s, T7s:0.35, 98s:0.6, 97s:0.35, 87s:0.55, 86s:0.35, 76s:0.5, 65s:0.5, 54s:0.5, 53s:0.35, 43s:0.35",
        // Offsuit value + polarized low-card blockers
        "AKo-A8o, A7o:0.45, A5o-A2o:0.35",
        "KQo-K9o, K8o:0.35, K5o-K3o:0.25",
        "QJo-QTo, Q9o:0.45, JTo:0.65, J9o:0.35, T9o:0.45, 98o:0.3",
      ].join(", "),
      remainderAction: "check",
      includeKeys: ["fold", "check", "raise"],
    }),
  },

  // ==========================================================================
  // 4. HU SB vs BB 3-BET (4-Bet 22.0bb / Call / Fold)
  // ==========================================================================
  {
    spotId: "hu_100bb_facing3bet_BTN_SB_vs_BB",
    mode: "1v1",
    scenario: "FACING_3BET",
    heroPos: "BTN_SB",
    villainPos: "BB",
    baseStackBB: 100,
    defaultSizingBB: 22.0,
    referenceFacingSizeBB: 9.0,
    legalActions: ["fold", "call", "raise"],
    sourceTag: SOURCE_TAG_HU,
    matrix: buildPreflopMatrix({
      raise: [
        "AA-JJ, TT:0.45, 99:0.25",
        "AKs-AQs, AJs:0.4, A5s:0.75, A4s:0.7, A3s:0.45, KQs:0.45, KJs:0.3, K9s:0.25, QJs:0.3, Q9s:0.25",
        "AKo-AQo, AJo:0.45, KQo:0.5, KJo:0.3",
      ].join(", "),
      call: [
        "TT:0.55, 99:0.75, 88-33, 22:0.65",
        "AJs:0.6, ATs-A6s, A5s:0.25, A4s:0.3, A3s:0.55, A2s",
        "KQs:0.55, KJs:0.7, KTs, K9s:0.75, K8s-K5s, K4s:0.5",
        "QJs:0.7, QTs, Q9s:0.75, Q8s-Q6s",
        "JTs-J7s, T9s-T7s, 98s-96s, 87s-85s, 76s-75s, 65s-64s, 54s",
        "AJo:0.55, ATo-A8o, KQo:0.5, KJo:0.65, KTo, QJo-QTo, JTo",
      ].join(", "),
      includeKeys: ["fold", "call", "raise"],
    }),
  },

  // ==========================================================================
  // 5. HU SB vs BB ISO-RAISE (Limp-3Bet 12.5bb / Limp-Call / Limp-Fold)
  // ==========================================================================
  {
    spotId: "hu_100bb_facingIso_BTN_SB_vs_BB",
    mode: "1v1",
    scenario: "FACING_ISO",
    heroPos: "BTN_SB",
    villainPos: "BB",
    baseStackBB: 100,
    defaultSizingBB: 12.5,
    referenceFacingSizeBB: 3.75,
    legalActions: ["fold", "call", "raise"],
    sourceTag: SOURCE_TAG_HU,
    matrix: buildPreflopMatrix({
      raise: [
        // Trapped premiums + polarized limp-3bet bluffs
        "AA-QQ, JJ:0.75, TT:0.4, AKs-AQs, AJs:0.45, A5s-A3s:0.6, KQs:0.55, K6s-K4s:0.4, Q7s:0.35, 86s:0.35, 75s:0.35",
        "AKo-AQo, AJo:0.35, KQo:0.4",
      ].join(", "),
      call: [
        "JJ:0.25, TT:0.6, 99-22",
        "AJs:0.55, ATs-A6s, A5s-A3s:0.4, A2s",
        "KQs:0.45, KJs-K7s, K6s-K4s:0.6, K3s-K2s",
        "QJs-Q8s, Q7s:0.65, Q6s-Q2s",
        "JTs-J4s, T9s-T5s, 98s-95s, 87s, 86s:0.65, 85s, 76s, 75s:0.65, 65s-64s, 54s-53s, 43s",
        "AJo:0.65, ATo-A2o, KQo:0.6, KJo-K6o, K5o:0.6, QJo-Q7o, JTo-J7o, T9o-T7o, 98o-97o, 87o-86o, 76o, 65o, 54o",
      ].join(", "),
      includeKeys: ["fold", "call", "raise"],
    }),
  },

  // ==========================================================================
  // 6. HU FACING 4-BET (BB vs SB 4B -> 5-Bet Jam 100bb / Call / Fold)
  // ==========================================================================
  {
    spotId: "hu_100bb_facing4bet_BB_vs_BTN_SB",
    mode: "1v1",
    scenario: "FACING_4BET",
    heroPos: "BB",
    villainPos: "BTN_SB",
    baseStackBB: 100,
    defaultSizingBB: 100,
    referenceFacingSizeBB: 22.0,
    legalActions: ["fold", "call", "allIn"],
    sourceTag: SOURCE_TAG_HU,
    matrix: buildPreflopMatrix({
      allIn: "AA:0.7, KK:0.85, QQ:0.65, JJ:0.45, TT:0.25, AKs:0.75, AKo:0.65, AQs:0.3, A5s:0.55, A4s:0.4, KQs:0.25",
      call: "AA:0.3, KK:0.15, QQ:0.35, JJ:0.55, TT:0.75, 99, 88:0.75, 77:0.4, AKs:0.25, AQs:0.7, AJs-ATs, KQs:0.75, KJs:0.65, QJs:0.6, JTs:0.5, A5s:0.35, A4s:0.3, AKo:0.35, AQo:0.65",
      includeKeys: ["fold", "call", "raise", "allIn"],
    }),
  },

  // ==========================================================================
  // 7. HU FACING 5-BET JAM (SB vs BB 100bb Jam -> Call / Fold)
  // ==========================================================================
  {
    spotId: "hu_100bb_facing5betJam_BTN_SB_vs_BB",
    mode: "1v1",
    scenario: "FACING_5BET_JAM",
    heroPos: "BTN_SB",
    villainPos: "BB",
    baseStackBB: 100,
    defaultSizingBB: 100,
    referenceFacingSizeBB: 100,
    legalActions: ["fold", "call"],
    sourceTag: SOURCE_TAG_HU,
    matrix: buildPreflopMatrix({
      call: "AA-JJ, TT:0.65, 99:0.25, AKs, AQs:0.55, AKo",
      includeKeys: ["fold", "call", "raise"],
    }),
  },
];

export const HEADS_UP_SPOT_BY_ID: ReadonlyMap<string, PreflopSpotDefinition> = new Map(
  HEADS_UP_100BB_SPOTS.map((spot) => [spot.spotId, spot])
);
