import { TICKET_TIERS } from "@/lib/show-config";

/**
 * Meta Pixel for the public site. The id is public.
 * NEXT_PUBLIC_META_PIXEL_ID overrides the default when it is digits only.
 *
 * /admin is skipped: that panel's Content-Security-Policy only allows
 * first-party scripts, and staff traffic should not count as ad visits.
 */
export const META_PIXEL_ID_DEFAULT = "450715735423478";

export const SET_APART_CONTENT_NAME = "SET APART";
export const SET_APART_CURRENCY = "USD";

const claimedEvents = new Set<string>();

export function metaPixelId(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.NEXT_PUBLIC_META_PIXEL_ID?.trim() ?? "";
  if (/^\d{5,20}$/.test(configured)) return configured;
  return META_PIXEL_ID_DEFAULT;
}

export function isAdminPath(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/");
}

export function centsToAmount(cents: number): number {
  return Math.round(cents) / 100;
}

export function normalizeCurrency(value: string | null | undefined): string {
  const code = (value || "").trim().toUpperCase();
  return /^[A-Z]{3}$/.test(code) ? code : SET_APART_CURRENCY;
}

/** GA ticket price. Today that is $15. */
export function setApartViewContentParams(): {
  content_name: string;
  value: number;
  currency: string;
} {
  const ga = TICKET_TIERS.find((tier) => tier.id === "ga");
  return {
    content_name: SET_APART_CONTENT_NAME,
    value: centsToAmount(ga?.priceCents ?? 1500),
    currency: SET_APART_CURRENCY,
  };
}

export function initiateCheckoutParams(subtotalCents: number, quantity: number): {
  content_name: string;
  value: number;
  currency: string;
  num_items: number;
} {
  return {
    content_name: SET_APART_CONTENT_NAME,
    value: centsToAmount(subtotalCents),
    currency: SET_APART_CURRENCY,
    num_items: quantity,
  };
}

export function purchaseParams(
  amountCents: number,
  currency: string,
  quantity: number,
): {
  content_name: string;
  value: number;
  currency: string;
  num_items: number;
} {
  return {
    content_name: SET_APART_CONTENT_NAME,
    value: centsToAmount(amountCents),
    currency: normalizeCurrency(currency),
    num_items: quantity,
  };
}

/** Official stub plus init. Does not send PageView. */
export function metaPixelBootstrap(pixelId = metaPixelId()): string {
  return `!function(f,b,e,v,n,t,s)
{if(f.fbq)return;n=f.fbq=function(){n.callMethod?
n.callMethod.apply(n,arguments):n.queue.push(arguments)};
if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
n.queue=[];t=b.createElement(e);t.async=!0;
t.src=v;s=b.getElementsByTagName(e)[0];
s.parentNode.insertBefore(t,s)}(window, document,'script',
'https://connect.facebook.net/en_US/fbevents.js');
fbq('init', '${pixelId}');`;
}

/** Base pixel for the document. Skips /admin. Sends the first PageView. */
export function metaPixelSnippet(pixelId = metaPixelId()): string {
  return `(function(){
var path=(location&&location.pathname)||"";
if(path==="/admin"||path.indexOf("/admin/")===0)return;
${metaPixelBootstrap(pixelId)}
fbq('track', 'PageView');
})();`;
}

export function metaPixelNoscriptSrc(pixelId = metaPixelId()): string {
  return `https://www.facebook.com/tr?id=${encodeURIComponent(pixelId)}&ev=PageView&noscript=1`;
}

type MetaParam = string | number;
export type MetaParams = Record<string, MetaParam>;

declare global {
  interface Window {
    fbq?: (...args: unknown[]) => void;
    _fbq?: Window["fbq"];
  }
}

function installPixel(): void {
  if (typeof window.fbq === "function" || document.getElementById("meta-pixel-bootstrap")) return;
  const el = document.createElement("script");
  el.id = "meta-pixel-bootstrap";
  el.text = metaPixelBootstrap();
  document.head.appendChild(el);
}

function pixelSend(event: string, params?: MetaParams, eventID?: string): boolean {
  if (typeof window.fbq !== "function") return false;
  if (eventID) window.fbq("track", event, params ?? {}, { eventID });
  else if (params) window.fbq("track", event, params);
  else window.fbq("track", event);
  return true;
}

/** Queue a standard event. Retries briefly if the library is still loading. */
export function trackMetaEvent(event: string, params?: MetaParams, eventID?: string): void {
  if (typeof window === "undefined") return;
  if (isAdminPath(window.location.pathname || "")) return;
  const send = (): boolean => {
    if (isAdminPath(window.location.pathname || "")) return true;
    return pixelSend(event, params, eventID);
  };
  installPixel();
  if (send()) return;
  let tries = 0;
  const timer = window.setInterval(() => {
    tries += 1;
    installPixel();
    if (send() || tries >= 40) window.clearInterval(timer);
  }, 50);
}

/** One browser event per key. Meta also dedupes Purchase when eventID is the Checkout Session id. */
export function trackMetaEventOnce(key: string, event: string, params?: MetaParams, eventID?: string): void {
  if (claimedEvents.has(key)) return;
  claimedEvents.add(key);
  trackMetaEvent(event, params, eventID);
}
