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
  value?: T;
};
type DraftList<T> = SharedDraftRow<T>[] | { rows?: SharedDraftRow<T>[]; error?: string };

export function draftClock(value: string | number, timezone?: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: timezone });
}

/** The transport owns revision checks. A failed request never removes a visible draft. */
export function SharedDraftPicker<T>({ rows, load, open, remove, onChange, timezone }: {
  rows?: SharedDraftRow<T>[];
  load: () => Promise<DraftList<T>>;
  open: (row: SharedDraftRow<T>) => Promise<boolean | void>;
  remove: (row: SharedDraftRow<T>) => Promise<boolean | void>;
  onChange?: (rows: SharedDraftRow<T>[]) => void;
  timezone?: string;
}) {
  const __vt = useWorkspaceTranslation();
  const [loaded, setLoaded] = useState<SharedDraftRow<T>[]>([]);
  const [loading, setLoading] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(Boolean(rows));
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState<SharedDraftRow<T> | null>(null);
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
  const actionClass = "inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg border border-teal-700 bg-teal-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700";
  async function openRow(row: SharedDraftRow<T>) {
    if (pending.current) return;
    pending.current = true; readGeneration.current++; setBusy(row.id); setError("");
    try {
      if (await open(row) === false) throw new Error("Could not open this ticket. Your work has been kept.");
    } catch (cause) {
      if (alive.current) setError(cause instanceof Error ? cause.message : "Could not open this ticket. Your work has been kept.");
    } finally {
      pending.current = false;
      if (alive.current) setBusy(null);
    }
  }
  async function deleteRow(row: SharedDraftRow<T>) {
    if (pending.current) return;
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
  return <section aria-label={__vt("Draft tickets")} data-pos-shared-draft-picker>
    {error && !deleting && <p role="alert" className="my-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"><WorkspaceText text={error} /></p>}
    <ul className="divide-y divide-zinc-200">
      {visible.map(row => {
        const name = row.customerName?.trim() || "Walk-in ticket";
        const clock = draftClock(row.updatedAt, timezone);
        return <li key={row.id} className="py-4" data-pos-shared-draft={row.id}>
          <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2">
            <div className="flex min-w-0 items-baseline gap-2 font-semibold">
              {row.number !== undefined && <span className="shrink-0 text-xs font-medium text-zinc-500">#{row.number}</span>}
              <span className="truncate"><WorkspaceText text={name} /></span>
            </div>
            <button type="button" className={actionClass} disabled={busy !== null || Boolean(deleting)} onClick={() => void openRow(row)}>
              <WorkspaceText text={busy === row.id && !deleting ? "Opening…" : "Open ticket"} />
            </button>
            <details className="relative" onKeyDown={event => { if (event.key === "Escape") { event.currentTarget.open = false; event.stopPropagation(); } }}>
              <summary aria-label={__vt(`More actions for ${name}`)} className="grid min-h-11 min-w-11 cursor-pointer list-none place-items-center rounded-lg border border-zinc-200 text-zinc-600 [&::-webkit-details-marker]:hidden" onClick={event => { if (busy !== null || deleting) event.preventDefault(); }}><svg aria-hidden="true" className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg></summary>
              <div className="absolute right-0 top-12 z-10 min-w-48 rounded-lg border border-zinc-200 bg-white p-1 shadow-lg">
                <button type="button" className="min-h-11 w-full rounded-md px-3 text-left text-sm text-red-700 hover:bg-red-50" onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); setDeleting(row); }}><WorkspaceText text="Remove saved ticket" /></button>
              </div>
            </details>
          </div>
          <p className="mt-2 flex items-center gap-1.5 text-xs text-zinc-500"><svg aria-hidden="true" className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg><WorkspaceText text="Saved" />{clock && <time dateTime={new Date(row.updatedAt).toISOString()}>{clock}</time>}<span>·</span><WorkspaceText text="All devices" /><span className="ml-auto"><WorkspaceText text="Draft" /></span></p>
          {row.label && <p className="mt-2 text-sm text-zinc-800"><WorkspaceText text={row.label} /></p>}
          {row.detail && <p className="mt-1 text-xs text-zinc-500"><WorkspaceText text={row.detail} /></p>}
        </li>;
      })}
    </ul>
    {!visible.length && <p role="status" className="py-8 text-center text-sm text-zinc-500"><WorkspaceText text={!hasLoaded && loading ? "Loading saved tickets…" : hasLoaded ? "No saved tickets" : "Refresh to load saved tickets"} /></p>}
    <footer className="sticky bottom-0 flex items-center justify-between gap-2 border-t border-zinc-200 bg-white py-2 text-xs text-zinc-500"><WorkspaceText text="Draft tickets · All devices" /><button type="button" className="min-h-11 px-2 font-semibold text-teal-800 disabled:opacity-50" disabled={loading || busy !== null} onClick={() => void refresh()}><WorkspaceText text={loading ? "Refreshing…" : "Refresh"} /></button></footer>
    {deleting && createPortal(<div className="fixed inset-0 z-[96] grid place-items-center bg-black/40 p-4" onClick={() => { if (!pending.current) setDeleting(null); }}><section role="alertdialog" aria-modal="true" aria-label={__vt("Remove saved ticket?")} className="w-full max-w-md rounded-xl border border-red-200 bg-white p-5 shadow-xl" onClick={event => event.stopPropagation()} onKeyDown={event => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); if (!pending.current) setDeleting(null); }
      if (event.key === "Tab") {
        const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not([disabled])');
        const first = buttons[0], last = buttons[buttons.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    }}>
      <h3 className="font-semibold"><WorkspaceText text="Remove saved ticket?" /></h3>
      <p className="mt-2 text-sm text-zinc-600"><WorkspaceText text="This draft will be removed from all devices. This does not submit a payment." /></p>
      {error && <p role="alert" className="mt-3 text-sm text-red-700"><WorkspaceText text={error} /></p>}
      <div className="mt-4 flex justify-end gap-2"><button autoFocus type="button" disabled={busy !== null} className="min-h-11 rounded-lg border border-zinc-200 px-3 text-sm font-semibold" onClick={() => setDeleting(null)}><WorkspaceText text="Keep ticket" /></button><button type="button" disabled={busy !== null} className="min-h-11 rounded-lg bg-red-700 px-3 text-sm font-semibold text-white disabled:opacity-50" onClick={() => void deleteRow(deleting)}><WorkspaceText text={busy ? "Removing…" : "Remove ticket"} /></button></div>
    </section></div>, document.body)}
  </section>;
}
