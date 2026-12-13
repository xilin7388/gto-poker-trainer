import express from "express";
import path from "path";
import { GoogleGenAI, Type } from "@google/genai";
import dotenv from "dotenv";
import type { PublicGameView } from "./src/lib/engine";
import { evaluateGTOContext } from "./src/lib/gto/pipeline";

dotenv.config();

const app = express();
const PORT = 3000;

const apiKey = process.env.GEMINI_API_KEY;

// Lazy initialization / client creator for Google Gen AI
let aiClient: GoogleGenAI | null = null;
function getAiClient(): GoogleGenAI | null {
  if (!aiClient && apiKey) {
    try {
      aiClient = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            "User-Agent": "aistudio-build",
          },
        },
      });
    } catch (err) {
      console.warn("Notice: Gemini Client initialization deferred:", err);
    }
  }
  return aiClient;
}

async function callWithRetry<T>(
  fn: () => Promise<T>,
  maxRetries = 3,
  initialDelay = 500
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err: any) {
      attempt++;
      const errStr = err ? JSON.stringify(err) : "";
      const errMsg = err?.message || "";
      const isTransient =
        err?.status === 503 ||
        err?.status === 429 ||
        err?.code === 503 ||
        err?.code === 429 ||
        errStr.includes("503") ||
        errStr.includes("429") ||
        errStr.includes("UNAVAILABLE") ||
        errStr.includes("RESOURCE_EXHAUSTED") ||
        errMsg.includes("503") ||
        errMsg.includes("429") ||
        errMsg.includes("UNAVAILABLE") ||
        errMsg.includes("RESOURCE_EXHAUSTED");

      if (attempt >= maxRetries || !isTransient) {
        throw err;
      }

      const delay =
        initialDelay * Math.pow(2, attempt) * (0.85 + Math.random() * 0.3);
      console.warn(
        `[Gemini API] Transient error. Retrying ${attempt}/${maxRetries} in ${Math.round(
          delay
        )}ms.`
      );
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

app.use(express.json());

function buildOfflineHandReview(params: {
  stage: string;
  potSize: number;
  score: number;
  regret: number;
  mode: string;
}) {
  const { stage, potSize, score, regret, mode } = params;
  const formatLabel = mode === "1v1" ? "1v1 Heads-Up" : "6-Max Ring";
  const summaryAnalysis = `${formatLabel} hand resolved on ${stage}. Final pot reached $${potSize} with ${regret.toFixed(2)} bb total EV loss.`;
  const goodPlay =
    score >= 85
      ? "- Stayed closely aligned with GTO mixed-strategy frequencies across active streets."
      : "- Controlled pot size on marginal nodes to limit variance.";
  const badPlay =
    score >= 90 || regret < 0.5
      ? "- None: No significant GTO deviations found."
      : `- Accumulated -${regret.toFixed(2)} bb EV loss against the client-side GTO solver baseline.`;
  const gtoMainTakeaway =
    "- Review the client-side 13x13 Range Matrix and Macro Stats tabs for exact solver frequencies, or set GEMINI_API_KEY for optional AI narrative coaching.";

  return {
    summaryAnalysis,
    goodPlay,
    badPlay,
    gtoMainTakeaway,
    isFallback: true,
  };
}

function buildOfflineCoachResponse(publicView?: PublicGameView) {
  if (publicView && typeof publicView === "object") {
    try {
      const normalizedView: PublicGameView =
        Array.isArray(publicView.board) && publicView.board.length < 3
          ? { ...publicView, stage: "PREFLOP" }
          : publicView;
      const gto = evaluateGTOContext(normalizedView);
      if (gto.advice) {
        return {
          ...gto.advice,
          gtoResult: gto,
          isFallback: true,
          message: "Computed via shared pure-TypeScript GTO engine (zero hidden-card leakage).",
        };
      }
    } catch {
      // Malformed or partial publicView — degrade cleanly to static leak-free fallback below.
    }
  }

  return {
    recommendedAction: "Check",
    actionBreakdown: { fold: 0, call: 100, raise: 0 },
    evs: { fold: 0, call: 0, raise: 0 },
    coachComments:
      "Use the client-side GTO Poker Engine (src/lib/gto/pipeline) or pass a PublicGameView payload for live solver frequencies.",
    handStrengthEvaluation: "Evaluated client-side via GTO pipeline",
    rangeConcept: "Client-Side Solver Baseline",
    isFallback: true,
    message: "Offline GTO Engine active. Add GEMINI_API_KEY for optional AI narrative coaching.",
  };
}

// Main poker analysis endpoint — strictly public-info only (never accepts or exposes hidden villain cards)
app.post("/api/poker-gto", async (req, res) => {
  try {
    const {
      mode = "6max",
      smallBlind = 1,
      bigBlind = 2,
      startingStack = 200,
      heroPosition = "BTN",
      activePlayers = mode === "1v1" ? 2 : 6,
      userHand = [],
      userHandEvalName = "Not evaluated",
      board = [],
      actions = [],
      potSize = 0,
      userStack = startingStack,
      effectiveStack = startingStack,
      currentBet = 0,
      stage = "PREFLOP",
      actionSpot = "COACH_ADVICE", // or "HAND_REVIEW"
      score = 100,
      regret = 0,
      publicView,
    } = req.body ?? {};

    const suitEmojis: Record<string, string> = {
      S: "♠️",
      H: "♥️",
      D: "♦️",
      C: "♣️",
    };

    const cardStr = (cards: Array<{ rank: string; suit: string }>) =>
      Array.isArray(cards) && cards.length > 0
        ? cards.map((c) => `${c.rank}${suitEmojis[c.suit] || c.suit}`).join(", ")
        : "None";

    const boardCardsStr = cardStr(board);
    const userCardsStr = cardStr(userHand);
    const actionsTranscript =
      Array.isArray(actions) && actions.length > 0
        ? actions.join("\n")
        : "No actions yet";

    const formatLabel = mode === "1v1" ? "1v1 Heads-Up" : "6-Max Ring";
    const effStackBB = Math.round(
      Number(effectiveStack || startingStack) / Math.max(Number(bigBlind) || 2, 1)
    );

    // 1. Offline / No Gemini Key -> delegate cleanly to shared GTO engine or structured fallback
    const client = getAiClient();
    if (!client) {
      if (actionSpot === "HAND_REVIEW") {
        return res.json(
          buildOfflineHandReview({
            stage,
            potSize: Number(potSize) || 0,
            score: Number(score) || 100,
            regret: Number(regret) || 0,
            mode,
          })
        );
      }
      return res.json(buildOfflineCoachResponse(publicView));
    }

    // 2. Dedicated Hand Review Generator (public-info & Hero cards only)
    if (actionSpot === "HAND_REVIEW") {
      const systemInstruction = `You are a world-class No-Limit Texas Hold'em GTO poker coach analyzing a completed ${formatLabel} hand ($${smallBlind}/$${bigBlind}, ~${effStackBB}bb effective).
CRITICAL RULES:
1. Always use card suit emojis (♥️, ♦️, ♣️, ♠️) when referencing cards or suits.
2. Never assume or invent villain's unshown hole cards; evaluate Hero strictly against villain's GTO range.
3. Keep every field concise and structured in markdown bullets.
4. If Hero's accumulated EV loss regret is < 0.5 BB or score >= 90, set "badPlay" strictly to: "- None: No significant GTO deviations found."`;

      const userPrompt = `Review the completed ${formatLabel} poker hand:
- Format: ${formatLabel} ($${smallBlind}/$${bigBlind}, ${activePlayers} players, ${effStackBB}bb effective)
- Hero Position: ${heroPosition}
- Hand Stage Reached: ${stage}
- Board Cards: ${boardCardsStr}
- Hero's Hand: ${userCardsStr} (${userHandEvalName})
- Final Pot Size: $${potSize}
- Hero's Ending Stack: $${userStack}
- Action Transcript:
${actionsTranscript}
- Hero's Accumulated EV Loss: ${Number(regret).toFixed(2)} BB
- Hero's GTO Performance Score: ${score}/100`;

      const response = await callWithRetry(() =>
        client.models.generateContent({
          model: "gemini-3.5-flash",
          contents: userPrompt,
          config: {
            systemInstruction,
            temperature: 0.2,
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                summaryAnalysis: { type: Type.STRING },
                goodPlay: { type: Type.STRING },
                badPlay: { type: Type.STRING },
                gtoMainTakeaway: { type: Type.STRING },
              },
              required: [
                "summaryAnalysis",
                "goodPlay",
                "badPlay",
                "gtoMainTakeaway",
              ],
            },
          },
        })
      );

      if (response.text) {
        return res.json({
          ...JSON.parse(response.text.trim()),
          isFallback: false,
        });
      }
      throw new Error("Empty review from AI engine");
    }

    // 3. Live Decision Coach (strictly public game state + Hero hole cards only)
    const systemInstruction = `You are a world-class No-Limit Texas Hold'em GTO poker theoretician.
Evaluate ${formatLabel} spots ($${smallBlind}/$${bigBlind}, ~${effStackBB}bb effective) strictly from Hero's information set (public board, positions, pot, stacks, action history, and Hero's own cards — never hidden villain cards).
1. Always use card suit emojis (♥️, ♦️, ♣️, ♠️).
2. Keep "coachComments" concise (max 2 sentences).
3. "actionBreakdown" percentages (fold, call, raise) MUST sum to 100.`;

    const userPrompt = `Analyze this ${formatLabel} No-Limit Hold'em spot:
- Blinds & Stack: $${smallBlind}/$${bigBlind}, effective stack $${effectiveStack} (${effStackBB}bb), ${activePlayers} active players
- Stage: ${stage}
- Hero Position: ${heroPosition}
- Board Cards: ${boardCardsStr}
- Hero's Hand: ${userCardsStr} (${userHandEvalName})
- Current Pot: $${potSize}
- Current Street Bet: $${currentBet}
- Hero's Stack Remaining: $${userStack}
- Public Action History:
${actionsTranscript}`;

    const response = await callWithRetry(() =>
      client.models.generateContent({
        model: "gemini-3.5-flash",
        contents: userPrompt,
        config: {
          systemInstruction,
          temperature: 0.3,
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              recommendedAction: { type: Type.STRING },
              actionBreakdown: {
                type: Type.OBJECT,
                properties: {
                  fold: { type: Type.NUMBER },
                  call: { type: Type.NUMBER },
                  raise: { type: Type.NUMBER },
                },
                required: ["fold", "call", "raise"],
              },
              evs: {
                type: Type.OBJECT,
                properties: {
                  fold: { type: Type.NUMBER },
                  call: { type: Type.NUMBER },
                  raise: { type: Type.NUMBER },
                },
                required: ["fold", "call", "raise"],
              },
              coachComments: { type: Type.STRING },
              handStrengthEvaluation: { type: Type.STRING },
              rangeConcept: { type: Type.STRING },
            },
            required: [
              "recommendedAction",
              "actionBreakdown",
              "evs",
              "coachComments",
              "handStrengthEvaluation",
              "rangeConcept",
            ],
          },
        },
      })
    );

    if (response.text) {
      return res.json({
        ...JSON.parse(response.text.trim()),
        isFallback: false,
      });
    }
    throw new Error("Empty response from AI engine");
  } catch (err: any) {
    console.warn(
      "Notice: Falling back to pure-TS GTO engine:",
      err?.message || err
    );
    const {
      stage = "PREFLOP",
      potSize = 0,
      actionSpot = "COACH_ADVICE",
      score = 100,
      regret = 0,
      mode = "6max",
      publicView,
    } = req.body ?? {};

    if (actionSpot === "HAND_REVIEW") {
      return res.json(
        buildOfflineHandReview({
          stage,
          potSize: Number(potSize) || 0,
          score: Number(score) || 100,
          regret: Number(regret) || 0,
          mode,
        })
      );
    }

    return res.json({
      ...buildOfflineCoachResponse(publicView),
      error: err?.message || "Used pure-TS GTO fallback.",
    });
  }
});

// Setup Vite dev middleware or static production build serving
const startServer = async () => {
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on port ${PORT}`);
  });
};

startServer().catch((err) => {
  console.error("Failed to start server:", err);
});
