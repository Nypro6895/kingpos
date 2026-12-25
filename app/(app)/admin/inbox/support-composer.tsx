"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { supportMailto } from "@/lib/support-rules";
import { addSupportNoteAction, sendSupportReplyAction } from "./actions";
import { focusSupportInput, revealSupportInput, useSupportDraftGuard, useSupportViewport } from "./support-editing";
import type { AdminActionResult } from "../_components/action-form";

type ReplyKind = "note" | "manual_reply" | "email_reply";
type Props = {
  threadId: string; recipient: string; from: string; emailReady: boolean;
  canReply: boolean; canManage: boolean; blocked: boolean;
  updatedAt?: string; assignedToOther?: string | null;
  onComplete?: (result: AdminActionResult) => void;
};

export function SupportComposerJump({ threadId }: { threadId: string }) {
  return <button type="button" className="dashboard-button" onClick={() => {
    const input = document.getElementById("support-input-" + threadId);
    if (input instanceof HTMLTextAreaElement) focusSupportInput(input);
  }}>Reply & notes</button>;
}

export function SupportComposer({ threadId, recipient, from, emailReady, canReply, canManage, blocked, updatedAt, assignedToOther, onComplete }: Props) {
  const router = useRouter();
  const canEmail = canReply && emailReady && !blocked;
  const input = useRef<HTMLTextAreaElement>(null);
  const requestIds = useRef<Partial<Record<ReplyKind, string>>>({});
  const [kind, setKind] = useState<ReplyKind>(canEmail || !canManage ? "email_reply" : "note");
  const [drafts, setDrafts] = useState<Record<ReplyKind, string>>({ email_reply: "", note: "", manual_reply: "" });
  const [preview, setPreview] = useState<string | null>(null);
  const [recordSent, setRecordSent] = useState(false);
  const [notice, setNotice] = useState<AdminActionResult | null>(null);
  const [changedAt, setChangedAt] = useState<string | null>(null);
  const [reviewed, setReviewed] = useState<{ initial?: string; latest: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const selectedKind = !canManage ? "email_reply" : kind === "email_reply" && !canReply ? "note" : kind;
  const email = selectedKind === "email_reply";
  const external = selectedKind === "manual_reply";
  const body = drafts[selectedKind];
  const expectedAt = reviewed && reviewed.initial === updatedAt ? reviewed.latest : updatedAt;
  const context = JSON.stringify([recipient, from, expectedAt, canEmail]);
  const previewed = preview === context;
  const disabled = pending || !body.trim() || (email && (!canEmail || !previewed || !!changedAt)) || (external && !recordSent);
  const dirty = pending || Object.values(drafts).some(Boolean);
  useSupportDraftGuard(dirty);
  useSupportViewport();

  function select(next: ReplyKind) {
    setKind(next);
    setPreview(null);
    setRecordSent(false);
    setNotice(null);
  }
  function updateDraft(value: string) {
    delete requestIds.current[selectedKind];
    setDrafts(current => ({ ...current, [selectedKind]: value }));
    setPreview(null);
    setRecordSent(false);
    setNotice(null);
  }
  // Only an explicitly selected outgoing draft may leave the browser via mailto.
  // Never use notes, customer history, or the selected mode's previous contents.
  const canOpenApp = canReply && !blocked && !changedAt;
  const mailto = canOpenApp && (external || (email && !canManage && !emailReady))
    ? supportMailto(recipient, threadId.slice(0, 8).toUpperCase()) : "";
  const mailDraft = mailto && body.trim() ? mailto + "&body=" + encodeURIComponent(body.toWellFormed()) : mailto;
  const tooLong = mailDraft.length > 1800;
  const button = "dashboard-button min-h-11";
  const primary = button + " dashboard-button-primary disabled:opacity-50";

  return <form data-admin-draft={dirty} className="grid min-w-0 gap-3 [overflow-wrap:anywhere]" onSubmit={event => {
    event.preventDefault();
    if (disabled) return;
    const form = new FormData();
    const requestId = requestIds.current[selectedKind] ??= crypto.randomUUID();
    form.set("request_id", requestId); form.set("thread_id", threadId); form.set("body", body); form.set("kind", selectedKind);
    if (email && expectedAt) {
      form.set("expected_updated_at", expectedAt);
      form.set("expected_recipient", recipient);
    }
    setNotice(null);
    startTransition(async () => {
      try {
        const result = email ? await sendSupportReplyAction(form) : await addSupportNoteAction(form);
        if ("changedAt" in result && typeof result.changedAt === "string") {
          setChangedAt(result.changedAt);
          setPreview(null);
          return;
        }
        if (result.ok) updateDraft("");
        else if (result.rotateRequest) delete requestIds.current[selectedKind];
        setNotice(result);
        onComplete?.(result);
        if (!onComplete) router.refresh();
      } catch {
        setNotice({ ok: false, message: "The result could not be confirmed. Check the conversation before trying again." });
        router.refresh();
      }
    });
  }}>
    <fieldset disabled={pending} className="grid min-w-0 gap-3">
      {assignedToOther && <p role="status" className="text-sm text-amber-800">Assigned to {assignedToOther}. Check with them before replying.</p>}
      {changedAt && <div role="alert" className="grid gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
        <p>The conversation changed. No email was sent. Check the latest messages and assignment before replying.</p>
        <a className="dashboard-link min-h-11" target="_blank" rel="noopener noreferrer" href={"/admin/inbox/" + threadId}>Review conversation in a new tab ↗</a>
        <button type="button" className={button} onClick={() => {
          setReviewed({ initial: updatedAt, latest: changedAt });
          setChangedAt(null); setPreview(null);
        }}>I checked the latest messages</button>
      </div>}
      <label className="grid min-w-0 gap-1 text-sm font-medium">Action
        <select className="min-h-11 w-full min-w-0 rounded-lg border border-zinc-300 bg-white px-3 py-2" value={selectedKind} onChange={event => select(event.target.value as ReplyKind)}>
          {canReply && <option value="email_reply" disabled={!canEmail}>Email reply{!emailReady ? " · not connected" : blocked ? " · paused" : ""}</option>}
          {canManage && <><option value="note">Internal note</option><option value="manual_reply">External email</option></>}
        </select>
      </label>
      {email ? <p className="text-xs text-zinc-600">To <strong>{recipient}</strong> · From {from}. {canEmail ? "Replies go to the support mailbox." : blocked ? "Check delivery status or spam handling." : "Direct email is not connected."}</p>
        : external ? <p className="text-xs text-zinc-600">To <strong>{recipient}</strong>. Send in your email app first. Recording a reply here only updates the conversation history.</p>
        : <p className="text-xs text-zinc-600">Internal only. The customer will not receive this note.</p>}
      {canManage && canOpenApp && !emailReady && !external &&
        <button type="button" className={button} onClick={() => select("manual_reply")}>Use external email</button>}
      <label className="grid min-w-0 gap-1 text-sm font-medium">
        {email ? "Reply to customer" : external ? "External email text" : "Internal note"}
        <textarea ref={input} id={"support-input-" + threadId} data-support-input value={body} required maxLength={5000} rows={3}
          className="min-w-0 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 font-normal"
          onFocus={event => revealSupportInput(event.currentTarget)} onChange={event => updateDraft(event.target.value)} />
      </label>
      {email && !previewed && canEmail && <button type="button" data-support-primary disabled={!body.trim() || !!changedAt}
        onClick={() => setPreview(context)} className={primary}>Preview reply</button>}
      {email && previewed && canEmail && <div className="rounded-lg border border-orange-200 bg-orange-50 p-3">
        <p className="text-xs font-semibold text-orange-800">Email preview · {recipient}</p>
        <p className="mt-2 whitespace-pre-wrap text-sm">{body}</p>
        <p className="mt-2 text-xs text-zinc-600">Reylumi Support · {from}</p>
      </div>}
      {mailto && <div className="grid min-w-0 gap-2">
        {tooLong && <p className="text-xs text-zinc-600">This draft is too long for an email link. Copy the text and paste it into your email app.</p>}
        <div className="flex flex-wrap items-center gap-2">
          <a className={button} href={tooLong ? mailto : mailDraft}>Open email app ↗</a>
          {body.trim() && <button type="button" className={button} onClick={async () => {
            try { await navigator.clipboard.writeText(body); setNotice({ ok: true, message: "Draft copied. Nothing was sent." }); }
            catch { input.current?.select(); setNotice({ ok: false, message: "Copy unavailable. Copy the selected text manually." }); }
          }}>Copy email text</button>}
        </div>
      </div>}
      {external && <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" checked={recordSent} onChange={event => setRecordSent(event.target.checked)} />
        I already sent this email to {recipient}.
      </label>}
      {(!email || canEmail) && <button type="submit" data-support-primary disabled={disabled} className={primary}>
        {pending ? "Processing…" : email ? "Send email reply" : external ? "Record external reply" : "Save internal note"}
      </button>}
    </fieldset>
    {notice && <p role={notice.ok ? "status" : "alert"} className={`rounded-lg border p-3 text-sm ${notice.ok ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-red-200 bg-red-50 text-red-800"}`}>{notice.message}</p>}
  </form>;
}
