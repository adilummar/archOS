/**
 * Limits password (and two-step code) guessing. Counters live in memory, like the tenant caches: the app runs as ONE process
 * (PM2 fork mode), and a restart only clears the counters. Clustering the app would need a shared store.
 *
 * Three counters per attempt, all over 15 minutes:
 *  - this account from this address: 5. Somebody mistyping, or guessing one account.
 *  - this account from anywhere: 25. Guessing one account from many addresses. Higher, so a stranger cannot easily lock a person out.
 *  - this address for any account: 50. Trying one password on many accounts. Higher, because an office shares one address.
 *
 * An attempt is counted BEFORE the password is checked (parallel guesses would otherwise all slip through) and taken back when
 * the password turns out to be right.
 */

const WINDOW_MS = 15 * 60_000;
const MAX_KEYS = 20_000;
export const LIMITS = { accountAndIp: 5, account: 25, ip: 50 } as const;

interface Counter { count: number; resetAt: number }
const g = globalThis as unknown as { __archosLoginThrottle?: Map<string, Counter> };
const counters = (g.__archosLoginThrottle ??= new Map<string, Counter>());

function live(key: string, now: number): Counter | undefined {
  const c = counters.get(key);
  if (c && c.resetAt <= now) { counters.delete(key); return undefined; }
  return c;
}

function prune(now: number) {
  if (counters.size < MAX_KEYS) return;
  for (const [k, c] of counters) if (c.resetAt <= now) counters.delete(k);
  // Still full: drop the oldest entries rather than grow without end.
  for (const k of counters.keys()) { if (counters.size < MAX_KEYS) break; counters.delete(k); }
}

export interface LoginAttempt {
  /** false = too many attempts: answer 429 without looking at the password. */
  allowed: boolean;
  retryAfterSeconds: number;
  /** True only for the attempt that used up a limit, so a lock is logged once and not on every further try. */
  justBlocked: boolean;
  /** The password was right: forget this account's failures from this address and take back the other two counts. */
  succeeded(): void;
}

/** `scope` keeps firm sign-ins, Super Admin sign-ins and two-step codes apart. */
export function beginLoginAttempt(scope: string, account: string, ip: string | null, now = Date.now()): LoginAttempt {
  const acc = account.toLowerCase().trim().slice(0, 254);
  const pair = `${scope}|pair|${acc}|${ip ?? "?"}`;
  const rules: [string, number][] = [[pair, LIMITS.accountAndIp], [`${scope}|account|${acc}`, LIMITS.account]];
  if (ip) rules.push([`${scope}|ip|${ip}`, LIMITS.ip]);

  const blockedUntil = Math.max(0, ...rules.map(([k, max]) => { const c = live(k, now); return c && c.count >= max ? c.resetAt : 0; }));
  if (blockedUntil > 0) {
    return { allowed: false, retryAfterSeconds: Math.ceil((blockedUntil - now) / 1000), justBlocked: false, succeeded() {} };
  }

  prune(now);
  let reached = false;
  for (const [k, max] of rules) {
    const c = live(k, now);
    if (c) c.count++; else counters.set(k, { count: 1, resetAt: now + WINDOW_MS });
    if ((c?.count ?? 1) >= max) reached = true;
  }
  return {
    allowed: true,
    retryAfterSeconds: 0,
    justBlocked: reached,
    succeeded() {
      counters.delete(pair);
      for (const [k] of rules.slice(1)) {
        const c = counters.get(k);
        if (c && --c.count <= 0) counters.delete(k);
      }
    },
  };
}

export function tooManyAttemptsMessage(retryAfterSeconds: number): string {
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
}

/** Test hook. */
export function resetLoginThrottle() { counters.clear(); }
