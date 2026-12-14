"use client";

import { useState } from "react";
import { initiateCheckoutParams, trackMetaEvent } from "@/lib/meta-pixel";
import { SHIRT_SIZES, TICKET_MAX_QUANTITY, TICKET_TIERS, formatDollars } from "@/lib/show-config";
import type { TicketAvailability } from "@/lib/show-types";

function availabilityMessage(state: TicketAvailability["state"]): string | null {
  if (state === "soon") return "Tickets on sale soon";
  if (state === "sold-out") return "Sold out.";
  if (state === "reserved-out") {
    return "Nothing can be reserved right now. Unfinished checkouts can release seats.";
  }
  if (state === "closed") return "Checkout is closed.";
  if (state === "unavailable") return "Ticket checkout is not available right now.";
  return null;
}

const fieldClass =
  "w-full border border-[#f6efe4]/40 bg-[#14060a] px-3 py-3 text-base text-[#f6efe4] focus:border-[#f6efe4] focus:outline-none";

export default function TicketPurchase({
  availability,
  taxNote = "Sales tax is added at checkout.",
}: {
  availability: TicketAvailability;
  taxNote?: string;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [shirtSizes, setShirtSizes] = useState<Record<string, string[]>>({});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const open = availability.state === "open";
  const message = availabilityMessage(availability.state);
  const seatCap = open ? Math.max(0, Math.min(TICKET_MAX_QUANTITY, availability.remaining ?? TICKET_MAX_QUANTITY)) : 0;
  const totalQty = TICKET_TIERS.reduce((sum, tier) => sum + (quantities[tier.id] ?? 0), 0);
  const subtotal = TICKET_TIERS.reduce((sum, tier) => sum + (quantities[tier.id] ?? 0) * tier.priceCents, 0);

  function setQuantity(tierId: string, next: number) {
    const capped = Math.max(0, Math.min(TICKET_MAX_QUANTITY, next));
    setQuantities((current) => ({ ...current, [tierId]: capped }));
    setShirtSizes((current) => {
      const sizes = current[tierId] ?? [];
      return { ...current, [tierId]: Array.from({ length: capped }, (_, index) => sizes[index] ?? "") };
    });
  }

  async function checkout() {
    setError("");
    const missing = TICKET_TIERS.find(
      (tier) => tier.collectShirtSize && (shirtSizes[tier.id] ?? []).slice(0, quantities[tier.id] ?? 0).some((size) => !size),
    );
    if (missing) {
      setError("Choose a shirt size for each shirt.");
      return;
    }
    setPending(true);
    try {
      const response = await fetch("/api/show/tickets/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          email,
          items: TICKET_TIERS.map((tier) => ({
            tierId: tier.id,
            quantity: quantities[tier.id] ?? 0,
            shirtSizes: (shirtSizes[tier.id] ?? []).slice(0, quantities[tier.id] ?? 0),
          })),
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
        setPending(false);
        return;
      }
      trackMetaEvent("InitiateCheckout", initiateCheckoutParams(subtotal, totalQty));
      window.setTimeout(() => window.location.assign(url), 300);
    } catch {
      setError("Could not start checkout.");
      setPending(false);
    }
  }

  return (
    <form
      className="space-y-6"
      data-sales-state={availability.state}
      onSubmit={(event) => {
        event.preventDefault();
        if (open) void checkout();
      }}
    >
      {message && (
        <p className="border border-[#e10600] bg-[#e10600] px-4 py-3 text-sm font-black uppercase tracking-wider text-white" role="status">
          {message}
        </p>
      )}
      {open && (
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="mb-2 block text-xs font-bold uppercase tracking-[0.2em] text-[#f6efe4]/70">Name</span>
            <input className={fieldClass} value={name} required autoComplete="name" onChange={(event) => setName(event.target.value)} />
          </label>
          <label className="block text-sm">
            <span className="mb-2 block text-xs font-bold uppercase tracking-[0.2em] text-[#f6efe4]/70">Email</span>
            <input
              className={fieldClass}
              type="email"
              value={email}
              required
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
          const quantity = quantities[tier.id] ?? 0;
          const sizes = shirtSizes[tier.id] ?? [];
          const plusDisabled = !open || totalQty >= seatCap || quantity >= TICKET_MAX_QUANTITY;
          return (
            <article key={tier.id} data-tier={tier.id} className="border border-[#f6efe4]/25 bg-black/25 p-5">
              <p className="text-3xl font-black text-white">{formatDollars(tier.priceCents)}</p>
              <h3 className="mt-1 text-lg font-bold uppercase tracking-wide text-[#f6efe4]">{tier.name}</h3>
              <p className="mt-3 text-sm leading-6 text-[#f6efe4]">{tier.includes}</p>
              {open && (
                <div className="mt-4 flex items-center justify-between gap-3">
                  <span className="text-xs font-bold uppercase tracking-[0.2em] text-[#f6efe4]/70">Quantity</span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      className="h-11 w-11 border border-[#f6efe4] text-2xl leading-none text-[#f6efe4] disabled:opacity-40"
                      aria-label={`Fewer ${tier.name}`}
                      disabled={quantity <= 0}
                      onClick={() => setQuantity(tier.id, quantity - 1)}
                    >
                      −
                    </button>
                    <span className="min-w-8 text-center text-2xl font-black" aria-live="polite">
                      {quantity}
                    </span>
                    <button
                      type="button"
                      className="h-11 w-11 border border-[#f6efe4] text-2xl leading-none text-[#f6efe4] disabled:opacity-40"
                      aria-label={`More ${tier.name}`}
                      disabled={plusDisabled}
                      onClick={() => setQuantity(tier.id, quantity + 1)}
                    >
                      +
                    </button>
                  </div>
                </div>
              )}
              {open && tier.collectShirtSize && quantity > 0 && (
                <div className="mt-4 grid gap-3">
                  {Array.from({ length: quantity }, (_, index) => (
                    <label key={index} className="block text-sm">
                      <span className="mb-2 block text-xs font-bold uppercase tracking-[0.2em] text-[#f6efe4]/70">
                        Shirt {index + 1} size
                      </span>
                      <select
                        className={fieldClass}
                        value={sizes[index] ?? ""}
                        aria-label={`${tier.name} shirt ${index + 1} size`}
                        onChange={(event) =>
                          setShirtSizes((current) => {
                            const next = [...(current[tier.id] ?? [])];
                            next[index] = event.target.value;
                            return { ...current, [tier.id]: next };
                          })
                        }
                      >
                        <option value="">Choose</option>
                        {SHIRT_SIZES.map((size) => (
                          <option key={size} value={size}>
                            {size}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              )}
            </article>
          );
        })}
      </div>
      {open && (
        <div className="border border-[#f6efe4]/25 p-5">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#f6efe4]/70">Subtotal</p>
          <p className="mt-1 text-3xl font-black text-white">{formatDollars(subtotal)}</p>
          <p className="mt-2 text-sm text-[#f6efe4]/85">{taxNote}</p>
          <button
            type="submit"
            className="mt-4 inline-flex w-full items-center justify-center bg-[#e10600] px-6 py-3 text-sm font-black uppercase tracking-wider text-white transition hover:bg-[#ff2a24] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#f6efe4] focus-visible:ring-offset-2 focus-visible:ring-offset-[#14060a] disabled:opacity-60"
            disabled={pending || totalQty < 1}
          >
            {pending ? "Starting checkout…" : "Checkout"}
          </button>
        </div>
      )}
    </form>
  );
}
