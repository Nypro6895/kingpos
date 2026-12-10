import type { GiftSession } from "@/types/gift-card";

export const GIFT_CHECKOUT_REVIEW_MESSAGE = "Checkout changed. Refresh and review the ticket total before confirming your gift card.";
export type GiftApprovalQuote = { expectedSessionId: string; expectedRevision: number; expectedTotal: number };

export function readGiftApprovalQuote(value: unknown): GiftApprovalQuote | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const quote = value as Partial<GiftApprovalQuote>;
  if (typeof quote.expectedSessionId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(quote.expectedSessionId)
    || !Number.isSafeInteger(quote.expectedRevision) || quote.expectedRevision! < 0 || quote.expectedRevision! > 2147483647
    || !Number.isSafeInteger(quote.expectedTotal) || quote.expectedTotal! <= 0 || quote.expectedTotal! > 10000000) return null;
  return { expectedSessionId: quote.expectedSessionId, expectedRevision: quote.expectedRevision!, expectedTotal: quote.expectedTotal! };
}

export function giftApprovalQuote(session: GiftSession | undefined): GiftApprovalQuote {
  const quote = session?.status === "open" ? readGiftApprovalQuote({ expectedSessionId: session.id, expectedRevision: session.revision, expectedTotal: session.total }) : null;
  if (!quote) throw new Error(GIFT_CHECKOUT_REVIEW_MESSAGE);
  return quote;
}
