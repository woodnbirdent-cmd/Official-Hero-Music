import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { Pool } from "pg";
import {
  CHECKIN_LOGIN_RULE,
  SPONSORSHIP_RULE,
  TICKET_CHECKOUT_RULES,
  VOLUNTEER_RULE,
  alignedWindowStart,
  clientIpFromHeaders,
  combineRateLimits,
  decisionForCount,
  nextWindowCount,
  rateLimitResponse,
} from "./show-rate-limit.ts";

const root = path.resolve(import.meta.dirname, "../..");

test("client IP uses the first forwarded address, then x-real-ip, then local", () => {
  assert.equal(
    clientIpFromHeaders(new Headers({ "x-forwarded-for": "203.0.113.5, 10.0.0.8" })),
    "203.0.113.5",
  );
  assert.equal(
    clientIpFromHeaders(new Headers({ "x-forwarded-for": " 2001:db8::1 , 10.0.0.8" })),
    "2001:db8::1",
  );
  assert.equal(
    clientIpFromHeaders(new Headers({ "x-forwarded-for": "not-an-ip", "x-real-ip": "198.51.100.20" })),
    "198.51.100.20",
  );
  assert.equal(clientIpFromHeaders(new Headers({ "x-real-ip": "999.1.1.1", "x-forwarded-for": "nope" })), "local");
  assert.equal(clientIpFromHeaders(new Headers()), "local");
  assert.equal(clientIpFromHeaders(new Headers({ "x-forwarded-for": "01.2.3.4" })), "local");
});

test("fixed windows reset the count and the stricter retry wins", () => {
  const now = new Date(1_700_000_123_456);
  const tenMinutes = TICKET_CHECKOUT_RULES[0];
  const oneHour = TICKET_CHECKOUT_RULES[1];
  assert.equal(tenMinutes?.limit, 5);
  assert.equal(tenMinutes?.windowSeconds, 600);
  assert.equal(oneHour?.limit, 15);
  assert.equal(oneHour?.windowSeconds, 3600);
  assert.equal(CHECKIN_LOGIN_RULE.limit, 8);
  assert.equal(SPONSORSHIP_RULE.limit, 5);
  assert.equal(VOLUNTEER_RULE.limit, 5);

  const shortStart = alignedWindowStart(now, 600);
  assert.equal(shortStart.getTime() % 600_000, 0);
  assert.ok(shortStart.getTime() <= now.getTime());
  assert.ok(now.getTime() - shortStart.getTime() < 600_000);
  assert.equal(alignedWindowStart(new Date(shortStart.getTime() + 599_999), 600).getTime(), shortStart.getTime());
  assert.equal(alignedWindowStart(new Date(shortStart.getTime() + 600_000), 600).getTime(), shortStart.getTime() + 600_000);

  let count = 0;
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    count = nextWindowCount(count === 0 ? null : { windowStartMs: shortStart.getTime(), count }, shortStart.getTime());
    assert.equal(count, attempt);
    assert.equal(decisionForCount(count, 5, new Date(shortStart.getTime() + 600_000), now).allowed, true);
  }
  count = nextWindowCount({ windowStartMs: shortStart.getTime(), count }, shortStart.getTime());
  const denied = decisionForCount(count, 5, new Date(shortStart.getTime() + 600_000), new Date(shortStart.getTime() + 570_000));
  assert.equal(denied.allowed, false);
  assert.equal(denied.retryAfterSeconds, 30);
  assert.equal(nextWindowCount({ windowStartMs: shortStart.getTime(), count }, shortStart.getTime() + 600_000), 1);

  const hourStart = alignedWindowStart(now, 3600);
  let hourCount = 0;
  for (let attempt = 0; attempt < 15; attempt += 1) {
    hourCount = nextWindowCount(
      hourCount === 0 ? null : { windowStartMs: hourStart.getTime(), count: hourCount },
      hourStart.getTime(),
    );
  }
  assert.equal(decisionForCount(hourCount, 15, new Date(hourStart.getTime() + 3_600_000), now).allowed, true);
  hourCount = nextWindowCount({ windowStartMs: hourStart.getTime(), count: hourCount }, hourStart.getTime());
  const hourDenied = decisionForCount(hourCount, 15, new Date(hourStart.getTime() + 3_600_000), now);
  assert.equal(hourDenied.allowed, false);

  const combined = combineRateLimits([denied, hourDenied]);
  assert.equal(combined.allowed, false);
  assert.equal(combined.retryAfterSeconds, Math.max(denied.retryAfterSeconds, hourDenied.retryAfterSeconds));
  assert.equal(combineRateLimits([decisionForCount(1, 5, new Date(now.getTime() + 1000), now)]).allowed, true);
});

test("a limited response is HTTP 429 with Retry-After", async () => {
  const response = rateLimitResponse("Too many checkout attempts from this connection. Wait a few minutes and try again.", 30);
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("Retry-After"), "30");
  const body = (await response.json()) as { error: string };
  assert.match(body.error, /Wait a few minutes/);
});

test("show routes use the postgres limiter and check-in no longer keeps failures in memory", () => {
  const checkout = fs.readFileSync(path.join(root, "src/app/api/show/tickets/checkout/route.ts"), "utf8");
  const sponsorship = fs.readFileSync(path.join(root, "src/app/api/show/sponsorship/route.ts"), "utf8");
  const volunteer = fs.readFileSync(path.join(root, "src/app/api/show/volunteer/route.ts"), "utf8");
  const checkin = fs.readFileSync(path.join(root, "src/app/checkin/actions.ts"), "utf8");
  const store = fs.readFileSync(path.join(root, "src/lib/show-store.ts"), "utf8");
  const limiter = fs.readFileSync(path.join(root, "src/lib/show-rate-limit.ts"), "utf8");
  assert.match(checkout, /TICKET_CHECKOUT_RULES/);
  assert.match(checkout, /enforceShowRateLimit/);
  assert.match(sponsorship, /SPONSORSHIP_RULE/);
  assert.match(volunteer, /VOLUNTEER_RULE/);
  assert.match(checkin, /CHECKIN_LOGIN_RULE/);
  assert.match(checkin, /readShowRateLimit/);
  assert.doesNotMatch(checkin, /new Map/);
  assert.match(store, /CREATE TABLE IF NOT EXISTS show_rate_limits/);
  assert.match(store, /PRIMARY KEY \(scope, key\)/);
  assert.match(limiter, /ON CONFLICT \(scope, key\) DO UPDATE/);
  assert.match(limiter, /show_rate_limits\.count \+ 1/);
  assert.match(limiter, /DELETE FROM show_rate_limits WHERE expires_at <= \$1/);
  assert.match(limiter, /x-forwarded-for/);
  assert.match(limiter, /x-real-ip/);
});

test("postgres upsert counts inside one window and drops expired rows", async (t) => {
  const databaseUrl = process.env.TEST_DATABASE_URL || "postgres://postgres@127.0.0.1:5432/hero_show_test";
  const probe = new Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 2000, max: 1 });
  try {
    await probe.query("SELECT 1");
  } catch {
    await probe.end().catch(() => undefined);
    t.skip("Postgres is not available");
    return;
  }
  await probe.end();
  process.env.DATABASE_URL = databaseUrl;
  const db = new Pool({ connectionString: databaseUrl, max: 4 });
  const limiter = await import("./show-rate-limit.ts");
  try {
    const now = new Date("2026-12-11T14:00:10.000Z");
    const key = `test-${now.getTime()}`;
    const rule = { scope: "unit-checkout-10m", limit: 5, windowSeconds: 600 };
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const decision = await limiter.takeShowRateLimits({ key, rules: [rule], now, pool: db });
      assert.equal(decision.allowed, true, `attempt ${attempt}`);
      assert.equal(decision.count, attempt);
    }
    const blocked = await limiter.takeShowRateLimits({ key, rules: [rule], now, pool: db });
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.count, 6);
    assert.equal(blocked.retryAfterSeconds, 590);
    const later = new Date(now.getTime() + 600_000);
    const reset = await limiter.takeShowRateLimits({ key, rules: [rule], now: later, pool: db });
    assert.equal(reset.allowed, true);
    assert.equal(reset.count, 1);
    await limiter.cleanupExpiredShowRateLimits(new Date(later.getTime() + 600_000), db);
    const gone = await db.query(`SELECT count(*)::int AS count FROM show_rate_limits WHERE scope = $1 AND key = $2`, [
      rule.scope,
      key,
    ]);
    assert.equal(Number(gone.rows[0]?.count ?? 0), 0);
  } finally {
    await db.query(`DELETE FROM show_rate_limits WHERE scope = 'unit-checkout-10m'`).catch(() => undefined);
    await db.end();
  }
});
