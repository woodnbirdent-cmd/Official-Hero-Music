import "server-only";
import Stripe from "stripe";
import { sendOrderBuyerEmail, sendOrderOwnerEmail } from "@/lib/show-email";
import { parsePerkIds } from "@/lib/show-codes";
import { ticketEntryCopy } from "@/lib/show-config";
import { isCheckoutSessionId, showStripeSecret } from "@/lib/show-stripe";
import {
  ShowError,
  getShowOrder,
  markPaidFromCheckout,
  releaseShowHold,
  stampBuyerEmail,
  stampOwnerEmail,
} from "@/lib/show-store";
import type { ShowOrder } from "@/lib/show-types";

export function orderIdFromMetadata(metadata: Stripe.Metadata | null | undefined): number | null {
  const raw = metadata?.orderId;
  if (!raw || !/^\d+$/.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) ? id : null;
}

function paymentIntentId(session: Stripe.Checkout.Session): string {
  const value = session.payment_intent;
  if (!value) return "";
  return typeof value === "string" ? value : value.id;
}

export async function releaseShowCheckout(session: Stripe.Checkout.Session): Promise<void> {
  await releaseShowHold(session.id, orderIdFromMetadata(session.metadata));
}

async function deliverPaidEmails(order: ShowOrder): Promise<void> {
  if (!order.buyerEmailSentAt) {
    await sendOrderBuyerEmail(order);
    await stampBuyerEmail(order.id);
  }
  if (order.kind === "sponsorship" && !order.ownerNotifiedAt) {
    await sendOrderOwnerEmail(order);
    await stampOwnerEmail(order.id);
  }
}

export async function fulfillPaidCheckout(session: Stripe.Checkout.Session): Promise<void> {
  const kind = session.metadata?.kind;
  if (kind !== "ticket" && kind !== "sponsorship") return;
  if (session.mode && session.mode !== "payment") return;
  if (session.payment_status !== "paid") return;
  if (session.amount_total == null) throw new ShowError("amount", "Missing payment amount.");
  const order = await markPaidFromCheckout({
    sessionId: session.id,
    orderId: orderIdFromMetadata(session.metadata),
    kind,
    paymentIntentId: paymentIntentId(session),
    amountCents: session.amount_total,
    email: session.customer_details?.email || session.customer_email || "",
    name: session.customer_details?.name || session.metadata?.buyerName || "",
  });
  await deliverPaidEmails(order);
}

/** Saved sign-ups and invoice requests. Email failure stays visible on the admin row. */
export async function deliverSponsorshipNotice(orderId: number): Promise<void> {
  const order = await getShowOrder(orderId);
  if (!order) return;
  try {
    if (!order.buyerEmailSentAt) {
      await sendOrderBuyerEmail(order);
      await stampBuyerEmail(order.id);
    }
    if (!order.ownerNotifiedAt) {
      await sendOrderOwnerEmail(order);
      await stampOwnerEmail(order.id);
    }
  } catch (error) {
    console.error("Show notification email failed");
    void error;
  }
}

export async function deliverVolunteerNotice(orderId: number): Promise<void> {
  await deliverSponsorshipNotice(orderId);
}

export type CheckoutConfirmation =
  | {
      status: "confirmed";
      kind: "ticket" | "sponsorship";
      orderId: number;
      email: string;
      tierName: string;
      entry: string;
      shirtSize: string;
      seats: { tierName: string; entry: string; shirtSize: string }[];
      quantity: number;
      taxCents: number;
      amountCents: number;
      currency: string;
    }
  | { status: "pending" | "missing" };

function checkoutCurrency(currency: string | null | undefined): string {
  const code = (currency || "usd").trim().toUpperCase();
  return /^[A-Z]{3}$/.test(code) ? code : "USD";
}

/** Confirms a paid Checkout from the success page. The webhook uses the same fulfillment. */
export async function confirmCheckoutSession(sessionId: string): Promise<CheckoutConfirmation> {
  if (!isCheckoutSessionId(sessionId)) return { status: "missing" };
  const secret = showStripeSecret();
  if (!secret) return { status: "pending" };
  try {
    const stripe = new Stripe(secret);
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    if (session.payment_status !== "paid") return { status: "pending" };
    await fulfillPaidCheckout(session);
    const orderId = orderIdFromMetadata(session.metadata);
    if (!orderId) return { status: "pending" };
    const order = await getShowOrder(orderId);
    if (!order || order.status !== "paid") return { status: "pending" };
    if (order.kind !== "ticket" && order.kind !== "sponsorship") return { status: "pending" };
    return {
      status: "confirmed",
      kind: order.kind,
      orderId: order.id,
      email: order.buyerEmail,
      tierName: order.tierName,
      entry:
        order.kind !== "ticket"
          ? ""
          : order.tickets.length > 0
            ? [...new Set(order.tickets.map((ticket) => ticketEntryCopy(parsePerkIds(ticket.perks || order.perks)).email))].join("; ")
            : ticketEntryCopy(parsePerkIds(order.perks)).email,
      shirtSize:
        order.tickets.map((ticket) => ticket.shirtSize).filter(Boolean).join(", ") || order.shirtSize,
      seats:
        order.kind !== "ticket"
          ? []
          : order.tickets.map((ticket) => ({
              tierName: ticket.tierName || order.tierName,
              entry: ticketEntryCopy(parsePerkIds(ticket.perks || order.perks)).email,
              shirtSize: ticket.shirtSize,
            })),
      quantity: order.quantity,
      taxCents: order.taxCents,
      amountCents: order.amountCents,
      currency: checkoutCurrency(session.currency),
    };
  } catch (error) {
    console.error("Checkout confirmation failed");
    void error;
    return { status: "pending" };
  }
}
