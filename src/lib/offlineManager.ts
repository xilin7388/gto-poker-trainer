import type { GameMode, StackDepthBB } from "../types";

export interface FlightPackState {
  version: number;
  createdAt: string;
  totalHands: number;
  seeds: number[];
  cachedAssetsCount: number;
}

export interface SavedOfflineSession {
  version: number;
  savedAt: string;
  mode: GameMode;
  stackDepthBB: StackDepthBB;
  handNumber: number;
  handsCompleted: number;
  heroWins: number;
  cumulativeEvLossBB: number;
}

const FLIGHT_PACK_KEY = "gto_poker_flight_pack_v1";
const SESSION_KEY = "gto_poker_offline_session_v1";

export function loadFlightPack(): FlightPackState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(FLIGHT_PACK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as FlightPackState;
    if (
      parsed &&
      parsed.version === 1 &&
      Array.isArray(parsed.seeds) &&
      parsed.seeds.length >= 100
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveOfflineSession(session: Omit<SavedOfflineSession, "version" | "savedAt">): void {
  if (typeof window === "undefined") return;
  try {
    const payload: SavedOfflineSession = {
      version: 1,
      savedAt: new Date().toISOString(),
      ...session,
    };
    window.localStorage.setItem(SESSION_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadOfflineSession(): SavedOfflineSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedOfflineSession;
    if (parsed && parsed.version === 1) return parsed;
    return null;
  } catch {
    return null;
  }
}

/**
 * Registers the Service Worker and returns whether offline caching is active.
 */
export async function registerOfflineServiceWorker(): Promise<boolean> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) {
    return false;
  }
  try {
    const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    await navigator.serviceWorker.ready;
    return Boolean(reg.active || navigator.serviceWorker.controller);
  } catch (err) {
    console.warn("Service worker registration skipped:", err);
    return false;
  }
}

/**
 * Counts how many app assets are currently stored in the browser Cache Storage.
 */
export async function getCachedAssetCount(): Promise<number> {
  if (typeof window === "undefined" || !("caches" in window)) return 0;
  try {
    const names = await caches.keys();
    let count = 0;
    for (const name of names) {
      if (!name.startsWith("gto-poker-")) continue;
      const cache = await caches.open(name);
      const keys = await cache.keys();
      count += keys.length;
    }
    return count;
  } catch {
    return 0;
  }
}

/**
 * Preloads & verifies all offline app assets via Service Worker and stores
 * a deterministic 100-hand Flight Pack in localStorage for airplane mode.
 */
export async function preloadFlightPack(handCount = 100): Promise<{
  ok: boolean;
  pack: FlightPackState;
  swReady: boolean;
}> {
  const swReady = await registerOfflineServiceWorker();

  // Also explicitly warm the current document + manifest in cache if online
  let cachedAssetsCount = await getCachedAssetCount();
  if (typeof window !== "undefined" && "caches" in window && navigator.onLine) {
    try {
      const cache = await caches.open("gto-poker-runtime-v1");
      await cache.addAll(["/", "/index.html", "/manifest.webmanifest", "/icon.svg"]);
      cachedAssetsCount = await getCachedAssetCount();
    } catch {
      // Non-fatal if already precached by SW
    }
  }

  // Generate 100 deterministic hand seeds stored locally for offline play
  const base = Date.now() & 0x7fffffff;
  const seeds: number[] = [];
  let s = base || 1337;
  for (let i = 0; i < handCount; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    seeds.push(s);
  }

  const pack: FlightPackState = {
    version: 1,
    createdAt: new Date().toISOString(),
    totalHands: handCount,
    seeds,
    cachedAssetsCount,
  };

  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(FLIGHT_PACK_KEY, JSON.stringify(pack));
    } catch {
      // Ignore storage quota errors
    }
  }

  return {
    ok: swReady || cachedAssetsCount > 0,
    pack,
    swReady,
  };
}
