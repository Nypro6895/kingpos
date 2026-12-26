"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { PLATFORM_ADMIN_PERMISSIONS as P } from "@/types/platform-admin";
import { revealSupportInput, useSupportDraftGuard, useSupportViewport } from "../inbox/support-editing";
import { resolveListingAction, type ListingResolution, type ResolutionResult } from "./resolve-actions";
import styles from "./resolve-reply.module.css";

type Thread = { id: string; customer_email: string; customer_name?: string; updated_at: string; status: string; needs_delivery_review?: boolean };
type Report = { id: string; report_number: string; summary?: string; updated_at: string; status: string };
type Props = {
  locationId: string; listingName: string; version: string; threads: Thread[]; reports: Report[];
  permissions: readonly string[]; currentThreadId?: string; currentReportId?: string;
  onComplete?: (message?: string) => void; onBusyChange?: (busy: boolean) => void;
};

const button = "dashboard-button";
const primary = button + " dashboard-button-primary";
const reference = (id: string) => "#" + id.slice(0, 8).toUpperCase();

export function ResolveReply(props: Props) {
  const { threads, reports, permissions, currentThreadId, currentReportId, onComplete, onBusyChange } = props;
  const id = useId();
  const canEmail = [P.inboxRead, P.inboxManage, P.inboxReply].every(p => permissions.includes(p));
  const canResolve = permissions.includes(P.reportsRead) && permissions.includes(P.reportsResolve);
  const eligible = canEmail ? threads.filter(row => ["new", "in_progress"].includes(row.status) &&
    !row.needs_delivery_review && !!row.customer_email) : [];
  const available = canResolve ? reports.filter(row => row.status === "under_review" || row.status === "action_required" ||
    (row.status === "new" && permissions.includes(P.reportsUpdate))) : [];
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState("");
  const [checked, setChecked] = useState<string[]>([]);
  const [body, setBody] = useState("");
  const [resolution, setResolution] = useState("");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<ListingResolution | null>(null);
  const [notice, setNotice] = useState<ResolutionResult | null>(null);
  const [pending, start] = useTransition();
  const busy = useRef(false);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const thread = eligible.find(row => row.id === choice);
  const selected = available.filter(row => checked.includes(row.id));
  const dirty = !!(body || resolution || reason || checked.length);
  useSupportDraftGuard(dirty || pending);
  useSupportViewport();
  useEffect(() => {
    if (preview && open) previewHeading.current?.focus();
  }, [open, preview]);

  function clear() {
    setBody(""); setResolution(""); setReason(""); setChecked([]); setChoice(""); setPreview(null);
  }
  function toggle() {
    if (!open && !dirty && !preview) {
      setChoice(eligible.find(row => row.id === currentThreadId)?.id ?? (eligible.length ? "" : "none"));
      setNotice(null);
    }
    setOpen(!open);
  }
  const valid = (thread ? !!body.trim() : choice === "none" && selected.length > 0) &&
    selected.length === checked.length && (!selected.length || resolution.trim().length >= 3) && reason.trim().length >= 3;
  function review() {
    if (!valid || pending) return;
    setNotice(null);
    setPreview({
      locationId: props.locationId, version: props.version, requestId: crypto.randomUUID(),
      thread: thread ? { id: thread.id, updated_at: thread.updated_at, customer_email: thread.customer_email } : null,
      reports: selected.map(row => ({ id: row.id, updated_at: row.updated_at })),
      body: thread ? body.trim() : "", resolution: selected.length ? resolution.trim() : "", reason: reason.trim(), confirm: true,
    });
  }
  function submit(resume = false) {
    if (!preview || busy.current) return;
    busy.current = true;
    onBusyChange?.(true);
    setNotice(null);
    start(async () => {
      let result: ResolutionResult;
      try {
        result = await resolveListingAction({ ...preview, resume });
      } catch {
        result = preview.thread
          ? { ok: false, recovery: "check", message: "The connection ended before confirmation. Check the Inbox, then finish without sending another email." }
          : { ok: false, recovery: "refresh", message: "The result could not be confirmed. Review the latest reports." };
      } finally {
        busy.current = false;
        onBusyChange?.(false);
      }
      setNotice(result);
      if (result.ok) {
        clear();
        setOpen(false);
        onComplete?.(result.message);
      }
    });
  }

  if (!canEmail && !canResolve) return null;
  if (!eligible.length && !available.length && !preview && !notice && !dirty) {
    if (!threads.some(row => row.needs_delivery_review) || !canEmail) return null;
    return <p className={styles.hint}>An earlier reply is unconfirmed. Review delivery in the Inbox before sending another email.</p>;
  }
  const readyToRetry = notice?.recovery === "finish" || notice?.recovery === "check";
  return <form className={styles.root} data-admin-draft={dirty || pending} onSubmit={event => event.preventDefault()}>
    <button type="button" className={button} aria-expanded={open} aria-controls={id} onClick={toggle} disabled={pending}>
      {open ? "Hide options" : dirty ? "Continue review" : eligible.length ? "Resolve & reply" : "Resolve reports"}
    </button>
    {notice?.ok && !onComplete && <p role="status" className={styles.success}>{notice.message}</p>}
    <div hidden={!open} id={id}>
      {open && <div className={styles.editor} aria-busy={pending}>
        {!preview ? <>
          {eligible.length ? <>
            <label className={styles.field}>Inbox recipient
              <select value={choice} onChange={event => {
                if (body && !window.confirm("Change recipient and discard the current email draft?")) return;
                setChoice(event.target.value); setBody(""); setNotice(null);
              }}>
                <option value="">Select inbox</option>
                {available.length > 0 && <option value="none">No email</option>}
                {eligible.map(row => <option key={row.id} value={row.id}>{reference(row.id)} · {row.customer_email}</option>)}
              </select>
            </label>
            {choice === "none" && <p className={styles.hint}>Only selected reports will be resolved. Inbox conversations stay unchanged.</p>}
            {thread && <>
              <p className={styles.hint}>Only {thread.customer_email} will receive this email. Check the conversation and the listing before confirming an outcome.</p>
              <label className={styles.field}>Email reply
                <textarea rows={4} value={body} data-support-input onFocus={e => revealSupportInput(e.currentTarget)}
                  onChange={e => setBody(e.target.value)} maxLength={5000} required />
              </label>
            </>}
          </> : <p className={styles.hint}>{canEmail ? "No eligible Inbox conversation on this page." : "Email is unavailable for your role."} Resolving reports sends no email.</p>}
          {available.length > 0 && <fieldset className={styles.cases}>
            <legend>Reports to resolve</legend>
            <p className={styles.hint}>Select each report you reviewed. People reporting the same business may be different customers.</p>
            {available.map(row => <label key={row.id} className={styles.option}>
              <input type="checkbox" checked={checked.includes(row.id)} onChange={e => setChecked(e.target.checked
                ? [...checked, row.id] : checked.filter(value => value !== row.id))} />
              <span><strong>{row.report_number}</strong>{row.id === currentReportId ? " · Current report" : ""}{row.summary ? " · " + row.summary : ""}</span>
            </label>)}
          </fieldset>}
          {selected.length > 0 && <div className={styles.field}>
            <label className={styles.field}>Report resolution
              <textarea rows={3} value={resolution} data-support-input onFocus={e => revealSupportInput(e.currentTarget)}
                onChange={e => setResolution(e.target.value)} minLength={3} maxLength={5000} required />
            </label>
            <p className={styles.hint}>Each selected report will show this same outcome. Omit names, contact details and private correspondence.</p>
          </div>}
          <label className={styles.field}>Internal reason
            <textarea rows={2} value={reason} data-support-input onFocus={e => revealSupportInput(e.currentTarget)}
              onChange={e => setReason(e.target.value)} minLength={3} maxLength={1000} required />
          </label>
          <p className={styles.hint}>For the admin audit history only. This action leaves listing visibility unchanged.</p>
          <div className={styles.buttons}>
            <button type="button" className={primary} data-support-primary onClick={review} disabled={!valid}>Preview</button>
            <button type="button" className={button} onClick={() => {
              if (dirty && !window.confirm("Discard this review and its drafts?")) return;
              clear(); setOpen(false); setNotice(null);
            }}>Cancel</button>
          </div>
        </> : <>
          <h3 ref={previewHeading} tabIndex={-1}>Review the outcome for {props.listingName}</h3>
          {preview.thread ? <div className={styles.preview}>
            <strong>To {preview.thread.customer_email}</strong>
            <p>Reylumi support · {reference(preview.thread.id).slice(1)}</p>
            <p>{preview.body}</p>
            <p className={styles.hint}>Includes a greeting, support signature and private 24-hour conversation link. This resolves the Inbox conversation and its linked support case after the provider accepts the email.</p>
          </div> : <p className={styles.hint}>No email will be sent. Inbox conversations stay unchanged.</p>}
          {preview.reports.length > 0 && <div className={styles.preview}>
            <strong>Visible on {preview.reports.map(item => reports.find(row => row.id === item.id)?.report_number || reference(item.id)).join(", ")}</strong>
            <p>{preview.resolution}</p>
          </div>}
          <div className={styles.internal}><strong>Internal reason</strong><p>{preview.reason}</p></div>
          {notice && !notice.ok && <div className={styles.error} role="alert">
            <p>{notice.message}</p>
            {preview.thread && <a className="dashboard-link" href={"/admin/inbox/" + preview.thread.id} target="_blank" rel="noopener noreferrer">Review Inbox in a new tab ↗</a>}
          </div>}
          <div className={styles.buttons}>
            {!notice && <button type="button" className={primary} data-support-primary disabled={pending} onClick={() => submit()}>
              {pending ? "Processing…" : preview.thread ? "Send reply & resolve" : "Resolve reports"}
            </button>}
            {readyToRetry && <button type="button" className={primary} disabled={pending} onClick={() => submit(true)}>Finish without resending</button>}
            {(!notice || notice.recovery === "edit") ? <button type="button" className={button} disabled={pending} onClick={() => { setPreview(null); setNotice(null); }}>Edit</button>
              : <button type="button" className={button} disabled={pending} onClick={() => {
                if (!window.confirm("Leave this review and discard its drafts? Check delivery in the Inbox before starting a new reply.")) return;
                clear(); setOpen(false); setNotice(null); onComplete?.();
              }}>Discard & refresh</button>}
          </div>
        </>}
      </div>}
    </div>
  </form>;
}
