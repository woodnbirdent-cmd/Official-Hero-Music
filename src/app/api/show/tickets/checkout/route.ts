import { NextResponse } from "next/server";
import Stripe from "stripe";
import { describePerks } from "@/lib/show-codes";
import { SHOW, TICKET_TIERS, formatDollars, perkStorage, ticketEntryCopy, ticketsOnSale } from "@/lib/show-config";
import { requestIsSameOrigin, siteOriginFromRequest } from "@/lib/show-http";
import { parseTicketCart } from "@/lib/show-input";
import { TICKET_CHECKOUT_LIMIT_MESSAGE, TICKET_CHECKOUT_RULES, enforceShowRateLimit } from "@/lib/show-rate-limit";
import { showStripeSecret } from "@/lib/show-stripe";
import { ELDON_SALES_TAX_LABEL, priceSubtotal, ticketTaxMode } from "@/lib/show-tax";
import {
  ShowError,
  attachStripeSession,
  cancelPendingOrder,
  reserveTicketOrder,
  showErrorStatus,
} from "@/lib/show-store";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!requestIsSameOrigin(request.url, request.headers.get("origin"))) {
    return NextResponse.json({ error: "Could not start checkout." }, { status: 403 });
  }
  if (!ticketsOnSale()) {
    return NextResponse.json({ error: "Tickets are not on sale yet." }, { status: 403 });
  }
  const limited = await enforceShowRateLimit({
    headerList: request.headers,
    rules: TICKET_CHECKOUT_RULES,
    message: TICKET_CHECKOUT_LIMIT_MESSAGE,
  });
  if (limited) return limited;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const parsed = parseTicketCart({
    name: record.name,
    email: record.email,
    items: record.items,
  });
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

  const secret = showStripeSecret();
  if (!secret) {
    if (process.env.STRIPE_SECRET_KEY?.startsWith("sk_live_") && process.env.VERCEL_ENV !== "production") {
      console.error("Show checkout refused a live Stripe key outside production.");
    }
    return NextResponse.json({ error: "Checkout is not configured." }, { status: 503 });
  }

  const { seats, name, email } = parsed.value;
  const subtotal = seats.reduce((sum, seat) => sum + seat.tier.priceCents, 0);
  const priced = priceSubtotal(subtotal, ticketTaxMode());
  const grouped = TICKET_TIERS.map((tier) => ({
    tier,
    seats: seats.filter((seat) => seat.tier.id === tier.id),
  })).filter((group) => group.seats.length > 0);
  const tierName = grouped.map((group) => group.tier.name).join(" · ");
  const origin = siteOriginFromRequest(request.url);
  const stripe = new Stripe(secret);
  let orderId: number | null = null;
  let sessionId: string | null = null;
  try {
    const reserved = await reserveTicketOrder({
      tierId: grouped.length === 1 ? grouped[0].tier.id : "mixed",
      tierName,
      perks: grouped.length === 1 ? grouped[0].tier.perks : [],
      quantity: seats.length,
      unitAmountCents: grouped.length === 1 ? grouped[0].tier.priceCents : 0,
      taxCents: priced.taxCents,
      chargeCents: priced.totalCents,
      shirtSize: grouped.length === 1 ? grouped[0].seats[0]?.shirtSize || "" : "",
      buyerName: name,
      buyerEmail: email,
      siteOrigin: origin,
      seats: seats.map((seat) => ({
        tierId: seat.tier.id,
        tierName: seat.tier.name,
        perks: perkStorage(seat.tier.perks),
        shirtSize: seat.shirtSize,
      })),
    });
    orderId = reserved.id;
    const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = grouped.map((group) => {
      const sizes = group.seats.map((seat) => seat.shirtSize).filter(Boolean);
      const description = [
        ticketEntryCopy(group.tier.perks).stripe,
        describePerks(group.tier.perks)
          .filter((line) => !(sizes.length > 0 && line === "Shirt"))
          .join(", "),
        sizes.length ? `Shirt sizes: ${sizes.join(", ")}` : "",
        priced.mode === "included" && priced.taxCents > 0
          ? `Includes ${formatDollars(priced.taxCents)} ${ELDON_SALES_TAX_LABEL}.`
          : "",
      ]
        .filter(Boolean)
        .join(" ")
        .slice(0, 400);
      return {
        quantity: group.seats.length,
        price_data: {
          currency: "usd",
          unit_amount: group.tier.priceCents,
          product_data: {
            name: `${SHOW.name} — ${group.tier.name}`,
            description,
          },
        },
      };
    });
    if (priced.mode === "added" && priced.taxCents > 0) {
      lineItems.push({
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: priced.taxCents,
          product_data: {
            name: ELDON_SALES_TAX_LABEL,
            description: "Combined sales tax for the show in Eldon, MO.",
          },
        },
      });
    }
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      customer_email: email,
      expires_at: Math.floor(reserved.expiresAt.getTime() / 1000),
      line_items: lineItems,
      metadata: {
        kind: "ticket",
        orderId: String(orderId),
        tier: grouped.length === 1 ? grouped[0].tier.id : "mixed",
        quantity: String(seats.length),
        buyerName: name,
        taxMode: priced.mode,
        taxCents: String(priced.taxCents),
      },
      success_url: `${origin}/tickets/success?kind=ticket&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/set-apart?canceled=1`,
    });
    sessionId = session.id;
    await attachStripeSession(orderId, session.id);
    if (!session.url) throw new Error("Missing checkout URL.");
    return NextResponse.json({ url: session.url });
  } catch (error) {
    if (sessionId) await stripe.checkout.sessions.expire(sessionId).catch(() => undefined);
    if (orderId) await cancelPendingOrder(orderId).catch(() => undefined);
    if (error instanceof ShowError) {
      return NextResponse.json({ error: error.message }, { status: showErrorStatus(error) });
    }
    console.error("Ticket checkout failed");
    return NextResponse.json({ error: "Could not start checkout." }, { status: 500 });
  }
}
