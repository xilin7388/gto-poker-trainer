import type { PreflopSpotDefinition } from "./schema";
import { buildPreflopMatrix } from "./canonical";

const SOURCE_TAG_6MAX = "GTO-6Max-100bb-NL500-2.5bbRFI-3.0bbSB";

/**
 * Solver-calibrated 6-Max 100bb Preflop GTO Matrices (NL500 5%/0.6bb cap baseline).
 * Covers:
 * - 5 RFI spots (UTG, HJ, CO, BTN at 2.5bb; SB at 3.0bb; 0% open-limp)
 * - All 15 Facing-RFI matchups (HJ/CO/BTN/SB/BB vs earlier openers)
 * - Facing 3-Bet (IP & OOP)
 * - Facing 4-Bet (IP & OOP)
 */
export const SIX_MAX_100BB_SPOTS: readonly PreflopSpotDefinition[] = [
  // ==========================================================================
  // 1. RFI SPOTS (UTG, HJ, CO, BTN = 2.5bb; SB = 3.0bb; 0% open-limp)
  // ==========================================================================
  {
    spotId: "6max_100bb_rfi_UTG",
    mode: "6max",
    scenario: "RFI",
    heroPos: "UTG",
    baseStackBB: 100,
    defaultSizingBB: 2.5,
    legalActions: ["fold", "raise"],
    sourceTag: SOURCE_TAG_6MAX,
    matrix: buildPreflopMatrix({
      raise: [
        "AA-55, 44:0.6, 33:0.4, 22:0.3",
        "AKs-A9s, A8s:0.6, A7s:0.5, A6s:0.5, A5s, A4s, A3s:0.6, A2s:0.4",
        "KQs-K9s, K8s:0.35, QJs-Q9s, JTs, J9s:0.65, T9s, 98s:0.65, 87s:0.5, 76s:0.5, 65s:0.4",
        "AKo-AJo, ATo:0.85, KQo, KJo:0.75, QJo:0.3",
      ].join(", "),
      includeKeys: ["fold", "raise"],
    }),
  },
  {
    spotId: "6max_100bb_rfi_HJ",
    mode: "6max",
    scenario: "RFI",
    heroPos: "HJ",
    baseStackBB: 100,
    defaultSizingBB: 2.5,
    legalActions: ["fold", "raise"],
    sourceTag: SOURCE_TAG_6MAX,
    matrix: buildPreflopMatrix({
      raise: [
        "AA-44, 33:0.75, 22:0.65",
        "AKs-A2s",
        "KQs-K8s, K7s:0.5, K6s:0.6, K5s:0.4",
        "QJs-Q9s, Q8s:0.45, JTs-J9s, J8s:0.3",
        "T9s, 98s, 87s, 76s, 65s, 54s:0.5, T8s:0.5, 97s:0.35",
        "AKo-ATo, KQo-KJo, KTo:0.55, QJo, QTo:0.3, JTo:0.3",
      ].join(", "),
      includeKeys: ["fold", "raise"],
    }),
  },
  {
    spotId: "6max_100bb_rfi_CO",
    mode: "6max",
    scenario: "RFI",
    heroPos: "CO",
    baseStackBB: 100,
    defaultSizingBB: 2.5,
    legalActions: ["fold", "raise"],
    sourceTag: SOURCE_TAG_6MAX,
    matrix: buildPreflopMatrix({
      raise: [
        "AA-22",
        "AKs-A2s",
        "KQs-K5s, K4s:0.65, K3s:0.5, K2s:0.35",
        "QJs-Q8s, Q7s:0.5, Q6s:0.4",
        "JTs-J8s, J7s:0.35",
        "T9s-54s, T8s, 97s, 86s, 75s, 64s, T7s:0.3, 53s:0.3",
        "AKo-A9o, A8o:0.45, A5o:0.35, KQo-KTo, QJo-QTo, JTo:0.85",
      ].join(", "),
      includeKeys: ["fold", "raise"],
    }),
  },
  {
    spotId: "6max_100bb_rfi_BTN",
    mode: "6max",
    scenario: "RFI",
    heroPos: "BTN",
    baseStackBB: 100,
    defaultSizingBB: 2.5,
    legalActions: ["fold", "raise"],
    sourceTag: SOURCE_TAG_6MAX,
    matrix: buildPreflopMatrix({
      raise: [
        "AA-22",
        "AKs-A2s, KQs-K2s, QJs-Q2s",
        "JTs-J5s, J4s:0.5, J3s:0.4",
        "T9s-T6s, 98s-96s, 87s-85s, 76s-74s, 65s-64s, 54s-53s, 43s:0.75",
        "AKo-A5o, A4o:0.8, A3o:0.7, A2o:0.55",
        "KQo-K8o, K7o:0.45, QJo-Q9o, Q8o:0.45, JTo-J9o, J8o:0.45, T9o, T8o:0.5, 98o:0.55, 87o:0.3",
      ].join(", "),
      includeKeys: ["fold", "raise"],
    }),
  },
  {
    spotId: "6max_100bb_rfi_SB",
    mode: "6max",
    scenario: "RFI",
    heroPos: "SB",
    baseStackBB: 100,
    defaultSizingBB: 3.0,
    legalActions: ["fold", "raise"],
    sourceTag: SOURCE_TAG_6MAX,
    matrix: buildPreflopMatrix({
      raise: [
        "AA-22",
        "AKs-A2s, KQs-K2s, QJs-Q4s, Q3s:0.5, Q2s:0.4",
        "JTs-J6s, T9s-T6s, 98s-96s, 87s-85s, 76s-75s, 65s, 54s, 64s:0.5, 53s:0.5, 43s:0.4",
        "AKo-A7o, A6o:0.4, A5o:0.8, A4o:0.5, A3o:0.3",
        "KQo-K9o, K8o:0.35, QJo-Q9o, JTo-J9o, T9o:0.85, 98o:0.35",
      ].join(", "),
      includeKeys: ["fold", "raise"],
    }),
  },

  // ==========================================================================
  // 2. FACING RFI — ALL 15 MATCHUPS (3-Bet 3.0–3.5x IP, 4.0–4.5x OOP)
  // ==========================================================================
  // 2.1 HJ vs UTG (IP, 3B 7.5bb)
  {
    spotId: "6max_100bb_facingRfi_HJ_vs_UTG",
    mode: "6max",
    scenario: "FACING_RFI",
    heroPos: "HJ",
    villainPos: "UTG",
    baseStackBB: 100,
    defaultSizingBB: 7.5,
    referenceFacingSizeBB: 2.5,
    legalActions: ["fold", "call", "raise"],
    sourceTag: SOURCE_TAG_6MAX,
    matrix: buildPreflopMatrix({
      raise: "AA-QQ, JJ:0.55, TT:0.3, AKs-AQs, AJs:0.45, ATs:0.35, A5s:0.65, A4s:0.45, KQs:0.6, KJs:0.35, AKo, AQo:0.5, KQo:0.35",
      call: "JJ:0.45, TT:0.7, 99-77, 66:0.5, AJs:0.55, ATs:0.5, KQs:0.4, KJs:0.4, KTs:0.45, QJs:0.65, JTs:0.65, T9s:0.5, 98s:0.35, AQo:0.3",
      includeKeys: ["fold", "call", "raise"],
    }),
  },
  // 2.2 CO vs UTG (IP, 3B 7.5bb)
  {
    spotId: "6max_100bb_facingRfi_CO_vs_UTG",
    mode: "6max",
    scenario: "FACING_RFI",
    heroPos: "CO",
    villainPos: "UTG",
    baseStackBB: 100,
    defaultSizingBB: 7.5,
    referenceFacingSizeBB: 2.5,
    legalActions: ["fold", "call", "raise"],
    sourceTag: SOURCE_TAG_6MAX,
    matrix: buildPreflopMatrix({
      raise: "AA-QQ, JJ:0.6, TT:0.35, AKs-AQs, AJs:0.55, ATs:0.4, A5s:0.75, A4s:0.55, KQs:0.65, KJs:0.4, KTs:0.3, QJs:0.3, AKo, AQo:0.6, KQo:0.4",
      call: "JJ:0.4, TT:0.65, 99-66, 55:0.4, AJs:0.45, ATs:0.55, KQs:0.35, KJs:0.45, KTs:0.45, QJs:0.55, QTs:0.5, JTs:0.7, T9s:0.6, 98s:0.45, 87s:0.35, AQo:0.3",
      includeKeys: ["fold", "call", "raise"],
    }),
  },
  // 2.3 CO vs HJ (IP, 3B 7.5bb)
  {
    spotId: "6max_100bb_facingRfi_CO_vs_HJ",
    mode: "6max",
    scenario: "FACING_RFI",
    heroPos: "CO",
    villainPos: "HJ",
    baseStackBB: 100,
    defaultSizingBB: 7.5,
    referenceFacingSizeBB: 2.5,
    legalActions: ["fold", "call", "raise"],
    sourceTag: SOURCE_TAG_6MAX,
    matrix: buildPreflopMatrix({
      raise: "AA-QQ, JJ:0.7, TT:0.45, 99:0.25, AKs-AJs, ATs:0.55, A5s:0.8, A4s:0.65, A3s:0.3, KQs:0.75, KJs:0.55, KTs:0.4, QJs:0.45, JTs:0.35, AKo, AQo:0.75, AJo:0.35, KQo:0.5",
      call: "JJ:0.3, TT:0.55, 99:0.75, 88-66, 55:0.55, ATs:0.45, A9s:0.35, KQs:0.25, KJs:0.45, KTs:0.45, QJs:0.55, QTs:0.65, JTs:0.65, T9s:0.7, 98s:0.55, 87s:0.45, 76s:0.35, AQo:0.25",
      includeKeys: ["fold", "call", "raise"],
    }),
  },
  // 2.4 BTN vs UTG (IP, 3B 7.5bb — target total continue 12% – 17%, strictly < BTN vs HJ)
  {
    spotId: "6max_100bb_facingRfi_BTN_vs_UTG",
    mode: "6max",
    scenario: "FACING_RFI",
    heroPos: "BTN",
    villainPos: "UTG",
    baseStackBB: 100,
    defaultSizingBB: 7.5,
    referenceFacingSizeBB: 2.5,
    legalActions: ["fold", "call", "raise"],
    sourceTag: SOURCE_TAG_6MAX,
    matrix: buildPreflopMatrix({
      raise: "AA-QQ, JJ:0.55, TT:0.3, AKs-AQs, AJs:0.5, ATs:0.4, A5s:0.75, A4s:0.65, A3s:0.35, KQs:0.6, KJs:0.4, KTs:0.35, QJs:0.35, AKo, AQo:0.6, AJo:0.35, KQo:0.45",
      call: "JJ:0.45, TT:0.7, 99-55, 44:0.5, AJs:0.5, ATs:0.6, A9s:0.65, A8s:0.25, KQs:0.4, KJs:0.6, KTs:0.65, K9s:0.55, QJs:0.65, QTs:0.8, Q9s:0.25, JTs, J9s:0.3, T9s:0.85, 98s:0.75, 87s:0.65, 76s:0.6, 65s:0.5, AQo:0.4, AJo:0.25, KQo:0.35",
      includeKeys: ["fold", "call", "raise"],
    }),
  },
  // 2.5 BTN vs HJ (IP, 3B 7.5bb — strictly > BTN vs UTG and < BTN vs CO)
  {
    spotId: "6max_100bb_facingRfi_BTN_vs_HJ",
    mode: "6max",
    scenario: "FACING_RFI",
    heroPos: "BTN",
    villainPos: "HJ",
    baseStackBB: 100,
    defaultSizingBB: 7.5,
    referenceFacingSizeBB: 2.5,
    legalActions: ["fold", "call", "raise"],
    sourceTag: SOURCE_TAG_6MAX,
    matrix: buildPreflopMatrix({
      raise: "AA-QQ, JJ:0.7, TT:0.5, 99:0.3, AKs-AJs, ATs:0.55, A9s:0.3, A5s:0.85, A4s:0.7, A3s:0.35, A2s:0.2, KQs:0.75, KJs:0.55, KTs:0.4, K9s:0.25, QJs:0.45, QTs:0.3, JTs:0.35, AKo, AQo:0.7, AJo:0.45, KQo:0.55, KJo:0.25",
      call: "JJ:0.3, TT:0.5, 99:0.7, 88-55, 44:0.8, 33:0.5, 22:0.3, ATs:0.45, A9s:0.5, A8s:0.5, A7s:0.4, A6s:0.3, KQs:0.25, KJs:0.45, KTs:0.5, K9s:0.45, QJs:0.55, QTs:0.6, Q9s:0.5, JTs:0.65, J9s:0.55, T9s:0.75, T8s:0.4, 98s:0.65, 87s:0.55, 76s:0.45, 65s:0.35, 54s:0.4, AQo:0.3, AJo:0.35, KQo:0.35",
      includeKeys: ["fold", "call", "raise"],
    }),
  },
  // 2.6 BTN vs CO (IP, 3B 7.5bb — target 3-bet 9% – 13%, Call 4% – 8%, strictly > BTN vs HJ)
  {
    spotId: "6max_100bb_facingRfi_BTN_vs_CO",
    mode: "6max",
    scenario: "FACING_RFI",
    heroPos: "BTN",
    villainPos: "CO",
    baseStackBB: 100,
    defaultSizingBB: 7.5,
    referenceFacingSizeBB: 2.5,
    legalActions: ["fold", "call", "raise"],
    sourceTag: SOURCE_TAG_6MAX,
    matrix: buildPreflopMatrix({
      raise: [
        "AA-JJ, TT:0.6, 99:0.35, 88:0.25",
        "AKs-ATs, A9s:0.4, A8s:0.3, A5s:0.9, A4s:0.8, A3s:0.55, A2s:0.4",
        "KQs-KJs, KTs:0.65, K9s:0.45, K8s:0.25, QJs:0.6, QTs:0.45, Q9s:0.3, JTs:0.45, J9s:0.25, T9s:0.35, 98s:0.25",
        "AKo-AQo, AJo:0.65, ATo:0.45, KQo:0.65, KJo:0.5, QJo:0.3",
      ].join(", "),
      call: [
        "TT:0.4, 99:0.65, 88:0.75, 77-66, 55:0.8, 44:0.65, 33:0.5, 22:0.35",
        "A9s:0.5, A8s:0.5, A7s:0.5, A6s:0.4, KTs:0.35, K9s:0.4, K8s:0.35, QJs:0.4, QTs:0.45, Q9s:0.5, JTs:0.55, J9s:0.5, T9s:0.55, T8s:0.5, 98s:0.55, 87s:0.5, 76s:0.45, 65s:0.35, 54s:0.5",
        "AJo:0.35, KQo:0.35, KJo:0.3, QJo:0.3",
      ].join(", "),
      includeKeys: ["fold", "call", "raise"],
    }),
  },
  // 2.7 SB vs UTG (OOP, 3B 10.0bb — primarily 3-bet-or-fold)
  {
    spotId: "6max_100bb_facingRfi_SB_vs_UTG",
    mode: "6max",
    scenario: "FACING_RFI",
    heroPos: "SB",
    villainPos: "UTG",
    baseStackBB: 100,
    defaultSizingBB: 10.0,
    referenceFacingSizeBB: 2.5,
    legalActions: ["fold", "call", "raise"],
    sourceTag: SOURCE_TAG_6MAX,
    matrix: buildPreflopMatrix({
      raise: "AA-QQ, JJ:0.8, TT:0.5, 99:0.25, AKs-AJs, ATs:0.5, A5s:0.65, A4s:0.4, KQs:0.8, KJs:0.45, QJs:0.35, JTs:0.3, AKo, AQo:0.75, KQo:0.4",
      call: "JJ:0.2, TT:0.35, 99:0.35, 88:0.3, 77:0.2, AJs:0.0, ATs:0.25, KQs:0.2, QJs:0.25, JTs:0.25, T9s:0.2",
      includeKeys: ["fold", "call", "raise"],
    }),
  },
  // 2.8 SB vs HJ (OOP, 3B 10.0bb)
  {
    spotId: "6max_100bb_facingRfi_SB_vs_HJ",
    mode: "6max",
    scenario: "FACING_RFI",
    heroPos: "SB",
    villainPos: "HJ",
    baseStackBB: 100,
    defaultSizingBB: 10.0,
    referenceFacingSizeBB: 2.5,
    legalActions: ["fold", "call", "raise"],
    sourceTag: SOURCE_TAG_6MAX,
    matrix: buildPreflopMatrix({
      raise: "AA-JJ, TT:0.7, 99:0.45, 88:0.25, AKs-ATs, A5s:0.8, A4s:0.6, KQs-KJs, KTs:0.45, QJs:0.6, QTs:0.3, JTs:0.45, T9s:0.3, AKo-AQo, AJo:0.45, KQo:0.65",
      call: "TT:0.3, 99:0.35, 88:0.35, 77:0.3, 66:0.2, A9s:0.25, KTs:0.25, QJs:0.25, QTs:0.3, JTs:0.3, T9s:0.3, 98s:0.2",
      includeKeys: ["fold", "call", "raise"],
    }),
  },
  // 2.9 SB vs CO (OOP, 3B 10.0bb)
  {
    spotId: "6max_100bb_facingRfi_SB_vs_CO",
    mode: "6max",
    scenario: "FACING_RFI",
    heroPos: "SB",
    villainPos: "CO",
    baseStackBB: 100,
    defaultSizingBB: 10.0,
    referenceFacingSizeBB: 2.5,
    legalActions: ["fold", "call", "raise"],
    sourceTag: SOURCE_TAG_6MAX,
    matrix: buildPreflopMatrix({
      raise: "AA-TT, 99:0.7, 88:0.45, 77:0.25, AKs-A9s, A5s:0.85, A4s:0.75, A3s:0.4, KQs-KTs, K9s:0.35, QJs-QTs, JTs:0.65, T9s:0.45, 98s:0.3, AKo-AJo, ATo:0.35, KQo, KJo:0.45",
      call: "99:0.3, 88:0.35, 77:0.35, 66:0.3, 55:0.2, A8s:0.3, K9s:0.25, Q9s:0.25, JTs:0.25, J9s:0.25, T9s:0.3, 98s:0.3, 87s:0.25",
      includeKeys: ["fold", "call", "raise"],
    }),
  },
  // 2.10 SB vs BTN (OOP, 3B 11.0bb)
  {
    spotId: "6max_100bb_facingRfi_SB_vs_BTN",
    mode: "6max",
    scenario: "FACING_RFI",
    heroPos: "SB",
    villainPos: "BTN",
    baseStackBB: 100,
    defaultSizingBB: 11.0,
    referenceFacingSizeBB: 2.5,
    legalActions: ["fold", "call", "raise"],
    sourceTag: SOURCE_TAG_6MAX,
    matrix: buildPreflopMatrix({
      raise: [
        "AA-88, 77:0.65, 66:0.45, 55:0.25",
        "AKs-A7s, A6s:0.4, A5s-A3s, A2s:0.55",
        "KQs-K9s, K8s:0.35, QJs-Q9s, JTs-J9s, T9s:0.75, 98s:0.55, 87s:0.4, 76s:0.35",
        "AKo-ATo, KQo-KJo, KTo:0.45, QJo:0.65",
      ].join(", "),
      call: "77:0.25, 66:0.3, 55:0.3, 44:0.2, A6s:0.25, K8s:0.25, Q8s:0.25, J8s:0.2, T9s:0.2, 98s:0.25, 87s:0.25, 76s:0.25, 65s:0.2",
      includeKeys: ["fold", "call", "raise"],
    }),
  },
  // 2.11 BB vs UTG (OOP, 3B 10.5bb — target total defend 42% – 52%, 3-bet 6% – 9%)
  {
    spotId: "6max_100bb_facingRfi_BB_vs_UTG",
    mode: "6max",
    scenario: "FACING_RFI",
    heroPos: "BB",
    villainPos: "UTG",
    baseStackBB: 100,
    defaultSizingBB: 10.5,
    referenceFacingSizeBB: 2.5,
    legalActions: ["fold", "call", "raise"],
    sourceTag: SOURCE_TAG_6MAX,
    matrix: buildPreflopMatrix({
      raise: [
        "AA-QQ, JJ:0.75, TT:0.35",
        "AKs-AQs, AJs:0.55, ATs:0.35, A5s:0.8, A4s:0.65, A3s:0.4, A2s:0.25",
        "KQs:0.65, KJs:0.4, KTs:0.3, K6s:0.3, K5s:0.35, QJs:0.4, QTs:0.3, JTs:0.4, T9s:0.35, 98s:0.3, 87s:0.25, 76s:0.3, 65s:0.3",
        "AKo, AQo:0.65, AJo:0.3, KQo:0.4",
      ].join(", "),
      call: [
        "JJ:0.25, TT:0.65, 99-22",
        "AJs:0.45, ATs:0.65, A9s-A6s, A5s:0.2, A4s:0.35, A3s:0.6, A2s:0.75",
        "KQs:0.35, KJs:0.6, KTs:0.7, K9s-K7s, K6s:0.7, K5s:0.65, K4s-K2s",
        "QJs:0.6, QTs:0.7, Q9s-Q2s",
        "JTs:0.6, J9s-J5s, T9s:0.65, T8s-T6s, 98s:0.7, 97s-96s, 87s:0.75, 86s-85s, 76s:0.7, 75s, 65s:0.7, 64s, 54s-53s, 43s",
        "AQo:0.35, AJo:0.7, ATo-A5o, A4o:0.6, A3o:0.4, KQo:0.6, KJo-K8o, QJo-Q9o, JTo-J9o, T9o, T8o:0.6, 98o:0.85, 87o:0.6, 76o:0.5",
      ].join(", "),
      includeKeys: ["fold", "call", "raise"],
    }),
  },
  // 2.12 BB vs HJ (OOP, 3B 10.5bb — target total defend ~51%)
  {
    spotId: "6max_100bb_facingRfi_BB_vs_HJ",
    mode: "6max",
    scenario: "FACING_RFI",
    heroPos: "BB",
    villainPos: "HJ",
    baseStackBB: 100,
    defaultSizingBB: 10.5,
    referenceFacingSizeBB: 2.5,
    legalActions: ["fold", "call", "raise"],
    sourceTag: SOURCE_TAG_6MAX,
    matrix: buildPreflopMatrix({
      raise: [
        "AA-QQ, JJ:0.8, TT:0.45, 99:0.2",
        "AKs-AJs, ATs:0.45, A5s:0.8, A4s:0.65, A3s:0.4, A2s:0.25",
        "KQs:0.7, KJs:0.45, KTs:0.35, K6s:0.3, K5s:0.35, QJs:0.45, QTs:0.3, JTs:0.4, T9s:0.35, 98s:0.3, 87s:0.25, 76s:0.3, 65s:0.3",
        "AKo, AQo:0.7, AJo:0.35, KQo:0.45",
      ].join(", "),
      call: [
        "JJ:0.2, TT:0.55, 99:0.8, 88-22",
        "ATs:0.55, A9s-A6s, A5s:0.2, A4s:0.35, A3s:0.6, A2s:0.75",
        "KQs:0.3, KJs:0.55, KTs:0.65, K9s-K7s, K6s:0.7, K5s:0.65, K4s-K2s",
        "QJs:0.55, QTs:0.7, Q9s-Q2s",
        "JTs:0.6, J9s-J4s, T9s:0.65, T8s-T5s, 98s:0.7, 97s-95s, 87s:0.75, 86s-85s, 76s:0.7, 75s-74s, 65s:0.7, 64s, 54s-53s, 43s",
        "AQo:0.3, AJo:0.65, ATo-A2o, KQo:0.55, KJo-K7o, QJo-Q8o, JTo-J8o, T9o-T8o, 98o, 87o, 76o:0.75",
      ].join(", "),
      includeKeys: ["fold", "call", "raise"],
    }),
  },
  // 2.13 BB vs CO (OOP, 3B 10.5bb — target total defend ~56%)
  {
    spotId: "6max_100bb_facingRfi_BB_vs_CO",
    mode: "6max",
    scenario: "FACING_RFI",
    heroPos: "BB",
    villainPos: "CO",
    baseStackBB: 100,
    defaultSizingBB: 10.5,
    referenceFacingSizeBB: 2.5,
    legalActions: ["fold", "call", "raise"],
    sourceTag: SOURCE_TAG_6MAX,
    matrix: buildPreflopMatrix({
      raise: [
        "AA-JJ, TT:0.65, 99:0.35, 88:0.15",
        "AKs-ATs, A9s:0.3, A5s:0.85, A4s:0.75, A3s:0.5, A2s:0.35",
        "KQs-KJs, KTs:0.5, K9s:0.3, K6s:0.35, K5s:0.4, QJs:0.55, QTs:0.4, Q9s:0.25, JTs:0.45, T9s:0.4, 98s:0.35, 87s:0.3, 76s:0.3, 65s:0.3",
        "AKo-AQo, AJo:0.45, KQo:0.55, KJo:0.25",
      ].join(", "),
      call: [
        "TT:0.35, 99:0.65, 88:0.85, 77-22",
        "A9s:0.7, A8s-A6s, A5s:0.15, A4s:0.25, A3s:0.5, A2s:0.65",
        "KTs:0.5, K9s:0.7, K8s-K7s, K6s:0.65, K5s:0.6, K4s-K2s",
        "QJs:0.45, QTs:0.6, Q9s:0.75, Q8s-Q2s",
        "JTs:0.55, J9s-J2s, T9s:0.6, T8s-T4s, 98s:0.65, 97s-95s, 87s:0.7, 86s-84s, 76s:0.7, 75s-74s, 65s:0.7, 64s-63s, 54s-52s, 43s-42s, 32s",
        "AJo:0.55, ATo-A2o, KQo:0.45, KJo:0.75, KTo-K6o, QJo-Q8o, Q7o:0.6, JTo-J8o, T9o-T8o, T7o:0.6, 98o-97o, 87o, 76o, 65o:0.6",
      ].join(", "),
      includeKeys: ["fold", "call", "raise"],
    }),
  },
  // 2.14 BB vs BTN (OOP, 3B 11.0bb — target total defend 55% – 66%, 3-bet 10% – 14%)
  {
    spotId: "6max_100bb_facingRfi_BB_vs_BTN",
    mode: "6max",
    scenario: "FACING_RFI",
    heroPos: "BB",
    villainPos: "BTN",
    baseStackBB: 100,
    defaultSizingBB: 11.0,
    referenceFacingSizeBB: 2.5,
    legalActions: ["fold", "call", "raise"],
    sourceTag: SOURCE_TAG_6MAX,
    matrix: buildPreflopMatrix({
      raise: [
        "AA-99, 88:0.45, 77:0.25",
        "AKs-A9s, A8s:0.3, A5s:0.85, A4s:0.8, A3s:0.6, A2s:0.45",
        "KQs-KTs, K9s:0.45, K7s:0.3, K6s:0.4, K5s:0.4, QJs-QTs, Q9s:0.35, JTs:0.55, J9s:0.35, T9s:0.45, 98s:0.4, 87s:0.35, 76s:0.35, 65s:0.35, 54s:0.3",
        "AKo-AJo, ATo:0.55, KQo, KJo:0.45, KTo:0.25, QJo:0.3",
      ].join(", "),
      call: [
        "88:0.55, 77:0.75, 66-22",
        "A8s:0.7, A7s-A6s, A5s:0.15, A4s:0.2, A3s:0.4, A2s:0.55",
        "K9s:0.55, K8s, K7s:0.7, K6s:0.6, K5s:0.6, K4s-K2s",
        "Q9s:0.65, Q8s-Q2s",
        "JTs:0.45, J9s:0.65, J8s-J2s",
        "T9s:0.55, T8s-T2s, 98s:0.6, 97s-93s, 87s:0.65, 86s-84s, 76s:0.65, 75s-74s, 65s:0.65, 64s-63s, 54s:0.7, 53s-52s, 43s-42s, 32s",
        "ATo:0.45, A9o-A2o, KJo:0.55, KTo:0.75, K9o-K5o, K4o:0.6, QJo:0.7, QTo-Q7o, Q6o:0.5, JTo-J7o, T9o-T7o, 98o-97o, 87o, 86o:0.65, 76o, 65o:0.75, 54o:0.65",
      ].join(", "),
      includeKeys: ["fold", "call", "raise"],
    }),
  },
  // 2.15 BB vs SB (IP vs 3.0bb open, 3B 9.0bb — target total defend 44% – 58%, 3-bet 13% – 18%)
  {
    spotId: "6max_100bb_facingRfi_BB_vs_SB",
    mode: "6max",
    scenario: "FACING_RFI",
    heroPos: "BB",
    villainPos: "SB",
    baseStackBB: 100,
    defaultSizingBB: 9.0,
    referenceFacingSizeBB: 3.0,
    legalActions: ["fold", "call", "raise"],
    sourceTag: SOURCE_TAG_6MAX,
    matrix: buildPreflopMatrix({
      raise: [
        "AA-88, 77:0.5, 66:0.3",
        "AKs-A8s, A7s:0.4, A5s-A3s, A2s:0.6",
        "KQs-K9s, K8s:0.4, K6s:0.45, K5s:0.45, QJs-Q9s, Q8s:0.35, JTs-J9s, T9s:0.6, T8s:0.35, 98s:0.5, 87s:0.45, 76s:0.4, 65s:0.4, 54s:0.4",
        "AKo-ATo, A9o:0.4, KQo-KJo, KTo:0.45, QJo:0.55, QTo:0.3, JTo:0.3",
      ].join(", "),
      call: [
        "77:0.5, 66:0.7, 55-22",
        "A7s:0.6, A6s, A2s:0.4",
        "K8s:0.6, K7s, K6s:0.55, K5s:0.55, K4s-K2s",
        "Q8s:0.65, Q7s-Q2s",
        "J8s-J3s, T9s:0.4, T8s:0.65, T7s-T5s, 98s:0.5, 97s-95s, 87s:0.55, 86s-85s, 76s:0.6, 75s-74s, 65s:0.6, 64s, 54s:0.6, 53s, 43s",
        "A9o:0.6, A8o-A2o, KTo:0.55, K9o-K7o, QJo:0.45, QTo:0.7, Q9o-Q8o, JTo:0.7, J9o-J8o, T9o-T8o, 98o, 87o, 76o:0.5",
      ].join(", "),
      includeKeys: ["fold", "call", "raise"],
    }),
  },

  // ==========================================================================
  // 3. FACING 3-BET (IP & OOP, 4-Bet 2.2–2.5x = 22–24bb)
  // ==========================================================================
  {
    spotId: "6max_100bb_facing3bet_IP",
    mode: "6max",
    scenario: "FACING_3BET",
    heroPos: "BTN",
    villainPos: "BB",
    baseStackBB: 100,
    defaultSizingBB: 23.0,
    referenceFacingSizeBB: 10.5,
    legalActions: ["fold", "call", "raise"],
    sourceTag: SOURCE_TAG_6MAX,
    matrix: buildPreflopMatrix({
      raise: "AA-QQ, JJ:0.35, AKs, AQs:0.35, A5s:0.75, A4s:0.65, A3s:0.25, KQs:0.35, KJs:0.25, AKo, AQo:0.45, KQo:0.45",
      call: "JJ:0.65, TT-66, 55:0.5, AQs:0.65, AJs-ATs, A9s:0.4, A5s:0.25, A4s:0.25, KQs:0.65, KJs:0.6, KTs:0.65, QJs-QTs, JTs, T9s:0.8, 98s:0.7, 87s:0.6, 76s:0.45, AQo:0.45, AJo:0.35, KQo:0.35",
      includeKeys: ["fold", "call", "raise"],
    }),
  },
  {
    spotId: "6max_100bb_facing3bet_OOP",
    mode: "6max",
    scenario: "FACING_3BET",
    heroPos: "CO",
    villainPos: "BTN",
    baseStackBB: 100,
    defaultSizingBB: 22.0,
    referenceFacingSizeBB: 7.5,
    legalActions: ["fold", "call", "raise"],
    sourceTag: SOURCE_TAG_6MAX,
    matrix: buildPreflopMatrix({
      raise: "AA-QQ, JJ:0.55, TT:0.25, AKs, AQs:0.5, A5s:0.8, A4s:0.6, KQs:0.5, KJs:0.3, AKo, AQo:0.55, KQo:0.4",
      call: "JJ:0.45, TT:0.75, 99-77, 66:0.45, AQs:0.5, AJs:0.75, ATs:0.55, KQs:0.5, KJs:0.45, KTs:0.4, QJs:0.65, QTs:0.4, JTs:0.7, T9s:0.55, 98s:0.4, AQo:0.3",
      includeKeys: ["fold", "call", "raise"],
    }),
  },

  // ==========================================================================
  // 4. FACING 4-BET (IP & OOP, 5-Bet Jam 100bb / Call / Fold)
  // ==========================================================================
  {
    spotId: "6max_100bb_facing4bet_IP",
    mode: "6max",
    scenario: "FACING_4BET",
    heroPos: "BTN",
    villainPos: "CO",
    baseStackBB: 100,
    defaultSizingBB: 100,
    referenceFacingSizeBB: 22.0,
    legalActions: ["fold", "call", "allIn"],
    sourceTag: SOURCE_TAG_6MAX,
    matrix: buildPreflopMatrix({
      allIn: "AA:0.65, KK:0.85, QQ:0.45, AKs:0.6, AKo:0.55, A5s:0.45, A4s:0.25",
      call: "AA:0.35, KK:0.15, QQ:0.55, JJ, TT:0.7, 99:0.3, AKs:0.4, AQs:0.85, AJs:0.45, KQs:0.65, A5s:0.35, AKo:0.25",
      includeKeys: ["fold", "call", "raise", "allIn"],
    }),
  },
  {
    spotId: "6max_100bb_facing4bet_OOP",
    mode: "6max",
    scenario: "FACING_4BET",
    heroPos: "BB",
    villainPos: "BTN",
    baseStackBB: 100,
    defaultSizingBB: 100,
    referenceFacingSizeBB: 23.0,
    legalActions: ["fold", "call", "allIn"],
    sourceTag: SOURCE_TAG_6MAX,
    matrix: buildPreflopMatrix({
      allIn: "AA:0.8, KK:0.9, QQ:0.65, JJ:0.35, AKs:0.75, AKo:0.65, A5s:0.55, A4s:0.3",
      call: "AA:0.2, KK:0.1, QQ:0.35, JJ:0.55, TT:0.55, AKs:0.25, AQs:0.65, KQs:0.4, A5s:0.2",
      includeKeys: ["fold", "call", "raise", "allIn"],
    }),
  },
];

export const SIX_MAX_SPOT_BY_ID: ReadonlyMap<string, PreflopSpotDefinition> = new Map(
  SIX_MAX_100BB_SPOTS.map((spot) => [spot.spotId, spot])
);
