"use client";

import { useState } from "react";
import { SHIRT_SIZES, TICKET_MAX_QUANTITY, TICKET_TIERS, formatDollars, ticketEntryCopy } from "@/lib/show-config";
import { describePerks } from "@/lib/show-codes";
import { ELDON_SALES_TAX_LABEL, priceTicketOrder, type TicketTaxMode } from "@/lib/show-tax";
import type { TicketAvailability } from "@/lib/show-types";

function availabilityMessage(state: TicketAvailability["state"]): string | null {
  if (state === "soon") return "Tickets on sale soon";
  if (state === "sold-out") return "Sold out.";
  if (state === "reserved-out") {
    return "No tickets left to reserve right now. Unfinished checkouts can release tickets.";
  }
  if (state === "closed") return "Ticket capacity is not set yet, so checkout is closed.";
  if (state === "unavailable") return "Ticket checkout is not available right now.";
  return null;
}

const fieldClass =
  "w-full border border-[#f6efe4]/40 bg-[#14060a] px-3 py-3 text-base text-[#f6efe4] focus:border-[#f6efe4] focus:outline-none";

export default function TicketPurchase({
  availability,
  taxMode,
}: {
  availability: TicketAvailability;
  taxMode: TicketTaxMode;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [sizes, setSizes] = useState<Record<string, string>>({});
  const [pendingId, setPendingId] = useState("");
  const [error, setError] = useState("");
  const open = availability.state === "open";
  const message = availabilityMessage(availability.state);
  const maxQuantity = open ? Math.max(1, Math.min(TICKET_MAX_QUANTITY, availability.remaining ?? 1)) : 1;

  async function checkout(tierId: string) {
    setError("");
    const tier = TICKET_TIERS.find((item) => item.id === tierId);
    if (tier?.collectShirtSize && !sizes[tierId]) {
      setError("Choose a shirt size.");
      return;
    }
    setPendingId(tierId);
    try {
      const response = await fetch("/api/show/tickets/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tierId,
          quantity: quantities[tierId] ?? 1,
          shirtSize: sizes[tierId] ?? "",
          name,
          email,
        }),
      });
      const data: unknown = await response.json();
      const url = data && typeof data === "object" && "url" in data && typeof data.url === "string" ? data.url : "";
      const messageText =
        data && typeof data === "object" && "error" in data && typeof data.error === "string"
          ? data.error
          : "Could not start checkout.";
      if (!response.ok || !url.startsWith("https://")) {
        setError(messageText);
        return;
      }
      window.location.assign(url);
    } catch {
      setError("Could not start checkout.");
    } finally {
      setPendingId("");
    }
  }

  return (
    <div className="space-y-6" data-sales-state={availability.state}>
      {message && (
        <p className="border border-[#e10600] bg-[#e10600] px-4 py-3 text-sm font-black uppercase tracking-wider text-white" role="status">
          {message}
        </p>
      )}
      {open && availability.remaining != null && (
        <p className="text-sm text-[#f6efe4]/80">
          {availability.remaining} {availability.remaining === 1 ? "ticket" : "tickets"} left.
        </p>
      )}
      {open && (
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="mb-2 block text-xs font-bold uppercase tracking-[0.2em] text-[#f6efe4]/70">Name</span>
            <input className={fieldClass} value={name} autoComplete="name" onChange={(event) => setName(event.target.value)} />
          </label>
          <label className="block text-sm">
            <span className="mb-2 block text-xs font-bold uppercase tracking-[0.2em] text-[#f6efe4]/70">Email</span>
            <input
              className={fieldClass}
              type="email"
              value={email}
              autoComplete="email"
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
        </div>
      )}
      {error && (
        <p className="text-sm text-[#ff4b4b]" role="alert">
          {error}
        </p>
      )}
      <div className="grid gap-4">
        {TICKET_TIERS.map((tier) => {
          const quantity = quantities[tier.id] ?? 1;
          const displayQuantity = open ? quantity : 1;
          const priced = priceTicketOrder(tier.priceCents, displayQuantity, taxMode);
          const entry = ticketEntryCopy(tier.perks);
          const perks = describePerks(tier.perks).filter(
            (perk) => !perk.startsWith("Early admission") && !perk.startsWith("Doors"),
          );
          return (
            <article key={tier.id} data-tier={tier.id} className="border border-[#f6efe4]/25 bg-black/25 p-5">
              <p className="text-3xl font-black text-white">{formatDollars(tier.priceCents)}</p>
              <h3 className="mt-1 text-lg font-bold uppercase tracking-wide text-[#f6efe4]">{tier.name}</h3>
              <p className="mt-3 text-sm font-bold uppercase tracking-wide text-[#ff4b4b]">{entry.card}</p>
              <p className="mt-3 text-sm leading-6 text-[#f6efe4]/80">{tier.summary}</p>
              {perks.length > 0 && (
                <ul className="mt-3 space-y-1 text-sm text-white">
                  {perks.map((perk) => (
                    <li key={perk}>{perk}</li>
                  ))}
                </ul>
              )}
              {tier.collectShirtSize && !open && (
                <p className="mt-3 text-sm text-[#f6efe4]/80">Shirt sizes: {SHIRT_SIZES.join(", ")}.</p>
              )}
              <p className="mt-4 text-sm text-[#f6efe4]/85">
                {taxMode === "included" ? (
                  <>
                    Includes {formatDollars(priced.taxCents)} {ELDON_SALES_TAX_LABEL}.
                  </>
                ) : (
                  <>
                    {formatDollars(priced.subtotalCents)} + {formatDollars(priced.taxCents)} {ELDON_SALES_TAX_LABEL}. Total{" "}
                    {formatDollars(priced.totalCents)}
                    {displayQuantity > 1 ? ` for ${displayQuantity}` : ""}.
                  </>
                )}
              </p>
              {open && (
                <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
                  <label className="block text-sm sm:w-28">
                    <span className="mb-2 block text-xs font-bold uppercase tracking-[0.2em] text-[#f6efe4]/70">Quantity</span>
                    <select
                      className={fieldClass}
                      value={quantity}
                      aria-label={`${tier.name} quantity`}
                      onChange={(event) =>
                        setQuantities((current) => ({ ...current, [tier.id]: Number(event.target.value) }))
                      }
                    >
                      {Array.from({ length: maxQuantity }, (_, index) => index + 1).map((value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    </select>
                  </label>
                  {tier.collectShirtSize && (
                    <label className="block text-sm sm:min-w-36">
                      <span className="mb-2 block text-xs font-bold uppercase tracking-[0.2em] text-[#f6efe4]/70">
                        Shirt size
                      </span>
                      <select
                        className={fieldClass}
                        value={sizes[tier.id] ?? ""}
                        aria-label={`${tier.name} shirt size`}
                        onChange={(event) => setSizes((current) => ({ ...current, [tier.id]: event.target.value }))}
                      >
                        <option value="">Choose</option>
                        {SHIRT_SIZES.map((size) => (
                          <option key={size} value={size}>
                            {size}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <button
                    type="button"
                    className="inline-flex w-full items-center justify-center bg-[#e10600] px-6 py-3 text-sm font-black uppercase tracking-wider text-white transition hover:bg-[#ff2a24] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#f6efe4] focus-visible:ring-offset-2 focus-visible:ring-offset-[#14060a] disabled:opacity-60 sm:w-auto"
                    disabled={pendingId !== ""}
                    onClick={() => void checkout(tier.id)}
                  >
                    {pendingId === tier.id ? "Starting checkout…" : "Get tickets"}
                  </button>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}
