"use client";

import { useEffect } from "react";
import { purchaseParams, trackMetaEventOnce } from "@/lib/meta-pixel";

export default function TicketPurchaseEvent({
  sessionId,
  amountCents,
  currency,
  quantity,
}: {
  sessionId: string;
  amountCents: number;
  currency: string;
  quantity: number;
}) {
  useEffect(() => {
    if (!sessionId || !Number.isFinite(amountCents) || amountCents < 0 || !Number.isFinite(quantity) || quantity < 1) {
      return;
    }
    trackMetaEventOnce(
      `purchase:${sessionId}`,
      "Purchase",
      purchaseParams(amountCents, currency, quantity),
      sessionId,
    );
  }, [sessionId, amountCents, currency, quantity]);

  return null;
}
