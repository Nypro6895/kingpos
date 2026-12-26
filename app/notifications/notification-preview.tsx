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
import { isNotificationPreviewPayload, notificationPreviewId, notificationWorkspaceRecoveryHref, withoutNotificationPreview, type NotificationPreviewPayload } from "@/lib/notification-presentation";
import { NOTIFICATION_READ_QUERY } from "@/lib/notification-read-state";
import { closeRetainedNotificationPreview, forgetRetainedNotificationPreview, getRetainedNotificationOpen, getServerRetainedNotificationOpen, NotificationPreviewReadError, openRetainedNotificationPreview, readRetainedNotificationPreview, resetRetainedNotificationPreviews, subscribeRetainedNotificationOpen, type RetainedNotificationOpen } from "@/lib/notification-preview-client";
import type { RetainedNotificationPreviewPayload } from "@/lib/notification-presentation";
import { BookingNotificationActions } from "./notification-list";
import { NotificationActionLabel, NotificationMeta, NotificationTitle } from "./notification-meta";
import { NotificationRelaySummary } from "@/app/service-relay/notification-relay-summary";
import styles from "./notification-preview.module.css";
import { nativeAvailable } from "@/lib/app-local-availability";
import { recordExperienceTrace } from "@/lib/experience-trace";

/** One overlay on the existing destination, never an additional detail page. */
export function NotificationPreview({ viewerId }: { viewerId: string | null }) {
  const experience = useExperienceScope();
  const pathname = usePathname(), params = useSearchParams();
  const retained = useSyncExternalStore(subscribeRetainedNotificationOpen, getRetainedNotificationOpen, getServerRetainedNotificationOpen);
  const scope = experience?.context.scope;
  useEffect(() => {
    if (!viewerId || !scope || !experience?.context.authenticated || experience.context.viewerId !== viewerId || !nativeAvailable()) return;
    const receive = (event: Event) => {
      const id = (event as CustomEvent<unknown>).detail;
      if (typeof id !== "string" || !event.cancelable || !nativeAvailable() ||
          !navigator.onLine || document.visibilityState !== "visible" ||
          document.querySelector('dialog[open], [role="alertdialog"], [aria-modal="true"]') ||
          getRetainedNotificationOpen() || !/^\/(?:bookings|staff\/(?:today|appointments|workday|my-work)|notifications|more|explore|customers|reports|settings)(?:\/|$)/.test(pathname)) return;
      // The bridge only supplies an ID. The normal v2 read still checks the
      // live session, recipient, target permission, scope and request binding.
      if (openRetainedNotificationPreview({ id, viewerId, scope, fromPush: true })) event.preventDefault();
    };
    window.addEventListener("reylumi:notification-open", receive);
    return () => window.removeEventListener("reylumi:notification-open", receive);
  }, [experience?.context.authenticated, experience?.context.viewerId, viewerId, scope, pathname]);
  useLayoutEffect(() => {
    const reset = () => resetRetainedNotificationPreviews();
    const names = ["reylumi:experience-reset", "reylumi:app-local-reset", "reylumi:experience-scope-changed", "reylumi:experience-access-changed", "reylumi:app-local-access-changed", "reylumi:offline-clear", "reylumi:offline-grant-invalidated"];
    names.forEach(name => window.addEventListener(name, reset));
    const request = getRetainedNotificationOpen();
    if (request && (request.viewerId !== viewerId || request.scope !== scope)) reset();
    return () => { names.forEach(name => window.removeEventListener(name, reset)); reset(); };
  }, [scope, viewerId]);
  useEffect(() => {
    const changed = () => { const request = getRetainedNotificationOpen(); if (request && request.location !== location.pathname + location.search + location.hash) closeRetainedNotificationPreview(request); };
    changed(); window.addEventListener("popstate", changed); window.addEventListener("hashchange", changed);
    return () => { window.removeEventListener("popstate", changed); window.removeEventListener("hashchange", changed); };
  }, [pathname, params]);
  const request = retained?.viewerId === viewerId && retained.scope === scope ? retained : undefined;
  const id = request?.id ?? notificationPreviewId(new URL(pathname + "?" + params.toString(), "https://notification.invalid"));
  if (!id || !viewerId || !experience?.context.authenticated || experience.context.viewerId !== viewerId) return null;
  return <NotificationPreviewSession key={`${viewerId}:${experience.context.scope}:${id}:${request?.generation ?? "url"}`} id={id} viewerId={viewerId} retainedRequest={request} />;
}

function NotificationPreviewSession({ id, viewerId, retainedRequest }: { id: string; viewerId: string; retainedRequest?: RetainedNotificationOpen }) {
  const translate = useWorkspaceTranslation();
  const experience = useExperienceScope()!;
  const scope = experience.context.scope, workspace = experience.context.workspaceId;
  const validate = experience.validate;
  const dialog = useRef<HTMLDialogElement>(null), epoch = useRef(0), mounted = useRef(true);
  const [portal, setPortal] = useState<HTMLElement | null>(null);
  const [payload, setPayload] = useState<NotificationPreviewPayload | null>(null);
  const [error, setError] = useState("");
  const [unavailable, setUnavailable] = useState(false), [dismissed, setDismissed] = useState(false), [retry, setRetry] = useState(0);
  const [opened, setOpened] = useState(false);
  const [viewed, setViewed] = useState(false);
  const statusSnapshot = useCallback(() => notificationReadState.identity().viewerId === viewerId ? notificationReadState.status(id) : undefined, [id, viewerId]);
  const readStatus = useSyncExternalStore(notificationReadState.subscribe, statusSnapshot, () => undefined);
  const current = useCallback(() => mounted.current && !dismissed && experience.context.authenticated && experience.context.viewerId === viewerId
    && notificationReadState.identity().viewerId === viewerId && notificationReadState.identity().scope === scope
    && (!retainedRequest || getRetainedNotificationOpen()?.generation === retainedRequest.generation), [dismissed, experience.context, scope, viewerId, retainedRequest]);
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
        if (retainedRequest) {
          const data = await readRetainedNotificationPreview({ id, viewerId, scope, signal: controller.signal });
          if (active()) { setPayload(data); setError(""); setUnavailable(false); }
          return;
        }
        // This endpoint reads the current actor, grants and notification in the
        // same request. Its exact scope proof replaces a serial context request.
        const response = await fetchBoundedGet(`/api/notifications/preview?id=${id}`, { signal: controller.signal, credentials: "same-origin", cache: "no-store" }, { maxAttempts: 1, timeoutMs: 10_000, totalTimeoutMs: 10_000, maxBodyBytes: 64 * 1024 });
        if (!active()) return;
        if (response.status === 409) {
          const recovery = notificationWorkspaceRecoveryHref(await response.json(), id, viewerId);
          if (!active()) return;
          const key = `reylumi:notification-recovery:${viewerId}:${scope}:${id}`;
          if (recovery && sessionStorage.getItem(key) !== "attempted") {
            sessionStorage.setItem(key, "attempted");
            window.location.assign(recovery);
          } else setError("This notification could not be opened in its workspace. Close it and open it again.");
          return;
        }
        if ([401, 403, 404].includes(response.status)) { setPayload(null); setUnavailable(true); void validate(true, true); return; }
        if (!response.ok) throw Error("preview-unavailable");
        const data: unknown = await response.json();
        if (!active()) return;
        if (!isNotificationPreviewPayload(data, id, viewerId) || data.authorizationScope !== scope || data.scopeKey !== `${viewerId}:${workspace ?? "personal"}` || data.destination.workspaceId !== null && data.destination.workspaceId !== workspace) {
          setPayload(null); setUnavailable(true); void validate(true, true); return;
        }
        setPayload(data); setError(""); setUnavailable(false);
      } catch (failure) {
        if (active()) {
          setPayload(null);
          // Unsupported destinations (including Relay), login and old
          // servers retain the verified hosted opener. Never trust a URL
          // supplied by push. Closing/changing scope cancels the handoff.
          if (retainedRequest?.fromPush && getRetainedNotificationOpen()?.generation === retainedRequest.generation &&
              failure instanceof NotificationPreviewReadError && [400, 401, 403, 404, 409].includes(failure.status)) {
            try {
              const { getAppLocalHost } = await import("@/lib/app-local-host");
              if (!active() || getRetainedNotificationOpen()?.generation !== retainedRequest.generation) return;
              if (!nativeAvailable()) throw new Error("Application connection unavailable");
              await getAppLocalHost().openOnline(`/notifications/open/${id}`);
              if (active()) closeRetainedNotificationPreview(retainedRequest);
              return;
            } catch { if (!active()) return; }
          }
          if (failure instanceof NotificationPreviewReadError && [401, 403, 404].includes(failure.status)) {
            setUnavailable(true); if (failure.status === 401) void validate(true, true);
          } else setError("This notification could not be loaded. Please try again.");
        }
      }
    })();
    // Invalidate the live request generation even if its transport ignored abort.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => { controller.abort(); ++epoch.current; };
  }, [id, viewerId, scope, workspace, validate, retry, dismissed, retainedRequest]);
  useEffect(() => {
    const element = dialog.current;
    if (!portal || dismissed || !element) return;
    const previous = document.activeElement, overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    element.showModal(); setOpened(true);
    return () => { element.close(); document.body.style.overflow = overflow; if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); };
  }, [portal, dismissed]);
  const visibleTrace = useRef(0);
  useEffect(() => {
    if (!opened || !payload || payload.relay || !current()) return;
    const read = () => {
      if (document.visibilityState === "visible" && dialog.current?.open && current()) {
        const trace = retainedRequest?.trace;
        if (trace && visibleTrace.current !== trace.operation) {
          visibleTrace.current = trace.operation;
          recordExperienceTrace("notification.visible", { operation: trace.operation, durationMs: performance.now() - trace.started });
        }
        setViewed(true); queueViewedNotification(id);
      }
    };
    read(); document.addEventListener("visibilitychange", read);
    return () => document.removeEventListener("visibilitychange", read);
  }, [id, opened, payload, current, retainedRequest]);
  const acknowledgeRelay = useCallback(() => {
    if (document.visibilityState === "visible" && dialog.current?.open && current()) { setViewed(true); queueViewedNotification(id); }
  }, [current, id]);
  const dismiss = () => {
    if (!mounted.current) return;
    ++epoch.current; setDismissed(true);
    if (retainedRequest) { closeRetainedNotificationPreview(retainedRequest); return; }
    const path = withoutNotificationPreview(new URL(window.location.href), id);
    if (path) {
      const destination = new URL(path, window.location.origin);
      if (viewed && readStatus !== "confirmed") destination.searchParams.set(NOTIFICATION_READ_QUERY, id);
      // Next copies its own history metadata for an external null-state write.
      // Passing __NA back would update the address but leave useSearchParams
      // stale, resurrecting this popup on the next booking navigation.
      window.history.replaceState(null, "", destination.pathname + destination.search + destination.hash);
    }
  };
  const detailsHref = payload ? new URL(payload.destination.href, "https://notification.invalid") : null;
  const retainedPayload = payload && "schemaVersion" in payload && payload.schemaVersion === 2 ? payload as RetainedNotificationPreviewPayload : null;
  const crossWorkspaceDetails = Boolean(retainedPayload?.destination.workspaceId && retainedPayload.destination.workspaceId !== workspace);
  if (detailsHref && retainedPayload?.item.booking && ["/bookings", "/staff/appointments"].includes(detailsHref.pathname))
    detailsHref.searchParams.set("bookingId", retainedPayload.item.booking.id);
  if (detailsHref && viewed && readStatus !== "confirmed") detailsHref.searchParams.set(NOTIFICATION_READ_QUERY, id);
  const linkLabel = payload?.item.notificationType === "profile_followed" ? "View profile"
    : /^(security_|login_alert)/.test(payload?.item.notificationType ?? "") ? "Review security"
    : payload?.item.action.type === "open-app" ? payload.item.action.label : "View details";
  if (!portal || dismissed) return null;
  return createPortal(<dialog ref={dialog} className={styles.dialog} aria-labelledby="notification-preview-title" onCancel={event => { if (event.target === event.currentTarget) { event.preventDefault(); dismiss(); } }} onClick={event => { if (event.target === event.currentTarget) { const box = event.currentTarget.getBoundingClientRect(); if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dismiss(); } }}>
    <header className={styles.header}><h2 id="notification-preview-title"><WorkspaceText text="Notification" /></h2><button type="button" className={styles.close} aria-label={translate("Close notification")} onClick={dismiss}>×</button></header>
    <div className={styles.body}>
      {unavailable ? <p role="status"><WorkspaceText text="This notification is no longer available." /></p> : error ? <div role="alert"><WorkspaceText text={error} /><button type="button" className={styles.link} onClick={() => setRetry(value => value + 1)}><WorkspaceText text="Retry" /></button></div> : payload ? <>
        <h3 className={styles.title}><NotificationTitle item={payload.item} /></h3>
        {payload.relay ? <NotificationRelaySummary offerId={payload.relay.offerId} salonId={payload.relay.salonId} onPresented={acknowledgeRelay} /> : <>
          {payload.item.body && <p className={payload.item.appointmentSummary ? styles.appointment : styles.summary}>{payload.item.body}</p>}
          {payload.item.appointmentSummary && payload.item.appointmentSummary !== payload.item.body && <p className={styles.summary}>{payload.item.appointmentSummary}</p>}
          <p className={styles.meta}><NotificationMeta item={payload.item} /></p>
          <div className={styles.actions}><BookingNotificationActions key={`${id}:${payload.item.booking?.updatedAt ?? "info"}`} item={payload.item} isCurrent={current}
            targetScoped={Boolean(retainedRequest)} targetSalonId={retainedPayload?.target.salonId ?? undefined}
            onReload={() => { forgetRetainedNotificationPreview(id, viewerId, scope); setRetry(value => value + 1); }} onResolved={() => {
            forgetRetainedNotificationPreview(id, viewerId, scope);
            dismiss();
          }} /></div>
        </>}
        {payload.relay && <p className={styles.meta}><NotificationMeta item={payload.item} /></p>}
        {payload.destination.href !== "/notifications" && (crossWorkspaceDetails
          ? <a className={styles.link} href={`/notifications/open/${id}?mode=destination`} onClick={dismiss}><NotificationActionLabel label={linkLabel} /></a>
          : <Link prefetch={false} className={styles.link} href={detailsHref ? detailsHref.pathname + detailsHref.search + detailsHref.hash : payload.destination.href} onClick={dismiss}><NotificationActionLabel label={linkLabel} /></Link>)}
        {["failed", "unavailable"].includes(readStatus ?? "") && <div className={styles.readError} role="status"><WorkspaceText text={readStatus === "unavailable" ? "This notification is no longer available." : "Could not save the viewed status yet."} /><button type="button" className={styles.link} onClick={() => { if (current()) retryNotificationRead(id); }}><WorkspaceText text="Retry" /></button></div>}
      </> : <p role="status"><WorkspaceText text="Loading notification…" /></p>}
    </div>
  </dialog>, portal);
}
