"use client";
import { useCallback, useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useExperienceScope } from "@/components/experience-scope";
import { WorkspaceText } from "@/components/workspace-language";
import { activateNotificationReadContext, notificationReadState, queueViewedNotification, retryNotificationRead } from "@/lib/notification-read-sync";
import { notificationReadMarker, withoutNotificationReadMarker } from "@/lib/notification-read-state";

/** One shared receipt, independent of the notification's eventual detail page. */
export function NotificationReadReceipt({ viewerId }: { viewerId: string | null }) {
  const experience = useExperienceScope();
  const pathname = usePathname(), params = useSearchParams();
  const scope = experience?.context.scope;
  const validate = experience?.validate, validationRevision = experience?.validationRevision;
  const permitted = Boolean(viewerId && experience?.context.authenticated && experience.context.viewerId === viewerId && scope);
  const id = notificationReadMarker(new URL(pathname + "?" + params.toString(), "https://notification.invalid"));
  const statusSnapshot = useCallback(() => id && notificationReadState.identity().viewerId === viewerId ? notificationReadState.status(id) : undefined, [id, viewerId]);
  const status = useSyncExternalStore(notificationReadState.subscribe, statusSnapshot, () => undefined);
  useLayoutEffect(() => { if (permitted) activateNotificationReadContext(viewerId!, scope!); }, [viewerId, scope, permitted]);
  useEffect(() => {
    if (!permitted || !id) return;
    let alive = true;
    const generation = notificationReadState.identity().generation;
    void Promise.resolve(validate ? validate() : true).then(allowed => {
      const current = notificationReadState.identity();
      if (alive && allowed && current.generation === generation && current.viewerId === viewerId && current.scope === scope) queueViewedNotification(id);
    }).catch(() => { if (alive && notificationReadState.identity().generation === generation) notificationReadState.failed([id]); });
    return () => { alive = false; };
  }, [id, viewerId, scope, permitted, validate, validationRevision]);
  useEffect(() => {
    if (!permitted || !id || status !== "confirmed" || notificationReadState.identity().viewerId !== viewerId) return;
    const path = withoutNotificationReadMarker(new URL(window.location.href), id);
    if (path) window.history.replaceState(window.history.state, "", path);
  }, [id, viewerId, permitted, status]);
  if (!permitted || !id || !["failed", "unavailable"].includes(status ?? "")) return null;
  return <div role="status" className="fixed inset-x-3 bottom-24 z-[120] mx-auto flex max-w-sm items-center justify-between gap-3 rounded-lg border border-zinc-200 bg-white px-4 py-3 text-sm text-zinc-700 shadow-sm">
    <WorkspaceText text={status === "unavailable" ? "This notification is no longer available." : "Could not save the viewed status yet."} />
    <button type="button" className="min-h-10 shrink-0 font-semibold text-brand-orange" onClick={() => retryNotificationRead(id)}><WorkspaceText text="Retry" /></button>
  </div>;
}
