import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { checkinFlags, describePerks, parseTicketCode } from "./show-codes.ts";
import {
  BUSINESS_SPONSOR_TIERS,
  COMMUNITY_SPONSOR,
  SHIRT_SIZES,
  TICKET_TIERS,
  formatDollars,
  entryGate,
  sponsorCredit,
  ticketCapacity,
  ticketTier,
  ticketsOnSale,
} from "./show-config.ts";
import { ownerSponsorshipEmail, ownerVolunteerEmail, sponsorshipReceiptEmail, ticketEmail, volunteerConfirmationEmail } from "./show-copy.ts";
import { showOrdersToCsv } from "./show-csv.ts";
import { requestIsSameOrigin } from "./show-http.ts";
import { parseDollarsToCents, parseSponsorshipFields, parseTicketCart, parseTicketFields, parseVolunteerFields, shirtSizeForTier } from "./show-input.ts";
import { detectLogo } from "./show-logo.ts";
import { isCheckoutSessionId, showStripeSecret } from "./show-stripe.ts";
import { addedSalesTaxCents, includedSalesTaxCents, priceSubtotal, priceTicketOrder, ticketTaxMode } from "./show-tax.ts";
import { publicSitemapPaths } from "./sitemap-paths.ts";
import type { ShowOrder } from "./show-types.ts";

const root = path.resolve(import.meta.dirname, "../..");

function walk(dir: string, found: string[] = []): string[] {
  if (!fs.existsSync(dir)) return found;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, found);
    else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".test.ts")) found.push(full);
  }
  return found;
}

test("confirmed ticket tier defaults", () => {
  assert.deepEqual(
    TICKET_TIERS.map((tier) => ({
      name: tier.name,
      priceCents: tier.priceCents,
      perks: [...tier.perks],
      collectShirtSize: tier.collectShirtSize,
    })),
    [
      { name: "General Admission", priceCents: 1500, perks: ["doors"], collectShirtSize: false },
      {
        name: "GA + Meet & Greet with #Hero",
        priceCents: 2500,
        perks: ["early-admission", "meet-greet"],
        collectShirtSize: false,
      },
      {
        name: "GA + Meet & Greet + event t-shirt",
        priceCents: 5000,
        perks: ["early-admission", "meet-greet", "shirt"],
        collectShirtSize: true,
      },
    ],
  );
  assert.deepEqual([...SHIRT_SIZES], ["S", "M", "L", "XL", "2XL", "3XL"]);
  assert.equal(
    sponsorCredit(),
    "Sponsored by 1MORE24, WNB Lighting and Sound, Modern Litho, and C&S Employment Solutions",
  );
  assert.equal(sponsorCredit(["Alpha", "Beta", "Gamma Studio"]), "Sponsored by Alpha, Beta, and Gamma Studio");
  assert.doesNotMatch(sponsorCredit(), /Hosted by/i);
  assert.equal(TICKET_TIERS.find((tier) => tier.id === "ga")?.includes, "Entry at 5 PM.");
  assert.match(TICKET_TIERS.find((tier) => tier.id === "ga-meet")?.includes || "", /Early entry at 4 PM and a meet & greet with #Hero after the show/);
  assert.match(TICKET_TIERS.find((tier) => tier.id === "ga-shirt")?.includes || "", /SET APART event t-shirt/);
  const beforeDoors = new Date("2027-01-09T21:30:00.000Z");
  const earlyWindow = new Date("2027-01-09T22:30:00.000Z");
  const generalOpen = new Date("2027-01-09T23:30:00.000Z");
  assert.deepEqual(entryGate(["doors"], beforeDoors), { admit: false, label: "GA - 5 PM entry" });
  assert.equal(entryGate(["early-admission", "meet-greet"], beforeDoors).admit, false);
  assert.equal(entryGate(["doors"], earlyWindow).admit, false);
  assert.equal(entryGate(["doors"], earlyWindow).label, "GA - 5 PM entry");
  assert.equal(entryGate(["early-admission"], earlyWindow).admit, true);
  assert.equal(entryGate(["doors"], generalOpen).admit, true);
  assert.equal(entryGate(["doors"], new Date("2026-12-08T16:00:00.000Z")).admit, false);
});

test("check-in flags follow the tier perks and only show a shirt size when one was collected", () => {
  const general = ticketTier("ga");
  const meet = ticketTier("ga-meet");
  const shirt = ticketTier("ga-shirt");
  assert.ok(general && meet && shirt);
  assert.deepEqual(
    checkinFlags(general.perks, "").map((flag) => ({ flag: flag.flag, detail: flag.detail || "" })),
    [{ flag: "DOORS", detail: "5:00 PM CT" }],
  );
  assert.deepEqual(
    checkinFlags(meet.perks, "").map((flag) => ({ flag: flag.flag, detail: flag.detail || "" })),
    [
      { flag: "EARLY ADMISSION", detail: "4:00 PM CT" },
      { flag: "MEET & GREET", detail: "After the show" },
    ],
  );
  assert.equal(checkinFlags(meet.perks, "").some((flag) => flag.flag === "SHIRT"), false);
  assert.deepEqual(
    checkinFlags(["early-access", "meet-greet"], "").map((flag) => flag.flag),
    ["EARLY ACCESS", "MEET & GREET"],
  );
  const shirtFlags = checkinFlags(shirt.perks, "XL");
  assert.deepEqual(
    shirtFlags.map((flag) => flag.flag),
    ["EARLY ADMISSION", "MEET & GREET", "SHIRT"],
  );
  assert.equal(shirtFlags.find((flag) => flag.flag === "SHIRT")?.size, "XL");
  assert.equal(shirtFlags.some((flag) => flag.flag === "EARLY ACCESS"), false);
});

test("shirt size is collected only when that tier config says so", () => {
  const meet = ticketTier("ga-meet");
  const shirt = ticketTier("ga-shirt");
  assert.ok(meet && shirt);
  assert.deepEqual(shirtSizeForTier(meet, "L"), { ok: true, size: "" });
  assert.equal(shirtSizeForTier(shirt, "").ok, false);
  assert.deepEqual(shirtSizeForTier(shirt, "M"), { ok: true, size: "M" });
  assert.deepEqual(shirtSizeForTier(shirt, "3XL"), { ok: true, size: "3XL" });
  assert.equal(shirtSizeForTier(shirt, "2X").ok, false);
  assert.deepEqual(shirtSizeForTier({ ...shirt, collectShirtSize: false, perks: [] }, "M"), { ok: true, size: "" });
  const parsed = parseTicketFields({
    tierId: "ga-meet",
    quantity: 2,
    shirtSize: "L",
    name: "Ada Fan",
    email: "ada@example.com",
  });
  assert.equal(parsed.ok, true);
  if (parsed.ok) assert.equal(parsed.value.shirtSize, "");
  const sized = parseTicketFields({
    tierId: "ga-shirt",
    quantity: 1,
    shirtSize: "2XL",
    name: "Ada Fan",
    email: "ada@example.com",
  });
  assert.equal(sized.ok, true);
  if (sized.ok) assert.equal(sized.value.shirtSize, "2XL");
});

test("ticket codes normalize from a door URL", () => {
  const code = "SA-ABCD-EFGH-JKLM-NPQR";
  assert.equal(parseTicketCode(`https://officialheromusic.com/checkin?code=${code}`), code);
  assert.equal(parseTicketCode("sa-abcd-efgh-jklm-npqr"), code);
  assert.equal(parseTicketCode("SA-IIII-IIII-IIII-IIII"), null);
  assert.equal(parseTicketCode("nope"), null);
});

test("community sponsorship amount and business tier price come from config", () => {
  const community = parseSponsorshipFields({
    tierId: COMMUNITY_SPONSOR.id,
    payment: "card",
    amount: "25",
    name: "Ada Fan",
    email: "ada@example.com",
    phone: "",
    businessName: "",
    logoDelivery: "",
    hasLogo: false,
  });
  assert.equal(community.ok, true);
  if (community.ok) {
    assert.equal(community.value.tierName, "Community Sponsor");
    assert.equal(community.value.amountCents, 2500);
  }
  assert.equal(parseSponsorshipFields({ ...{
    tierId: COMMUNITY_SPONSOR.id,
    payment: "invoice",
    amount: "25",
    name: "Ada Fan",
    email: "ada@example.com",
    phone: "",
    businessName: "",
    logoDelivery: "",
    hasLogo: false,
  } }).ok, false);
  assert.doesNotMatch(COMMUNITY_SPONSOR.summary, /LED|booth|complimentary|deliverable/i);
  const business = parseSponsorshipFields({
    tierId: "gold",
    payment: "invoice",
    amount: "1",
    name: "Lee Contact",
    email: "lee@example.com",
    phone: "(573) 555-0100",
    businessName: "WNB Lighting",
    logoDelivery: "email",
    hasLogo: false,
  });
  assert.equal(business.ok, true);
  if (business.ok) {
    assert.equal(business.value.tierName, "Gold");
    assert.equal(business.value.amountCents, 75000);
    assert.equal(business.value.slots, "2–3 slots");
    assert.match(business.value.perks, /6 complimentary tickets/);
  }
  assert.equal(
    parseSponsorshipFields({
      tierId: "sponsor-250",
      payment: "invoice",
      amount: "1",
      name: "Lee Contact",
      email: "lee@example.com",
      phone: "(573) 555-0100",
      businessName: "WNB Lighting",
      logoDelivery: "email",
      hasLogo: false,
    }).ok,
    false,
  );
  assert.equal(parseDollarsToCents("18.50"), 1850);
  assert.equal(parseDollarsToCents("18.5"), 1850);
  assert.equal(parseDollarsToCents("1.234"), null);
});

test("capacity, sales flag, tax, and live stripe key guards", () => {
  assert.equal(ticketCapacity({ TICKET_CAPACITY: "120" } as NodeJS.ProcessEnv), 120);
  assert.equal(ticketCapacity({ TICKET_CAPACITY: "" } as NodeJS.ProcessEnv), 350);
  assert.equal(ticketCapacity({} as NodeJS.ProcessEnv), 350);
  assert.equal(ticketCapacity({ TICKET_CAPACITY: "350" } as NodeJS.ProcessEnv), 350);
  assert.equal(ticketCapacity({ TICKET_CAPACITY: "500" } as NodeJS.ProcessEnv), 350);
  assert.equal(ticketCapacity({ TICKET_CAPACITY: "12.5" } as NodeJS.ProcessEnv), null);
  assert.equal(ticketsOnSale({} as NodeJS.ProcessEnv), false);
  assert.equal(ticketsOnSale({ TICKETS_ON_SALE: "", VERCEL_ENV: "production" } as NodeJS.ProcessEnv), false);
  assert.equal(ticketsOnSale({ TICKETS_ON_SALE: "1", VERCEL_ENV: "production" } as NodeJS.ProcessEnv), true);
  assert.equal(ticketsOnSale({ TICKETS_ON_SALE: "yes" } as NodeJS.ProcessEnv), true);
  assert.equal(ticketsOnSale({ TICKETS_ON_SALE: "off" } as NodeJS.ProcessEnv), false);
  assert.equal(ticketTaxMode({} as NodeJS.ProcessEnv), "added");
  assert.equal(ticketTaxMode({ TICKET_TAX_MODE: "included" } as NodeJS.ProcessEnv), "included");
  assert.equal(addedSalesTaxCents(1500), 144);
  assert.equal(addedSalesTaxCents(2500), 241);
  assert.equal(addedSalesTaxCents(5000), 481);
  assert.equal(addedSalesTaxCents(3000), 289);
  assert.equal(includedSalesTaxCents(1500), 132);
  const added = priceTicketOrder(1500, 2, "added");
  assert.equal(added.subtotalCents, 3000);
  assert.equal(added.taxCents, 289);
  assert.equal(added.totalCents, 3289);
  const included = priceTicketOrder(5000, 1, "included");
  assert.equal(included.totalCents, 5000);
  assert.equal(included.taxCents, 439);
  const mixed = priceSubtotal(14000, "added");
  assert.equal(mixed.subtotalCents, 14000);
  assert.equal(mixed.taxCents, 1348);
  assert.equal(mixed.totalCents, 15348);
  const cart = parseTicketCart({
    name: "Ada Fan",
    email: "ada@example.com",
    items: [
      { tierId: "ga", quantity: 1, shirtSizes: [] },
      { tierId: "ga-meet", quantity: 1, shirtSizes: [] },
      { tierId: "ga-shirt", quantity: 2, shirtSizes: ["M", "2XL"] },
    ],
  });
  assert.equal(cart.ok, true);
  if (cart.ok) {
    assert.deepEqual(
      cart.value.seats.map((seat) => ({ tier: seat.tier.id, size: seat.shirtSize })),
      [
        { tier: "ga", size: "" },
        { tier: "ga-meet", size: "" },
        { tier: "ga-shirt", size: "M" },
        { tier: "ga-shirt", size: "2XL" },
      ],
    );
  }
  assert.equal(
    parseTicketCart({
      name: "Ada Fan",
      email: "ada@example.com",
      items: [{ tierId: "ga-shirt", quantity: 2, shirtSizes: ["M"] }],
    }).ok,
    false,
  );
  assert.equal(isCheckoutSessionId("cs_test_b0odOsHv3Q7AH6yeSgmkbGkP5b0gRoTS"), true);
  assert.equal(isCheckoutSessionId("cs_live_abc123"), true);
  assert.equal(isCheckoutSessionId("pi_test_abc"), false);
  assert.equal(isCheckoutSessionId("cs_test_abc/../x"), false);
  assert.equal(showStripeSecret({ STRIPE_SECRET_KEY: "sk_test_123", VERCEL_ENV: "preview" } as NodeJS.ProcessEnv), "sk_test_123");
  assert.equal(showStripeSecret({ STRIPE_SECRET_KEY: "sk_live_123", VERCEL_ENV: "preview" } as NodeJS.ProcessEnv), null);
  assert.equal(showStripeSecret({ STRIPE_SECRET_KEY: "sk_live_123", VERCEL_ENV: "production" } as NodeJS.ProcessEnv), "sk_live_123");
  assert.equal(requestIsSameOrigin("https://officialheromusic.com/tickets", "https://evil.example"), false);
  assert.equal(requestIsSameOrigin("https://officialheromusic.com/tickets", "https://officialheromusic.com"), true);
});

test("emails and csv say sponsorship and name the perks", () => {
  const order: ShowOrder = {
    id: 1,
    kind: "ticket",
    sponsorType: "",
    status: "paid",
    stripeSessionId: "cs_test",
    stripePaymentIntentId: "pi_test",
    buyerName: "Ada Fan",
    buyerEmail: "ada@example.com",
    tierId: "early-meet",
    tierName: "Ticket + Early Access + Meet & Greet",
    perks: "early-access,meet-greet",
    quantity: 1,
    unitAmountCents: 2500,
    amountCents: 2500,
    taxCents: 0,
    shirtSize: "",
    phone: "",
    businessName: "",
    logoDelivery: "",
    logoFilename: "",
    availability: "",
    roleInterest: "",
    notes: "",
    siteOrigin: "https://preview.example",
    buyerEmailSentAt: null,
    ownerNotifiedAt: null,
    createdAt: new Date("2027-01-01T00:00:00Z"),
    expiresAt: null,
    paidAt: new Date("2027-01-01T00:00:00Z"),
    tickets: [
      {
        code: "SA-ABCD-EFGH-JKLM-NPQR",
        tierId: "early-meet",
        tierName: "Ticket + Early Access + Meet & Greet",
        perks: "early-access,meet-greet",
        shirtSize: "",
        redeemedAt: null,
      },
    ],
  };
  const email = ticketEmail(order, order.tickets);
  assert.match(email.text, /Early access/);
  assert.match(email.text, /Meet & greet \(After the show\)/);
  assert.match(email.text, /SA-ABCD-EFGH-JKLM-NPQR/);
  assert.match(email.text, /5–9 PM CT/);
  assert.match(email.text, /Eldon Community Center, 309 E 2nd St, Eldon, MO 65026/);
  assert.match(email.text, /#Hero/);
  assert.match(email.text, /OTG Zico/);
  assert.doesNotMatch(email.text, /Nicky|Gracious|Location TBA/i);
  assert.doesNotMatch(email.text, /Building Community Bridges|Solid Rock/);
  assert.doesNotMatch(email.text, /shirt/i);
  const shirtOrder: ShowOrder = {
    ...order,
    tierId: "ga-shirt",
    tierName: "GA + Meet & Greet + event t-shirt",
    perks: "early-admission,meet-greet,shirt",
    unitAmountCents: 5000,
    amountCents: 5481,
    taxCents: 481,
    shirtSize: "2XL",
    tickets: [
      {
        ...order.tickets[0],
        tierId: "ga-shirt",
        tierName: "GA + Meet & Greet + event t-shirt",
        perks: "early-admission,meet-greet,shirt",
        shirtSize: "2XL",
      },
    ],
  };
  const shirtMail = ticketEmail(shirtOrder, shirtOrder.tickets);
  assert.match(shirtMail.text, /Entry: 4:00 PM CT early admission/);
  assert.match(shirtMail.text, /Sponsored by 1MORE24, WNB Lighting and Sound, Modern Litho, and C&S Employment Solutions/);
  assert.doesNotMatch(shirtMail.text, /Hosted by/i);
  assert.match(shirtMail.text, /Shirt size: 2XL/);
  const generalMail = ticketEmail(
    { ...order, tierId: "ga", tierName: "General Admission", perks: "doors", shirtSize: "", taxCents: 0, amountCents: 1500, unitAmountCents: 1500, tickets: [] },
    [],
  );
  assert.match(generalMail.text, /Entry: 5:00 PM CT general admission/);
  assert.doesNotMatch(generalMail.text, /Entry: 4:00 PM CT early admission/);
  assert.match(shirtMail.text, /Eldon, MO sales tax \(9\.625%\)/);
  assert.match(shirtMail.text, /\$4\.81/);
  assert.match(shirtMail.text, /\$54\.81/);
  const mixedOrder: ShowOrder = {
    ...order,
    id: 42,
    tierId: "mixed",
    tierName: "General Admission · GA + Meet & Greet with #Hero · GA + Meet & Greet + event t-shirt",
    perks: "",
    quantity: 4,
    unitAmountCents: 0,
    amountCents: 15348,
    taxCents: 1348,
    shirtSize: "",
    tickets: [
      { code: "SA-AAAA-BBBB-CCCC-DDDD", tierId: "ga", tierName: "General Admission", perks: "doors", shirtSize: "", redeemedAt: null },
      { code: "SA-EEEE-FFFF-GGGG-HHHH", tierId: "ga-meet", tierName: "GA + Meet & Greet with #Hero", perks: "early-admission,meet-greet", shirtSize: "", redeemedAt: null },
      { code: "SA-JJJJ-KKKK-LLLL-MMMM", tierId: "ga-shirt", tierName: "GA + Meet & Greet + event t-shirt", perks: "early-admission,meet-greet,shirt", shirtSize: "M", redeemedAt: null },
      { code: "SA-NNNN-PPPP-QQQQ-RRRR", tierId: "ga-shirt", tierName: "GA + Meet & Greet + event t-shirt", perks: "early-admission,meet-greet,shirt", shirtSize: "2XL", redeemedAt: null },
    ],
  };
  const mixedMail = ticketEmail(mixedOrder, mixedOrder.tickets);
  assert.match(mixedMail.text, /Ticket 1 of 4/);
  assert.match(mixedMail.text, /Ticket 4 of 4/);
  assert.match(mixedMail.text, /Entry: 5:00 PM CT general admission/);
  assert.match(mixedMail.text, /Entry: 4:00 PM CT early admission/);
  assert.match(mixedMail.text, /Shirt size: M/);
  assert.match(mixedMail.text, /Shirt size: 2XL/);
  assert.match(mixedMail.text, /Subtotal: \$140\.00/);
  assert.match(mixedMail.text, /\$13\.48/);
  assert.match(mixedMail.text, /Total: \$153\.48/);
  assert.equal(mixedMail.html.match(/cid:ticket-qr-/g)?.length, 4);
  const mixedCsv = showOrdersToCsv([mixedOrder]);
  assert.equal(mixedCsv.split("\r\n").filter((line) => line.startsWith("42,")).length, 4);
  assert.match(mixedCsv, /42,Ada Fan/);
  assert.match(shirtMail.html, /Shirt size: 2XL/);
  assert.doesNotMatch(`${shirtMail.subject}\n${shirtMail.text}\n${shirtMail.html}`, /donat|deductible/i);
  const shirtCsv = showOrdersToCsv([shirtOrder]);
  assert.match(shirtCsv, /2XL/);
  assert.match(shirtCsv, /\$4\.81/);
  assert.match(shirtCsv, /Sales tax/);
  assert.doesNotMatch(`${email.subject}\n${email.text}\n${email.html}`, /donat|deductible/i);
  const sponsor = { ...order, kind: "sponsorship" as const, sponsorType: "community" as const, tierName: "Community Sponsor", perks: "", tickets: [] };
  const receipt = sponsorshipReceiptEmail(sponsor);
  assert.match(receipt.text, /sponsorship payment/i);
  assert.doesNotMatch(receipt.text, /donat|deductible/i);
  const notice = ownerSponsorshipEmail({ ...sponsor, status: "unpaid" });
  assert.match(notice.text, /unpaid/i);
  assert.doesNotMatch(notice.text, /donat|deductible/i);
  const gold = ownerSponsorshipEmail({
    ...sponsor,
    status: "paid",
    sponsorType: "business",
    tierId: "gold",
    tierName: "Gold",
    amountCents: 75000,
    businessName: "WNB Lighting",
    perks: "Logo on the flyer and in the LED rotation\n6 complimentary tickets",
  });
  assert.match(gold.text, /Gold/);
  assert.match(gold.text, /2–3 slots/);
  assert.match(gold.text, /complimentary/);
  assert.doesNotMatch(gold.text, /donat|deductible|complementary/i);
  const csv = showOrdersToCsv([
    {
      ...order,
      buyerName: "=Ada",
      tickets: [{ ...order.tickets[0], redeemedAt: new Date("2027-01-09T22:00:00Z") }],
    },
  ]);
  assert.match(csv, /Early access/);
  assert.match(csv, /Checked-in status/);
  assert.match(csv, /'=Ada/);
  assert.match(csv, /checked in /);
  assert.equal(csv.includes("donat"), false);
  assert.deepEqual(describePerks(["shirt", "meet-greet"], "L"), ["Meet & greet (After the show)", "Shirt: L"]);
  void formatDollars;
});

test("show copy does not use forbidden wording", () => {
  const files = [
    ...walk(path.join(root, "src/lib")).filter((file) => path.basename(file).startsWith("show-")),
    ...walk(path.join(root, "src/components/show")),
    ...walk(path.join(root, "src/app/set-apart")),
    ...walk(path.join(root, "src/app/tickets")),
    ...walk(path.join(root, "src/app/checkin")),
    ...walk(path.join(root, "src/app/api/show")),
    ...walk(path.join(root, "src/app/admin/show")),
    ...walk(path.join(root, "src/app/admin/(panel)/show")),
  ];
  const forbidden = /donat|tax[-\s]?deduct|deductible|501\s*\(c\)/i;
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    assert.equal(forbidden.test(text), false, file);
  }
});

test("stripe webhook hands show payments to fulfillment", () => {
  const route = fs.readFileSync(path.join(root, "src/app/api/stripe/webhook/route.ts"), "utf8");
  assert.match(route, /fulfillPaidCheckout/);
  assert.match(route, /releaseShowCheckout/);
  assert.match(route, /checkout\.session\.expired/);
  assert.match(route, /checkout\.session\.async_payment_succeeded/);
});

test("public routes include the show page and omit check-in", () => {
  const paths = publicSitemapPaths();
  assert.ok(paths.includes("/set-apart"));
  assert.equal(paths.includes("/tickets"), false);
  assert.equal(paths.includes("/checkin"), false);
  const robots = fs.readFileSync(path.join(root, "src/app/robots.ts"), "utf8");
  assert.match(robots, /\/checkin/);
  assert.doesNotMatch(robots, /set-apart/);
});

test("public show page lists tickets and keeps sponsorships and volunteers", () => {
  const page = fs.readFileSync(path.join(root, "src/app/set-apart/page.tsx"), "utf8");
  const tour = fs.readFileSync(path.join(root, "src/app/tour/page.tsx"), "utf8");
  const config = fs.readFileSync(path.join(root, "src/lib/show-config.ts"), "utf8");
  const tickets = fs.readFileSync(path.join(root, "src/components/show/TicketPurchase.tsx"), "utf8");
  const checkout = fs.readFileSync(path.join(root, "src/app/api/show/tickets/checkout/route.ts"), "utf8");
  const success = fs.readFileSync(path.join(root, "src/app/tickets/success/page.tsx"), "utf8");
  const nav = fs.readFileSync(path.join(root, "src/lib/constants.ts"), "utf8");
  const redirect = fs.readFileSync(path.join(root, "next.config.ts"), "utf8");
  const publicCopy = `${page}\n${tour}\n${tickets}\n${config}`;
  assert.deepEqual(
    BUSINESS_SPONSOR_TIERS.map((tier) => ({ name: tier.name, priceCents: tier.priceCents, slots: tier.slots })),
    [
      { name: "Presenting", priceCents: 150000, slots: "1 slot" },
      { name: "Gold", priceCents: 75000, slots: "2–3 slots" },
      { name: "Silver", priceCents: 35000, slots: "4–6 slots" },
    ],
  );
  const packageCopy = BUSINESS_SPONSOR_TIERS.flatMap((tier) => [...tier.perks]).join("\n");
  assert.match(packageCopy, /10 complimentary tickets/);
  assert.match(packageCopy, /SET APART presented by ___/);
  assert.doesNotMatch(packageCopy, /complementary/i);
  assert.equal(fs.existsSync(path.join(root, "src/lib/show-config.ts")), true);
  const configText = config;
  assert.doesNotMatch(configText, /sponsor-100|sponsor-250|sponsor-500|sponsor-1000|sponsor-1500|"Partner"|"Patron"|"Title"/);
  const forms = fs.readFileSync(path.join(root, "src/components/show/SponsorshipForms.tsx"), "utf8");
  assert.match(forms, /tier\.perks/);
  assert.match(forms, /tier\.slots/);
  assert.match(page, /SponsorshipForms/);
  assert.match(page, /VolunteerForm/);
  assert.match(page, /TicketPurchase/);
  assert.match(page, /Get Tickets/);
  assert.match(page, /id="tickets"/);
  assert.match(page, /SHOW\.venue/);
  assert.match(page, /SHOW\.address/);
  assert.match(page, /SHOW\.timeLabel/);
  assert.match(page, /SHOW\.headliner/);
  assert.match(page, /SHOW\.withLine/);
  assert.match(tour, /SHOW\.location/);
  assert.match(tour, /set-apart#tickets/);
  assert.match(tickets, /Tickets on sale soon/);
  assert.match(tickets, /Fewer /);
  assert.match(tickets, /Sales tax is added at checkout/);
  assert.match(tickets, /SHIRT_SIZES/);
  assert.match(checkout, /ticketEntryCopy/);
  assert.match(checkout, /ticketsOnSale\(\)/);
  assert.match(checkout, /ELDON_SALES_TAX_LABEL/);
  assert.match(checkout, /Tickets are not on sale yet/);
  assert.match(success, /confirmCheckoutSession/);
  assert.match(success, /Shirt size/);
  assert.match(config, /location: "Eldon Community Center, 309 E 2nd St, Eldon, MO 65026"/);
  assert.match(config, /dateLabel: "Saturday, January 9, 2027"/);
  assert.match(config, /timeLabel: "5–9 PM CT"/);
  assert.match(config, /headliner: "#Hero"/);
  assert.match(config, /withLine: "OTG Zico · Worship by Aubrey"/);
  assert.match(config, /1MORE24 & WNB Lighting and Sound/);
  assert.match(config, /saleLine: "Tickets go on sale Friday, December 11 at 12 PM CT."/);
  assert.match(page, /SHOW\.saleLine/);
  assert.match(tour, /SHOW\.saleLine/);
  assert.doesNotMatch(config, /Nicky|Gracious|Location TBA/i);
  assert.doesNotMatch(page, /sponsorCredit\(|SHOW_SPONSORS/);
  assert.match(page, /Sales tax is added at checkout/);
  assert.doesNotMatch(page, /room holds|tickets left/i);
  assert.match(tickets, /tier\.includes/);
  assert.match(tickets, /Checkout/);
  assert.match(tickets, /Shirt \{index \+ 1\} size/);
  assert.doesNotMatch(tickets, /tickets left|room holds/i);
  assert.match(page, /DOORS_LINE/);
  assert.match(config, /Sponsored by \$\{names\[0\]\}/);
  assert.match(config, /"1MORE24"/);
  assert.match(config, /Early entry 4 PM/);
  assert.match(config, /Doors 5 PM/);
  assert.match(config, /Doors: 4 PM early admission \(\$25 & \$50 tickets\)/);
  assert.doesNotMatch(publicCopy, /Hosted by/i);
  assert.doesNotMatch(publicCopy, /Nicky|Gracious|#HERO|Location TBA/);
  for (const file of walk(path.join(root, "src"))) {
    assert.equal(/nicky/i.test(fs.readFileSync(file, "utf8")), false, file);
  }
  assert.match(page, /SHOW\.poster/);
  assert.match(page, /SHOW\.story/);
  assert.match(config, /set-apart-poster-v5\.jpg/);
  assert.match(config, /set-apart-story-v5\.jpg/);
  assert.equal(fs.existsSync(path.join(root, "public/show/set-apart-poster-v5.jpg")), true);
  assert.equal(fs.existsSync(path.join(root, "public/show/set-apart-story-v5.jpg")), true);
  assert.equal(fs.existsSync(path.join(root, "public/show/set-apart-poster.jpg")), false);
  assert.equal(fs.existsSync(path.join(root, "public/show/set-apart-story.jpg")), false);
  assert.equal(fs.existsSync(path.join(root, "public/show/set-apart-poster.png")), false);
  assert.equal(fs.existsSync(path.join(root, "public/show/set-apart-story.png")), false);
  assert.equal(fs.existsSync(path.join(root, "public/show/set-apart-flyer.png")), false);
  assert.doesNotMatch(publicCopy, /Building Community Bridges|Solid Rock/);
  assert.match(publicCopy, /General Admission/);
  assert.doesNotMatch(page, /\bhis\b/i);
  assert.doesNotMatch(config, /Building Community Bridges|Solid Rock/);
  const home = fs.readFileSync(path.join(root, "src/app/page.tsx"), "utf8");
  const banner = fs.readFileSync(path.join(root, "src/components/show/SetApartBanner.tsx"), "utf8");
  assert.match(home, /SetApartBanner/);
  assert.match(banner, /href="\/set-apart"/);
  assert.match(banner, /SHOW\.dateLabel/);
  assert.match(banner, /SHOW\.timeLabel/);
  assert.match(banner, /SHOW\.location/);
  assert.match(banner, /SHOW\.headliner/);
  assert.match(banner, /SHOW\.withLine/);
  assert.match(banner, /SHOW\.poster/);
  assert.match(banner, /SHOW\.saleLine/);
  assert.doesNotMatch(`${home}\n${banner}`, /TicketPurchase|General Admission|\$15|on sale soon|Get Tickets|donat|Building Community Bridges|Solid Rock/i);
  assert.match(nav, /href: "\/set-apart"/);
  assert.doesNotMatch(nav, /href: "\/tickets"/);
  assert.match(redirect, /source: "\/tickets", destination: "\/set-apart"/);
});

test("volunteer sign-up accepts shifts and drops a filled honeypot", () => {
  const saved = parseVolunteerFields({
    name: "Ada Fan",
    email: "ada@example.com",
    phone: "573-555-0199",
    shifts: ["setup", "teardown"],
    roles: ["door"],
    roleOther: "prayer team",
    notes: "I can lift speakers.",
    companyWebsite: "",
  });
  assert.equal(saved.ok, true);
  if (saved.ok) {
    assert.equal(saved.value.spam, false);
    assert.equal(saved.value.availability, "Setup; Teardown");
    assert.equal(saved.value.roleInterest, "Check-in / door; Other: prayer team");
    assert.equal(saved.value.shirtSize, "");
  }
  const spam = parseVolunteerFields({
    name: "Bot",
    email: "bot@example.com",
    phone: "573-555-0199",
    shifts: ["setup"],
    roles: ["merch"],
    roleOther: "",
    notes: "",
    companyWebsite: "https://spam.example",
  });
  assert.equal(spam.ok, true);
  if (spam.ok) assert.equal(spam.value.spam, true);
  assert.equal(
    parseVolunteerFields({
      name: "Ada Fan",
      email: "ada@example.com",
      phone: "573-555-0199",
      shifts: [],
      roles: [],
      roleOther: "",
      notes: "",
      companyWebsite: "",
    }).ok,
    false,
  );
  const outreach = parseVolunteerFields({
    name: "Bea Outreach",
    email: "bea@example.com",
    phone: "573-555-0188",
    shifts: ["before"],
    roles: ["outreach"],
    roleOther: "",
    notes: "I can hand out flyers this week.",
    companyWebsite: "",
  });
  assert.equal(outreach.ok, true);
  if (outreach.ok) {
    assert.equal(outreach.value.availability, "Before the show (community outreach)");
    assert.equal(outreach.value.roleInterest, "Community outreach");
    assert.doesNotMatch(outreach.value.availability, /Setup|During the show|Teardown/);
    const order = {
      kind: "volunteer",
      buyerName: outreach.value.name,
      buyerEmail: outreach.value.email,
      phone: outreach.value.phone,
      availability: outreach.value.availability,
      roleInterest: outreach.value.roleInterest,
      shirtSize: "",
      notes: outreach.value.notes,
      perks: "",
      tickets: [],
      tierName: "",
      quantity: 1,
      stripePaymentIntentId: "",
      amountCents: 0,
      status: "received",
      businessName: "",
      logoDelivery: "",
      createdAt: new Date("2027-01-01T00:00:00Z"),
    } as ShowOrder;
    const confirmation = volunteerConfirmationEmail(order);
    const owner = ownerVolunteerEmail(order);
    const csv = showOrdersToCsv([order]);
    for (const body of [confirmation.text, owner.text, csv]) {
      assert.match(body, /Before the show \(community outreach\)/);
      assert.match(body, /Community outreach/);
      assert.doesNotMatch(body, /donat/i);
    }
  }
  const form = fs.readFileSync(path.join(root, "src/components/show/VolunteerForm.tsx"), "utf8");
  assert.match(form, /experiencing homelessness and others who need it/);
  assert.match(form, /VOLUNTEER_ROLES/);
  assert.match(form, /VOLUNTEER_SHIFTS/);
  assert.doesNotMatch(form, /shirtSize|Shirt size/i);
  assert.doesNotMatch(form, /donat|\$15|General Admission/i);
});

test("logo bytes reject a text file", () => {
  assert.equal(detectLogo(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0])), "image/png");
  assert.equal(detectLogo(new TextEncoder().encode("not an image!!!!")), null);
});
