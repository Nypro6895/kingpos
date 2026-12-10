"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { useNativeDialogNavigation, useOverlayPortalHost } from "@/components/overlay-dismissal";
import { useOverlayViewport } from "@/components/use-overlay-viewport";
import { managePortablePairAction } from "@/app/pos/portable-pairs-actions";
import type { PortablePairSummary } from "@/types/portable-pairs";

type IDAction = "signout" | "passcode" | "delete";
type Change = { pair: PortablePairSummary; action: IDAction; requestId: string };
type CreateAttempt = { accessId: string; passcode: string; requestId: string };
const canChange = (pair: PortablePairSummary, action: IDAction) => !pair.permanentlyLocked || action === "delete";
const confirmationTitle = (action: IDAction) => action === "signout" ? "Sign out ID" : action === "passcode" ? "Change passcode" : "Delete ID";
const description = (action: IDAction) => action === "signout"
  ? "Sign out every current POS and customer session of this ID, on every platform? The passcode stays the same. Anyone who knows it can sign in again. No saved work is moved to another ID."
  : action === "passcode"
    ? "Set a different 4-digit passcode and sign out every current POS and customer session of this ID, on every platform? The old passcode will stop working. Synced history is kept; local drafts do not automatically move between sessions."
    : "Delete this ID and sign out all its POS and customer sessions? Unsynced saved tickets and offline work can be lost and cannot be recovered through this ID. Synced tickets and transaction history are kept.";
const secondary = "min-h-12! px-1 py-3 text-left text-sm font-semibold text-orange-800 underline underline-offset-4 disabled:opacity-50";
const primary = "min-h-12! rounded-xl bg-orange-700 px-4 py-3 text-sm font-semibold text-white disabled:opacity-50";
const choice = secondary + " block w-full py-4! no-underline!";
const input = "mt-2 min-h-12 w-full rounded-xl border border-zinc-300 bg-white px-3 text-base text-zinc-950";

function OwnerIDSheet({ title, label, confirming, busy, onClose, children }: { title: string; label: string; confirming: boolean; busy: boolean; onClose: () => void; children: ReactNode }) {
  const t = useWorkspaceTranslation();
  const host = useOverlayPortalHost();
  const dialog = useRef<HTMLDialogElement>(null);
  useNativeDialogNavigation(dialog);
  useOverlayViewport(dialog, Boolean(host), "panel");
  useEffect(() => {
    if (!host) return;
    const before = document.activeElement as HTMLElement | null;
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => { element?.close(); if (before?.isConnected) before.focus({ preventScroll: true }); };
  }, [host]);
  if (!host) return null;
  return createPortal(<dialog ref={dialog} role={confirming ? "alertdialog" : "dialog"} aria-label={t(label)} aria-modal="true" aria-busy={busy}
    className="fixed inset-x-0 top-auto bottom-0 m-0 mx-auto max-h-[90dvh] w-full max-w-lg! overflow-y-auto overscroll-contain rounded-t-2xl border-0 bg-white p-0 text-zinc-950 shadow-xl backdrop:bg-black/40 sm:inset-0 sm:m-auto sm:rounded-2xl"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
    onClose={event => {
      // Effect replay can enqueue an old close event before this dialog reopens.
      if (!event.currentTarget.open) onClose();
    }}>
    <div className="grid gap-4 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
      <header className="flex items-start justify-between gap-4">
        <div className="min-w-0"><p className="text-sm text-zinc-600"><WorkspaceText text={label} /></p><h3 className="mt-1 break-all text-lg font-semibold">{title}</h3></div>
        <button type="button" className={secondary + " shrink-0"} disabled={busy} onClick={onClose}><WorkspaceText text="Close" /></button>
      </header>
      {children}
    </div>
  </dialog>, host);
}

/** Shared by hosted and bundled Owner settings; access belongs to an ID session. */
export function PortablePairSettings({ salonId, canManage = true }: { salonId: string; canManage?: boolean }) {
  return <PairSettingsBody key={salonId + ":" + canManage} salonId={salonId} canManage={canManage} />;
}

function PairSettingsBody({ salonId, canManage }: { salonId: string; canManage: boolean }) {
  const t = useWorkspaceTranslation();
  const [pairs, setPairs] = useState<PortablePairSummary[] | null>(null);
  const [accessId, setAccessId] = useState("");
  const [passcode, setPasscode] = useState("");
  const [newPasscode, setNewPasscode] = useState("");
  const [creating, setCreating] = useState(false);
  const [managedId, setManagedId] = useState<string | null>(null);
  const [change, setChange] = useState<Change | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const requestRevision = useRef(0);
  const mutating = useRef(false);
  const reading = useRef<number | null>(null);
  const mounted = useRef(true);
  const createAttempt = useRef<CreateAttempt | null>(null);
  const managedPair = pairs?.find(pair => pair.id === managedId);
  const activeChange = change && managedPair?.id === change.pair.id && canChange(managedPair, change.action) ? change : null;
  const sheetOpen = creating || Boolean(managedPair);

  useEffect(() => {
    mounted.current = true;
    let active = true;
    async function load(initial = false) {
      if (!canManage || !active || reading.current !== null || mutating.current) return;
      const ticket = ++requestRevision.current;
      reading.current = ticket;
      try {
        const result = await managePortablePairAction(salonId, { action: "list" });
        if (!active || ticket !== requestRevision.current) return;
        if (result.error) { if (initial) setError(result.error); }
        else { setPairs(result.pairs ?? []); if (initial) setError(""); }
      } catch { if (initial && active && ticket === requestRevision.current) setError("Connect to load Portable IDs."); }
      finally {
        if (reading.current === ticket) reading.current = null;
        // Activity retains state while effects are disconnected. The fresh read
        // also releases a busy indicator left by a request completed off-screen.
        if (initial && active && ticket === requestRevision.current && !mutating.current) setBusy(false);
      }
    }
    const refreshVisible = () => { if (document.visibilityState !== "hidden") void load(); };
    void load(true);
    const timer = setInterval(refreshVisible, 30000);
    window.addEventListener("focus", refreshVisible);
    document.addEventListener("visibilitychange", refreshVisible);
    return () => { active = false; mounted.current = false; reading.current = null; clearInterval(timer); window.removeEventListener("focus", refreshVisible); document.removeEventListener("visibilitychange", refreshVisible); };
  }, [salonId, canManage]);

  async function refresh() {
    if (mutating.current || reading.current !== null) return;
    const ticket = ++requestRevision.current;
    reading.current = ticket;
    setBusy(true); setError("");
    try {
      const result = await managePortablePairAction(salonId, { action: "list" });
      if (!mounted.current || ticket !== requestRevision.current) return;
      if (result.error) setError(result.error);
      else setPairs(result.pairs ?? []);
    } catch { if (mounted.current && ticket === requestRevision.current) setError("Connect to load Portable IDs."); }
    finally { if (reading.current === ticket) reading.current = null; if (mounted.current && ticket === requestRevision.current) setBusy(false); }
  }

  async function mutate(action: "create" | IDAction, selected?: Change) {
    if (mutating.current) return;
    const currentPair = selected ? pairs?.find(pair => pair.id === selected.pair.id) : undefined;
    if (selected && (!currentPair || !canChange(currentPair, selected.action))) { setError("This ID's status changed. Refresh the list."); return; }
    const pin = action === "create" ? passcode : newPasscode;
    if ((action === "create" || action === "passcode") && !/^[0-9]{4}$/.test(pin)) { setError("Enter a passcode with exactly 4 digits."); return; }
    let requestId = selected?.requestId;
    if (action === "create") {
      const value = accessId.trim();
      if (!createAttempt.current || createAttempt.current.accessId !== value || createAttempt.current.passcode !== pin) createAttempt.current = { accessId: value, passcode: pin, requestId: crypto.randomUUID() };
      requestId = createAttempt.current.requestId;
    }
    const ticket = ++requestRevision.current;
    mutating.current = true; setBusy(true); setError(""); setNotice("");
    try {
      const result = await managePortablePairAction(salonId, {
        action, requestId,
        ...(action === "create" ? { accessId: accessId.trim(), passcode: pin } : { keyId: selected!.pair.id, ...(action === "passcode" ? { passcode: pin } : {}) }),
      });
      if (!mounted.current || ticket !== requestRevision.current) return;
      if (result.error) { setError(result.error); return; }
      setPairs(result.pairs ?? []); setChange(null); setNewPasscode(""); setCreating(false); setManagedId(null);
      if (action === "create") { setAccessId(""); setPasscode(""); createAttempt.current = null; }
      setNotice(action === "create" ? "ID created. Use this ID and passcode for one POS and one customer screen." : action === "signout" ? "Sign-out completed. The passcode is unchanged." : action === "passcode" ? "Passcode change completed. Previous sessions were signed out." : "ID deleted. Synced ticket history is kept.");
    } catch { if (mounted.current && ticket === requestRevision.current) setError("Connect and retry this action, or refresh the ID list to check its result."); }
    finally {
      // Release the request guard even if Activity hid the page while awaiting.
      mutating.current = false;
      if (mounted.current && ticket === requestRevision.current) setBusy(false);
    }
  }

  function openChange(pair: PortablePairSummary, action: IDAction) { setChange({ pair, action, requestId: crypto.randomUUID() }); setNewPasscode(""); setError(""); }
  function closeSheet() { setCreating(false); setManagedId(null); setChange(null); setNewPasscode(""); setAccessId(""); setPasscode(""); createAttempt.current = null; setError(""); }
  function openCreate() { closeSheet(); setNotice(""); setCreating(true); }
  function openManage(pair: PortablePairSummary) { closeSheet(); setNotice(""); setManagedId(pair.id); }
  function updatePasscode(value: string) { const requestId = crypto.randomUUID(); setNewPasscode(value); setChange(current => current ? { ...current, requestId } : null); }
  function create(event: FormEvent<HTMLFormElement>) { event.preventDefault(); void mutate("create"); }
  function confirm(event: FormEvent<HTMLFormElement>) { event.preventDefault(); if (activeChange) void mutate(activeChange.action, activeChange); }

  if (!canManage) return <p><WorkspaceText text="You do not have permission to manage Portable IDs." /></p>;
  return <section className="grid gap-4" aria-label={t("Portable IDs")}>
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-lg font-semibold"><WorkspaceText text="Portable IDs" /></h2>
      <button className={primary} type="button" disabled={busy || pairs === null} onClick={openCreate}><span aria-hidden="true">+ </span><WorkspaceText text="Create ID" /></button>
    </header>
    {error && !sheetOpen && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800" role="alert"><WorkspaceText text={error} /></p>}
    {notice && <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800" role="status"><WorkspaceText text={notice} /></p>}
    <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-zinc-600"><p>{pairs !== null && <><span className="tabular-nums">{pairs.length}</span> <WorkspaceText text="IDs" /></>}</p><button type="button" className={secondary} disabled={busy} onClick={() => void refresh()}><WorkspaceText text="Refresh list" /></button></div>
    {pairs === null ? <p aria-busy={!error}><WorkspaceText text={error ? "The ID list could not load." : "Loading IDs…"} /></p> : !pairs.length ? <p className="py-4 text-sm text-zinc-600"><WorkspaceText text="No Portable IDs yet." /></p> : <div className="divide-y divide-zinc-200 border-y border-zinc-200">
      {pairs.map(pair => <article key={pair.id} className="py-4" aria-label={t("Portable ID") + " " + pair.accessId}>
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0"><h4 className="break-all text-base font-semibold">{pair.accessId}</h4>
            <dl className="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-sm text-zinc-600"><div className="flex flex-wrap gap-x-1"><dt>POS:</dt><dd><WorkspaceText text={pair.pos ? "Session assigned" : "No session"} /></dd></div><div className="flex flex-wrap gap-x-1"><dt><WorkspaceText text="Customer screen" />:</dt><dd><WorkspaceText text={pair.customer ? "Session assigned" : "No session"} /></dd></div></dl>
          </div>
          <button className={secondary + " shrink-0"} type="button" disabled={busy} onClick={() => openManage(pair)}><WorkspaceText text="Manage" /><span aria-hidden="true"> ›</span></button>
        </div>
        {pair.permanentlyLocked ? <p className="mt-2 w-fit rounded-md bg-red-50 px-2 py-1 text-sm text-red-800" role="status"><WorkspaceText text="Permanently locked" /></p> : pair.lockedUntil ? <p className="mt-2 text-sm text-amber-800" role="status"><WorkspaceText text="Sign-ins locked until" /> {new Date(pair.lockedUntil).toLocaleString()}</p> : (pair.lockRounds ?? 0) > 0 ? <p className="mt-2 text-sm text-amber-800"><WorkspaceText text="One previous lockout" /></p> : pair.isActive === false ? <p className="mt-2 text-sm text-zinc-600"><WorkspaceText text="Inactive ID" /></p> : null}
      </article>)}
    </div>}
    <p className="text-sm text-zinc-600"><WorkspaceText text="An assigned session does not necessarily mean it is online." /></p>
    {sheetOpen && <OwnerIDSheet title={creating ? t("Create ID") : managedPair!.accessId} label={creating ? "Create Portable ID" : activeChange ? confirmationTitle(activeChange.action) : "Manage Portable ID"} confirming={Boolean(activeChange)} busy={busy} onClose={closeSheet}>
      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800" role="alert"><WorkspaceText text={error} /></p>}
      {creating ? <form aria-label={t("Create Portable ID")} onSubmit={create} className="grid gap-4">
        <label className="text-sm font-medium"><WorkspaceText text="ID" /><input autoFocus className={input} aria-label={t("ID")} name="access_id" autoComplete="off" required minLength={3} maxLength={48} pattern={"[a-zA-Z0-9._\\-]{3,48}"} value={accessId} onChange={event => setAccessId(event.target.value)} disabled={busy || pairs === null} /></label>
        <label className="text-sm font-medium"><WorkspaceText text="4-digit passcode" /><input className={input} aria-label={t("4-digit passcode")} name="passcode" type="password" inputMode="numeric" autoComplete="new-password" required minLength={4} maxLength={4} pattern="[0-9]{4}" value={passcode} onChange={event => setPasscode(event.target.value)} disabled={busy || pairs === null} /></label>
        <div className="flex flex-wrap items-center justify-end gap-4"><button className={secondary} type="button" disabled={busy} onClick={closeSheet}><WorkspaceText text="Cancel" /></button><button className={primary} type="submit" disabled={busy || pairs === null}><WorkspaceText text={busy ? "Saving…" : "Create ID"} /></button></div>
      </form> : activeChange ? <form onSubmit={confirm} className="grid gap-4">
        <p className="text-sm"><WorkspaceText text={description(activeChange.action)} /></p>
        <p className="text-sm text-zinc-600"><WorkspaceText text="Offline devices receive sign-out when they reconnect." /></p>
        {(activeChange.action === "passcode" || activeChange.action === "signout") && (managedPair!.pairMode === false || managedPair!.legacy) && <p className="text-sm text-amber-900"><WorkspaceText text={activeChange.action === "signout" ? "Old counter connections will be disconnected. Use Change passcode once to prepare this old ID for one POS and one customer screen. Old local drafts will not be merged or transferred automatically." : "This old ID will also move to one POS and one customer screen. Old local drafts from different counters will not be merged or transferred automatically."} />{activeChange.action === "signout" && <><br /><WorkspaceText text="If its old passcode is not four digits, use Change passcode before signing in again." /></>}</p>}
        {activeChange.action === "passcode" && <label className="text-sm font-medium"><WorkspaceText text="New 4-digit passcode" /><input autoFocus className={input} aria-label={t("New 4-digit passcode")} type="password" inputMode="numeric" autoComplete="new-password" required minLength={4} maxLength={4} pattern="[0-9]{4}" value={newPasscode} onChange={event => updatePasscode(event.target.value)} disabled={busy} /></label>}
        <div className="flex flex-wrap items-center justify-end gap-4"><button autoFocus={activeChange.action !== "passcode"} className={secondary} type="button" disabled={busy} onClick={closeSheet}><WorkspaceText text="Cancel" /></button><button className={primary + (activeChange.action === "delete" ? " bg-red-700!" : "")} type="submit" disabled={busy}><WorkspaceText text={busy ? "Saving…" : confirmationTitle(activeChange.action)} /></button></div>
      </form> : managedPair && <>
        {managedPair.permanentlyLocked ? <p className="rounded-lg bg-red-50 p-3 text-sm text-red-800"><WorkspaceText text="Permanently locked. Delete this ID and create a new one. Changing the passcode cannot unlock it." /></p> : managedPair.lockedUntil ? <p className="rounded-lg bg-amber-50 p-3 text-sm"><WorkspaceText text="Sign-ins locked until" /> {new Date(managedPair.lockedUntil).toLocaleString()}. <WorkspaceText text="The owner was notified. Another five incorrect attempts after this lock expires will permanently lock the ID." /></p> : (managedPair.lockRounds ?? 0) > 0 ? <p className="text-sm text-amber-800"><WorkspaceText text="One lockout in the current cycle. Another five incorrect attempts will permanently lock this ID." /></p> : managedPair.isActive === false ? <p className="text-sm text-zinc-600"><WorkspaceText text="Inactive ID. Set a new passcode to use it again." /></p> : null}
        <div className="divide-y divide-zinc-200 border-y border-zinc-200">{!managedPair.permanentlyLocked && <><button type="button" aria-label={t("Sign out ID")} disabled={busy} onClick={() => openChange(managedPair, "signout")} className={choice}><WorkspaceText text="Sign out ID" /><span className="mt-1 block text-sm font-normal text-zinc-600"><WorkspaceText text="Sign out all sessions. Keep the passcode." /></span></button><button type="button" aria-label={t("Change passcode")} disabled={busy} onClick={() => openChange(managedPair, "passcode")} className={choice}><WorkspaceText text="Change passcode" /><span className="mt-1 block text-sm font-normal text-zinc-600"><WorkspaceText text="Set a new code and sign out all sessions." /></span></button></>}<button type="button" disabled={busy} onClick={() => openChange(managedPair, "delete")} className={choice + " text-red-700!"}><WorkspaceText text="Delete ID" /></button></div>
      </>}
    </OwnerIDSheet>}
  </section>;
}
