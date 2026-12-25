"use client";

import { useRef, useState } from "react";
import { AdminActionForm, type AdminActionResult } from "./action-form";
import { EntityPicker, type EntityOption } from "./entity-picker";
import { sendAdminNotificationAction } from "../workflow-actions";

type ComposerProps = {
  userId?: string;
  recipientName?: string | null;
  onSent?: (result: AdminActionResult) => void;
};
type Preview = { recipient: EntityOption; title: string; body: string };

function recipientLabel({ id, label }: EntityOption) {
  const shortId = id.slice(0, 8);
  return label.endsWith(` · ${shortId}`) ? label : `${label} · ${shortId}`;
}

export function NotificationComposer(props: ComposerProps) {
  // Navigating to another account must discard the previous recipient's draft.
  return <NotificationDraft key={props.userId ?? "lookup"} {...props} />;
}

function NotificationDraft({ userId, recipientName, onSent }: ComposerProps) {
  const [selection, setSelection] = useState<EntityOption | null>(null);
  const [pickerKey, setPickerKey] = useState(0);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const attempts = useRef(new Map<string, string>());
  const sending = useRef(false);
  const recipient = userId ? { id: userId, label: recipientName?.trim() || "User" } : selection;
  const canPreview = Boolean(recipient && title.trim() && body.trim());
  const reviewed = preview && preview.recipient.id === recipient?.id && preview.recipient.label === recipient.label
    && preview.title === title && preview.body === body ? preview : null;

  async function send(form: FormData): Promise<AdminActionResult> {
    if (!reviewed || form.get("intent") !== "send" || form.get("user_id") !== reviewed.recipient.id
      || form.get("title") !== reviewed.title || form.get("body") !== reviewed.body) {
      setPreview(null);
      return { ok: false, message: "Preview the recipient and message again before sending." };
    }
    if (sending.current) return { ok: false, message: "This notification is already being sent." };
    sending.current = true;
    try {
      // Match the server's deduplication fields, including after an interrupted response.
      const key = JSON.stringify([reviewed.recipient.id, reviewed.title.trim(), reviewed.body.trim()]);
      const requestId = attempts.current.get(key) ?? crypto.randomUUID();
      attempts.current.set(key, requestId);
      form.set("request_id", requestId);
      const result = await sendAdminNotificationAction(form);
      if (result.ok) {
        attempts.current.clear();
        setPreview(null);
        setSelection(null);
        setPickerKey(key => key + 1);
        setTitle("");
        setBody("");
        onSent?.(result);
      }
      return result;
    } finally {
      sending.current = false;
    }
  }

  const fieldClass = "min-h-11 w-full min-w-0 rounded-lg border border-zinc-300 px-3 py-2 font-normal";
  return <div className="min-w-0" onSubmitCapture={event => {
    const button = (event.nativeEvent as SubmitEvent).submitter;
    if (!reviewed || !(button instanceof HTMLButtonElement) || button.name !== "intent" || button.value !== "send") {
      event.preventDefault();
      event.stopPropagation();
    }
  }}>
    <AdminActionForm action={send} resetOnSuccess
      className="grid min-w-0 gap-3 [overflow-wrap:anywhere]"
      confirmMessage={reviewed ? `Send “${reviewed.title.trim()}” to ${recipientLabel(reviewed.recipient)} in their in-app inbox?` : undefined}>
      <p className="text-sm text-[var(--admin-muted)]">In-app delivery follows recipient preferences. Your internal reason stays private.</p>
      {userId && recipient ? <>
        <input name="user_id" type="hidden" value={userId} />
        <p className="text-sm">Recipient <strong>{recipientLabel(recipient)}</strong></p>
      </> : <EntityPicker key={pickerKey} kind="user" name="user_id" label="Recipient" required inlineResults
        onSelectionChange={item => { setSelection(item); setPreview(null); }} />}
      {!userId && recipient && <p className="admin-notification-recipient text-sm md:hidden">To <strong>{recipientLabel(recipient)}</strong></p>}
      <label className="grid min-w-0 gap-1 text-sm font-medium">Title
        <input name="title" value={title} maxLength={120} required className={fieldClass}
          onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) event.preventDefault(); }}
          onChange={e => { setTitle(e.target.value); setPreview(null); }} />
      </label>
      <label className="grid min-w-0 gap-1 text-sm font-medium">Message
        <textarea name="body" value={body} maxLength={2000} rows={4} required className={fieldClass}
          onChange={e => { setBody(e.target.value); setPreview(null); }} />
      </label>
      <label className="grid min-w-0 gap-1 text-sm font-medium">Internal send reason
        <textarea name="reason" required minLength={3} maxLength={1000} rows={2} className={fieldClass} />
      </label>
      {reviewed && <section aria-label="Notification preview" aria-live="polite"
        className="min-w-0 rounded-lg border bg-[var(--admin-selected)] p-3">
        <p className="mb-2 text-sm text-[var(--admin-link)]">To <strong>{recipientLabel(reviewed.recipient)}</strong></p>
        <p className="whitespace-pre-wrap font-semibold">{reviewed.title.trim()}</p>
        <p className="mt-1 whitespace-pre-wrap text-sm">{reviewed.body.trim()}</p>
      </section>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={!canPreview || Boolean(reviewed)}
          onClick={() => { if (recipient && canPreview) setPreview({ recipient, title, body }); }}
          className="min-h-11 rounded-lg border px-3 py-2 text-sm font-semibold">Preview</button>
        <button type="submit" name="intent" value="send" disabled={!reviewed}
          className="min-h-11 rounded-lg bg-[var(--admin-link)] px-3 py-2 text-sm font-semibold text-white">Send notification</button>
      </div>
    </AdminActionForm>
  </div>;
}
