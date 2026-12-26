"use client";
import { WorkspaceText, useWorkspaceLocale, useWorkspaceTranslation } from "@/components/workspace-language";
import { confirmNoShowHistory } from "@/components/booking-ui/no-show-confirmation";
import { useTransientOverlay } from "@/components/overlay-dismissal";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { portableManageBooking } from "./actions";
import { usePosResourceRefresh } from "@/lib/pos-workspace-sync";
import { counterAppointmentTitle, portableSyncFailure, validCounterAttentionPage, type CounterAttentionPage, type CounterAppointment } from "@/lib/portable-counter-attention";
import { PortableSyncIndicator, type PortableLocalSummary } from "./portable-sync-indicator";
import { posUserMessage } from "@/lib/pos-user-messages";
import styles from "./portable-booking-notifications.module.css";

const emptyPage: CounterAttentionPage = { items: [], attentionCount: 0, requestCount: 0, unreadCount: 0, cursor: null };
export function PortableBookingNotifications({ salonId, timezone, canConfirm, scope, identity, syncEnabled = true, canViewAppointments = true }: {
  salonId: string; timezone: string; canConfirm: boolean; scope?: string; identity?: string; syncEnabled?: boolean; canViewAppointments?: boolean;
}) {
  const translate = useWorkspaceTranslation();
  const locale = useWorkspaceLocale();
  const dates = useMemo(() => ({
    clock: new Intl.DateTimeFormat(locale, { timeZone: timezone, timeStyle: "short" }),
    day: new Intl.DateTimeFormat(locale, { timeZone: timezone, dateStyle: "medium" }),
    link: new Intl.DateTimeFormat("en-US", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }),
  }), [locale, timezone]);
  const id = useId(), root = useRef<HTMLDivElement>(null), bell = useRef<HTMLButtonElement>(null), closeButton = useRef<HTMLButtonElement>(null);
  const revision = useRef(0), confirming = useRef(false), viewing = useRef(false), alive = useRef(true);
  const confirmedResults = useRef(new Map<string, string>());
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState<CounterAttentionPage>(emptyPage);
  const [loaded, setLoaded] = useState(false);
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [errorCode, setErrorCode] = useState("");
  const [actionError, setActionError] = useState<{ message: string; code: string } | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [local, setLocal] = useState<PortableLocalSummary>({ attentionCount: 0, pendingCount: 0, offline: false });
  const localChanged = useCallback((value: PortableLocalSummary) => setLocal(previous =>
    previous.attentionCount === value.attentionCount && previous.pendingCount === value.pendingCount && previous.offline === value.offline ? previous : value), []);
  useTransientOverlay(() => setOpen(false), open);

  const refresh = useCallback(async () => {
    if (!canViewAppointments || !navigator.onLine || confirming.current || viewing.current) return;
    const version = ++revision.current;
    try {
      const response = await fetch("/api/pos/portable/attention?limit=20", { cache: "no-store", headers: identity ? { "X-Reylumi-Portable-Identity": identity } : undefined, signal: AbortSignal.timeout(8000) });
      const result = await response.json();
      if (!response.ok) { if (alive.current && version === revision.current) { setErrorCode(result.code ?? "retryable"); setError(result.error ?? "Appointments could not be refreshed."); } return; }
      if (!validCounterAttentionPage(result)) throw Error("Invalid appointment response");
      const ownResults = result.items.filter(item => item.kind === "confirmed" && !item.viewed && item.eventId && confirmedResults.current.get(item.bookingId) === item.updatedAt);
      if (ownResults.length) {
        const viewed = await fetch("/api/pos/portable/attention", { method: "POST", headers: { "Content-Type": "application/json", ...(identity ? { "X-Reylumi-Portable-Identity": identity } : {}) }, body: JSON.stringify({ ids: ownResults.map(item => item.eventId) }), signal: AbortSignal.timeout(8000) });
        if (viewed.ok) {
          const ids = new Set(ownResults.map(item => item.id));
          result.items = result.items.map(item => ids.has(item.id) ? { ...item, viewed: true } : item);
          result.attentionCount = Math.max(0, result.attentionCount - ids.size); result.unreadCount = Math.max(0, result.unreadCount - ids.size);
          ownResults.forEach(item => confirmedResults.current.delete(item.bookingId));
        }
      }
      if (!alive.current || version !== revision.current) return;
      setPage(result); setLoaded(true); setError(""); setErrorCode("");
    } catch {
      if (alive.current && version === revision.current) { setError("Appointments could not be refreshed. Reconnect and try again."); setErrorCode("retryable"); }
    }
  }, [canViewAppointments, identity]);
  usePosResourceRefresh(salonId, "booking", refresh, { enabled: canViewAppointments });
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    const connectivity = () => setOffline(!navigator.onLine);
    connectivity(); window.addEventListener("online", connectivity); window.addEventListener("offline", connectivity);
    return () => { window.removeEventListener("online", connectivity); window.removeEventListener("offline", connectivity); };
  }, []);
  useEffect(() => {
    if (!open) return;
    closeButton.current?.focus();
    const outside = (event: PointerEvent) => { if (!confirming.current && !root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  const close = () => { setOpen(false); bell.current?.focus(); };
  const signIn = () => { close(); window.dispatchEvent(new CustomEvent("kingpos:open-device-settings", { detail: { section: "session" } })); };
  async function view(item: CounterAppointment) {
    if (!item.eventId || item.viewed || busy || confirming.current || viewing.current || !navigator.onLine) return;
    viewing.current = true; revision.current++;
    setBusy(item.id); setError(""); setErrorCode(""); setActionError(null);
    try {
      const response = await fetch("/api/pos/portable/attention", { method: "POST", headers: { "Content-Type": "application/json", ...(identity ? { "X-Reylumi-Portable-Identity": identity } : {}) }, body: JSON.stringify({ ids: [item.eventId] }), signal: AbortSignal.timeout(8000) });
      const result = await response.json();
      if (!response.ok) { if (alive.current) setActionError({ message: result.error ?? "Could not save viewed appointments.", code: result.code ?? "retryable" }); return; }
      if (!alive.current) return;
      setPage(current => ({ ...current, items: current.items.map(row => row.id === item.id ? { ...row, viewed: true } : row),
        attentionCount: Math.max(0, current.attentionCount - 1), unreadCount: Math.max(0, current.unreadCount - 1) }));
    } catch (cause) { if (alive.current) setActionError({ message: cause instanceof Error ? cause.message : "Could not save viewed appointments.", code: portableSyncFailure(cause).code }); }
    finally { viewing.current = false; if (alive.current) { setBusy(null); void refresh(); } }
  }
  async function more() {
    if (!page.cursor || busy || !navigator.onLine) return;
    const current = ++revision.current;
    setBusy("page"); setError(""); setErrorCode(""); setActionError(null);
    try {
      const query = new URLSearchParams({ limit: "20", before: page.cursor.at, id: page.cursor.id });
      const response = await fetch("/api/pos/portable/attention?" + query, { cache: "no-store", headers: identity ? { "X-Reylumi-Portable-Identity": identity } : undefined, signal: AbortSignal.timeout(8000) });
      const result: CounterAttentionPage & { error?: string } = await response.json();
      if (!response.ok) throw Error(result.error ?? "Could not load older appointments.");
      if (!validCounterAttentionPage(result)) throw Error("Could not load older appointments.");
      if (!alive.current || current !== revision.current) return;
      setPage(previous => ({ ...result, items: [...previous.items, ...result.items.filter(row => !previous.items.some(old => old.id === row.id))] }));
    } catch (cause) { if (alive.current) setError(cause instanceof Error ? cause.message : "Could not load older appointments."); }
    finally { if (alive.current) setBusy(null); }
  }
  async function confirm(item: CounterAppointment) {
    if (confirming.current || viewing.current || !canConfirm || !navigator.onLine) return;
    confirming.current = true; revision.current++; setBusy(item.id); setError(""); setErrorCode(""); setActionError(null);
    try {
      const input = { bookingId: item.bookingId, action: "confirm" as const, payload: { updatedAt: item.updatedAt } };
      let result = await portableManageBooking(input);
      if (result.ok && result.data.requiresNoShowReview) {
        if (!await confirmNoShowHistory(result.data.noShowHistory ?? [])) { closeButton.current?.focus(); return; }
        result = await portableManageBooking({ ...input, payload: { ...input.payload, acknowledgeNoShow: true } });
      }
      if (!alive.current) return;
      if (!result.ok) { setActionError({ message: result.error, code: portableSyncFailure(result.error).code }); return; }
      if (result.data.updatedAt) confirmedResults.current.set(item.bookingId, result.data.updatedAt);
      setPage(current => ({ ...current, items: current.items.filter(row => row.bookingId !== item.bookingId), requestCount: Math.max(0, current.requestCount - 1), attentionCount: Math.max(0, current.attentionCount - 1) }));
      setAnnouncement("Appointment for " + item.customerName + " confirmed.");
      if (typeof BroadcastChannel !== "undefined") { const channel = new BroadcastChannel("kingpos:workspace:" + salonId); channel.postMessage({ salonId, resource: "booking", ids: [item.bookingId] }); channel.close(); }
      closeButton.current?.focus();
    } catch { if (alive.current) setActionError({ message: "Could not confirm this appointment. Reconnect and review its current status.", code: "retryable" }); }
    finally { confirming.current = false; if (alive.current) { setBusy(null); void refresh(); } }
  }
  const appointmentCount = canViewAppointments ? page.attentionCount : 0;
  const syncCount = scope && syncEnabled ? local.attentionCount + (offline && !local.attentionCount && local.pendingCount ? 1 : 0) : 0;
  const count = appointmentCount + syncCount;
  const errors = !canViewAppointments ? [] : [...(actionError ? [{ ...actionError, key: "action" }] : []), ...(error && error !== actionError?.message ? [{ message: error, code: errorCode, key: "read" }] : [])];
  const groups = !canViewAppointments ? [] : [
    { title: "Needs confirmation", items: page.items.filter(item => item.actionable) },
    { title: "Updates", items: page.items.filter(item => !item.actionable) },
  ];
  return <div className={styles.root} ref={root} onKeyDown={event => {
    if (!open) return;
    if (event.key === "Escape" && !confirming.current) { event.preventDefault(); close(); }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const buttons = Array.from(root.current?.querySelectorAll<HTMLButtonElement>("section button:not(:disabled)") ?? []);
      if (!buttons.length) return;
      event.preventDefault(); const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      buttons[(index + (event.key === "ArrowDown" ? 1 : buttons.length - 1)) % buttons.length]?.focus();
    }
  }}>
    <button ref={bell} type="button" className={styles.bell} aria-label={translate("POS notifications, " + count + " needing attention")} aria-expanded={open} aria-controls={id}
      onClick={() => { if (open) close(); else { setOpen(true); void refresh(); } }}>
      <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></svg>
      {count > 0 && <span aria-hidden="true" className={styles.badge}>{count > 99 ? "99+" : count}</span>}
      {!!errors.length && count === 0 && <span aria-hidden="true" className={styles.badge}>!</span>}
    </button>
    <span className="sr-only" role="status"><WorkspaceText text={announcement} /></span>
    <section id={id} hidden={!open} className={`${styles.panel} ${styles.compactPanel}`} aria-label={translate("POS notifications")}>
      <div className={styles.heading}>
        <div>
          <h2 id={id + "-title"}><WorkspaceText text="Notifications" /></h2>
          {count > 0 && <p className={styles.breakdown}>
            {canViewAppointments && loaded && <span>{translate("Appointments")} <b>{appointmentCount}</b></span>}
            {scope && syncEnabled && <span>{locale === "vi-VN" ? "Đồng bộ" : "Sync"} <b>{syncCount}</b></span>}
          </p>}
        </div>
        <button ref={closeButton} className={styles.close} type="button" aria-label={translate("Close POS notifications")} onClick={close}>×</button>
      </div>
      <section className={styles.appointmentGroup} aria-label={translate("Appointments")}>
        {!canViewAppointments && <p className={styles.message}><WorkspaceText text="Appointment access is not available for this POS ID." /></p>}
        {canViewAppointments && !loaded && !errors.length && <p role="status" className={styles.message}><WorkspaceText text="Loading appointments…" /></p>}
        {offline && canViewAppointments && <p className={styles.message}><WorkspaceText text="Offline. Showing the last appointment update. Connect before responding." /></p>}
        {canViewAppointments && !canConfirm && page.items.some(item => item.actionable) && <p className={styles.message}><WorkspaceText text="View only. Ask someone with booking access to confirm." /></p>}
        {errors.map(item => <div key={item.key} role="alert" className={styles.message}><p className={styles.error}><WorkspaceText text={posUserMessage(item.message)} /></p>{item.code === "auth_required" ? <button type="button" className={styles.secondary} onClick={signIn}><WorkspaceText text="Open sign-in settings" /></button> : <button type="button" className={styles.secondary} disabled={offline || !!busy} onClick={() => { setActionError(null); void refresh(); }}><WorkspaceText text="Retry" /></button>}</div>)}
        {canViewAppointments && loaded && page.items.length === 0 && <p className={styles.message}><WorkspaceText text="No recent appointment updates." /></p>}
        {groups.map(group => group.items.length > 0 && <section key={group.title} aria-label={translate(group.title)}>
        <h3 className={styles.groupHeading}><WorkspaceText text={group.title} /></h3>
        <ul className={styles.list}>{group.items.map(item => {
          const start = new Date(item.startAt);
          const parts = Object.fromEntries(dates.link.formatToParts(start).map(part => [part.type, part.value]));
          const staff = item.staffNames.map(name => name.trim()).filter(Boolean).join(", ");
          const href = "/pos/portable/book?date=" + parts.year + "-" + parts.month + "-" + parts.day + "&bookingId=" + encodeURIComponent(item.bookingId) + (item.eventId ? "&counterEventId=" + encodeURIComponent(item.eventId) : "");
          return <li className={`${styles.item} ${styles.appointmentItem}`} key={item.id}>
            <div className={styles.details}>
              <strong dir="auto">{item.customerName.trim() || translate("Customer")}</strong>
              <time dateTime={item.startAt}><b>{dates.clock.format(start)}</b> · {dates.day.format(start)}</time>
              <p className={styles.staff}><span>{translate("Staff")}</span> <bdi>{staff || translate("Unassigned")}</bdi></p>
              {!item.actionable && <p className={styles.updateKind}><WorkspaceText text={counterAppointmentTitle(item.kind)} /></p>}
              <p>{item.serviceNames.join(", ") || translate("Appointment")}</p>
            </div>
            <div className={styles.footer}>
              {item.actionable && <button type="button" className={styles.confirm} disabled={!canConfirm || offline || !!busy} onClick={() => void confirm(item)}><WorkspaceText text={busy === item.id ? "Confirming…" : "Confirm"} /></button>}
              <Link className={styles.quietAction} href={href} aria-label={translate("View appointment")} onClick={close}><WorkspaceText text="View" /></Link>
              {!item.actionable && (!item.viewed ? <button type="button" className={styles.quietAction} disabled={offline || !!busy} onClick={() => void view(item)}><WorkspaceText text="Mark viewed" /></button> : <span className={styles.viewed}><WorkspaceText text="Viewed" /></span>)}
            </div>
          </li>;
        })}</ul></section>)}
        {canViewAppointments && page.cursor && <button type="button" className={styles.loadMore} disabled={offline || !!busy} onClick={() => void more()}><WorkspaceText text={busy === "page" ? "Loading…" : "Older appointment updates"} /></button>}
      </section>
      {scope && syncEnabled && <PortableSyncIndicator scope={scope} embedded expanded={open} onSummaryChange={localChanged} />}
    </section>
  </div>;
}
