import type { Metadata } from "next";
import Link from "next/link";
import TicketPurchaseEvent from "@/components/show/TicketPurchaseEvent";
import { SHOW, formatDollars } from "@/lib/show-config";
import { confirmCheckoutSession } from "@/lib/show-fulfill";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: `${SHOW.name} checkout`,
  robots: { index: false, follow: false },
};

export default async function TicketSuccessPage({
  searchParams,
}: {
  searchParams: Promise<{ kind?: string; method?: string; session_id?: string }>;
}) {
  const params = await searchParams;
  const confirmed = params.session_id ? await confirmCheckoutSession(params.session_id) : null;
  const message =
    confirmed?.status === "confirmed" && confirmed.kind === "ticket"
      ? "Your tickets are confirmed. Each ticket has its own QR code in the confirmation email."
      : confirmed?.status === "confirmed"
        ? "Your sponsorship payment is confirmed. A receipt is on its way by email."
        : params.method === "invoice"
          ? "Your sponsorship request is recorded. It stays unpaid until an invoice is sent or a check arrives."
          : params.kind === "sponsorship"
            ? "If the card payment went through, a sponsorship receipt will arrive by email. This page does not confirm payment until Stripe reports it as paid."
            : params.kind === "ticket"
              ? "If the card payment went through, your tickets will arrive by email after payment is confirmed. Each ticket has its own QR code."
              : "This page does not confirm a payment.";

  return (
    <div className="bg-[#14060a] text-[#f6efe4]">
      <div className="mx-auto max-w-2xl px-4 py-16">
        <p className="text-xs font-bold uppercase tracking-[0.3em] text-[#ff4b4b]">{SHOW.name}</p>
        <h1 className="mt-3 font-display text-5xl tracking-wide text-[#f6efe4]">
          {confirmed?.status === "confirmed" ? "You're in" : "Payment page closed"}
        </h1>
        <p className="mt-4 text-[#f6efe4]/85">{message}</p>
        {confirmed?.status === "confirmed" && confirmed.kind === "ticket" && (
          <>
          <TicketPurchaseEvent
            sessionId={params.session_id ?? ""}
            amountCents={confirmed.amountCents}
            currency={confirmed.currency}
            quantity={confirmed.quantity}
          />
          <div className="mt-6 space-y-4 border border-[#f6efe4]/25 p-4 text-sm">
            <dl className="space-y-2">
              <div className="flex justify-between gap-4">
                <dt>Order</dt>
                <dd>#{confirmed.orderId}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt>Tickets</dt>
                <dd>{confirmed.quantity}</dd>
              </div>
              {confirmed.seats.length === 0 && confirmed.shirtSize ? (
                <div className="flex justify-between gap-4">
                  <dt>Shirt size</dt>
                  <dd>{confirmed.shirtSize}</dd>
                </div>
              ) : null}
              <div className="flex justify-between gap-4">
                <dt>Sales tax</dt>
                <dd>{formatDollars(confirmed.taxCents)}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt>Total</dt>
                <dd>{formatDollars(confirmed.amountCents)}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt>Email</dt>
                <dd className="text-right">{confirmed.email}</dd>
              </div>
            </dl>
            {confirmed.seats.length > 0 && (
              <ul className="space-y-3 border-t border-[#f6efe4]/20 pt-3">
                {confirmed.seats.map((seat, index) => (
                  <li key={`${seat.tierName}-${seat.shirtSize}-${index}`}>
                    <p className="font-bold text-white">
                      Ticket {index + 1}: {seat.tierName}
                    </p>
                    <p>{seat.entry}</p>
                    {seat.shirtSize ? <p>Shirt size: {seat.shirtSize}</p> : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
          </>
        )}
        <Link
          href="/set-apart"
          className="mt-8 inline-flex items-center justify-center border-2 border-[#f6efe4] px-6 py-3 text-sm font-bold uppercase tracking-wider text-[#f6efe4]"
        >
          Back to SET APART
        </Link>
      </div>
    </div>
  );
}
