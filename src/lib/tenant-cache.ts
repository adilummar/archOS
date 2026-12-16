/**
 * Tiny in-process TTL caches for the two lookups that every API request used to repeat
 * (perf audit C2 / C3):
 *   - authCache:    userId -> AuthContext  (user status/role + firm status)
 *   - featureCache: firmId -> enabled feature keys
 *
 * Safety model
 *  - Only SUCCESSFUL lookups are cached. Unknown / deactivated / suspended results throw and are never stored.
 *  - Every code path that changes the cached facts calls invalidateUserCaches / invalidateFirmCaches
 *    AFTER its write has committed. In a single Node process (current PM2 fork-mode hosting) this makes
 *    the caches exact; the TTL is only the worst case if the app is ever clustered.
 *  - A global "epoch" is bumped on every invalidation; a load that started before an invalidation is
 *    discarded instead of being stored (no stale re-population race).
 *  - Stored on globalThis so every route bundle shares one instance (like the Prisma client).
 *  - Set ARCHOS_AUTH_CACHE_TTL_MS=0 / ARCHOS_FEATURE_CACHE_TTL_MS=0 to disable a cache entirely.
 */

import type { AuthContext } from "@/services/auth.service";

/** What the auth cache keeps: the context plus the user's current session version (SEC-02), which is never handed out. */
type CachedAuth = AuthContext & { sessionVersion: number };

interface Entry<T> {
  value: T;
  expires: number;
  firmId?: string;
}

const MAX_ENTRIES = 5000;

class TtlCache<T> {
  private map = new Map<string, Entry<T>>();
  private inflight = new Map<string, Promise<T>>();

  constructor(private ttlMs: number) {}

  get enabled() {
    return this.ttlMs > 0;
  }

  /** Cached value, or load it. Loader errors propagate and are never cached. */
  async getOrLoad(key: string, loader: () => Promise<{ value: T; firmId?: string }>): Promise<T> {
    if (!this.enabled) return (await loader()).value;

    const hit = this.map.get(key);
    if (hit && hit.expires > Date.now()) return hit.value;
    if (hit) this.map.delete(key);

    const pending = this.inflight.get(key);
    if (pending) return pending;

    const startEpoch = epoch();
    const p = (async () => {
      const { value, firmId } = await loader();
      if (epoch() === startEpoch) this.set(key, value, firmId);
      return value;
    })();
    this.inflight.set(key, p);
    try {
      return await p;
    } finally {
      this.inflight.delete(key);
    }
  }

  private set(key: string, value: T, firmId?: string) {
    if (this.map.size >= MAX_ENTRIES) {
      const now = Date.now();
      for (const [k, e] of this.map) if (e.expires <= now) this.map.delete(k);
      if (this.map.size >= MAX_ENTRIES) this.map.clear();
    }
    this.map.set(key, { value, expires: Date.now() + this.ttlMs, firmId });
  }

  delete(key: string) {
    this.map.delete(key);
    this.inflight.delete(key);
  }

  deleteByFirm(firmId: string) {
    for (const [k, e] of this.map) if (e.firmId === firmId) this.map.delete(k);
    this.inflight.clear();
  }

  clear() {
    this.map.clear();
    this.inflight.clear();
  }
}

const envMs = (name: string, fallback: number) => {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

interface Store {
  epoch: number;
  auth: TtlCache<CachedAuth>;
  features: TtlCache<string[]>;
}
const g = globalThis as unknown as { __archosTenantCaches?: Store };
const store: Store = (g.__archosTenantCaches ??= {
  epoch: 0,
  auth: new TtlCache<CachedAuth>(envMs("ARCHOS_AUTH_CACHE_TTL_MS", 15_000)),
  features: new TtlCache<string[]>(envMs("ARCHOS_FEATURE_CACHE_TTL_MS", 30_000)),
});
function epoch() {
  return store.epoch;
}

export const authCache = store.auth;
export const featureCache = store.features;

/** Call AFTER committing a change to a user's status or role. */
export function invalidateUserCaches(userId: string) {
  store.epoch++;
  authCache.delete(userId);
}

/** Call AFTER committing a change to a firm's status or enabled features (or deleting it). */
export function invalidateFirmCaches(firmId: string) {
  store.epoch++;
  authCache.deleteByFirm(firmId);
  featureCache.delete(firmId);
}

/** Test/maintenance hook. */
export function clearTenantCaches() {
  store.epoch++;
  authCache.clear();
  featureCache.clear();
}
