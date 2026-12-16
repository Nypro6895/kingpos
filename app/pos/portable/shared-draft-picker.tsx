"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { useTransientOverlay } from "@/components/overlay-dismissal";

export type SharedDraftRow<T> = {
  id: string;
  revision: number;
  number?: number | string;
  customerName?: string | null;
  label: string;
  detail?: string;
  updatedAt: string | number;
  state?: "active" | "saved";
  isCurrent?: boolean;
  value?: T;
};
type DraftList<T> = SharedDraftRow<T>[] | { rows?: SharedDraftRow<T>[]; error?: string };

export function draftClock(value: string | number, timezone?: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: timezone });
}

/** The transport owns revision checks. A failed request never removes a visible draft. */
export function SharedDraftPicker<T>({ rows, load, open, remove, onChange, timezone, presentation = "default" }: {
  rows?: SharedDraftRow<T>[];
  load: () => Promise<DraftList<T>>;
  open: (row: SharedDraftRow<T>) => Promise<boolean | void>;
  remove: (row: SharedDraftRow<T>) => Promise<boolean | void>;
  onChange?: (rows: SharedDraftRow<T>[]) => void;
  timezone?: string;
  presentation?: "default" | "portable";
}) {
  const __vt = useWorkspaceTranslation();
  const compact = presentation === "portable";
  const [loaded, setLoaded] = useState<SharedDraftRow<T>[]>([]);
  const [loading, setLoading] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(Boolean(rows));
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState<SharedDraftRow<T> | null>(null);
  const deletionFocus = useRef<HTMLElement>(null);
  const pending = useRef(false);
  const refreshing = useRef(false);
  const refreshAgain = useRef(false);
  const readGeneration = useRef(0);
  const alive = useRef(true);
  const transport = useRef({ load, onChange });
  useEffect(() => { transport.current = { load, onChange }; }, [load, onChange]);
  useTransientOverlay(() => setDeleting(null), Boolean(deleting));
  const refresh = useCallback(async function runRefresh() {
    if (pending.current) return false;
    if (refreshing.current) { refreshAgain.current = true; return false; }
    refreshing.current = true;
    const generation = ++readGeneration.current;
    setLoading(true);
    try {
      const result = await transport.current.load();
      const next = Array.isArray(result) ? result : result.rows;
      if (!Array.isArray(next) || (!Array.isArray(result) && result.error))
        throw new Error(!Array.isArray(result) ? result.error || "Could not refresh saved tickets." : "Could not refresh saved tickets.");
      if (alive.current && generation === readGeneration.current) {
        setLoaded(next);
        setHasLoaded(true);
        setError("");
        transport.current.onChange?.(next);
      }
      return true;
    } catch (cause) {
      if (alive.current && generation === readGeneration.current) setError(cause instanceof Error ? cause.message : "Reconnect to refresh saved tickets.");
      return false;
    } finally {
      refreshing.current = false;
      if (alive.current) setLoading(false);
      if (refreshAgain.current && alive.current && !pending.current) {
        refreshAgain.current = false;
        void runRefresh();
      }
    }
  }, []);
  useEffect(() => {
    alive.current = true;
    const first = setTimeout(() => { void refresh(); }, 0);
    const wake = () => { if (navigator.onLine) void refresh(); };
    const timer = setInterval(() => { if (document.visibilityState === "visible") wake(); }, 15000);
    window.addEventListener("online", wake);
    window.addEventListener("focus", wake);
    return () => {
      alive.current = false;
      clearTimeout(first); clearInterval(timer);
      window.removeEventListener("online", wake); window.removeEventListener("focus", wake);
    };
  }, [refresh]);
  const visible = rows ?? loaded;
  const saved = visible.filter(row => row.state !== "active");
  const inProgress = visible.filter(row => row.state === "active");
  const actionClass = "inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg border border-teal-700 bg-teal-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700";
  async function openRow(row: SharedDraftRow<T>) {
    if (pending.current) return;
    pending.current = true; readGeneration.current++; setBusy(row.id); setError("");
    try {
      // The owning controls also return false when the user keeps editing.
      // They display save/restore failures; cancellation is not an error.
      await open(row);
    } catch (cause) {
      if (alive.current) setError(cause instanceof Error ? cause.message : "Could not open this ticket. Your work has been kept.");
    } finally {
      pending.current = false;
      if (alive.current) setBusy(null);
    }
  }
  async function deleteRow(row: SharedDraftRow<T>) {
    if (pending.current) return;
    // Keep Escape/Tab inside this dialog while its buttons become disabled.
    deletionFocus.current?.focus();
    pending.current = true; readGeneration.current++; setBusy(row.id); setError("");
    let acknowledged = false;
    try {
      if (await remove(row) === false) throw new Error("Could not remove this ticket. Refresh and try again.");
      acknowledged = true;
      if (alive.current) setDeleting(null);
    } catch (cause) {
      if (alive.current) setError(cause instanceof Error ? cause.message : "Could not remove this ticket. Reconnect and try again.");
    } finally {
      pending.current = false;
      if (alive.current) setBusy(null);
    }
    if (acknowledged && alive.current) await refresh();
  }
  return <section aria-label={__vt("Draft tickets")} data-pos-shared-draft-picker data-pos-draft-presentation={presentation}>
    {compact && <p className="border-b border-zinc-200 py-2 text-xs text-zinc-500"><WorkspaceText text="All POS devices" /></p>}
    {error && !deleting && <p role="alert" className="my-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"><WorkspaceText text={error} /></p>}
    {!compact && inProgress.length > 0 && <p className="my-3 text-xs text-zinc-500"><WorkspaceText text="In-progress tickets sync for recovery. Use Save for later to mark a ticket as saved." /></p>}
    {([{ state: "saved", title: compact ? "Saved" : "Saved for later", rows: saved }, { state: "active", title: "In progress", rows: inProgress }] as const).map(group => group.rows.length > 0 && <section key={group.state} aria-label={__vt(group.title)} data-pos-draft-group={group.state}>
      {(!compact || inProgress.length > 0) && <h3 className="border-b border-zinc-200 py-2 text-xs font-semibold text-zinc-600"><WorkspaceText text={group.title} /><span className="ml-2">{group.rows.length}</span></h3>}
      <ul className="divide-y divide-zinc-200">
      {group.rows.map(row => {
        const name = row.customerName?.trim() || (compact ? "Walk-in" : "Walk-in ticket");
        const clock = draftClock(row.updatedAt, timezone);
        const openAction = <button type="button" className={actionClass} disabled={busy !== null || Boolean(deleting)} onClick={() => void openRow(row)}>
          <WorkspaceText text={busy === row.id && !deleting ? "Opening…" : compact ? "Open" : "Open ticket"} />
        </button>;
        const menu = <details className="relative" onKeyDown={event => { if (event.key === "Escape") { event.currentTarget.open = false; event.stopPropagation(); } }}>
              <summary aria-label={__vt(`More actions for ${name}`)} className="grid min-h-11 min-w-11 cursor-pointer list-none place-items-center rounded-lg border border-zinc-200 text-zinc-600 [&::-webkit-details-marker]:hidden" onClick={event => { if (busy !== null || deleting) event.preventDefault(); }}><svg aria-hidden="true" className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg></summary>
              <div className="absolute right-0 top-12 z-10 min-w-48 rounded-lg border border-zinc-200 bg-white p-1 shadow-lg">
                <button type="button" className="min-h-11 w-full rounded-md px-3 text-left text-sm text-red-700 hover:bg-red-50" onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); setDeleting(row); }}><WorkspaceText text={row.state === "active" ? "Remove in-progress ticket" : "Remove saved ticket"} /></button>
              </div>
            </details>;
        const identity = <div className="flex min-w-0 items-baseline gap-2 font-semibold">
          {row.number !== undefined && <span className="shrink-0 text-xs font-medium text-zinc-500">#{row.number}</span>}
          <span className="truncate"><WorkspaceText text={name} /></span>
        </div>;
        return <li key={row.id} className={compact ? "grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2 py-3" : "py-4"} data-pos-shared-draft={row.id}>
          {compact ? <>
            <div className="min-w-0">
              {identity}
              {row.label && <p className="mt-1 line-clamp-2 break-words text-sm text-zinc-800" title={__vt(row.label)}><WorkspaceText text={row.label} /></p>}
              <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500">
                {clock && <time dateTime={new Date(row.updatedAt).toISOString()}>{clock}</time>}
                {row.isCurrent && <span className="font-medium text-teal-800"><WorkspaceText text="Open here" /></span>}
              </p>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1">
              {row.detail && <p className="text-right text-sm font-medium tabular-nums text-zinc-800"><WorkspaceText text={row.detail.replace(/^Estimated\b/, "Est.")} /></p>}
              <div className="flex items-center gap-1">{openAction}{menu}</div>
            </div>
          </> : <>
            <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2">{identity}{openAction}{menu}</div>
            <p className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-zinc-500"><svg aria-hidden="true" className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg><WorkspaceText text={row.state === "active" ? "Synced" : "Saved"} />{clock && <time dateTime={new Date(row.updatedAt).toISOString()}>{clock}</time>}<span>·</span><WorkspaceText text="All devices" /><span className="ml-auto"><WorkspaceText text={row.state === "active" ? "In progress" : "Saved for later"} /></span></p>
            {row.isCurrent && <p className="mt-1 text-xs font-medium text-teal-800"><WorkspaceText text="Open on this device" /></p>}
            {row.label && <p className="mt-2 break-words text-sm text-zinc-800"><WorkspaceText text={row.label} /></p>}
            {row.detail && <p className="mt-1 break-words text-xs text-zinc-500"><WorkspaceText text={row.detail} /></p>}
          </>}
        </li>;
      })}
      </ul>
    </section>)}
    {!saved.length && inProgress.length > 0 && <p role="status" className="py-3 text-sm text-zinc-500"><WorkspaceText text={compact ? "No saved tickets" : "No tickets saved for later"} /></p>}
    {!visible.length && <p role="status" className="py-8 text-center text-sm text-zinc-500"><WorkspaceText text={!hasLoaded && loading ? "Loading saved tickets…" : hasLoaded ? "No saved tickets" : "Refresh to load saved tickets"} /></p>}
    <footer className={`sticky bottom-0 flex items-center ${compact ? "justify-end" : "justify-between"} gap-2 border-t border-zinc-200 bg-white py-2 text-xs text-zinc-500`}>{!compact && <WorkspaceText text="Tickets · All devices" />}<button type="button" className="min-h-11 px-2 font-semibold text-teal-800 disabled:opacity-50" disabled={loading || busy !== null} onClick={() => void refresh()}><WorkspaceText text={loading ? "Refreshing…" : "Refresh"} /></button></footer>
    {deleting && createPortal(<div className="fixed inset-0 z-[96] grid place-items-center bg-black/40 p-4" onClick={() => { if (!pending.current) setDeleting(null); }}><section ref={deletionFocus} tabIndex={-1} role="alertdialog" aria-modal="true" aria-label={__vt(deleting.state === "active" ? "Remove in-progress ticket?" : "Remove saved ticket?")} className="w-full max-w-md rounded-xl border border-red-200 bg-white p-5 shadow-xl" onClick={event => event.stopPropagation()} onKeyDown={event => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); if (!pending.current) setDeleting(null); }
      if (event.key === "Tab") {
        const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not([disabled])');
        const first = buttons[0], last = buttons[buttons.length - 1];
        if (!first) { event.preventDefault(); return; }
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    }}>
      <h3 className="font-semibold"><WorkspaceText text={deleting.state === "active" ? "Remove in-progress ticket?" : "Remove saved ticket?"} /></h3>
      <p className="mt-2 text-sm text-zinc-600"><WorkspaceText text="This draft will be removed from all devices. This does not submit a payment." /></p>
      {error && <p role="alert" className="mt-3 text-sm text-red-700"><WorkspaceText text={error} /></p>}
      <div className="mt-4 flex justify-end gap-2"><button autoFocus type="button" disabled={busy !== null} className="min-h-11 rounded-lg border border-zinc-200 px-3 text-sm font-semibold" onClick={() => setDeleting(null)}><WorkspaceText text="Keep ticket" /></button><button type="button" disabled={busy !== null} className="min-h-11 rounded-lg bg-red-700 px-3 text-sm font-semibold text-white disabled:opacity-50" onClick={() => void deleteRow(deleting)}><WorkspaceText text={busy ? "Removing…" : "Remove ticket"} /></button></div>
    </section></div>, document.body)}
  </section>;
}
