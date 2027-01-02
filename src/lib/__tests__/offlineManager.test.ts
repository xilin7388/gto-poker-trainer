import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FLIGHT_PACK_KEY,
  FLIGHT_PACK_TARGET_HANDS,
  SESSION_KEY,
  consumeNextFlightSeed,
  deriveOverflowSeed,
  generateUniqueFlightSeeds,
  isLocalStorageAvailable,
  isValidRestoredTableState,
  loadFlightPack,
  loadOfflineSession,
  preloadFlightPack,
  refreshFlightPack,
  saveOfflineSession,
  verifyOfflineCacheStatus,
} from "../offlineManager";
import {
  applyAction,
  createTableState,
  getPublicGameView,
  startNewHand,
} from "../engine";
import { sampleBotAction } from "../gto/pipeline";

function createMemoryStorage(options?: { throwOn?: "all" | "set" }) {
  const store = new Map<string, string>();
  return {
    getItem(key: string): string | null {
      if (options?.throwOn === "all") {
        throw new Error("SecurityError: storage denied");
      }
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      if (options?.throwOn === "all" || options?.throwOn === "set") {
        throw new Error("QuotaExceededError: storage blocked");
      }
      store.set(key, value);
    },
    removeItem(key: string): void {
      if (options?.throwOn === "all") {
        throw new Error("SecurityError: storage denied");
      }
      store.delete(key);
    },
    clear(): void {
      store.clear();
    },
    dump(): Record<string, string> {
      return Object.fromEntries(store.entries());
    },
  };
}

function createFakeCaches(initial: Record<string, string[]> = {}) {
  const buckets = new Map<string, Set<string>>();
  for (const [name, urls] of Object.entries(initial)) {
    buckets.set(name, new Set(urls));
  }

  const normalize = (url: string | { url?: string }) => {
    const raw = typeof url === "string" ? url : url.url ?? "";
    try {
      return new URL(raw, "https://example.test").pathname;
    } catch {
      return raw;
    }
  };

  return {
    async keys(): Promise<string[]> {
      return Array.from(buckets.keys());
    },
    async open(name: string) {
      if (!buckets.has(name)) {
        buckets.set(name, new Set());
      }
      const set = buckets.get(name)!;
      return {
        async keys() {
          return Array.from(set).map((u) => ({ url: `https://example.test${u}` }));
        },
        async match(req: string | { url?: string }) {
          const path = normalize(req);
          return set.has(path) ? { ok: true, url: path } : undefined;
        },
        async put() {
          throw new Error("verifyOfflineCacheStatus must never write to caches");
        },
        async addAll() {
          throw new Error("preloadFlightPack must never write runtime cache");
        },
      };
    },
    async match(req: string | { url?: string }) {
      const path = normalize(req);
      for (const set of buckets.values()) {
        if (set.has(path)) return { ok: true, url: path };
      }
      return undefined;
    },
  };
}

describe("offlineManager (200-hand Flight Pack & session resilience)", () => {
  const origWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
  const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const origDocDesc = Object.getOwnPropertyDescriptor(globalThis, "document");

  let memoryStorage: ReturnType<typeof createMemoryStorage>;

  function installBrowserMocks(opts?: {
    storage?: ReturnType<typeof createMemoryStorage>;
    onLine?: boolean;
    swActive?: boolean;
    caches?: Record<string, string[]>;
    scripts?: string[];
    styles?: string[];
  }) {
    memoryStorage = opts?.storage ?? createMemoryStorage();
    const fakeCaches = createFakeCaches(
      opts?.caches ?? {
        "gto-poker-v-test123": [
          "/",
          "/index.html",
          "/manifest.webmanifest",
          "/assets/index-abc.js",
          "/assets/index-xyz.css",
        ],
      }
    );

    const mockWindow = {
      location: { origin: "https://example.test" },
      localStorage: memoryStorage,
      caches: fakeCaches,
    };

    const swActive = opts?.swActive ?? true;
    const mockNavigator = {
      onLine: opts?.onLine ?? true,
      serviceWorker: {
        controller: swActive ? {} : null,
        register: vi.fn(async () => ({
          active: swActive ? { state: "activated" } : null,
          installing: null,
          waiting: null,
          update: vi.fn(async () => undefined),
        })),
        ready: Promise.resolve({ active: swActive ? { state: "activated" } : null }),
      },
      storage: {
        persist: vi.fn(async () => true),
      },
    };

    const scripts = opts?.scripts ?? ["/assets/index-abc.js"];
    const styles = opts?.styles ?? ["/assets/index-xyz.css"];
    const mockDocument = {
      querySelectorAll(selector: string) {
        if (selector === "script[src]") {
          return scripts.map((s) => ({ getAttribute: () => s }));
        }
        if (selector === 'link[rel="stylesheet"][href]') {
          return styles.map((s) => ({ getAttribute: () => s }));
        }
        return [];
      },
    };

    Object.defineProperty(globalThis, "window", {
      value: mockWindow,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "caches", {
      value: fakeCaches,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "navigator", {
      value: mockNavigator,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "document", {
      value: mockDocument,
      configurable: true,
      writable: true,
    });
  }

  beforeEach(() => {
    installBrowserMocks();
  });

  afterEach(() => {
    if (origWindowDesc) {
      Object.defineProperty(globalThis, "window", origWindowDesc);
    } else {
      delete (globalThis as { window?: unknown }).window;
    }
    if (origNavDesc) {
      Object.defineProperty(globalThis, "navigator", origNavDesc);
    } else {
      delete (globalThis as { navigator?: unknown }).navigator;
    }
    if (origDocDesc) {
      Object.defineProperty(globalThis, "document", origDocDesc);
    } else {
      delete (globalThis as { document?: unknown }).document;
    }
    delete (globalThis as { caches?: unknown }).caches;
    vi.restoreAllMocks();
  });

  it("1. generates 200 strictly unique non-zero seeds and persists v2 Flight Pack", async () => {
    const seeds = generateUniqueFlightSeeds(FLIGHT_PACK_TARGET_HANDS);
    expect(seeds).toHaveLength(200);
    expect(new Set(seeds).size).toBe(200);
    expect(seeds.every((s) => Number.isInteger(s) && s > 0 && s <= 0xffffffff)).toBe(
      true
    );

    const res = await preloadFlightPack(FLIGHT_PACK_TARGET_HANDS);
    expect(res.ok).toBe(true);
    expect(res.swReady).toBe(true);
    expect(res.allCoreAssetsCached).toBe(true);
    expect(res.storageAvailable).toBe(true);
    expect(res.pack.version).toBe(2);
    expect(res.pack.totalHands).toBe(200);
    expect(res.pack.nextSeedIndex).toBe(0);
    expect(new Set(res.pack.seeds).size).toBe(200);

    const loaded = loadFlightPack(200);
    expect(loaded).not.toBeNull();
    expect(loaded?.seeds).toEqual(res.pack.seeds);
  });

  it("2. auto-upgrades legacy v1 (100-hand) pack to v2 (200-hand) and removes v1 key", async () => {
    const legacySeeds = Array.from({ length: 100 }, (_, i) => i + 1000);
    memoryStorage.setItem(
      "gto_poker_flight_pack_v1",
      JSON.stringify({
        version: 1,
        createdAt: "2026-12-13T00:00:00.000Z",
        totalHands: 100,
        seeds: legacySeeds,
        cachedAssetsCount: 7,
      })
    );

    expect(loadFlightPack(200)).toBeNull();

    const res = await preloadFlightPack(200);
    expect(res.pack.version).toBe(2);
    expect(res.pack.seeds).toHaveLength(200);
    expect(res.pack.nextSeedIndex).toBe(0);
    expect(memoryStorage.getItem("gto_poker_flight_pack_v1")).toBeNull();
    expect(memoryStorage.getItem(FLIGHT_PACK_KEY)).not.toBeNull();
  });

  it("3. preserves existing v2 (200-hand) seeds and nextSeedIndex cursor across reloads and offline preloads", async () => {
    const first = await preloadFlightPack(200);
    const originalSeeds = [...first.pack.seeds];

    let pack = first.pack;
    for (let i = 0; i < 17; i++) {
      const step = consumeNextFlightSeed(pack);
      expect(step.seed).toBe(originalSeeds[i]);
      pack = step.updatedPack!;
    }
    expect(pack.nextSeedIndex).toBe(17);

    // Simulate going offline and reloading the app
    installBrowserMocks({ storage: memoryStorage, onLine: false, swActive: true });
    const reloaded = await preloadFlightPack(200);
    expect(reloaded.pack.seeds).toEqual(originalSeeds);
    expect(reloaded.pack.nextSeedIndex).toBe(17);

    // Next hand should seamlessly continue at index 17
    const next = consumeNextFlightSeed(reloaded.pack);
    expect(next.seed).toBe(originalSeeds[17]);
    expect(next.updatedPack?.nextSeedIndex).toBe(18);
  });

  it("4. consumes 250 sequential seeds with 0 collisions across 1..200 and unique deterministic overflow for 201..250", async () => {
    const { pack: initial } = await preloadFlightPack(200);
    let current = initial;
    const seen = new Set<number>();
    const overflowSeeds: number[] = [];

    for (let i = 0; i < 250; i++) {
      const { seed, updatedPack } = consumeNextFlightSeed(current);
      expect(seed).toBeGreaterThan(0);
      expect(seen.has(seed)).toBe(false);
      seen.add(seed);
      if (i >= 200) {
        overflowSeeds.push(seed);
        expect(seed).toBe(deriveOverflowSeed(initial.seeds[i % 200], 1));
      }
      current = updatedPack!;
    }

    expect(seen.size).toBe(250);
    expect(overflowSeeds).toHaveLength(50);
    expect(current.nextSeedIndex).toBe(250);
  });

  it("5. saves and restores full v2 SavedOfflineSession including preferences and live TableState", () => {
    const fresh = createTableState({
      mode: "1v1",
      smallBlind: 1,
      bigBlind: 2,
      startingStack: 80,
      seed: 4242,
      heroPlayerId: "hero",
    });
    const hand = startNewHand(fresh, 4242);

    saveOfflineSession({
      mode: "1v1",
      stackDepthBB: 40,
      botProfile: "LOOSE_AGGRESSIVE",
      gradingMode: "pro",
      auditGateEnabled: false,
      soundEnabled: false,
      handNumber: hand.handNumber,
      handsCompleted: 12,
      heroWins: 7,
      cumulativeEvLossBB: 1.45,
      tableState: hand,
    });

    const loaded = loadOfflineSession();
    expect(loaded).not.toBeNull();
    expect(loaded?.version).toBe(2);
    expect(loaded?.mode).toBe("1v1");
    expect(loaded?.stackDepthBB).toBe(40);
    expect(loaded?.botProfile).toBe("LOOSE_AGGRESSIVE");
    expect(loaded?.gradingMode).toBe("pro");
    expect(loaded?.auditGateEnabled).toBe(false);
    expect(loaded?.soundEnabled).toBe(false);
    expect(loaded?.handsCompleted).toBe(12);
    expect(loaded?.heroWins).toBe(7);
    expect(loaded?.cumulativeEvLossBB).toBe(1.45);
    expect(loaded?.tableState).toEqual(hand);
  });

  it("5b. migrates legacy v1 session stats when v2 session key is absent", () => {
    memoryStorage.setItem(
      "gto_poker_offline_session_v1",
      JSON.stringify({
        version: 1,
        savedAt: "2026-12-13T00:00:00.000Z",
        mode: "6max",
        stackDepthBB: 20,
        handNumber: 9,
        handsCompleted: 8,
        heroWins: 3,
        cumulativeEvLossBB: 2.1,
      })
    );

    const migrated = loadOfflineSession();
    expect(migrated?.version).toBe(2);
    expect(migrated?.mode).toBe("6max");
    expect(migrated?.stackDepthBB).toBe(20);
    expect(migrated?.handsCompleted).toBe(8);
    expect(migrated?.heroWins).toBe(3);
    expect(migrated?.cumulativeEvLossBB).toBe(2.1);
    expect(migrated?.tableState).toBeUndefined();
  });

  it("6. survives corrupted JSON, invalid TableState schemas, missing assets, and blocked Private Browsing localStorage", async () => {
    // Corrupted JSON
    memoryStorage.setItem(FLIGHT_PACK_KEY, "{not-valid-json");
    memoryStorage.setItem(SESSION_KEY, "{{bad");
    expect(loadFlightPack(200)).toBeNull();
    expect(loadOfflineSession()).toBeNull();

    // Invalid TableState schemas
    const valid = startNewHand(
      createTableState({
        mode: "6max",
        smallBlind: 1,
        bigBlind: 2,
        startingStack: 200,
        seed: 7,
        heroPlayerId: "hero",
      }),
      7
    );
    expect(isValidRestoredTableState(valid)).toBe(true);

    const wrongPlayerCount = { ...valid, players: valid.players.slice(0, 3) };
    expect(isValidRestoredTableState(wrongPlayerCount)).toBe(false);

    const missingHero = {
      ...valid,
      players: valid.players.map((p, i) => (i === 0 ? { ...p, id: "bot_0" } : p)),
    };
    expect(isValidRestoredTableState(missingHero)).toBe(false);

    const nanStack = {
      ...valid,
      players: valid.players.map((p, i) => (i === 1 ? { ...p, stack: Number.NaN } : p)),
    };
    expect(isValidRestoredTableState(nanStack)).toBe(false);

    // Corrupted tableState stripped while stats preserved
    memoryStorage.setItem(
      SESSION_KEY,
      JSON.stringify({
        version: 2,
        savedAt: new Date().toISOString(),
        mode: "6max",
        stackDepthBB: 100,
        handNumber: 5,
        handsCompleted: 4,
        heroWins: 2,
        cumulativeEvLossBB: 0.75,
        tableState: wrongPlayerCount,
      })
    );
    const loadedSession = loadOfflineSession();
    expect(loadedSession?.handsCompleted).toBe(4);
    expect(loadedSession?.tableState).toBeUndefined();

    // Missing core JS asset in Cache Storage flagged cleanly
    installBrowserMocks({
      caches: {
        "gto-poker-v-partial": ["/", "/index.html", "/manifest.webmanifest"],
      },
      scripts: ["/assets/index-missing.js"],
    });
    const cacheStatus = await verifyOfflineCacheStatus();
    expect(cacheStatus.allCoreAssetsCached).toBe(false);

    // Blocked localStorage (iOS Private Browsing)
    installBrowserMocks({ storage: createMemoryStorage({ throwOn: "all" }) });
    expect(isLocalStorageAvailable()).toBe(false);
    const blockedRes = await preloadFlightPack(200);
    expect(blockedRes.storageAvailable).toBe(false);
    expect(blockedRes.ok).toBe(false);
    expect(blockedRes.pack.seeds).toHaveLength(200);
    expect(() =>
      saveOfflineSession({
        mode: "6max",
        stackDepthBB: 100,
        handNumber: 1,
        handsCompleted: 0,
        heroWins: 0,
        cumulativeEvLossBB: 0,
      })
    ).not.toThrow();
  });

  it("7. plays 200 continuous Flight Pack hands with 0 crashes and 100% chip conservation", async () => {
    const { pack: initial } = await preloadFlightPack(200);
    let pack = initial;
    let state = createTableState({
      mode: "6max",
      smallBlind: 1,
      bigBlind: 2,
      startingStack: 200,
      seed: 101,
      heroPlayerId: "hero",
    });

    for (let h = 0; h < 200; h++) {
      const { seed, updatedPack } = consumeNextFlightSeed(pack);
      pack = updatedPack!;
      // Top up busted stacks just like App.tsx handleDealNextHand
      const toppedUp = {
        ...state,
        players: state.players.map((p) => ({
          ...p,
          stack: p.stack < 2 ? 200 : p.stack,
        })),
      };
      const expectedTotalChips = toppedUp.players.reduce((sum, p) => sum + p.stack, 0);
      state = startNewHand(toppedUp, seed);

      let steps = 0;
      while (!state.handOver && steps < 100) {
        const actor = state.players[state.activePlayerIndex];
        expect(actor).toBeDefined();
        const view = getPublicGameView(state, actor.id);
        const decision = sampleBotAction(view, {
          seed: seed ^ (steps * 97),
          profile: "GTO",
        });
        state = applyAction(state, {
          playerId: actor.id,
          action: decision.action,
          amount: decision.totalBet ?? decision.amount,
        });
        steps++;
      }

      expect(state.handOver).toBe(true);
      const endingTotalChips = state.players.reduce((sum, p) => sum + p.stack, 0);
      expect(endingTotalChips).toBe(expectedTotalChips);
    }

    expect(pack.nextSeedIndex).toBe(200);
  });

  it("8. rolls a brand-new random 200-hand pack with 0 repeats on exhausted rollover or refreshFlightPack", async () => {
    const first = await preloadFlightPack(200);
    const firstSet = new Set(first.pack.seeds);
    expect(firstSet.size).toBe(200);

    // Exhaust all 200 hands
    let cur = first.pack;
    for (let i = 0; i < 200; i++) {
      cur = consumeNextFlightSeed(cur).updatedPack!;
    }
    expect(cur.nextSeedIndex).toBe(200);

    // Next preloadFlightPack automatically rolls a fresh 200-hand batch excluding previous 200 seeds
    const second = await preloadFlightPack(200);
    expect(second.pack.nextSeedIndex).toBe(0);
    expect(second.pack.seeds).toHaveLength(200);
    expect(new Set(second.pack.seeds).size).toBe(200);
    for (const s of second.pack.seeds) {
      expect(firstSet.has(s)).toBe(false);
    }

    // Manual refreshFlightPack (works 100% offline) also rolls 200 brand-new non-repeating seeds
    const secondSet = new Set(second.pack.seeds);
    const third = refreshFlightPack(second.pack, 200);
    expect(third.nextSeedIndex).toBe(0);
    expect(third.seeds).toHaveLength(200);
    expect(new Set(third.seeds).size).toBe(200);
    for (const s of third.seeds) {
      expect(secondSet.has(s)).toBe(false);
    }
  });
});
