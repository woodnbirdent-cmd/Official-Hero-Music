/**
 * Eldon, MO combined sales tax is 9.625% (state + local).
 * TICKET_TAX_MODE=included keeps the listed price as the amount charged.
 * Any other value, including unset, adds tax at checkout.
 * The added amount is a separate Checkout line so the cents are exact.
 */

export const ELDON_SALES_TAX_PERCENT = 9.625;
export const ELDON_SALES_TAX_LABEL = "Eldon, MO sales tax (9.625%)";

const RATE_NUMERATOR = 9625;
const RATE_DENOMINATOR = 100_000;
const INCLUSIVE_DENOMINATOR = RATE_DENOMINATOR + RATE_NUMERATOR;

export type TicketTaxMode = "added" | "included";

export type PricedTickets = {
  mode: TicketTaxMode;
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
};

export function ticketTaxMode(env: NodeJS.ProcessEnv = process.env): TicketTaxMode {
  const raw = env.TICKET_TAX_MODE?.trim().toLowerCase() ?? "";
  return raw === "included" || raw === "inclusive" ? "included" : "added";
}

/** Tax on a pre-tax subtotal. Half cents round to the nearest cent. */
export function addedSalesTaxCents(subtotalCents: number): number {
  if (!Number.isInteger(subtotalCents) || subtotalCents <= 0) return 0;
  return Math.round((subtotalCents * RATE_NUMERATOR) / RATE_DENOMINATOR);
}

/** Tax portion inside a price that already includes 9.625%. */
export function includedSalesTaxCents(totalCents: number): number {
  if (!Number.isInteger(totalCents) || totalCents <= 0) return 0;
  return Math.round((totalCents * RATE_NUMERATOR) / INCLUSIVE_DENOMINATOR);
}

export function priceSubtotal(subtotalCents: number, mode: TicketTaxMode): PricedTickets {
  if (!Number.isInteger(subtotalCents) || subtotalCents < 0) {
    return { mode, subtotalCents: 0, taxCents: 0, totalCents: 0 };
  }
  if (mode === "included") {
    const taxCents = includedSalesTaxCents(subtotalCents);
    return { mode, subtotalCents, taxCents, totalCents: subtotalCents };
  }
  const taxCents = addedSalesTaxCents(subtotalCents);
  return { mode, subtotalCents, taxCents, totalCents: subtotalCents + taxCents };
}

export function priceTicketOrder(unitAmountCents: number, quantity: number, mode: TicketTaxMode): PricedTickets {
  const subtotalCents = unitAmountCents * quantity;
  if (mode === "included") {
    const taxCents = includedSalesTaxCents(subtotalCents);
    return { mode, subtotalCents, taxCents, totalCents: subtotalCents };
  }
  const taxCents = addedSalesTaxCents(subtotalCents);
  return { mode, subtotalCents, taxCents, totalCents: subtotalCents + taxCents };
}
