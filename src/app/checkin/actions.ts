"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { parseTicketCode } from "@/lib/show-codes";
import {
  CHECKIN_COOKIE,
  CHECKIN_COOKIE_MAX_AGE,
  checkinCookieMatches,
  checkinCookieValue,
  checkinPasswordMatches,
} from "@/lib/show-checkin";
import { CHECKIN_LOGIN_RULE, clientIpFromHeaders, readShowRateLimit, takeShowRateLimits } from "@/lib/show-rate-limit";
import { lookupDoorTickets, redeemTicket } from "@/lib/show-store";
import type { DoorLookup, RedeemResult } from "@/lib/show-types";

async function clientIp(): Promise<string> {
  return clientIpFromHeaders(await headers());
}

async function loginLocked(ip: string): Promise<boolean> {
  try {
    const current = await readShowRateLimit({ scope: CHECKIN_LOGIN_RULE.scope, key: ip });
    return current.count >= CHECKIN_LOGIN_RULE.limit;
  } catch (error) {
    console.error("Check-in rate limit failed");
    void error;
    return false;
  }
}

async function recordLoginFailure(ip: string): Promise<void> {
  try {
    await takeShowRateLimits({ key: ip, rules: [CHECKIN_LOGIN_RULE] });
  } catch (error) {
    console.error("Check-in rate limit failed");
    void error;
  }
}

export async function unlockCheckin(formData: FormData): Promise<void> {
  const password = String(formData.get("password") || "");
  const code = parseTicketCode(String(formData.get("code") || "")) || "";
  const expected = process.env.TICKET_CHECKIN_PASSWORD || "";
  const fail = (reason: "config" | "password" | "limited"): never => {
    const params = new URLSearchParams();
    if (code) params.set("code", code);
    params.set("error", reason);
    redirect(`/checkin?${params.toString()}`);
  };
  if (!expected) fail("config");
  const ip = await clientIp();
  if (await loginLocked(ip)) fail("limited");
  if (!checkinPasswordMatches(password, expected)) {
    await recordLoginFailure(ip);
    fail("password");
  }
  const jar = await cookies();
  jar.set(CHECKIN_COOKIE, checkinCookieValue(expected), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/checkin",
    maxAge: CHECKIN_COOKIE_MAX_AGE,
  });
  redirect(code ? `/checkin?code=${encodeURIComponent(code)}` : "/checkin");
}

async function doorUnlocked(): Promise<boolean> {
  const expected = process.env.TICKET_CHECKIN_PASSWORD || "";
  const jar = await cookies();
  return Boolean(expected) && checkinCookieMatches(jar.get(CHECKIN_COOKIE)?.value, expected);
}

export async function redeemCheckin(rawCode: string): Promise<RedeemResult> {
  if (!(await doorUnlocked())) return { status: "locked" };
  return redeemTicket(rawCode);
}

export async function lookupCheckin(query: string): Promise<DoorLookup[] | "locked"> {
  if (!(await doorUnlocked())) return "locked";
  return lookupDoorTickets(query);
}
