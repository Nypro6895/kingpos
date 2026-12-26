"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { ListingReviewProps } from "./listing-review";

// Admin has one shared implementation. A route supplies only its record and
// permissions, including when a Dashboard row is opened after navigation.
export const ListingReviewContext = createContext<((props: ListingReviewProps) => ReactNode) | null>(null);

export function ListingReview(props: ListingReviewProps) {
  const renderReview = useContext(ListingReviewContext);
  return renderReview ? renderReview(props) : props.fallback ?? null;
}
