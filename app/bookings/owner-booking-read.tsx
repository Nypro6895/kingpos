"use client";

import { useState, type ReactNode } from "react";
import { useAppLocalResource, type AppLocalResourceState } from "@/lib/app-local-resource";
import type { OwnerLocalPanelData } from "@/lib/owner-local-workspace";
import { WorkspaceText } from "@/components/workspace-language";
import { BookingGlance, BookingReadStatus, type BookingReadFeedback } from "./booking-glance";

type Resource = AppLocalResourceState<OwnerLocalPanelData> & { available: boolean; refresh: () => Promise<void> };
export function OwnerBookingRead({ scope, salonId, query, active, resource, children }: {
  scope: string; salonId: string; query: string; active: boolean; resource: Resource;
  children: (feedback: BookingReadFeedback) => ReactNode;
}) {
  const params = new URLSearchParams(query);
  const requestedDate = params.get("date");
  const calendar = !params.has("tab") || params.get("tab") === "calendar";
  params.set("resource", "glance"); params.sort();
  const [openedAt] = useState(() => Date.now());
  const stale = resource.offline || openedAt - (resource.verifiedAt ?? 0) >= 5_000;
  const allowed = resource.available && !resource.accessDenied && resource.data?.view !== "denied";
  const glance = useAppLocalResource<OwnerLocalPanelData>(scope, "owner.bookings", { query: params.toString() }, {
    enabled: active && calendar && allowed && (!resource.data || stale || resource.refreshing), refreshAfterMs: 5_000, priority: 0,
  });
  const accepted = glance.available && !glance.accessDenied && glance.data?.view === "booking-glance" && glance.data.props.salonId === salonId
    && (!requestedDate || requestedDate === glance.data.props.filters.date)
    && (resource.data?.view !== "bookings" || resource.data.props.timezone === glance.data.props.timezone);
  const preview = accepted && !glance.error && (!resource.data && glance.offline || !glance.offline && (glance.verifiedAt ?? 0) > (resource.verifiedAt ?? 0)) && glance.data?.view === "booking-glance" ? glance.data.props : undefined;
  const checking = resource.loading || resource.refreshing || Boolean(resource.data && stale && !resource.error);
  const feedback: BookingReadFeedback = { checking: preview ? glance.refreshing : checking, offline: preview ? glance.offline : resource.offline,
    error: preview ? undefined : resource.error, detailsError: preview ? resource.error : undefined, verifiedAt: preview ? glance.verifiedAt : resource.verifiedAt, preview,
    retry: async () => { await Promise.all([resource.refresh(), glance.refresh()]); },
  };
  if (!allowed || glance.accessDenied || glance.data?.view === "denied") return <p role="status" className="p-6"><WorkspaceText text="Your workspace access must be checked again." /></p>;
  if (resource.data) return children(feedback);
  return <section className="mx-auto max-w-7xl bg-white p-4" aria-busy={!preview}>
    <h1 className="text-xl font-semibold"><WorkspaceText text="Bookings" /></h1>
    <BookingReadStatus {...feedback} />
    {preview ? <BookingGlance data={preview} saved={glance.offline} /> : <p role="status" className="py-6 text-sm text-zinc-600"><WorkspaceText text={glance.error ? "The latest schedule could not be checked." : "Checking the latest schedule…"} /></p>}
    {glance.error && !resource.error ? <button type="button" className="min-h-11 underline" onClick={() => void glance.refresh()}><WorkspaceText text="Try again" /></button> : null}
  </section>;
}
