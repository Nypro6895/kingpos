"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useExperienceScope } from "@/components/experience-scope";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { useDialogViewport } from "@/components/use-dialog-viewport";
import { useNativeDialogNavigation } from "@/components/overlay-dismissal";
import { fetchBoundedGet } from "@/lib/bounded-get";
import { activateNotificationReadContext, notificationReadState, queueViewedNotification, retryNotificationRead } from "@/lib/notification-read-sync";
import { isNotificationPreviewPayload, notificationPreviewId, withoutNotificationPreview, type NotificationPreviewPayload } from "@/lib/notification-presentation";
import { NOTIFICATION_READ_QUERY } from "@/lib/notification-read-state";
import { BookingNotificationActions } from "./notification-list";
import { NotificationRelaySummary } from "@/app/service-relay/notification-relay-summary";
import styles from "./notification-preview.module.css";

/** One overlay on the existing destination, never an additional detail page. */
export function NotificationPreview({ viewerId }: { viewerId: string | null }) {
  const experience = useExperienceScope();
  const pathname = usePathname(), params = useSearchParams();
  const id = notificationPreviewId(new URL(pathname + "?" + params.toString(), "https://notification.invalid"));
  if (!id || !viewerId || !experience?.context.authenticated || experience.context.viewerId !== viewerId) return null;
  return <NotificationPreviewSession key={`${viewerId}:${experience.context.scope}:${id}`} id={id} viewerId={viewerId} />;
}

function NotificationPreviewSession({ id, viewerId }: { id: string; viewerId: string }) {
  const translate = useWorkspaceTranslation();
  const experience = useExperienceScope()!;
  const scope = experience.context.scope, workspace = experience.context.workspaceId;
  const validate = experience.validate;
  const dialog = useRef<HTMLDialogElement>(null), epoch = useRef(0), mounted = useRef(true);
  const [portal, setPortal] = useState<HTMLElement | null>(null);
  const [payload, setPayload] = useState<NotificationPreviewPayload | null>(null);
  const [error, setError] = useState("");
  const [actionResult, setActionResult] = useState("");
  const [unavailable, setUnavailable] = useState(false), [dismissed, setDismissed] = useState(false), [retry, setRetry] = useState(0);
  const [opened, setOpened] = useState(false);
  const [viewed, setViewed] = useState(false);
  const statusSnapshot = useCallback(() => notificationReadState.identity().viewerId === viewerId ? notificationReadState.status(id) : undefined, [id, viewerId]);
  const readStatus = useSyncExternalStore(notificationReadState.subscribe, statusSnapshot, () => undefined);
  const current = useCallback(() => mounted.current && !dismissed && experience.context.authenticated && experience.context.viewerId === viewerId
    && notificationReadState.identity().viewerId === viewerId && notificationReadState.identity().scope === scope, [dismissed, experience.context, scope, viewerId]);
  useNativeDialogNavigation(dialog);
  useDialogViewport(dialog, Boolean(portal && !dismissed), "sheet");
  useLayoutEffect(() => {
    mounted.current = true; activateNotificationReadContext(viewerId, scope);
    const reset = () => { ++epoch.current; mounted.current = false; setPayload(null); setDismissed(true); };
    const names = ["reylumi:experience-reset", "reylumi:app-local-reset", "reylumi:experience-scope-changed"];
    names.forEach(name => window.addEventListener(name, reset));
    // These refs fence asynchronous requests, rather than identifying DOM nodes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => { mounted.current = false; ++epoch.current; names.forEach(name => window.removeEventListener(name, reset)); };
  }, [scope, viewerId]);
  useEffect(() => { let alive = true; queueMicrotask(() => { if (alive) setPortal(document.body); }); return () => { alive = false; }; }, []);
  useEffect(() => {
    if (dismissed) return;
    const generation = ++epoch.current, controller = new AbortController();
    const active = () => mounted.current && generation === epoch.current && !controller.signal.aborted;
    void (async () => {
      try {
        if (!await validate(true, true) || !active()) return;
        const response = await fetchBoundedGet(`/api/notifications/preview?id=${id}`, { signal: controller.signal, credentials: "same-origin", cache: "no-store" }, { maxAttempts: 1, timeoutMs: 10_000, totalTimeoutMs: 10_000, maxBodyBytes: 64 * 1024 });
        if (!active()) return;
        if ([401, 403, 404, 409].includes(response.status)) { setPayload(null); setUnavailable(true); void validate(true, true); return; }
        if (!response.ok) throw Error("preview-unavailable");
        const data: unknown = await response.json();
        if (!active()) return;
        if (!isNotificationPreviewPayload(data, id, viewerId) || data.destination.workspaceId !== null && data.destination.workspaceId !== workspace) {
          setPayload(null); setUnavailable(true); void validate(true, true); return;
        }
        setPayload(data); setError(""); setUnavailable(false);
      } catch {
        if (active()) { setPayload(null); setError("This notification could not be loaded. Please try again."); }
      }
    })();
    // Invalidate the live request generation even if its transport ignored abort.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => { controller.abort(); ++epoch.current; };
  }, [id, viewerId, scope, workspace, validate, retry, dismissed]);
  useEffect(() => {
    const element = dialog.current;
    if (!portal || dismissed || !element) return;
    const previous = document.activeElement, overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    element.showModal(); setOpened(true);
    return () => { element.close(); document.body.style.overflow = overflow; if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); };
  }, [portal, dismissed]);
  useEffect(() => {
    if (!opened || !payload || payload.relay || !current()) return;
    const read = () => {
      if (document.visibilityState === "visible" && dialog.current?.open && current()) { setViewed(true); queueViewedNotification(id); }
    };
    read(); document.addEventListener("visibilitychange", read);
    return () => document.removeEventListener("visibilitychange", read);
  }, [id, opened, payload, current]);
  const acknowledgeRelay = useCallback(() => {
    if (document.visibilityState === "visible" && dialog.current?.open && current()) { setViewed(true); queueViewedNotification(id); }
  }, [current, id]);
  const dismiss = () => {
    if (!mounted.current) return;
    ++epoch.current; setDismissed(true);
    const path = withoutNotificationPreview(new URL(window.location.href), id);
    if (path) {
      const destination = new URL(path, window.location.origin);
      if (viewed && readStatus !== "confirmed") destination.searchParams.set(NOTIFICATION_READ_QUERY, id);
      window.history.replaceState(window.history.state, "", destination.pathname + destination.search + destination.hash);
    }
  };
  const detailsHref = payload ? new URL(payload.destination.href, "https://notification.invalid") : null;
  if (detailsHref && viewed && readStatus !== "confirmed") detailsHref.searchParams.set(NOTIFICATION_READ_QUERY, id);
  const linkLabel = payload?.item.notificationType === "profile_followed" ? "View profile"
    : /^(security_|login_alert)/.test(payload?.item.notificationType ?? "") ? "Review security"
    : payload?.item.action.type === "open-app" ? payload.item.action.label : "View details";
  if (!portal || dismissed) return null;
  return createPortal(<dialog ref={dialog} className={styles.dialog} aria-labelledby="notification-preview-title" onCancel={event => { if (event.target === event.currentTarget) { event.preventDefault(); dismiss(); } }} onClick={event => { if (event.target === event.currentTarget) { const box = event.currentTarget.getBoundingClientRect(); if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dismiss(); } }}>
    <header className={styles.header}><h2 id="notification-preview-title"><WorkspaceText text="Notification" /></h2><button type="button" className={styles.close} aria-label={translate("Close notification")} onClick={dismiss}>×</button></header>
    <div className={styles.body}>
      {unavailable ? <p role="status"><WorkspaceText text="This notification is no longer available." /></p> : error ? <div role="alert"><WorkspaceText text={error} /><button type="button" className={styles.link} onClick={() => setRetry(value => value + 1)}><WorkspaceText text="Retry" /></button></div> : payload ? <>
        <h3 className={styles.title}>{payload.item.title}</h3>
        {payload.relay ? <NotificationRelaySummary offerId={payload.relay.offerId} salonId={payload.relay.salonId} onPresented={acknowledgeRelay} /> : <>
          {payload.item.body && <p className={styles.summary}>{payload.item.body}</p>}
          {payload.item.appointmentSummary && payload.item.appointmentSummary !== payload.item.body && <p className={styles.summary}>{payload.item.appointmentSummary}</p>}
          {actionResult ? <p role="status" className={styles.meta}>{actionResult}</p> : null}
          <div className={styles.actions}><BookingNotificationActions key={`${id}:${payload.item.booking?.updatedAt ?? "info"}`} item={payload.item} isCurrent={current} onResolved={message => { setActionResult(message); setRetry(value => value + 1); }} /></div>
        </>}
        <p className={styles.meta}>{payload.item.meta}</p>
        {payload.destination.href !== "/notifications" && <Link prefetch={false} className={styles.link} href={detailsHref ? detailsHref.pathname + detailsHref.search + detailsHref.hash : payload.destination.href} onClick={dismiss}><WorkspaceText text={linkLabel} /></Link>}
        {["failed", "unavailable"].includes(readStatus ?? "") && <div className={styles.readError} role="status"><WorkspaceText text={readStatus === "unavailable" ? "This notification is no longer available." : "Could not save the viewed status yet."} /><button type="button" className={styles.link} onClick={() => { if (current()) retryNotificationRead(id); }}><WorkspaceText text="Retry" /></button></div>}
      </> : <p role="status"><WorkspaceText text="Loading notification…" /></p>}
    </div>
  </dialog>, portal);
}
