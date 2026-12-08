import { describePerks, formatChicagoTime, parsePerkIds } from "./show-codes";
import type { ShowOrder } from "./show-types";

function csvCell(value: string | number): string {
  let text = String(value ?? "");
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function checkedInStatus(order: ShowOrder): string {
  return order.tickets
    .map((ticket) =>
      ticket.redeemedAt
        ? `${ticket.code} checked in ${formatChicagoTime(ticket.redeemedAt)}`
        : `${ticket.code} not checked in`,
    )
    .join("; ");
}

function perksCell(order: ShowOrder): string {
  if (order.kind === "sponsorship") {
    return order.perks
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .join("; ");
  }
  return describePerks(parsePerkIds(order.perks), order.kind === "ticket" ? order.shirtSize : "").join("; ");
}

function kindLabel(order: ShowOrder): string {
  if (order.kind === "sponsorship") return "Sponsorship";
  if (order.kind === "volunteer") return "Volunteer";
  return "Ticket";
}

function logoCell(order: ShowOrder): string {
  if (order.logoDelivery === "upload") return `uploaded ${order.logoFilename || "logo"}`;
  if (order.logoDelivery === "email") return "will email";
  return "";
}

function orderRows(order: ShowOrder): Array<Array<string | number>> {
  const shared = (ticketCode: string, checked: string, tier: string, perks: string, size: string, quantity: number, amount: string, tax: string) => [
    order.id,
    order.buyerName,
    order.buyerEmail,
    tier,
    quantity,
    perks,
    size,
    order.stripePaymentIntentId,
    ticketCode,
    checked,
    kindLabel(order),
    amount,
    tax,
    order.status,
    order.phone,
    order.businessName,
    logoCell(order),
    order.availability,
    order.roleInterest,
    order.notes,
    order.createdAt.toISOString(),
  ];
  if (order.kind !== "ticket" || order.tickets.length === 0) {
    return [
      shared(
        order.tickets.map((ticket) => ticket.code).join("; "),
        checkedInStatus(order),
        order.tierName,
        perksCell(order),
        order.shirtSize,
        order.quantity,
        `$${(order.amountCents / 100).toFixed(2)}`,
        `$${((order.taxCents || 0) / 100).toFixed(2)}`,
      ),
    ];
  }
  return order.tickets.map((ticket, index) => {
    const checked = ticket.redeemedAt
      ? `${ticket.code} checked in ${formatChicagoTime(ticket.redeemedAt)}`
      : `${ticket.code} not checked in`;
    return shared(
      ticket.code,
      checked,
      ticket.tierName,
      describePerks(parsePerkIds(ticket.perks), ticket.shirtSize).join("; "),
      ticket.shirtSize,
      1,
      index === 0 ? `$${(order.amountCents / 100).toFixed(2)}` : "",
      index === 0 ? `$${((order.taxCents || 0) / 100).toFixed(2)}` : "",
    );
  });
}

export function showOrdersToCsv(orders: ShowOrder[]): string {
  const headers = [
    "Order",
    "Name",
    "Email",
    "Tier",
    "Quantity",
    "Perks",
    "Shirt size",
    "Stripe payment id",
    "Ticket codes",
    "Checked-in status",
    "Type",
    "Amount",
    "Sales tax",
    "Payment status",
    "Phone",
    "Business",
    "Logo",
    "Availability",
    "Role",
    "Notes",
    "Created",
  ];
  const rows = orders.flatMap(orderRows);
  const lines = [headers, ...rows].map((row) => row.map(csvCell).join(","));
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}
