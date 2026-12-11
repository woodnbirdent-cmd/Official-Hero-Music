import "server-only";
import type { Pool } from "pg";

/** Fixed windows. A request is counted when the handler accepts it as a real attempt. */
export type RateLimitRule = {
  scope: string;
  limit: number;
  windowSeconds: number;
};

export const TICKET_CHECKOUT_RULES: readonly RateLimitRule[] = [
  { scope: "ticket-checkout-10m", limit: 5, windowSeconds: 10 * 60 },
  { scope: "ticket-checkout-1h", limit: 15, windowSeconds: 60 * 60 },
];

/** Eight wrong door passwords in ten minutes, matching the previous in-memory lockout. */
export const CHECKIN_LOGIN_RULE: RateLimitRule = {
  scope: "checkin-login",
  limit: 8,
  windowSeconds: 10 * 60,
};

export const SPONSORSHIP_RULE: RateLimitRule = {
  scope: "sponsorship",
  limit: 5,
  windowSeconds: 10 * 60,
};

export const VOLUNTEER_RULE: RateLimitRule = {
  scope: "volunteer",
  limit: 5,
  windowSeconds: 10 * 60,
};

export const TICKET_CHECKOUT_LIMIT_MESSAGE =
  "Too many checkout attempts from this connection. Wait a few minutes and try again.";

export const SHOW_FORM_LIMIT_MESSAGE =
  "Too many submissions from this connection. Wait a few minutes and try again.";

export type RateLimitDecision = {
  allowed: boolean;
  count: number;
  limit: number;
  retryAfterSeconds: number;
};

type HeaderList = { get(name: string): string | null };

const UPSERT_SQL = `
INSERT INTO show_rate_limits (scope, key, window_start, expires_at, count)
VALUES ($1, $2, $3, $4, 1)
ON CONFLICT (scope, key) DO UPDATE SET
  count = CASE
    WHEN show_rate_limits.window_start = EXCLUDED.window_start THEN show_rate_limits.count + 1
    ELSE 1
  END,
  window_start = EXCLUDED.window_start,
  expires_at = EXCLUDED.expires_at
RETURNING count, expires_at
`;

const CLEANUP_SQL = `DELETE FROM show_rate_limits WHERE expires_at <= $1`;

let attemptsSinceCleanup = 0;

export function alignedWindowStart(now: Date, windowSeconds: number): Date {
  const windowMs = windowSeconds * 1000;
  return new Date(Math.floor(now.getTime() / windowMs) * windowMs);
}

/** Same rule as the upsert: a new window starts at 1, an open window adds one. */
export function nextWindowCount(current: { windowStartMs: number; count: number } | null, windowStartMs: number): number {
  if (!current || current.windowStartMs !== windowStartMs) return 1;
  return current.count + 1;
}

export function decisionForCount(count: number, limit: number, expiresAt: Date, now: Date): RateLimitDecision {
  const remainingMs = expiresAt.getTime() - now.getTime();
  const retryAfterSeconds = Math.max(1, Math.ceil(remainingMs / 1000));
  if (count <= limit) {
    return { allowed: true, count, limit, retryAfterSeconds: 0 };
  }
  return { allowed: false, count, limit, retryAfterSeconds };
}

export function combineRateLimits(decisions: readonly RateLimitDecision[]): RateLimitDecision {
  const denied = decisions.filter((decision) => !decision.allowed);
  if (denied.length === 0) {
    return { allowed: true, count: decisions[0]?.count ?? 0, limit: decisions[0]?.limit ?? 0, retryAfterSeconds: 0 };
  }
  const strictest = denied.reduce((later, decision) =>
    decision.retryAfterSeconds > later.retryAfterSeconds ? decision : later,
  );
  return strictest;
}

function isIpv4(value: string): boolean {
  const parts = value.split(".");
  if (parts.length !== 4) return false;
  return parts.every((part) => {
    if (!/^\d{1,3}$/.test(part)) return false;
    const octet = Number(part);
    return octet >= 0 && octet <= 255 && String(octet) === part;
  });
}

function isIpv6(value: string): boolean {
  if (value.length > 45 || !value.includes(":")) return false;
  if (!/^[0-9a-fA-F:.]+$/.test(value)) return false;
  return value.split("::").length <= 2;
}

function normalizeIp(value: string): string | null {
  const trimmed = value.trim().replace(/^"|"$/g, "");
  if (!trimmed) return null;
  if (isIpv4(trimmed)) return trimmed;
  if (isIpv6(trimmed)) return trimmed.toLowerCase();
  return null;
}

/**
 * Vercel puts the client address first in x-forwarded-for and also sets x-real-ip.
 * A missing or unusable header shares the "local" bucket, which is the dev fallback.
 */
export function clientIpFromHeaders(headerList: HeaderList): string {
  const forwarded = headerList.get("x-forwarded-for");
  if (forwarded) {
    const first = normalizeIp(forwarded.split(",")[0] ?? "");
    if (first) return first;
  }
  const real = headerList.get("x-real-ip");
  if (real) {
    const parsed = normalizeIp(real);
    if (parsed) return parsed;
  }
  return "local";
}

export function rateLimitResponse(message: string, retryAfterSeconds: number): Response {
  return new Response(JSON.stringify({ error: message }), {
    status: 429,
    headers: {
      "Content-Type": "application/json",
      "Retry-After": String(Math.max(1, retryAfterSeconds)),
    },
  });
}

async function database(pool?: Pool): Promise<Pool> {
  const store = await import("./show-store.ts");
  const db = store.resolvePool(pool);
  await store.ensureShowTables(db);
  return db;
}

export async function readShowRateLimit(input: {
  scope: string;
  key: string;
  now?: Date;
  pool?: Pool;
}): Promise<{ count: number }> {
  const now = input.now ?? new Date();
  const db = await database(input.pool);
  const found = await db.query<{ count: number; expires_at: Date }>(
    `SELECT count, expires_at FROM show_rate_limits WHERE scope = $1 AND key = $2`,
    [input.scope, input.key],
  );
  const row = found.rows[0];
  if (!row || new Date(row.expires_at).getTime() <= now.getTime()) return { count: 0 };
  return { count: Number(row.count) };
}

export async function cleanupExpiredShowRateLimits(now = new Date(), pool?: Pool): Promise<void> {
  const db = await database(pool);
  await db.query(CLEANUP_SQL, [now]);
}

export async function takeShowRateLimits(input: {
  key: string;
  rules: readonly RateLimitRule[];
  now?: Date;
  pool?: Pool;
}): Promise<RateLimitDecision> {
  const now = input.now ?? new Date();
  const db = await database(input.pool);
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const decisions: RateLimitDecision[] = [];
    for (const rule of input.rules) {
      const windowStart = alignedWindowStart(now, rule.windowSeconds);
      const expiresAt = new Date(windowStart.getTime() + rule.windowSeconds * 1000);
      const updated = await client.query<{ count: number }>(UPSERT_SQL, [rule.scope, input.key, windowStart, expiresAt]);
      const count = Number(updated.rows[0]?.count ?? 1);
      decisions.push(decisionForCount(count, rule.limit, expiresAt, now));
    }
    attemptsSinceCleanup += 1;
    if (attemptsSinceCleanup % 25 === 0) {
      await client.query(CLEANUP_SQL, [now]);
    }
    await client.query("COMMIT");
    return combineRateLimits(decisions);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function enforceShowRateLimit(input: {
  headerList: HeaderList;
  rules: readonly RateLimitRule[];
  message: string;
  now?: Date;
}): Promise<Response | null> {
  try {
    const decision = await takeShowRateLimits({
      key: clientIpFromHeaders(input.headerList),
      rules: input.rules,
      now: input.now,
    });
    if (decision.allowed) return null;
    return rateLimitResponse(input.message, decision.retryAfterSeconds);
  } catch (error) {
    console.error("Show rate limit failed");
    void error;
    return new Response(JSON.stringify({ error: "Please try again in a few minutes." }), {
      status: 503,
      headers: { "Content-Type": "application/json" },
    });
  }
}
