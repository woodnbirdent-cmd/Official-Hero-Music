import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  META_PIXEL_ID_DEFAULT,
  centsToAmount,
  initiateCheckoutParams,
  isAdminPath,
  metaPixelId,
  metaPixelNoscriptSrc,
  metaPixelSnippet,
  normalizeCurrency,
  purchaseParams,
  setApartViewContentParams,
} from "./meta-pixel.ts";

const root = path.resolve(import.meta.dirname, "../..");

test("pixel id defaults and ignores a non-numeric override", () => {
  assert.equal(metaPixelId({} as NodeJS.ProcessEnv), META_PIXEL_ID_DEFAULT);
  assert.equal(metaPixelId({ NEXT_PUBLIC_META_PIXEL_ID: "1234567890" }), "1234567890");
  assert.equal(metaPixelId({ NEXT_PUBLIC_META_PIXEL_ID: "abc" }), META_PIXEL_ID_DEFAULT);
  assert.equal(metaPixelId({ NEXT_PUBLIC_META_PIXEL_ID: "1';alert(1);//" }), META_PIXEL_ID_DEFAULT);
});

test("base snippet inits, sends PageView, and skips admin", () => {
  const snippet = metaPixelSnippet();
  assert.match(snippet, new RegExp(`fbq\\('init', '${META_PIXEL_ID_DEFAULT}'\\)`));
  assert.match(snippet, /fbq\('track', 'PageView'\)/);
  assert.match(snippet, /https:\/\/connect\.facebook\.net\/en_US\/fbevents\.js/);
  assert.match(snippet, /path==="\/admin"/);
  assert.equal(
    metaPixelNoscriptSrc(),
    `https://www.facebook.com/tr?id=${META_PIXEL_ID_DEFAULT}&ev=PageView&noscript=1`,
  );
  assert.equal(isAdminPath("/admin"), true);
  assert.equal(isAdminPath("/admin/orders"), true);
  assert.equal(isAdminPath("/set-apart"), false);
});

test("SET APART events use the GA price and the charged amount", () => {
  assert.deepEqual(setApartViewContentParams(), {
    content_name: "SET APART",
    value: 15,
    currency: "USD",
  });
  assert.equal(centsToAmount(1631), 16.31);
  assert.deepEqual(initiateCheckoutParams(1500, 1), {
    content_name: "SET APART",
    value: 15,
    currency: "USD",
    num_items: 1,
  });
  assert.deepEqual(purchaseParams(1631, "usd", 1), {
    content_name: "SET APART",
    value: 16.31,
    currency: "USD",
    num_items: 1,
  });
  assert.equal(normalizeCurrency("eur"), "EUR");
  assert.equal(normalizeCurrency("nope"), "USD");
});

test("pixel is on the root layout and show events are wired", () => {
  const layout = fs.readFileSync(path.join(root, "src/app/layout.tsx"), "utf8");
  const page = fs.readFileSync(path.join(root, "src/app/set-apart/page.tsx"), "utf8");
  const tickets = fs.readFileSync(path.join(root, "src/components/show/TicketPurchase.tsx"), "utf8");
  const success = fs.readFileSync(path.join(root, "src/app/tickets/success/page.tsx"), "utf8");
  const purchase = fs.readFileSync(path.join(root, "src/components/show/TicketPurchaseEvent.tsx"), "utf8");
  assert.match(layout, /metaPixelSnippet/);
  assert.match(layout, /metaPixelNoscriptSrc/);
  assert.match(layout, /MetaPixelPageViews/);
  assert.match(layout, /<noscript>/);
  assert.match(page, /SetApartViewContent/);
  assert.match(tickets, /InitiateCheckout/);
  assert.match(tickets, /initiateCheckoutParams/);
  assert.match(success, /confirmed\.kind === "ticket"/);
  assert.match(success, /<TicketPurchaseEvent/);
  assert.match(purchase, /trackMetaEventOnce/);
  assert.match(purchase, /"Purchase"/);
  const purchaseAt = success.indexOf("<TicketPurchaseEvent");
  const ticketBranch = success.lastIndexOf('confirmed.kind === "ticket"');
  assert.ok(ticketBranch !== -1 && purchaseAt > ticketBranch);
});
