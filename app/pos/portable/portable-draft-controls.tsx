"use client";
import { useTransientOverlay } from "@/components/overlay-dismissal";

import {
  WorkspaceText,
  useWorkspaceTranslation,
} from "@/components/workspace-language";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ActionFeedback } from "@/components/action-feedback";
import { portableDeviceStorage } from "@/lib/portable-device-storage";
import { portableBusinessDate } from "@/lib/portable-business-day";
import { savedPosDraft } from "@/lib/held-pos-ticket";
import { draftClock } from "./shared-draft-picker";

export type SavedPortableDraft<T> = { id: string; at: number; label: string; value: T };
type Saved<T> = SavedPortableDraft<T>;
type OpenSharedOptions = { currentPreserved?: boolean };
type OpenShared<T> = (load: () => Promise<T | null>, options?: OpenSharedOptions) => Promise<boolean>;
function SharedTicketsSlot<T>({
  render,
  onOpen,
}: {
  render: (open: OpenShared<T>) => ReactNode;
  onOpen: OpenShared<T>;
}) {
  return render((load,options) => onOpen(load,options));
}
export function PortableDraftControls<T>({
  scope,
  businessDate,
  timezone,
  active,
  disabled = false,
  compact = false,
  menuBar = false,
  presentation,
  saveActionTarget,
  sharedOnly = false,
  value,
  label,
  reset,
  restore,
  leading,
  sharedTickets,
  sharedSummary,
  parkShared,
  resolveSaved,
  onSavedChange,
  migrateSaved,
}: {
  compact?: boolean;
  menuBar?: boolean;
  /** Two-pane keeps the same actions in quiet header links and its Saved drawer. */
  presentation?: "links";
  // undefined retains the inline layout; null waits for the receipt outlet.
  saveActionTarget?: HTMLElement | null;
  sharedOnly?: boolean;
  timezone?: string;
  sharedSummary?: { open: number; active?: number; ready?: number };
  // Accepted for older hosts; idle time no longer saves or clears a ticket.
  idleMinutes?: number;
  warningSeconds?: number;
  leading?: ReactNode;
  sharedTickets?:
    | ReactNode
    | ((
        open: OpenShared<T>,
      ) => ReactNode);
  scope: string;
  businessDate?: string;
  active: boolean;
  disabled?: boolean;
  activity: string;
  value: T;
  label: string;
  reset: () => Promise<unknown>;
  restore: (value: T) => boolean;
  onSavedChange?: (values: T[]) => void;
  migrateSaved?: (row: SavedPortableDraft<T>) => Promise<boolean>;
  parkShared?: () => Promise<boolean | null | { value: T }>;
  resolveSaved?: (value: T) => Promise<T | null>;
}) {
  const __vt = useWorkspaceTranslation();

  const key = `kingpos:parked-tickets:v1:${scope}`;
  const migrationEnabled = sharedOnly && Boolean(migrateSaved);
  const drawerId = useId();
  const drawer = useRef<HTMLElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const [saved, setSaved] = useState<Saved<T>[]>([]);
  const savedRows = useRef<Saved<T>[]>([]);
  const [pending, setPending] = useState<Saved<T> | null>(null);
  useTransientOverlay(() => setPending(null), Boolean(pending));
  const savedChange = useRef(onSavedChange);
  useEffect(() => {
    savedChange.current = onSavedChange;
  }, [onSavedChange]);
  useEffect(() => {
    savedChange.current?.(saved.map((row) => row.value));
  }, [saved]);
  const [open, setOpen] = useState(false);
  useTransientOverlay(() => setOpen(false), open);
  const [error, setError] = useState("");
  const parkingRef = useRef(false);
  const parkedValue = useRef(value);
  const opening = useRef(false);
  const [saving, setSaving] = useState(false);
  const [transferring, setTransferring] = useState(false);
  const [closedEdits, setClosedEdits] = useState<Saved<T>[]>([]);
  const [removingLocal, setRemovingLocal] = useState<Saved<T> | null>(null);
  useTransientOverlay(() => setRemovingLocal(null), Boolean(removingLocal));
  const [migrating, setMigrating] = useState(false);
  const [migrationTick, setMigrationTick] = useState(0);
  const migration = useRef(migrateSaved);
  const migrationAttempts = useRef(new Set<string>());
  useEffect(() => { migration.current = migrateSaved; }, [migrateSaved]);
  const transferFocus = useRef<HTMLDivElement>(null);
  const [confirmSharedOpen, setConfirmSharedOpen] = useState(false);
  const sharedOpenDecision = useRef<((confirmed: boolean) => void) | null>(null);
  function decideSharedOpen(confirmed: boolean) {
    const decide = sharedOpenDecision.current;
    sharedOpenDecision.current = null;
    setConfirmSharedOpen(false);
    if (!confirmed) setOpen(false);
    decide?.(confirmed);
  }
  useTransientOverlay(() => decideSharedOpen(false), confirmSharedOpen);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; sharedOpenDecision.current?.(false); };
  }, []);
  useEffect(() => {
    if (saving || transferring) transferFocus.current?.focus();
  }, [saving, transferring]);
  const current = useRef({ value, reset, restore, active, disabled, parkShared, label });
  useEffect(() => {
    current.current = { value, reset, restore, active, disabled, parkShared, label };
  }, [value, reset, restore, active, disabled, parkShared, label]);
  useEffect(() => {
    if (!open) return;
    const returnFocus = launcher.current;
    drawer.current?.focus();
    return () => { returnFocus?.focus(); };
  }, [open]);
  useEffect(() => {
    const retry = () => { migrationAttempts.current.clear(); setMigrationTick(t => t + 1); };
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, []);
  useEffect(() => {
    if (!open) { migrationAttempts.current.clear(); return; }
    if (!migrationEnabled || !navigator.onLine) return;
    let alive = true;
    const timer = setTimeout(() => {
      const candidates = savedRows.current.filter(row => !migrationAttempts.current.has(row.id));
      setMigrating(candidates.length > 0);
      if (!candidates.length) return;
      void (async () => {
        for (const row of candidates) {
          if (!alive) break;
          migrationAttempts.current.add(row.id);
          try {
            const acknowledged = await migration.current?.(row);
            // Preserve the device copy unless the server explicitly acknowledges it.
            if (acknowledged && alive) {
              const remaining = savedRows.current.filter(item => item.id !== row.id);
              portableDeviceStorage.setItem(key, JSON.stringify(remaining));
              savedRows.current = remaining;
              setSaved(remaining);
            }
          } catch {
            // A failed import remains available below for recovery and a later retry.
          }
        }
        if (alive) setMigrating(false);
      })();
    }, 0);
    return () => { alive = false; clearTimeout(timer); };
  }, [open, migrationEnabled, key, migrationTick]);
  useEffect(() => {
    let alive = true;
    queueMicrotask(() => {
      if (!alive) return;
      try {
        const archive = JSON.parse(
          portableDeviceStorage.getItem(
            `kingpos:closed-ticket-edits:v1:${scope}`,
          ) ?? "[]",
        );
        if (Array.isArray(archive)) setClosedEdits(archive);
      } catch {
        // Older native hosts do not expose the closed-edit archive namespace.
        // Its absence must not hide ordinary saved tickets.
        setClosedEdits([]);
      }
      try {
        const rows = JSON.parse(portableDeviceStorage.getItem(key) ?? "[]");
        if (Array.isArray(rows)) {
          const currentRows = rows.filter((row: Saved<T>) => !businessDate || !timezone || portableBusinessDate(timezone,row.at) === businessDate);
          savedRows.current = currentRows;
          setSaved(currentRows);
          setPending(null);
          if (currentRows.length !== rows.length) portableDeviceStorage.setItem(key,JSON.stringify(currentRows));
        }
      } catch {
        setError("Unable to read saved tickets.");
      }
    });
    return () => {
      alive = false;
    };
  }, [key, open, scope, businessDate, timezone]);
  function persist(rows: Saved<T>[]) {
    try {
      portableDeviceStorage.setItem(key, JSON.stringify(rows));
      savedRows.current = rows;
      setSaved(rows);
      setError("");
      return true;
    } catch {
      setError("Unable to save on this device. Your ticket is still open.");
      return false;
    }
  }
  async function park(openAfter = true): Promise<boolean> {
    if (current.current.disabled || parkingRef.current || !mounted.current) return false;
    parkingRef.current = true;
    setSaving(true);
    setError("");
    parkedValue.current = current.current.value;
    try {
      const share = current.current.parkShared;
      if (share) {
        const shared = await share();
        if (!mounted.current) return false;
        if (shared === false) {
          setOpen(false);
          setError(
            "Unable to save shared ticket. Your ticket is still open. Check the connection or refresh conflicting changes.",
          );
          return false;
        }
        if (shared === true || (shared && typeof shared === "object")) {
          if (typeof shared === "object") parkedValue.current = shared.value;
          const result = await current.current.reset();
          if (result === false || !mounted.current) return false;
          if (openAfter) setOpen(true);
          return true;
        }
      }
      if (sharedOnly) {
        setError("Unable to sync this draft. Your ticket is still open. Reconnect and try Save again.");
        return false;
      }
      // Save first; never clear the working receipt after a storage failure.
      if (
        !persist([
          ...savedRows.current,
          savedPosDraft(current.current.value, current.current.label),
        ])
      ) {
        return false;
      }
      return (await current.current.reset()) !== false;
    } catch {
      if (mounted.current) setError("Unable to save shared ticket. Your ticket is still open.");
      return false;
    } finally {
      parkingRef.current = false;
      if (mounted.current) setSaving(false);
    }
  }
  async function openShared(load: () => Promise<T | null>, options?: OpenSharedOptions): Promise<boolean> {
    // A same-ticket refresh may already have durably saved or archived the
    // current work. Do not park its stale revision a second time.
    if ((current.current.disabled && !options?.currentPreserved) || opening.current || parkingRef.current) return false;
    opening.current = true;
    setError("");
    let previous = current.current.active ? current.current.value : null;
    let parked = false;
    try {
      if (current.current.active && !options?.currentPreserved) {
        const confirmed = await new Promise<boolean>(resolve => {
          sharedOpenDecision.current = resolve;
          setConfirmSharedOpen(true);
        });
        if (!confirmed || current.current.disabled || !mounted.current) return false;
        setTransferring(true);
        if (!(await park(false))) return false;
        previous = parkedValue.current;
        parked = true;
      }
      setTransferring(true);
      // Fetch after saving: saving the old ticket may have changed this very
      // ticket's revision. Opening is a read, never a checkout or removal.
      const next = await load();
      if (!mounted.current) return false;
      if (!next || !current.current.restore(next)) {
        if (parked && previous) current.current.restore(previous);
        setError("Unable to open this ticket. Both tickets have been kept.");
        return false;
      }
      setOpen(false);
      setPending(null);
      setError("");
      return true;
    } catch {
      if (!mounted.current) return false;
      if (parked && previous) current.current.restore(previous);
      setError("Unable to open this ticket. Both tickets have been kept.");
      return false;
    } finally {
      opening.current = false;
      if (mounted.current) setTransferring(false);
    }
  }
  function handleOpenSaved(row: Saved<T>, currentTicket?: Saved<T>) {
    if (disabled || parkingRef.current) return;
    let rows = saved;
    if (currentTicket) {
      rows = [...saved, currentTicket];
      if (!persist(rows)) return;
    }
    if (!restore(row.value)) {
      setError("Unable to open this ticket. Both tickets have been kept.");
      return;
    }
    persist(rows.filter((item) => item.id !== row.id));
    setPending(null);
  }
  function openLocalSaved(row: Saved<T>) {
    if (migrating || disabled || parkingRef.current || opening.current) return;
    if (typeof sharedTickets === "function") {
      void openShared(async () => {
        const next = resolveSaved ? await resolveSaved(row.value) : row.value;
        if (!next) persist(savedRows.current.filter(item => item.id !== row.id));
        return next;
      }).then(ok => {
        if (ok) persist(savedRows.current.filter(item => item.id !== row.id));
      });
      return;
    }
    setOpen(false); setError("");
    if (active) { setPending(row); return; }
    handleOpenSaved(row);
  }
  const button =
    "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-zinc-200 bg-white px-4 py-2 text-sm font-semibold shadow-sm transition hover:-translate-y-0.5 hover:bg-zinc-50 hover:shadow-md active:translate-y-0 active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600";
  const saveAction = active ? (
    <button
      type="button"
      disabled={saving || disabled}
      aria-busy={saving}
      aria-label={__vt("Save for later")}
      data-pos-saved-save
      onClick={() => void park()}
      style={saveActionTarget !== undefined ? { minHeight: "calc(44px / var(--kiosk-auto-scale, 1))" } : undefined}
      className={saveActionTarget !== undefined
        ? "inline-flex min-h-11 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg px-2 py-2 text-sm font-semibold text-teal-800 underline-offset-4 transition hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
        : button + (menuBar ? " ml-auto !min-h-11 !rounded-lg !border-0 !px-3 !shadow-none text-teal-800" : " col-span-2 !min-h-10 !rounded-lg !shadow-none text-teal-800")}
    >
      <ActionFeedback pending={saving} pendingLabel="Saving…">
        {compact || saveActionTarget !== undefined ? <><svg aria-hidden="true" className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M4 4h13l3 3v13H4V4Zm4 0v6h8V4M8 20v-7h8v7"/></svg><WorkspaceText text={saving ? "Saving…" : "Save"}/></> : <WorkspaceText text={saving ? "Saving…" : "Save for later"} />}
      </ActionFeedback>
    </button>
  ) : null;
  return (
    <>
      {(saving || transferring) &&
        createPortal(
          <div
            ref={transferFocus}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="Saving and opening ticket"
            onKeyDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
            className="fixed inset-0 z-[200] grid place-items-center bg-black/40"
          >
            <p className="rounded-xl bg-white p-5 font-semibold">
              <WorkspaceText text="Saving and opening ticket…" />
            </p>
          </div>,
          document.body,
        )}
      <div className={presentation === "links" ? "flex min-h-11 items-center justify-end gap-2" : menuBar ? "flex flex-wrap items-center gap-1 border-y border-zinc-200 bg-white" : "grid grid-cols-2 gap-2"} data-pos-customer-shortcuts data-pos-draft-presentation={presentation} data-pos-draft-menu-bar={menuBar && presentation !== "links" || undefined} style={menuBar && presentation !== "links" ? { display: "flex", gap: 4, containerType: "inline-size", containerName: "pos-ticket-menus" } : undefined}>
        {leading}
        <button
          ref={launcher}
          type="button"
          data-pos-saved-launcher
          aria-label={__vt(
            sharedSummary
              ? `Saved tickets (${sharedSummary.open + saved.length})${sharedSummary.active ? ` · ${sharedSummary.active} in progress` : ""}`
              : `Saved tickets (${saved.length})`,
          )}
          aria-expanded={open}
          aria-controls={drawerId}
          title={__vt(`${(sharedSummary?.open ?? 0) + saved.length} saved tickets${sharedSummary?.active ? ` · ${sharedSummary.active} in progress` : ""}`)}
          disabled={saving || disabled || transferring}
          onClick={() => setOpen(!open)}
          className={presentation === "links" ? "inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1 bg-transparent p-0 text-xs font-medium text-teal-800 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-teal-700" : menuBar ? "flex min-h-12 min-w-0 items-center gap-2 border-b-2 px-3 text-left text-sm font-semibold text-zinc-800 transition hover:bg-teal-50 focus-visible:outline-2 focus-visible:outline-teal-700" : "flex min-h-20 min-w-0 items-center gap-3 rounded-xl border border-zinc-200 bg-zinc-50/70 px-3 text-left transition hover:border-teal-300 hover:bg-teal-50 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-teal-700"}
          style={menuBar && presentation !== "links" ? { minHeight: "3.5rem", padding: "8px 12px", gap: 8, borderRadius: 0, borderWidth: "0 0 2px", borderColor: open ? "#0f766e" : "transparent", background: open ? "#f0fdfa" : "transparent" } : undefined}
        >
          {!menuBar && presentation !== "links" && <svg
            aria-hidden="true"
            className="h-5 w-5 shrink-0 text-teal-800"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
          >
            <path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3Zm3 5h6m-6 4h6" />
          </svg>}
          <span data-pos-saved-copy className="min-w-0">
            <span className={presentation === "links" ? "text-xs font-medium" : "block text-sm font-semibold"}>
              <WorkspaceText text={presentation === "links" || compact || menuBar ? "Saved" : "Saved tickets"} />
            </span>
            {!menuBar && presentation !== "links" && <span data-pos-saved-summary className="mt-1 block text-xs text-zinc-500">
              <WorkspaceText
                text={
                  sharedSummary
                    ? `${sharedSummary.open} drafts${saved.length ? ` · ${saved.length} on device` : ""}`
                    : sharedTickets
                      ? "Draft tickets"
                      : saved.length
                        ? `${saved.length} saved`
                        : "None saved"
                }
              />
            </span>}
          </span>
          {(menuBar || compact || presentation === "links") && <span data-pos-saved-count aria-hidden="true" className={presentation === "links" ? "tabular-nums" : menuBar ? "min-w-5 rounded bg-teal-50 px-1.5 py-0.5 text-center text-xs tabular-nums text-teal-900" : "hidden"}>{(sharedSummary?.open ?? 0) + saved.length}</span>}
          {menuBar && presentation !== "links" && <svg aria-hidden="true" data-pos-ticket-menu-chevron className="h-3.5 w-3.5 text-zinc-500" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="m4 6 4 4 4-4"/></svg>}
        </button>
        {presentation !== "links" && saveActionTarget === undefined ? saveAction : null}
      </div>
      {presentation !== "links" && saveActionTarget ? createPortal(saveAction, saveActionTarget) : null}
      {error && !pending && (
        <p role="alert" className="text-sm text-red-700">
          <WorkspaceText text={error} />
        </p>
      )}
      {open &&
        createPortal(
          <div
            className="fixed inset-0 z-[85] bg-black/20"
            onClick={() => setOpen(false)}
          >
            <section
              ref={drawer}
              data-pos-saved-drawer
              id={drawerId}
              tabIndex={-1}
              role="dialog"
              aria-modal="true"
              aria-label={__vt("Saved tickets")}
              className="fixed bottom-4 left-4 top-[88px] flex w-[min(560px,calc(100vw-32px))] flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-2xl outline-none"
              onClick={(event) => event.stopPropagation()}
              onKeyDown={event => {
                if (event.key === "Escape" && !saving && !transferring && !removingLocal) { event.stopPropagation(); setOpen(false); }
                if (event.key === "Tab") {
                  const nodes = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]),summary,[href],input:not([disabled]),[tabindex="0"]')).filter(node => node.getClientRects().length > 0);
                  const first = nodes[0], last = nodes[nodes.length - 1];
                  if (event.shiftKey && (document.activeElement === first || document.activeElement === event.currentTarget)) { event.preventDefault(); last?.focus(); }
                  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
                }
              }}
            >
              <header className={presentation === "links" ? "flex flex-wrap items-center justify-between gap-2 border-b px-5 py-3" : "flex items-center justify-between border-b px-5 py-3"}>
                <div><h2 className="font-semibold"><WorkspaceText text="Saved tickets" /></h2>{!menuBar && <><p className="mt-1 text-xs text-zinc-500"><WorkspaceText text={sharedOnly ? "Saved tickets · All devices" : "Saved tickets"} /></p>{Boolean(sharedSummary?.active) && <p className="mt-1 text-xs text-zinc-500"><WorkspaceText text={`${sharedSummary?.active} in progress · Available for recovery`} /></p>}</>}</div>
                {presentation === "links" ? saveAction : null}
                <button
                  type="button"
                  className={button}
                  onClick={() => setOpen(false)}
                >
                  <WorkspaceText text="Close" />
                </button>
              </header>
              <div className="min-h-0 flex-1 overflow-auto px-4">
                {migrating && <p role="status" className="py-3 text-xs text-teal-800"><WorkspaceText text="Syncing older saved tickets. Device copies are kept until synced." /></p>}
                {typeof sharedTickets === "function" ? (
                  <SharedTicketsSlot
                    render={sharedTickets}
                    onOpen={openShared}
                  />
                ) : (
                  sharedTickets
                )}
                {sharedTickets && saved.length > 0 && (
                  <h3 className="mt-4 font-semibold">
                    <WorkspaceText text="On this device" />
                  </h3>
                )}
                {closedEdits.length > 0 && (
                  <section className="mt-4 rounded border border-amber-200 p-3">
                    <h3 className="font-semibold">
                      Closed ticket edits · Read only
                    </h3>
                    {closedEdits.map((row) => (
                      <details key={row.id} className="py-2">
                        <summary>
                          {row.label} · {draftClock(row.at, timezone)}
                        </summary>
                        <ClosedEditsSummary value={row.value} />
                      </details>
                    ))}
                  </section>
                )}
                <ul className="divide-y">
                  {saved.length === 0
                    ? !sharedTickets && (
                        <li className="py-6 text-center text-sm text-zinc-500">
                          <WorkspaceText text="No saved tickets" />
                        </li>
                      )
                    : saved.map((row) => (
                        <li
                          key={row.id}
                          className="py-4"
                        >
                          <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2">
                            <span className="truncate text-sm font-semibold"><WorkspaceText text={row.label} /></span>
                          <button
                            type="button"
                            disabled={migrating || disabled || saving || transferring}
                            className="min-h-11 rounded-lg border border-teal-700 bg-teal-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
                            onClick={() => openLocalSaved(row)}
                          >
                            <WorkspaceText text="Open ticket" />
                          </button>
                          <details className="relative" onKeyDown={event => { if (event.key === "Escape") { event.currentTarget.open = false; event.stopPropagation(); } }}>
                            <summary aria-label={__vt(`More actions for ${row.label}`)} className="grid min-h-11 min-w-11 cursor-pointer list-none place-items-center rounded-lg border border-zinc-200 text-zinc-600 [&::-webkit-details-marker]:hidden" onClick={event => { if (migrating || disabled || saving || transferring) event.preventDefault(); }}><svg aria-hidden="true" className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg></summary>
                            <div className="absolute right-0 top-12 z-10 min-w-48 rounded-lg border border-zinc-200 bg-white p-1 shadow-lg"><button type="button" className="min-h-11 w-full rounded-md px-3 text-left text-sm text-red-700 hover:bg-red-50" onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); setRemovingLocal(row); }}><WorkspaceText text="Remove saved ticket" /></button></div>
                          </details>
                          </div>
                          <p className="mt-2 flex items-center gap-1.5 text-xs text-zinc-500"><WorkspaceText text="Saved" /> <time>{draftClock(row.at, timezone)}</time><span>·</span><WorkspaceText text="On this device" /><span className="ml-auto"><WorkspaceText text="Draft" /></span></p>
                        </li>
                      ))}
                </ul>
              </div>
            </section>
          </div>,
          document.body,
        )}
      {removingLocal && createPortal(<div className="fixed inset-0 z-[95] grid place-items-center bg-black/40 p-4" onClick={() => setRemovingLocal(null)}>
        <section role="alertdialog" aria-modal="true" aria-label={__vt("Remove saved ticket?")} className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl" onClick={event => event.stopPropagation()} onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); setRemovingLocal(null); } }}>
          <h3 className="font-semibold"><WorkspaceText text="Remove saved ticket?" /></h3>
          <p className="mt-2 text-sm text-zinc-600"><WorkspaceText text="This removes the saved draft on this device. It does not submit a payment." /></p>
          <div className="mt-5 flex justify-end gap-2"><button autoFocus type="button" className={button} onClick={() => setRemovingLocal(null)}><WorkspaceText text="Keep ticket" /></button><button type="button" disabled={migrating} className={button + " text-red-700"} onClick={() => { if (persist(savedRows.current.filter(row => row.id !== removingLocal.id))) setRemovingLocal(null); }}><WorkspaceText text="Remove ticket" /></button></div>
        </section>
      </div>, document.body)}
      {confirmSharedOpen && createPortal(
        <div className="fixed inset-0 z-[95] grid place-items-center bg-black/40 p-4" onClick={() => decideSharedOpen(false)}>
          <section
            role="alertdialog"
            aria-modal="true"
            aria-label={__vt("Save current ticket before opening another?")}
            className="max-h-full w-full max-w-md overflow-auto rounded-xl bg-white p-5 shadow-xl"
            onClick={event => event.stopPropagation()}
            onKeyDown={event => {
              if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); decideSharedOpen(false); }
              if (event.key === "Tab") {
                const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not([disabled])');
                const first = buttons[0], last = buttons[buttons.length - 1];
                if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
                if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
              }
            }}
          >
            <h2 className="font-semibold"><WorkspaceText text="Save current ticket before opening another?" /></h2>
            <p className="mt-2 text-sm text-zinc-600"><WorkspaceText text="Your current ticket has unfinished work. Save it for later to open the other ticket, or keep editing." /></p>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button autoFocus type="button" className={button} onClick={() => decideSharedOpen(false)}><WorkspaceText text="Keep editing" /></button>
              <button type="button" disabled={disabled} className={button.replace("bg-white", "bg-teal-700").replace("hover:bg-zinc-50", "hover:bg-teal-800") + " border-teal-700 text-white"} onClick={() => decideSharedOpen(true)}><WorkspaceText text="Save and open" /></button>
            </div>
          </section>
        </div>, document.body,
      )}
      {pending &&
        createPortal(
          <div className="fixed inset-0 z-[95] grid place-items-center bg-black/40 p-4">
            <section
              role="dialog"
              aria-modal="true"
              aria-label={__vt("Open saved ticket")}
              className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"
            >
              <h2 className="text-lg font-semibold">
                <WorkspaceText text="Keep the current ticket?" />
              </h2>
              <p className="mb-5 mt-2 text-sm text-zinc-600">
                <WorkspaceText text="Save it for later, or reset it to open the saved ticket." />
              </p>
              {error && (
                <p role="alert" className="mb-4 text-sm text-red-700">
                  <WorkspaceText text={error} />
                </p>
              )}
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  disabled={saving || disabled}
                  className={button + " text-red-700"}
                  onClick={() => handleOpenSaved(pending)}
                >
                  <WorkspaceText text="Reset" />
                </button>
                <button
                  type="button"
                  className={button}
                  onClick={() => {
                    setPending(null);
                    setError("");
                  }}
                >
                  <WorkspaceText text="Keep editing" />
                </button>
                <button
                  type="button"
                  disabled={saving || disabled}
                  className={
                    button
                      .replace("bg-white", "bg-orange-600")
                      .replace("hover:bg-zinc-50", "hover:bg-orange-700") +
                    " text-white"
                  }
                  onClick={() =>
                    handleOpenSaved(pending, {
                      id: crypto.randomUUID(),
                      at: Date.now(),
                      label,
                      value: current.current.value,
                    })
                  }
                >
                  <WorkspaceText text="Save and open" />
                </button>
              </div>
            </section>
          </div>,
          document.body,
        )}
    </>
  );
}

function ClosedEditsSummary({ value }: { value: unknown }) {
  const v = value as {
    note?: string;
    draft?: { note?: string };
    lines?: {
      serviceLabel?: string;
      service_label?: string;
      staffName?: string;
      staff_name?: string;
      total?: number;
      amount?: number;
    }[];
  };
  return (
    <div className="text-sm">
      {v.lines?.map((l, i) => (
        <p key={i}>
          {l.serviceLabel ?? l.service_label} · {l.staffName ?? l.staff_name} ·
          ${l.total ?? l.amount}
        </p>
      ))}
      {(v.note || v.draft?.note) && <p>{v.note || v.draft?.note}</p>}
    </div>
  );
}
