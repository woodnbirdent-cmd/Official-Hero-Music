import { describePerks, parsePerkIds, ticketCheckinUrl } from "./show-codes";
import { DOORS_LINE, SHOW, businessSponsorTier, formatDollars, sponsorCredit, ticketEntryCopy, ticketTier } from "./show-config";
import { ELDON_SALES_TAX_LABEL } from "./show-tax";
import type { ShowOrder, ShowTicket } from "./show-types";

export type EmailBody = {
  subject: string;
  text: string;
  html: string;
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function eventLines(): string[] {
  return [
    SHOW.name,
    `Featuring ${SHOW.headliner}`,
    `With ${SHOW.withLine}`,
    SHOW.dateLabel,
    SHOW.timeLabel,
    DOORS_LINE,
    SHOW.location,
    sponsorCredit(),
  ];
}

function listedSubtotalCents(order: ShowOrder): number {
  const fromTickets = order.tickets.reduce((sum, ticket) => sum + (ticketTier(ticket.tierId)?.priceCents ?? 0), 0);
  const everyTierKnown = order.tickets.length > 0 && order.tickets.every((ticket) => ticketTier(ticket.tierId));
  if (everyTierKnown) return fromTickets;
  if (order.unitAmountCents > 0) return order.unitAmountCents * order.quantity;
  return Math.max(0, order.amountCents - (order.taxCents || 0));
}

function ticketMoneyLines(order: ShowOrder): string[] {
  const subtotal = listedSubtotalCents(order);
  const taxCents = order.taxCents || 0;
  const lines = [`Quantity: ${order.quantity}`];
  if (order.shirtSize && order.tickets.every((ticket) => !ticket.shirtSize)) lines.push(`Shirt size: ${order.shirtSize}`);
  if (taxCents > 0 && order.amountCents === subtotal) {
    lines.push(`Total: ${formatDollars(order.amountCents)} (includes ${formatDollars(taxCents)} ${ELDON_SALES_TAX_LABEL})`);
  } else if (taxCents > 0) {
    lines.push(`Subtotal: ${formatDollars(subtotal)}`);
    lines.push(`${ELDON_SALES_TAX_LABEL}: ${formatDollars(taxCents)}`);
    lines.push(`Total: ${formatDollars(order.amountCents)}`);
  } else {
    lines.push(`Total: ${formatDollars(order.amountCents)}`);
  }
  return lines;
}

function paragraph(lines: string[]): string {
  return lines.map((line) => `<p style="margin:0 0 8px;font-family:Arial,sans-serif;font-size:16px;line-height:1.4;color:#111;">${escapeHtml(line)}</p>`).join("");
}

function ticketDetailLines(ticket: ShowTicket, order: ShowOrder): string[] {
  const perkIds = parsePerkIds(ticket.perks || order.perks);
  const shirtSize = ticket.shirtSize || (ticket.perks ? "" : order.shirtSize);
  const perkLines = describePerks(perkIds, "").filter((line) => line !== "Shirt");
  return [
    ticket.tierName || order.tierName,
    ticketEntryCopy(perkIds).email,
    ...perkLines,
    ...(shirtSize ? [`Shirt size: ${shirtSize}`] : []),
  ];
}

export function ticketEmail(order: ShowOrder, tickets: ShowTicket[]): EmailBody {
  const blocks = tickets.map((ticket, index) => {
    const url = ticketCheckinUrl(order.siteOrigin || "https://officialheromusic.com", ticket.code);
    const contentId = `ticket-qr-${index + 1}`;
    return { ticket, url, contentId, lines: ticketDetailLines(ticket, order) };
  });
  const summary =
    blocks.length > 0
      ? [`Tickets for ${order.buyerName}`, ...ticketMoneyLines(order)]
      : [
          `Tickets for ${order.buyerName}`,
          order.tierName,
          ticketEntryCopy(parsePerkIds(order.perks)).email,
          ...describePerks(parsePerkIds(order.perks), order.shirtSize),
          ...ticketMoneyLines(order),
        ];
  const text = [
    ...eventLines(),
    "",
    ...summary,
    "",
    ...blocks.flatMap((block, index) => [
      `Ticket ${index + 1} of ${blocks.length}`,
      ...block.lines,
      `Code: ${block.ticket.code}`,
      block.url,
      "",
    ]),
    "Each code can be scanned once at the door.",
  ].join("\n");
  const html = [
    `<div style="background:#ffffff;color:#111;padding:24px;">`,
    paragraph(eventLines()),
    paragraph(summary),
    ...blocks.map(
      (block, index) => `<div style="margin:20px 0;padding:16px;border:2px solid #111;">
        <p style="margin:0 0 8px;font-family:Arial,sans-serif;font-size:18px;font-weight:700;">Ticket ${index + 1} of ${blocks.length}</p>
        ${paragraph(block.lines)}
        <p style="margin:0 0 12px;font-family:Arial,sans-serif;font-size:16px;">Code: ${escapeHtml(block.ticket.code)}</p>
        <img src="cid:${block.contentId}" alt="QR code for ${escapeHtml(block.ticket.code)}" width="280" height="280" />
        <p style="margin:12px 0 0;font-family:Arial,sans-serif;font-size:14px;">${escapeHtml(block.url)}</p>
      </div>`,
    ),
    paragraph(["Each code can be scanned once at the door."]),
    `</div>`,
  ].join("");
  return { subject: `Your ${SHOW.name} tickets`, text, html };
}

function sponsorshipPackageLines(order: ShowOrder): string[] {
  const tier = businessSponsorTier(order.tierId);
  const stored = order.perks
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const perks = stored.length > 0 ? stored : tier ? [...tier.perks] : [];
  return [
    `Sponsorship: ${order.tierName}`,
    tier ? `Slots: ${tier.slots}` : "",
    `Amount: ${formatDollars(order.amountCents)}`,
    ...(perks.length > 0 ? ["Includes:", ...perks.map((perk) => `- ${perk}`)] : []),
  ].filter((line) => line !== "");
}

export function sponsorshipReceiptEmail(order: ShowOrder): EmailBody {
  const lines = [
    `Thank you for your ${SHOW.name} sponsorship.`,
    "",
    order.businessName ? `Business: ${order.businessName}` : "",
    `Name: ${order.buyerName}`,
    ...sponsorshipPackageLines(order),
    order.stripePaymentIntentId ? `Payment: ${order.stripePaymentIntentId}` : "",
    "",
    "This confirms we received your sponsorship payment.",
  ].filter((line) => line !== "");
  return {
    subject: `Your ${SHOW.name} sponsorship`,
    text: lines.join("\n"),
    html: `<div style="background:#ffffff;color:#111;padding:24px;">${paragraph(lines)}</div>`,
  };
}

export function sponsorshipRequestEmail(order: ShowOrder): EmailBody {
  const lines = [
    `We received your ${SHOW.name} sponsorship request.`,
    "",
    `Business: ${order.businessName}`,
    `Contact: ${order.buyerName}`,
    ...sponsorshipPackageLines(order),
    "Payment status: unpaid",
    "",
    "This request stays unpaid until an invoice is sent or a check arrives.",
  ];
  return {
    subject: `${SHOW.name} sponsorship request received`,
    text: lines.join("\n"),
    html: `<div style="background:#ffffff;color:#111;padding:24px;">${paragraph(lines)}</div>`,
  };
}

export function volunteerConfirmationEmail(order: ShowOrder): EmailBody {
  const lines = [
    `You're signed up to volunteer at ${SHOW.name}.`,
    "",
    ...eventLines().slice(1),
    "",
    `Name: ${order.buyerName}`,
    `Availability: ${order.availability}`,
    `Role: ${order.roleInterest}`,
    order.shirtSize ? `Shirt size: ${order.shirtSize}` : "",
    order.notes ? `Notes: ${order.notes}` : "",
    "",
    "We'll follow up as the show gets closer.",
  ].filter((line) => line !== "");
  return {
    subject: `You're on the ${SHOW.name} volunteer list`,
    text: lines.join("\n"),
    html: `<div style="background:#ffffff;color:#111;padding:24px;">${paragraph(lines)}</div>`,
  };
}

export function ownerVolunteerEmail(order: ShowOrder): EmailBody {
  const lines = [
    `New ${SHOW.name} volunteer`,
    "",
    `Name: ${order.buyerName}`,
    `Email: ${order.buyerEmail}`,
    `Phone: ${order.phone}`,
    `Availability: ${order.availability}`,
    `Role: ${order.roleInterest}`,
    order.shirtSize ? `Shirt size: ${order.shirtSize}` : "Shirt size: not given",
    order.notes ? `Notes: ${order.notes}` : "Notes: none",
  ];
  return {
    subject: `${SHOW.name} volunteer — ${order.buyerName}`,
    text: lines.join("\n"),
    html: `<div style="background:#ffffff;color:#111;padding:24px;">${paragraph(lines)}</div>`,
  };
}

export function ownerSponsorshipEmail(order: ShowOrder): EmailBody {
  const paid = order.status === "paid";
  const logo =
    order.logoDelivery === "upload"
      ? `Logo attached (${order.logoFilename || "logo"}).`
      : order.logoDelivery === "email"
        ? "They will email the logo."
        : "No logo.";
  const lines = [
    `New ${SHOW.name} sponsorship`,
    "",
    `Status: ${paid ? "paid" : "unpaid — invoice or check"}`,
    ...sponsorshipPackageLines(order),
    `Name: ${order.buyerName}`,
    `Email: ${order.buyerEmail}`,
    order.phone ? `Phone: ${order.phone}` : "",
    order.businessName ? `Business: ${order.businessName}` : "",
    logo,
    order.stripePaymentIntentId ? `Stripe payment: ${order.stripePaymentIntentId}` : "",
  ].filter((line) => line !== "");
  return {
    subject: `${SHOW.name} sponsorship — ${order.tierName}${paid ? "" : " (unpaid)"}`,
    text: lines.join("\n"),
    html: `<div style="background:#ffffff;color:#111;padding:24px;">${paragraph(lines)}</div>`,
  };
}
