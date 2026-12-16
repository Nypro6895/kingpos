"use client";
import { useNativeDialogNavigation, useTransientOverlay } from "@/components/overlay-dismissal";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { CustomerName } from "@/components/customer-name";
import { useEffect, useState, useRef } from "react";
import Link from "next/link";
import { posUserMessage } from "@/lib/pos-user-messages";
import { desktopDevice } from "@/lib/portable-device-storage";
import { cancelPortableOperation, canCancelPortableOperation, retryPortableOperation, recoverPortableOperation, listPortableOperations, PORTABLE_OPERATIONS_CHANGED, syncPortableOperations, type PortableOperation } from "@/lib/portable-operations";
import { OPERATION_RECOVERY_MESSAGE } from "@/lib/portable-operation-generation";
import { portableDraftStates, PORTABLE_DRAFT_STATE_CHANGED, retryPortableDraft } from "@/lib/portable-draft-status";
import styles from "./portable-booking-notifications.module.css";

export type PortableLocalSummary = { attentionCount: number; pendingCount: number; offline: boolean };
type Props = { scope: string; visible?: boolean; embedded?: boolean; expanded?: boolean; onSummaryChange?: (summary: PortableLocalSummary) => void };
const operationLabels = { receipt: "Ticket", attendance: "Staff check-in", booking: "Appointment", visit: "Customer update" };

function compactSyncMessage(item: PortableOperation) {
  if (!item.error) return "Waiting to sync.";
  if (item.errorCode === "auth_required") return "Sign in with the original POS ID to upload this saved work.";
  if (item.errorCode === "permission") return "Ask the owner to restore access. This change is saved.";
  if (item.errorCode === "configuration") return "Ask the owner to restore offline check-in. This change is saved.";
  if (item.errorCode === "recovery" || item.error === OPERATION_RECOVERY_MESSAGE) return "Saved before this device was set up. Review before uploading.";
  if (item.errorCode === "retryable") return "Upload not confirmed. This saved change will retry.";
  return posUserMessage(item.error);
}

/** Opening or closing the bell never stops the scoped upload worker. */
export function PortableSyncIndicator({ scope, visible = true, embedded = false, expanded = false, onSummaryChange }: Props) {
  const translate = useWorkspaceTranslation();
  const [offline, setOffline] = useState(false);
  const [items, setItems] = useState<PortableOperation[]>([]);
  const [draft, setDraft] = useState(() => portableDraftStates.get(scope));
  const [storageError, setStorageError] = useState(false);
  const [open, setOpen] = useState(false);
  const [cancelling, setCancelling] = useState<PortableOperation | null>(null);
  const [recovering, setRecovering] = useState<PortableOperation | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const confirmation = useRef<HTMLDialogElement>(null);
  const recoveryDialog = useRef<HTMLDialogElement>(null);
  const root = useRef<HTMLDivElement>(null);
  useNativeDialogNavigation(confirmation);
  useNativeDialogNavigation(recoveryDialog);
  useTransientOverlay(() => setOpen(false), open);
  useEffect(() => { if (cancelling) confirmation.current?.showModal(); else confirmation.current?.close(); }, [cancelling]);
  useEffect(() => { if (recovering) recoveryDialog.current?.showModal(); else recoveryDialog.current?.close(); }, [recovering]);
  useEffect(() => {
    let active = true;
    const refresh = () => {
      setOffline(!navigator.onLine);
      setDraft(portableDraftStates.get(scope));
      void listPortableOperations(scope).then(rows => {
        if (active) { setStorageError(false); setItems(rows.filter(row => row.state !== "synced" && row.state !== "cancelled")); }
      }).catch(() => { if (active) setStorageError(true); });
    };
    const wake = () => { refresh(); void syncPortableOperations(scope).catch(() => { if (active) setStorageError(true); }); };
    const initial = setTimeout(wake, 0), interval = setInterval(wake, 5000);
    window.addEventListener("online", wake); window.addEventListener("offline", refresh);
    window.addEventListener(PORTABLE_OPERATIONS_CHANGED, refresh); window.addEventListener(PORTABLE_DRAFT_STATE_CHANGED, refresh);
    return () => {
      active = false; clearTimeout(initial); clearInterval(interval);
      window.removeEventListener("online", wake); window.removeEventListener("offline", refresh);
      window.removeEventListener(PORTABLE_OPERATIONS_CHANGED, refresh); window.removeEventListener(PORTABLE_DRAFT_STATE_CHANGED, refresh);
    };
  }, [scope]);
  useEffect(() => {
    if (!open || embedded) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", outside); document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [open, embedded]);

  const pendingCount = items.length + (draft?.pending ? 1 : 0);
  const attentionCount = (storageError ? 1 : 0) + items.filter(item => item.state === "attention" || item.errorCode === "retryable").length + (draft?.attention || draft?.code === "retryable" ? 1 : 0);
  useEffect(() => { onSummaryChange?.({ attentionCount, pendingCount, offline }); }, [attentionCount, pendingCount, offline, onSummaryChange]);
  const label = storageError ? "Unable to save on this device" : attentionCount ? "Needs attention" : offline ? "Offline" : pendingCount ? "Waiting to sync" : "Up to date";
  const signIn = () => window.dispatchEvent(new CustomEvent("kingpos:open-device-settings", { detail: { section: "session" } }));
  const run = (action: () => Promise<unknown>) => { setBusy(true); setActionError(""); void action().catch(error => setActionError(posUserMessage(error instanceof Error ? error.message : "This saved item has been kept. Try again."))).finally(() => setBusy(false)); };
  const body = <section aria-label={translate("Data on this device")} className={`${styles.localGroup} ${embedded ? styles.compactSync : ""}`}>
    {(!embedded || pendingCount > 0 || attentionCount > 0) && <h3><WorkspaceText text={embedded ? "Saved changes" : "Data on this device"} />{embedded && pendingCount > 0 && <span className={styles.headingCount}>{pendingCount}</span>}</h3>}
    {offline && <p role="status" className={styles.message}><WorkspaceText text={embedded ? "Offline. Saved changes will retry when connected." : "Offline. Saved changes stay on this device and will retry when connected."} /></p>}
    {storageError && <p role="alert" className={styles.error}><WorkspaceText text="Device storage could not be read or updated. Keep this window open and restore device storage." /></p>}
    {!pendingCount && !attentionCount && (!embedded || !offline) && <p className={embedded ? styles.syncSummary : styles.message}>{embedded && <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="m5 12 4 4L19 6" /></svg>}<WorkspaceText text={embedded ? "Up to date" : "No local changes waiting to upload."} /></p>}
    {draft && (draft.pending || draft.attention) && <div className={styles.item}>
      <div className={styles.details}><strong><WorkspaceText text={embedded ? "Current ticket" : "Current ticket draft"} /></strong><p><WorkspaceText text={draft.message ?? (offline ? "Saved on this device" : embedded ? "Waiting to sync." : "Waiting for the server to confirm this draft")} /></p></div>
      <div className={styles.footer}>
        {draft.code === "auth_required" && <button className={styles.secondary} type="button" onClick={signIn}><WorkspaceText text="Open sign-in settings" /></button>}
        {draft.attention && draft.code !== "auth_required" ? <Link className={styles.secondary} href="/pos/portable"><WorkspaceText text="Review draft in POS" /></Link> :
          <button disabled={offline || busy} className={styles.secondary} type="button" onClick={() => retryPortableDraft(scope)}><WorkspaceText text="Retry draft" /></button>}
      </div>
    </div>}
    <ul className={styles.list}>{items.slice(0, 20).map(item => <li className={styles.item} key={item.id}>
      <div className={styles.details}>
        <strong><WorkspaceText text={operationLabels[item.kind]} /></strong>
        <p><CustomerName name={String(item.payload.customerName ?? "")} /> · <time dateTime={item.occurredAt}>{new Date(item.occurredAt).toLocaleString()}</time>{!embedded && <> · {item.id.slice(0, 8)}</>}</p>
        <p><WorkspaceText text={embedded ? compactSyncMessage(item) : item.error ? posUserMessage(item.error) : "Saved on this device; waiting to upload."} /></p>
        {item.kind === "receipt" && Array.isArray(item.payload.lines) && <p>{item.payload.lines.map(line => String(line.serviceLabel ?? "Service")).join(", ")}</p>}
      </div>
      <div className={styles.footer}>
        {!embedded && <span className={styles.status}><WorkspaceText text={item.state === "attention" ? "Needs review" : "Waiting to sync"} /></span>}
        {item.errorCode === "auth_required" && <button className={styles.secondary} type="button" onClick={signIn}><WorkspaceText text="Open sign-in settings" /></button>}
        {item.error === OPERATION_RECOVERY_MESSAGE || item.errorCode === "recovery" ?
          <button disabled={busy || offline} className={styles.secondary} type="button" onClick={() => { setActionError(""); setRecovering(item); }}><WorkspaceText text="Review saved work" /></button> :
          <button disabled={busy || offline} className={styles.secondary} type="button" onClick={() => run(() => retryPortableOperation(scope, item.id))}><WorkspaceText text="Try again" /></button>}
        {canCancelPortableOperation(item) && <button disabled={busy} className={styles.secondary} type="button" onClick={() => { setActionError(""); setCancelling(item); }}><WorkspaceText text={item.kind === "receipt" ? "Cancel ticket" : "Cancel change"} /></button>}
      </div>
    </li>)}</ul>
    {items.length > 20 && <p className={styles.message}>{embedded ? <WorkspaceText text={`Showing 20 of ${items.length} saved changes.`} /> : <>{items.length} <WorkspaceText text="saved items. The first 20 are shown; remaining items keep their upload order." /></>}</p>}
    {actionError && <p role="alert" className={styles.error}><WorkspaceText text={actionError} /></p>}
  </section>;
  const dialogs = <>
    <dialog ref={recoveryDialog} aria-labelledby="portable-recovery-title" className={styles.dialog} onCancel={event => { if (busy) event.preventDefault(); else setRecovering(null); }}>
      <h2 id="portable-recovery-title"><WorkspaceText text="Recover saved work" /></h2>
      <p><WorkspaceText text={embedded ? "This work was saved before this device was set up. Review it before uploading. The original saved work will be kept." : "This item was saved before this device registration. Review its original details before authorizing a new upload. Its original ID and data will be kept."} /></p>
      {recovering && <p><WorkspaceText text={embedded ? operationLabels[recovering.kind] : recovering.kind} /> · {new Date(recovering.occurredAt).toLocaleString()}{!embedded && <> · {recovering.id.slice(0, 8)}</>} · <CustomerName name={String(recovering.payload.customerName ?? "")} /></p>}
      {actionError && <p role="alert">{actionError}</p>}
      <div className={styles.dialogActions}><button disabled={busy} className={styles.secondary} onClick={() => setRecovering(null)}><WorkspaceText text="Keep saved without uploading" /></button><button disabled={busy || offline} className={styles.confirm} onClick={() => { if (recovering) run(async () => { await recoverPortableOperation(scope, recovering.id); setRecovering(null); }); }}><WorkspaceText text="Authorize upload of this item" /></button></div>
    </dialog>
    <dialog ref={confirmation} aria-labelledby="portable-cancel-title" className={styles.dialog} onCancel={event => { if (busy) event.preventDefault(); else setCancelling(null); }}>
      <h2 id="portable-cancel-title"><WorkspaceText text="Cancel saved change?" /></h2>
      <p><WorkspaceText text="This rejected item will not upload. Its record stays on this device. Other saved changes are kept." /></p>
      {cancelling && <p><CustomerName name={String(cancelling.payload.customerName ?? "")} /> · {new Date(cancelling.occurredAt).toLocaleString()} · {cancelling.id.slice(0, 8)}</p>}
      {actionError && <p role="alert">{actionError}</p>}
      <div className={styles.dialogActions}><button disabled={busy} className={styles.secondary} onClick={() => setCancelling(null)}><WorkspaceText text="Keep saved change" /></button><button disabled={busy} className={styles.confirm} onClick={() => {
        if (!cancelling) return;
        const device = desktopDevice();
        if (device && device.version < (cancelling.error === "Assigned staff must be checked in and working." ? 2 : 3)) { setActionError("Install the latest KingPOS update to cancel this item. Your tickets will be kept."); return; }
        run(async () => { await cancelPortableOperation(scope, cancelling.id); setCancelling(null); });
      }}><WorkspaceText text="Cancel change" /></button></div>
    </dialog>
  </>;
  if (embedded) return <>{expanded && body}{dialogs}</>;
  if (!visible || (!pendingCount && !attentionCount && !offline && !open)) return null;
  return <div ref={root} className={styles.root}>
    <button className={styles.bell} aria-label={translate(label)} title={translate(label)} type="button" onClick={() => setOpen(!open)} aria-expanded={open}>
      <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M12 3 2 21h20L12 3Z" /><path d="M12 9v5m0 3v1" /></svg>
    </button>
    {open && <div className={styles.panel}>{body}</div>}{dialogs}
  </div>;
}
