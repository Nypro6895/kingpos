"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { WorkspaceText } from "@/components/workspace-language";

const subscribePortal = () => () => {};
const portalHost = () => document.body;
const serverPortalHost = () => null;

export function DraftRegistrationRecovery({ required, candidates, recover, choose }: {
  required: boolean;
  candidates: { key: string; savedAt: number }[];
  recover: () => Promise<void>;
  choose: (key: string) => void;
}) {
  const host = useSyncExternalStore(subscribePortal, portalHost, serverPortalHost);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const available = required || candidates.length > 0;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (reviewing && available) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) dialog.close();
    return () => { if (dialog.open) dialog.close(); };
  }, [reviewing, available, host]);
  useEffect(() => { if (busy && dialogRef.current?.open) dialogRef.current.focus(); }, [busy]);

  if (!available) return null;

  async function allowSync() {
    if (busy) return;
    setBusy(true);
    setError("");
    try { await recover(); setReviewing(false); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Recovery failed. Your draft has been kept."); }
    finally { setBusy(false); }
  }

  return <>
    <section data-pos-draft-recovery-banner role="status" className="flex min-h-12 shrink-0 items-center gap-3 border-b border-amber-300 bg-amber-50 px-3 py-1 text-sm text-zinc-950">
      <p className="min-w-0 flex-1 font-medium leading-5"><WorkspaceText text="Saved draft from an earlier POS session" /></p>
      <button type="button" aria-label="Review this saved draft" className="min-h-11 shrink-0 rounded-lg border border-amber-700 bg-white px-3 font-semibold text-zinc-950" onClick={() => { setError(""); setReviewing(true); }}><WorkspaceText text="Review" /></button>
    </section>
    {host && createPortal(<dialog ref={dialogRef} tabIndex={-1} aria-label="Review saved draft" className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-2xl border border-zinc-300 bg-white p-5 text-zinc-950 shadow-xl backdrop:bg-black/30"
      onCancel={event => { if (busy) event.preventDefault(); }}
      onClose={() => setReviewing(false)}
      onKeyDown={event => {
        if (event.key !== "Tab") return;
        const dialog = event.currentTarget;
        const controls = [...dialog.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex]:not([tabindex="-1"])')].filter(node => node.getClientRects().length > 0);
        const first = controls[0], last = controls[controls.length - 1];
        if (!first) { event.preventDefault(); dialog.focus(); }
        else if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
      }}
      onClick={event => {
        if (busy || event.target !== event.currentTarget) return;
        const rect = event.currentTarget.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) setReviewing(false);
      }}>
      <div className="mb-4 flex items-start justify-between gap-4">
        <h2 className="text-lg font-semibold"><WorkspaceText text="Review saved draft" /></h2>
        <button type="button" disabled={busy} aria-label="Close saved draft review" className="min-h-11 shrink-0 rounded-lg border border-zinc-300 px-3 font-semibold disabled:opacity-50" onClick={() => setReviewing(false)}><WorkspaceText text="Close" /></button>
      </div>
      <p className="text-sm leading-6"><WorkspaceText text="Your original saved copy will be kept. Review the draft shown in POS before allowing this session to sync it." /></p>
      {candidates.length > 0 && <ul className="mt-4 space-y-2">{candidates.map(candidate => <li key={candidate.key}>
        <button type="button" disabled={busy} className="min-h-11 w-full rounded-lg border border-zinc-300 px-3 py-2 text-left font-medium disabled:opacity-50" onClick={() => {
          try { choose(candidate.key); setReviewing(false); }
          catch (cause) { setError(cause instanceof Error ? cause.message : "The saved draft could not be opened. Its original copy has been kept."); }
        }}><WorkspaceText text="Open saved draft" /> · {new Date(candidate.savedAt).toLocaleString()}</button>
      </li>)}</ul>}
      {required && <>
        <p className="mt-4 text-sm leading-6"><WorkspaceText text="Draft sync keeps this ticket unfinished." /></p>
        <button type="button" disabled={busy} className="mt-4 min-h-11 w-full rounded-lg bg-teal-800 px-4 font-semibold text-white disabled:opacity-50" onClick={() => void allowSync()}><WorkspaceText text={busy ? "Allowing draft sync…" : "Allow draft sync"} /></button>
      </>}
      <button type="button" disabled={busy} className="mt-3 min-h-11 w-full rounded-lg border border-zinc-300 px-4 font-semibold disabled:opacity-50" onClick={() => setReviewing(false)}><WorkspaceText text="Keep saved for later" /></button>
      {error && <p role="alert" className="mt-4 text-sm leading-6 text-red-800"><WorkspaceText text={error} /></p>}
    </dialog>, host)}
  </>;
}
