import type { BotProfile, GameMode, HandStage, StackDepthBB } from "../types";
import type { TableState } from "./engine";

export const FLIGHT_PACK_TARGET_HANDS = 200;
export const FLIGHT_PACK_KEY = "gto_poker_flight_pack_v2";
export const SESSION_KEY = "gto_poker_offline_session_v2";

const LEGACY_FLIGHT_PACK_KEY = "gto_poker_flight_pack_v1";
const LEGACY_SESSION_KEY = "gto_poker_offline_session_v1";

const VALID_STAGES = new Set<HandStage>([
  "PREFLOP",
  "FLOP",
  "TURN",
  "RIVER",
  "SHOWDOWN",
  "ENDED",
]);

const VALID_BOT_PROFILES = new Set<BotProfile>([
  "GTO",
  "TIGHT_PASSIVE",
  "LOOSE_AGGRESSIVE",
  "NIT",
  "CALLING_STATION",
]);

export interface FlightPackState {
  version: 2;
  createdAt: string;
  totalHands: number;
  seeds: number[];
  nextSeedIndex: number;
  cachedAssetsCount: number;
  allCoreAssetsCached: boolean;
  swReady: boolean;
}

export interface SavedOfflineSession {
  version: 2;
  savedAt: string;
  mode: GameMode;
  stackDepthBB: StackDepthBB;
  botProfile?: BotProfile;
  gradingMode?: "beginner" | "pro";
  auditGateEnabled?: boolean;
  soundEnabled?: boolean;
  handNumber: number;
  handsCompleted: number;
  heroWins: number;
  cumulativeEvLossBB: number;
  tableState?: TableState;
}

export interface OfflineCacheStatus {
  cachedAssetsCount: number;
  allCoreAssetsCached: boolean;
}

export interface PreloadFlightPackResult {
  ok: boolean;
  pack: FlightPackState;
  swReady: boolean;
  allCoreAssetsCached: boolean;
  storageAvailable: boolean;
}

let swRegistrationPromise: Promise<boolean> | null = null;

function generateRawEntropySeed(): number {
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return buf[0] >>> 0 || 1337;
  }
  const mixed = (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0;
  return mixed || 1337;
}

function mixSeed32(value: number): number {
  let h = value >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) || 1;
}

/**
 * Tests whether localStorage is writable (detects iOS Private Browsing / blocked storage).
 */
export function isLocalStorageAvailable(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const testKey = "__gto_storage_probe__";
    window.localStorage.setItem(testKey, "1");
    window.localStorage.removeItem(testKey);
    return true;
  } catch {
    return false;
  }
}

/**
 * Generates `count` strictly unique non-zero 32-bit unsigned seeds for offline hands,
 * optionally excluding any previously played pack seeds so consecutive packs never repeat.
 */
export function generateUniqueFlightSeeds(
  count = FLIGHT_PACK_TARGET_HANDS,
  excludeSeeds?: Iterable<number>
): number[] {
  const target = Math.max(1, Math.floor(count));
  const seen = new Set<number>(excludeSeeds);
  const seeds: number[] = [];

  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    while (seeds.length < target) {
      const remaining = target - seeds.length;
      const buf = new Uint32Array(remaining);
      crypto.getRandomValues(buf);
      for (let i = 0; i < buf.length && seeds.length < target; i++) {
        const val = buf[i] >>> 0;
        if (val !== 0 && !seen.has(val)) {
          seen.add(val);
          seeds.push(val);
        }
      }
    }
    return seeds;
  }

  let s = generateRawEntropySeed();
  while (seeds.length < target) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const candidate = mixSeed32(s ^ (seeds.length + 1));
    if (candidate !== 0 && !seen.has(candidate)) {
      seen.add(candidate);
      seeds.push(candidate);
    }
  }
  return seeds;
}

/**
 * Deterministic 32-bit overflow seed derivation so hands #201+ continue infinitely
 * offline without repeating earlier Flight Pack hands.
 */
export function deriveOverflowSeed(baseSeed: number, cycle: number): number {
  const c = Math.max(1, Math.floor(cycle));
  const mixed = (baseSeed >>> 0) ^ Math.imul(c, 0x9e3779b1);
  return mixSeed32(mixed + Math.imul(c, 0x7f4a7c15));
}

function saveFlightPack(pack: FlightPackState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(FLIGHT_PACK_KEY, JSON.stringify(pack));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

/**
 * Loads a valid v2 Flight Pack from localStorage if it has at least `minHands` unique seeds.
 */
export function loadFlightPack(
  minHands = FLIGHT_PACK_TARGET_HANDS
): FlightPackState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(FLIGHT_PACK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<FlightPackState>;
    if (
      !parsed ||
      parsed.version !== 2 ||
      !Array.isArray(parsed.seeds) ||
      parsed.seeds.length < minHands
    ) {
      return null;
    }

    const validSeeds = parsed.seeds.every(
      (s) => typeof s === "number" && Number.isFinite(s) && s > 0
    );
    if (!validSeeds) return null;

    const nextSeedIndex =
      typeof parsed.nextSeedIndex === "number" &&
      Number.isFinite(parsed.nextSeedIndex) &&
      parsed.nextSeedIndex >= 0
        ? Math.floor(parsed.nextSeedIndex)
        : 0;

    return {
      version: 2,
      createdAt:
        typeof parsed.createdAt === "string"
          ? parsed.createdAt
          : new Date().toISOString(),
      totalHands: parsed.seeds.length,
      seeds: parsed.seeds,
      nextSeedIndex,
      cachedAssetsCount:
        typeof parsed.cachedAssetsCount === "number" &&
        Number.isFinite(parsed.cachedAssetsCount)
          ? Math.max(0, Math.floor(parsed.cachedAssetsCount))
          : 0,
      allCoreAssetsCached: Boolean(parsed.allCoreAssetsCached),
      swReady: Boolean(parsed.swReady),
    };
  } catch {
    return null;
  }
}

/**
 * Advances the Flight Pack cursor by one hand, deriving deterministic overflow seeds
 * beyond hand #200, and persists the updated cursor to localStorage.
 */
export function consumeNextFlightSeed(pack: FlightPackState | null): {
  seed: number;
  updatedPack: FlightPackState | null;
} {
  if (
    pack &&
    pack.version === 2 &&
    Array.isArray(pack.seeds) &&
    pack.seeds.length > 0
  ) {
    const idx =
      typeof pack.nextSeedIndex === "number" &&
      Number.isFinite(pack.nextSeedIndex) &&
      pack.nextSeedIndex >= 0
        ? Math.floor(pack.nextSeedIndex)
        : 0;

    const baseSeed = pack.seeds[idx % pack.seeds.length];
    const cycle = Math.floor(idx / pack.seeds.length);
    const seed = cycle === 0 ? baseSeed : deriveOverflowSeed(baseSeed, cycle);

    const updatedPack: FlightPackState = {
      ...pack,
      nextSeedIndex: idx + 1,
    };
    saveFlightPack(updatedPack);
    return { seed, updatedPack };
  }

  return { seed: generateRawEntropySeed(), updatedPack: pack };
}

/**
 * Strictly validates a persisted TableState snapshot before restoring into React state.
 */
export function isValidRestoredTableState(state: unknown): state is TableState {
  if (!state || typeof state !== "object") return false;
  const s = state as Partial<TableState>;
  if (!s.config || typeof s.config !== "object") return false;

  const mode = s.config.mode;
  if (mode !== "6max" && mode !== "1v1") return false;
  const expectedPlayers = mode === "1v1" ? 2 : 6;

  if (!Array.isArray(s.players) || s.players.length !== expectedPlayers) {
    return false;
  }

  const hasValidPlayers = s.players.every((p) => {
    if (!p || typeof p !== "object") return false;
    return (
      typeof p.id === "string" &&
      p.id.length > 0 &&
      typeof p.stack === "number" &&
      Number.isFinite(p.stack) &&
      p.stack >= 0 &&
      Array.isArray(p.holeCards) &&
      typeof p.folded === "boolean" &&
      typeof p.allIn === "boolean" &&
      typeof p.currentBet === "number" &&
      Number.isFinite(p.currentBet) &&
      p.currentBet >= 0 &&
      typeof p.totalCommitted === "number" &&
      Number.isFinite(p.totalCommitted) &&
      p.totalCommitted >= 0
    );
  });
  if (!hasValidPlayers) return false;

  const hero = s.players.find((p) => p.id === "hero");
  if (!hero) return false;

  if (
    !Array.isArray(s.board) ||
    !Array.isArray(s.deck) ||
    !Array.isArray(s.actionHistory) ||
    !Array.isArray(s.payouts) ||
    !Array.isArray(s.winnerIds)
  ) {
    return false;
  }

  if (
    typeof s.handNumber !== "number" ||
    !Number.isFinite(s.handNumber) ||
    s.handNumber < 1
  ) {
    return false;
  }

  if (
    typeof s.pot !== "number" ||
    !Number.isFinite(s.pot) ||
    s.pot < 0
  ) {
    return false;
  }

  if (typeof s.stage !== "string" || !VALID_STAGES.has(s.stage as HandStage)) {
    return false;
  }

  if (typeof s.handOver !== "boolean") return false;

  if (
    typeof s.buttonSeatIndex !== "number" ||
    !Number.isFinite(s.buttonSeatIndex) ||
    s.buttonSeatIndex < 0 ||
    s.buttonSeatIndex >= expectedPlayers
  ) {
    return false;
  }

  if (
    typeof s.activePlayerIndex !== "number" ||
    !Number.isFinite(s.activePlayerIndex) ||
    s.activePlayerIndex < -1 ||
    s.activePlayerIndex >= expectedPlayers
  ) {
    return false;
  }

  return true;
}

export function saveOfflineSession(
  session: Omit<SavedOfflineSession, "version" | "savedAt">
): void {
  if (typeof window === "undefined") return;
  try {
    const payload: SavedOfflineSession = {
      version: 2,
      savedAt: new Date().toISOString(),
      ...session,
    };
    window.localStorage.setItem(SESSION_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function normalizeStackDepth(val: unknown): StackDepthBB {
  return val === 20 || val === 40 || val === 100 ? val : 100;
}

function normalizeMode(val: unknown): GameMode {
  return val === "1v1" ? "1v1" : "6max";
}

function normalizeNonNegInt(val: unknown, fallback = 0): number {
  return typeof val === "number" && Number.isFinite(val) && val >= 0
    ? Math.floor(val)
    : fallback;
}

function normalizeNonNegNum(val: unknown, fallback = 0): number {
  return typeof val === "number" && Number.isFinite(val) && val >= 0
    ? val
    : fallback;
}

/**
 * Loads the persisted v2 session (stripping corrupted tableState while keeping stats),
 * falling back to migrating legacy v1 stats if v2 isn't saved yet.
 */
export function loadOfflineSession(): SavedOfflineSession | null {
  if (typeof window === "undefined") return null;
  try {
    const rawV2 = window.localStorage.getItem(SESSION_KEY);
    if (rawV2) {
      const parsed = JSON.parse(rawV2) as Partial<SavedOfflineSession>;
      if (parsed && parsed.version === 2) {
        const mode = normalizeMode(parsed.mode);
        const stackDepthBB = normalizeStackDepth(parsed.stackDepthBB);
        const validTable = isValidRestoredTableState(parsed.tableState)
          ? parsed.tableState
          : undefined;
        return {
          version: 2,
          savedAt:
            typeof parsed.savedAt === "string"
              ? parsed.savedAt
              : new Date().toISOString(),
          mode,
          stackDepthBB,
          botProfile: VALID_BOT_PROFILES.has(parsed.botProfile as BotProfile)
            ? (parsed.botProfile as BotProfile)
            : undefined,
          gradingMode:
            parsed.gradingMode === "pro" || parsed.gradingMode === "beginner"
              ? parsed.gradingMode
              : undefined,
          auditGateEnabled:
            typeof parsed.auditGateEnabled === "boolean"
              ? parsed.auditGateEnabled
              : undefined,
          soundEnabled:
            typeof parsed.soundEnabled === "boolean"
              ? parsed.soundEnabled
              : undefined,
          handNumber: normalizeNonNegInt(parsed.handNumber, 1),
          handsCompleted: normalizeNonNegInt(parsed.handsCompleted, 0),
          heroWins: normalizeNonNegInt(parsed.heroWins, 0),
          cumulativeEvLossBB: normalizeNonNegNum(parsed.cumulativeEvLossBB, 0),
          tableState: validTable,
        };
      }
    }

    const rawV1 = window.localStorage.getItem(LEGACY_SESSION_KEY);
    if (rawV1) {
      const legacy = JSON.parse(rawV1) as Record<string, unknown>;
      if (legacy && legacy.version === 1) {
        return {
          version: 2,
          savedAt:
            typeof legacy.savedAt === "string"
              ? legacy.savedAt
              : new Date().toISOString(),
          mode: normalizeMode(legacy.mode),
          stackDepthBB: normalizeStackDepth(legacy.stackDepthBB),
          handNumber: normalizeNonNegInt(legacy.handNumber, 1),
          handsCompleted: normalizeNonNegInt(legacy.handsCompleted, 0),
          heroWins: normalizeNonNegInt(legacy.heroWins, 0),
          cumulativeEvLossBB: normalizeNonNegNum(legacy.cumulativeEvLossBB, 0),
        };
      }
    }

    return null;
  } catch {
    return null;
  }
}

function waitForWorkerActivation(
  worker: ServiceWorker | null,
  timeoutMs = 8000
): Promise<void> {
  if (!worker || worker.state === "activated" || worker.state === "redundant") {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.removeEventListener("statechange", onStateChange);
      resolve();
    };
    const onStateChange = () => {
      if (worker.state === "activated" || worker.state === "redundant") {
        finish();
      }
    };
    const timer = setTimeout(finish, timeoutMs);
    worker.addEventListener("statechange", onStateChange);
  });
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), timeoutMs);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch(() => {
        clearTimeout(timer);
        resolve(null);
      });
  });
}

/**
 * Registers the Service Worker (deduplicated across concurrent callers), triggers an
 * update check when online, waits for activation (8s cap), and requests persistent storage.
 */
export async function registerOfflineServiceWorker(): Promise<boolean> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) {
    return false;
  }

  if (swRegistrationPromise) {
    return swRegistrationPromise;
  }

  swRegistrationPromise = (async () => {
    try {
      const reg = await navigator.serviceWorker.register("/sw.js", {
        scope: "/",
        updateViaCache: "none",
      });

      if (navigator.onLine) {
        await reg.update().catch(() => {});
      }

      if (reg.installing) {
        await waitForWorkerActivation(reg.installing, 8000);
      } else if (reg.waiting) {
        await waitForWorkerActivation(reg.waiting, 8000);
      }

      await withTimeout(navigator.serviceWorker.ready, 8000);

      if (navigator.storage && typeof navigator.storage.persist === "function") {
        void navigator.storage.persist().catch(() => false);
      }

      return Boolean(reg.active || navigator.serviceWorker.controller);
    } catch (err) {
      console.warn("Service worker registration skipped:", err);
      return false;
    }
  })().finally(() => {
    swRegistrationPromise = null;
  });

  return swRegistrationPromise;
}

/**
 * Inspects Cache Storage (read-only; never poisons caches with runtime fallback writes)
 * and checks that core app HTML, manifest, and active JS/CSS assets are cached.
 */
export async function verifyOfflineCacheStatus(): Promise<OfflineCacheStatus> {
  if (typeof window === "undefined" || !("caches" in window)) {
    return { cachedAssetsCount: 0, allCoreAssetsCached: false };
  }

  try {
    const names = await caches.keys();
    const appCacheNames = names.filter((n) => n.startsWith("gto-poker-"));
    const versionedCacheNames = appCacheNames.filter((n) =>
      n.startsWith("gto-poker-v-")
    );
    const targetNames =
      versionedCacheNames.length > 0 ? versionedCacheNames : appCacheNames;

    if (targetNames.length === 0) {
      return { cachedAssetsCount: 0, allCoreAssetsCached: false };
    }

    let cachedAssetsCount = 0;
    const targetCaches: Cache[] = [];
    for (const name of targetNames) {
      const cache = await caches.open(name);
      targetCaches.push(cache);
      const keys = await cache.keys();
      cachedAssetsCount += keys.length;
    }

    const hasCachedUrl = async (url: string): Promise<boolean> => {
      for (const cache of targetCaches) {
        const hit = await cache.match(url, {
          ignoreSearch: true,
          ignoreVary: true,
        });
        if (hit) return true;
      }
      const anyHit = await caches.match(url, {
        ignoreSearch: true,
        ignoreVary: true,
      });
      return Boolean(anyHit);
    };

    const hasHtml =
      (await hasCachedUrl("/index.html")) || (await hasCachedUrl("/"));
    const hasManifest = await hasCachedUrl("/manifest.webmanifest");

    const assetUrls = new Set<string>();
    if (typeof document !== "undefined") {
      document.querySelectorAll("script[src]").forEach((el) => {
        const src = el.getAttribute("src");
        if (!src) return;
        try {
          const parsed = new URL(src, window.location.origin);
          if (parsed.origin === window.location.origin) {
            assetUrls.add(parsed.pathname);
          }
        } catch {
          // Ignore invalid URLs
        }
      });
      document.querySelectorAll('link[rel="stylesheet"][href]').forEach((el) => {
        const href = el.getAttribute("href");
        if (!href) return;
        try {
          const parsed = new URL(href, window.location.origin);
          if (parsed.origin === window.location.origin) {
            assetUrls.add(parsed.pathname);
          }
        } catch {
          // Ignore invalid URLs
        }
      });
    }

    let allAssetsPresent = true;
    for (const assetPath of assetUrls) {
      const present = await hasCachedUrl(assetPath);
      if (!present) {
        allAssetsPresent = false;
        break;
      }
    }

    return {
      cachedAssetsCount,
      allCoreAssetsCached: hasHtml && hasManifest && allAssetsPresent,
    };
  } catch {
    return { cachedAssetsCount: 0, allCoreAssetsCached: false };
  }
}

/**
 * Counts how many app assets are currently stored in the browser Cache Storage.
 */
export async function getCachedAssetCount(): Promise<number> {
  const status = await verifyOfflineCacheStatus();
  return status.cachedAssetsCount;
}

/**
 * Idempotently preloads & verifies all offline app assets via Service Worker and
 * ensures a persistent 200-hand Flight Pack exists in localStorage.
 * Existing in-progress v2 packs preserve their seeds and cursor across reloads;
 * exhausted packs (nextSeedIndex >= seeds.length) or forceFresh=true roll a brand-new
 * random 200-hand batch excluding all previous pack seeds so hands never repeat.
 */
export async function preloadFlightPack(
  handCount = FLIGHT_PACK_TARGET_HANDS,
  options?: { forceFresh?: boolean }
): Promise<PreloadFlightPackResult> {
  const targetHands = Math.max(1, Math.floor(handCount));
  const storageAvailable = isLocalStorageAvailable();
  const existing = storageAvailable ? loadFlightPack(targetHands) : null;

  const swReady = await registerOfflineServiceWorker();
  const { cachedAssetsCount, allCoreAssetsCached } =
    await verifyOfflineCacheStatus();

  const forceFresh = Boolean(options?.forceFresh);
  const latest = storageAvailable ? loadFlightPack(targetHands) : existing;
  const base = latest ?? existing;
  const isExhausted = Boolean(base && base.nextSeedIndex >= base.seeds.length);

  let pack: FlightPackState;
  if (!forceFresh && !isExhausted && base && base.seeds.length >= targetHands) {
    pack = {
      ...base,
      cachedAssetsCount,
      allCoreAssetsCached,
      swReady,
    };
  } else {
    const seeds = generateUniqueFlightSeeds(targetHands, base?.seeds);
    pack = {
      version: 2,
      createdAt: new Date().toISOString(),
      totalHands: seeds.length,
      seeds,
      nextSeedIndex: 0,
      cachedAssetsCount,
      allCoreAssetsCached,
      swReady,
    };
    if (storageAvailable && typeof window !== "undefined") {
      try {
        window.localStorage.removeItem(LEGACY_FLIGHT_PACK_KEY);
      } catch {
        // Non-fatal
      }
    }
  }

  if (storageAvailable) {
    saveFlightPack(pack);
  }

  return {
    ok: swReady && allCoreAssetsCached && storageAvailable,
    pack,
    swReady,
    allCoreAssetsCached,
    storageAvailable,
  };
}

/**
 * Generates and persists a brand-new random 200-hand offline pack (excluding all
 * seeds from the previous pack) — works 100% offline with zero internet required.
 */
export function refreshFlightPack(
  currentPack: FlightPackState | null,
  handCount = FLIGHT_PACK_TARGET_HANDS
): FlightPackState {
  const targetHands = Math.max(1, Math.floor(handCount));
  const seeds = generateUniqueFlightSeeds(targetHands, currentPack?.seeds);
  const freshPack: FlightPackState = {
    version: 2,
    createdAt: new Date().toISOString(),
    totalHands: seeds.length,
    seeds,
    nextSeedIndex: 0,
    cachedAssetsCount: currentPack?.cachedAssetsCount ?? 0,
    allCoreAssetsCached: currentPack?.allCoreAssetsCached ?? true,
    swReady: currentPack?.swReady ?? true,
  };
  saveFlightPack(freshPack);
  return freshPack;
}
