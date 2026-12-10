"use client";

import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";
import { useExperienceScope } from "@/components/experience-scope";
import { useOverlayPortalHost } from "@/components/overlay-dismissal";
import { useDialogViewport } from "@/components/use-dialog-viewport";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { loadBookingEditContext, loadBookingEditStaffCandidates, previewBookingEdit } from "@/lib/booking-edit-client";
import { appointmentEditDraftFor, appointmentEditDirty, appointmentEditMaterial, appointmentEditPayload, assignAppointmentDraftStaff, removeAppointmentDraftLine, replaceAppointmentDraftService, setAppointmentDraftAddon } from "@/lib/appointment-edit-draft";
import { searchTextMatches } from "@/lib/search-normalization";
import type { BookingWorkspaceItem } from "@/lib/bookings";
import type { BookingEditCandidates, BookingEditCommittedPlan, BookingEditContext, BookingEditPreview, BookingEditSaveRequest } from "@/types/booking-edit";
import { saveBookingEditAction, saveOwnerWorkspaceBookingAction } from "./actions";
import styles from "./appointment-services-editor.module.css";

type Sheet = { kind: "catalog"; mode: "add" | "replace"; key?: string } | { kind: "staff" | "addons"; key: string } | { kind: "notes" | "review" | "discard" };
export type AppointmentServicesEditorHandle = { requestBack: () => void; isPending: () => boolean };
type Props = { ref?: Ref<AppointmentServicesEditorHandle>; booking: BookingWorkspaceItem; timezone: string; statusLabel: string; onBack: () => void; onSaved: (committed: BookingEditCommittedPlan, staff: BookingEditContext["staff"]) => void; onPendingChange: (pending: boolean) => void };
const resetEvents = ["reylumi:experience-reset", "reylumi:app-local-reset", "reylumi:experience-scope-changed"];
const money = (value: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
const duration = (value: number) => `${Math.max(0, Math.round(value))}`;
const errorText = (error: unknown) => error instanceof Error ? error.message : "This appointment could not be loaded. Please try again.";

function EditorSheet({ title, onClose, pending, children, footer }: { title: string; onClose: () => void; pending: boolean; children: ReactNode; footer?: ReactNode }) {
  const host = useOverlayPortalHost(), node = useRef<HTMLDialogElement>(null), titleRef = useRef<HTMLHeadingElement>(null);
  const translate = useWorkspaceTranslation();
  useDialogViewport(node, Boolean(host), "sheet");
  useLayoutEffect(() => {
    const dialog = node.current;
    if (!host || !dialog) return;
    const opener = document.activeElement;
    dialog.showModal();
    (dialog.querySelector<HTMLElement>("input,textarea") ?? titleRef.current)?.focus({ preventScroll: true });
    return () => { dialog.close(); if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true }); };
  }, [host]);
  if (!host) return null;
  return createPortal(<dialog ref={node} className={styles.sheet} aria-labelledby="appointment-edit-sheet-title" onCancel={event => { event.preventDefault(); event.stopPropagation(); if (!pending) onClose(); }}>
    <header className={styles.sheetHeader}><button type="button" className={styles.text} disabled={pending} onClick={onClose}><WorkspaceText text="Back" /></button><h2 id="appointment-edit-sheet-title" ref={titleRef} tabIndex={-1}>{translate(title)}</h2><span /></header>
    <div className={styles.sheetBody}>{children}</div>{footer ? <footer className={styles.sheetFooter}>{footer}</footer> : null}
  </dialog>, host);
}

/** An existing booking selection draft. Every schedule, amount and availability result is server-owned. */
export function AppointmentServicesEditor({ ref, booking, timezone, statusLabel, onBack, onSaved, onPendingChange }: Props) {
  const translate = useWorkspaceTranslation(), experience = useExperienceScope();
  const scope = experience?.context.scope, viewerId = experience?.context.viewerId;
  const [baseline] = useState(() => appointmentEditDraftFor(booking, timezone));
  const [draft, setDraft] = useState(baseline);
  const [context, setContext] = useState<BookingEditContext | null>(null);
  const [contextError, setContextError] = useState("");
  const [contextRetry, setContextRetry] = useState(0);
  const [previewState, setPreviewState] = useState<{ signature: string; value: BookingEditPreview } | null>(null);
  const [previewError, setPreviewError] = useState("");
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewRetry, setPreviewRetry] = useState(0);
  const [candidates, setCandidates] = useState<BookingEditCandidates | null>(null);
  const [candidateQuery, setCandidateQuery] = useState("");
  const [candidateError, setCandidateError] = useState("");
  const [candidateRetry, setCandidateRetry] = useState(0);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const [staged, setStaged] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const [savedDetailsPending, setSavedDetailsPending] = useState(false);
  const [invalidated, setInvalidated] = useState(false);
  const [replacements, setReplacements] = useState<Record<string, string>>({});
  const savedVersion = useRef(booking.updated_at);
  const startInput = useRef<HTMLInputElement>(null);
  const active = useRef(false), generation = useRef(0), running = useRef(false);
  const reads = useRef(new Set<AbortController>());
  const attempt = useRef<BookingEditSaveRequest | null>(null);
  const acknowledged = useRef(false);
  const acknowledgedVersion = useRef<string | null>(null);
  const supersededAcknowledgement = useRef(false);
  const callbacks = useRef({ onBack, onSaved, onPendingChange });
  const latest = useRef({ scope, viewerId, bookingId: booking.id });
  useLayoutEffect(() => { callbacks.current = { onBack, onSaved, onPendingChange }; latest.current = { scope, viewerId, bookingId: booking.id }; });
  const payload = useMemo(() => appointmentEditPayload(draft, baseline), [draft, baseline]);
  const signature = JSON.stringify(payload);
  const dirty = appointmentEditDirty(draft, baseline);
  const stale = Date.parse(booking.updated_at) !== Date.parse(savedVersion.current);
  const preview = previewState?.signature === signature ? previewState.value : null;
  const full = context?.editMode === "full" && context.editable;
  const notesAllowed = context?.notesEditable === true;
  const row = (key: string) => preview?.lines.find(line => line.key === key) ?? context?.lines.find(line => line.key === key && draft.lines.find(item => item.key === key)?.serviceId === line.serviceId);
  const service = (id: string | null) => context?.services.find(item => item.id === id);
  const rowName = (key: string) => row(key)?.name ?? service(draft.lines.find(line => line.key === key)?.serviceId ?? null)?.name ?? translate("Service");
  const staffName = (id: string | null) => context?.staff.find(item => item.id === id)?.name ?? translate(id ? "Current staff" : "Unassigned");
  const lineDate = (value: string) => new Intl.DateTimeFormat("en-US", { timeZone: context?.booking.timeZone ?? timezone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(value));
  const validResult = (epoch: number, owner: typeof latest.current) => active.current && epoch === generation.current && latest.current.scope === owner.scope && latest.current.viewerId === owner.viewerId && latest.current.bookingId === owner.bookingId;
  function controller() { const result = new AbortController(); reads.current.add(result); return result; }
  function open(next: Sheet) { setSheet(next); setQuery(""); setCategory("All"); setStaged([]); setSaveError(""); if (next.kind === "staff") { setCandidates(null); setCandidateError(""); } }
  function requestBack() {
    if (running.current || acknowledged.current) return;
    if (sheet) { setSheet(null); return; }
    if (dirty) open({ kind: "discard" }); else callbacks.current.onBack();
  }
  useImperativeHandle(ref, () => ({ requestBack, isPending: () => running.current }));
  useLayoutEffect(() => {
    generation.current++;
    active.current = true;
    const liveReads = reads.current;
    const reset = () => {
      generation.current++; for (const read of reads.current) read.abort(); reads.current.clear();
      setInvalidated(true); setDraft(baseline); setContext(null); setPreviewState(null); setCandidates(null); setSheet(null); setSaveError("");
      callbacks.current.onBack();
    };
    for (const event of resetEvents) window.addEventListener(event, reset);
    return () => { active.current = false; for (const read of liveReads) read.abort(); liveReads.clear(); for (const event of resetEvents) window.removeEventListener(event, reset); callbacks.current.onPendingChange(false); };
  }, [baseline]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  useEffect(() => {
    if (!scope || invalidated) return;
    const read = controller(), epoch = generation.current, owner = latest.current;
    const liveReads = reads.current;
    void loadBookingEditContext(booking.id, { scope, viewerId, signal: read.signal }).then(value => {
      if (read.signal.aborted || !validResult(epoch, owner)) return;
      if (value.scopeKey !== scope || Date.parse(value.booking.expectedUpdatedAt) !== Date.parse(savedVersion.current)) { setContextError("This appointment changed on another screen. Your draft is kept. Return to details to review the latest appointment."); return; }
      setContext(value);
    }).catch(error => { if (!read.signal.aborted && validResult(epoch, owner)) setContextError(errorText(error)); }).finally(() => reads.current.delete(read));
    return () => { read.abort(); liveReads.delete(read); };
    // Request identity is fenced again before applying every result.
  }, [scope, viewerId, booking.id, contextRetry, invalidated]);
  useEffect(() => {
    if (!scope || !full || invalidated || stale || uncertain) return;
    const read = controller(), epoch = generation.current, owner = latest.current;
    const liveReads = reads.current;
    const timer = window.setTimeout(() => {
      setPreviewLoading(true); setPreviewError("");
      void previewBookingEdit({ bookingId: booking.id, expectedUpdatedAt: savedVersion.current, draft: payload }, { scope, viewerId, signal: read.signal }).then(value => {
        if (!read.signal.aborted && validResult(epoch, owner) && value.scopeKey === scope) setPreviewState({ signature, value });
      }).catch(error => { if (!read.signal.aborted && validResult(epoch, owner)) setPreviewError(errorText(error)); }).finally(() => { reads.current.delete(read); if (!read.signal.aborted && validResult(epoch, owner)) setPreviewLoading(false); });
    }, 150);
    return () => { window.clearTimeout(timer); read.abort(); liveReads.delete(read); };
    // Payload is represented by its complete stable signature.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, viewerId, booking.id, signature, full, previewRetry, invalidated, stale, uncertain]);
  const staffKey = sheet?.kind === "staff" ? sheet.key : null;
  const staffQuery = staffKey ? query : "";
  const visibleCandidates = candidateQuery === staffQuery ? candidates : null;
  useEffect(() => {
    if (!scope || !staffKey || !full || invalidated) return;
    const read = controller(), epoch = generation.current, owner = latest.current;
    const liveReads = reads.current;
    const timer = window.setTimeout(() => {
      void loadBookingEditStaffCandidates({ bookingId: booking.id, expectedUpdatedAt: savedVersion.current, draft: payload, lineKey: staffKey, query: staffQuery.trim() || undefined }, { scope, viewerId, signal: read.signal }).then(value => {
        if (!read.signal.aborted && validResult(epoch, owner) && value.scopeKey === scope && value.key === staffKey) { setCandidates(value); setCandidateQuery(staffQuery); }
      }).catch(error => { if (!read.signal.aborted && validResult(epoch, owner)) setCandidateError(errorText(error)); }).finally(() => reads.current.delete(read));
    }, 150);
    return () => { window.clearTimeout(timer); read.abort(); liveReads.delete(read); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, viewerId, staffKey, staffQuery, signature, full, candidateRetry, invalidated]);

  const compatibleAddons = (id: string | null) => context?.addOnLinks.filter(link => link.parentServiceId === id).map(link => link.addOnServiceId) ?? [];
  const rootLines = draft.lines.filter(line => !line.parentKey);
  const addonIds = new Set(context?.addOnLinks.map(link => link.addOnServiceId));
  const catalog = context?.services.filter(item => !item.parentServiceId && !item.addOnGroup && !addonIds.has(item.id) && !/^add[\s-]?ons?$/i.test(item.category?.trim() ?? "")) ?? [];
  const categories = ["All", ...new Set(catalog.map(item => item.category).filter((value): value is string => Boolean(value)))];
  const catalogMatches = catalog.filter(item => (category === "All" || item.category === category) && searchTextMatches([item.name, item.category], query));
  function applyServices() {
    if (!sheet || sheet.kind !== "catalog" || !staged.length) return;
    if (sheet.mode === "replace" && sheet.key) {
      const key = crypto.randomUUID(), previous = sheet.key;
      const saved = baseline.lines.find(line => line.key === (replacements[previous] ?? previous));
      setDraft(current => ({ ...current, lines: replaceAppointmentDraftService(current.lines, previous, staged[0], compatibleAddons(staged[0]), key, saved) }));
      setReplacements(current => {
        const next = { ...current };
        delete next[previous];
        if (saved?.serviceId !== staged[0]) next[key] = current[previous] ?? previous;
        return next;
      });
    } else setDraft(current => ({ ...current, lines: [...current.lines, ...staged.slice(0, Math.max(0, 20 - rootLines.length)).map(serviceId => ({ key: crypto.randomUUID(), serviceId, staffId: null }))] }));
    setSheet(null);
  }
  function saveRequested() {
    if (running.current || stale || !dirty) return;
    setSaveError("");
    if (full) {
      if (!preview || previewLoading || previewError) { setPreviewRetry(value => value + 1); return; }
      if (!preview.available) { setSaveError(preview.conflicts[0]?.message ?? "Review the appointment before saving."); return; }
      if (appointmentEditMaterial(draft, baseline) || preview.changed.services || preview.changed.time || preview.changed.staff) { open({ kind: "review" }); return; }
    }
    void save();
  }
  async function save() {
    if (running.current || invalidated || stale && !acknowledged.current || !scope || !dirty) return;
    if (!acknowledged.current && full && (!preview || !preview.available || previewLoading || previewError)) return;
    if (!full && !notesAllowed) return;
    const epoch = generation.current, owner = latest.current;
    running.current = true; setPending(true); callbacks.current.onPendingChange(true); setSaveError("");
    try {
      if (experience?.validate && !await experience.validate(true, true)) return;
      if (!validResult(epoch, owner)) return;
      const deliver = (committed: BookingEditCommittedPlan, staff: BookingEditContext["staff"]) => {
        if (!validResult(epoch, owner) || committed.booking.id !== booking.id || committed.booking.salonId !== booking.salon_id || committed.lines.some(line => !line.lineId)) throw new Error("The saved appointment details could not be checked.");
        callbacks.current.onSaved(committed, staff);
      };
      const readSaved = async () => {
        const read = controller();
        try {
          const fresh = await loadBookingEditContext(booking.id, { scope, viewerId, signal: read.signal, isCurrent: () => validResult(epoch, owner) });
          const minimumVersion = acknowledgedVersion.current ?? savedVersion.current;
          if (!validResult(epoch, owner) || fresh.scopeKey !== scope || Date.parse(fresh.booking.expectedUpdatedAt) < Date.parse(minimumVersion)) throw new Error("The saved appointment details could not be checked.");
          if (!supersededAcknowledgement.current && Date.parse(fresh.booking.expectedUpdatedAt) === Date.parse(minimumVersion) && (draft.publicNotes !== baseline.publicNotes && (fresh.booking.publicNotes ?? "") !== draft.publicNotes.trim() || draft.internalNotes !== baseline.internalNotes && (fresh.booking.internalNotes ?? "") !== draft.internalNotes.trim())) throw new Error("The saved appointment details could not be checked.");
          deliver({ bookingId: booking.id, expectedUpdatedAt: fresh.booking.expectedUpdatedAt, booking: fresh.booking, startAt: fresh.booking.startAt, endAt: fresh.booking.endAt, lines: fresh.lines, total: fresh.lines.reduce((total, line) => total + Number(line.lineTotal), 0), planHash: "", available: true, conflicts: [], changed: { services: false, time: false, staff: false, publicNotes: false, internalNotes: false } }, fresh.staff);
        } finally { reads.current.delete(read); }
      };
      if (acknowledged.current) { await readSaved(); return; }
      let result;
      if (full) {
        if (!attempt.current || !uncertain && (attempt.current.planHash !== preview!.planHash || JSON.stringify(attempt.current.draft) !== signature)) attempt.current = { bookingId: booking.id, expectedUpdatedAt: savedVersion.current, draft: payload, planHash: preview!.planHash, requestId: crypto.randomUUID() };
        result = await saveBookingEditAction(attempt.current);
      } else result = await saveOwnerWorkspaceBookingAction({ bookingId: booking.id, expectedUpdatedAt: savedVersion.current, ...(draft.publicNotes !== baseline.publicNotes ? { publicNotes: draft.publicNotes } : {}), ...(draft.internalNotes !== baseline.internalNotes ? { internalNotes: draft.internalNotes } : {}) });
      if (!validResult(epoch, owner)) return;
      if (!result.ok && full && ["unavailable", "invalid_response"].includes(result.code ?? "")) {
        setUncertain(true);
        setSaveError(result.message);
        return;
      }
      setUncertain(false);
      if (result.ok) {
        acknowledged.current = true;
        acknowledgedVersion.current = ("currentUpdatedAt" in result ? result.currentUpdatedAt : "updatedAt" in result ? result.updatedAt : null) ?? null;
        supersededAcknowledgement.current = "superseded" in result && result.superseded === true || "replayed" in result && result.replayed === true && !("superseded" in result);
        setSavedDetailsPending(true);
        if ("scopeKey" in result && result.scopeKey !== scope) { setInvalidated(true); callbacks.current.onBack(); return; }
        if ("committedPlan" in result && result.committedPlan && !supersededAcknowledgement.current) deliver(result.committedPlan, context!.staff);
        else await readSaved();
      }
      else { setSaveError(result.message); if (["stale_plan", "plan_changed", "plan_hash_changed"].includes(result.code ?? "")) { setSheet(null); setPreviewState(null); setPreviewError(result.message); setPreviewRetry(value => value + 1); attempt.current = null; } }
    } catch {
      if (validResult(epoch, owner)) { setUncertain(full); setSaveError(acknowledged.current ? "Your changes were saved. The updated details could not be loaded. Please try again." : "Could not save this appointment. Your changes are still here. Please try again."); }
    } finally { running.current = false; if (validResult(epoch, owner)) { setPending(false); callbacks.current.onPendingChange(acknowledged.current); } }
  }

  const authoritative = preview ?? (context ? { lines: context.lines, total: context.lines.reduce((total, line) => total + Number(line.lineTotal), 0), startAt: context.booking.startAt, endAt: context.booking.endAt } : null);
  const elapsed = authoritative ? (Date.parse(authoritative.endAt) - Date.parse(authoritative.startAt)) / 60000 : 0;
  const selectedLine = sheet && "key" in sheet ? draft.lines.find(line => line.key === sheet.key) : null;
  function reviewRows() {
    if (!context || !preview) return [];
    const result: { label: string; before: string; after: string }[] = [];
    if (preview.startAt !== context.booking.startAt && Date.parse(preview.startAt) !== Date.parse(context.booking.startAt)) result.push({ label: "Start", before: lineDate(context.booking.startAt), after: lineDate(preview.startAt) });
    const retained = new Set(draft.lines.flatMap(line => line.lineId ? [line.lineId] : []));
    for (const original of context.lines.filter(line => !line.parentKey)) {
      const replacement = draft.lines.find(line => replacements[line.key] === original.key);
      if (replacement) result.push({ label: "Service", before: original.name, after: rowName(replacement.key) });
      else if (!retained.has(original.lineId ?? original.key)) result.push({ label: "Removed", before: [original.name, ...context.lines.filter(line => line.parentKey === original.key).map(line => line.name)].join(" + "), after: "" });
    }
    for (const line of preview.lines.filter(line => !line.parentKey)) {
      const original = context.lines.find(item => item.key === (replacements[line.key] ?? line.key));
      if (!original) result.push({ label: "Added", before: "", after: line.name });
      if (original && original.staffId !== line.staffId) result.push({ label: "Staff", before: staffName(original.staffId), after: staffName(line.staffId) });
      const oldExtras = context.lines.filter(item => item.parentKey === original?.key).map(item => item.name).join(", ");
      const newExtras = preview.lines.filter(item => item.parentKey === line.key).map(item => item.name).join(", ");
      if (oldExtras !== newExtras) result.push({ label: "Add-ons", before: oldExtras || translate("None"), after: newExtras || translate("None") });
    }
    const oldDuration = (Date.parse(context.booking.endAt) - Date.parse(context.booking.startAt)) / 60000;
    if (oldDuration !== elapsed) result.push({ label: "Duration", before: `${duration(oldDuration)} ${translate("min")}`, after: `${duration(elapsed)} ${translate("min")}` });
    const oldTotal = context.lines.reduce((total, line) => total + Number(line.lineTotal), 0);
    if (oldTotal !== preview.total) result.push({ label: "Total", before: money(oldTotal), after: money(preview.total) });
    return result;
  }
  if (invalidated) return null;
  if (!context || contextError) return <div className={styles.blocked} role={contextError ? "alert" : "status"}><WorkspaceText text={contextError || "Loading appointment…"} />{contextError ? <button type="button" className={styles.text} onClick={() => { setContextError(""); setContextRetry(value => value + 1); }}><WorkspaceText text="Try again" /></button> : null}</div>;
  const sheetTitle = sheet?.kind === "catalog" ? sheet.mode === "add" ? "Add services" : "Change service" : sheet?.kind === "staff" ? "Choose staff" : sheet?.kind === "addons" ? "Add-ons" : sheet?.kind === "notes" ? "Notes" : sheet?.kind === "review" ? "Review changes" : "Discard changes?";
  return <div className={styles.editor} data-testid="appointment-services-editor">
    <div className={styles.body}>
      <div className={styles.customer}><h2>{booking.customer?.name || translate("Unknown customer")}</h2><span className={styles.status}><WorkspaceText text={statusLabel} /></span></div>
      {full ? <fieldset disabled={pending || stale || uncertain || savedDetailsPending} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
        <label className={styles.field}><span><WorkspaceText text="Date" /></span><input type="date" required aria-label={translate("Appointment date")} value={draft.startLocal.split("T")[0]} onChange={event => setDraft(current => ({ ...current, startLocal: `${event.target.value}T${current.startLocal.split("T")[1] ?? ""}` }))} /></label>
        <label className={styles.field}><span><WorkspaceText text="Start" /></span><input ref={startInput} type="time" required aria-label={translate("Start")} value={draft.startLocal.split("T")[1] ?? ""} onChange={event => setDraft(current => ({ ...current, startLocal: `${current.startLocal.split("T")[0]}T${event.target.value}` }))} /></label>
        <section aria-labelledby="appointment-edit-services"><div className={styles.sectionHead}><h2 id="appointment-edit-services"><WorkspaceText text="Services" /></h2><button type="button" className={styles.text} disabled={rootLines.length >= 20} onClick={() => open({ kind: "catalog", mode: "add" })}>＋ <WorkspaceText text="Add" /></button></div>
          {rootLines.map(line => { const item = row(line.key), extras = draft.lines.filter(child => child.parentKey === line.key), addons = compatibleAddons(line.serviceId); return <div className={styles.service} key={line.key} data-edit-line={line.key}>
            <div className={styles.lineTop}><button type="button" className={styles.serviceName} aria-label={`${translate("Change service")}: ${rowName(line.key)}`} onClick={() => open({ kind: "catalog", mode: "replace", key: line.key })}><span className={styles.nameWrap}><span>{rowName(line.key)}</span><span className={styles.chevron} aria-hidden="true">›</span></span><span className={styles.money}>{item ? money(Number(item.lineTotal)) : "…"}</span></button><button type="button" className={styles.remove} disabled={rootLines.length === 1} aria-label={`${translate("Remove service")}: ${rowName(line.key)}`} onClick={() => setDraft(current => ({ ...current, lines: removeAppointmentDraftLine(current.lines, line.key) }))}>×</button></div>
            <div className={styles.lineMeta}><span>{item ? <>{item.durationMinutes} <WorkspaceText text="min" /></> : translate("Checking…")}</span><span aria-hidden="true">·</span><button type="button" className={styles.staff} aria-label={`${translate("Choose staff")}: ${rowName(line.key)}`} onClick={() => open({ kind: "staff", key: line.key })}>{staffName(line.staffId)}<span aria-hidden="true">›</span></button></div>
            {extras.length ? <div className={styles.addonList}>{extras.map(extra => <div className={styles.addon} key={extra.key}><button type="button" onClick={() => open({ kind: "addons", key: line.key })}>＋ {rowName(extra.key)}</button><span className={styles.money}>{row(extra.key) ? money(Number(row(extra.key)!.lineTotal)) : "…"}</span><button type="button" className={styles.remove} aria-label={`${translate("Remove add-on")}: ${rowName(extra.key)}`} onClick={() => setDraft(current => ({ ...current, lines: removeAppointmentDraftLine(current.lines, extra.key) }))}>×</button></div>)}</div> : addons.length ? <button type="button" className={`${styles.text} ${styles.addonLink}`} onClick={() => open({ kind: "addons", key: line.key })}>＋ <WorkspaceText text="Add-on" /></button> : null}
          </div>; })}
        </section>
      </fieldset> : <div className={styles.blocked}><WorkspaceText text={context.blockedReason || "This appointment can no longer have services adjusted."} />{context.ticketHref ? <a href={context.ticketHref}><WorkspaceText text="Open ticket" /> ↗</a> : null}</div>}
      {notesAllowed ? <button type="button" className={styles.notesRow} disabled={pending || stale || uncertain || savedDetailsPending} onClick={() => open({ kind: "notes" })}><span><WorkspaceText text="Notes" /></span><span>{draft.publicNotes || draft.internalNotes || translate("Add a note")}</span><span aria-hidden="true">›</span></button> : null}
      {stale ? <p className={styles.error} role="alert"><WorkspaceText text="This appointment changed on another screen. Your draft is kept. Return to details to review the latest appointment." /></p> : null}
      {previewLoading ? <p className={styles.pending} role="status"><WorkspaceText text="Checking availability…" /></p> : null}
      {previewError ? <p className={styles.error} role="alert"><WorkspaceText text={previewError} /> <button className={styles.text} type="button" onClick={() => setPreviewRetry(value => value + 1)}><WorkspaceText text="Try again" /></button></p> : null}
      {preview && !preview.available ? <div className={styles.error} role="status">{preview.conflicts.map((conflict, index) => <p key={index}><WorkspaceText text={conflict.message} /><button type="button" className={styles.text} onClick={() => { startInput.current?.focus(); startInput.current?.scrollIntoView({ block: "center", behavior: "smooth" }); }}><WorkspaceText text="Change time" /></button>{conflict.key && rootLines.some(line => line.key === conflict.key) ? <button type="button" className={styles.text} onClick={() => open({ kind: "staff", key: conflict.key! })}><WorkspaceText text="Choose staff" /></button> : null}</p>)}</div> : null}
      {preview?.warnings?.length ? <div className={styles.pending} role="status">{preview.warnings.map((warning, index) => <p key={index}><WorkspaceText text={warning.message} /></p>)}</div> : null}
      {saveError ? <p className={styles.error} role="alert"><WorkspaceText text={saveError} /></p> : null}
    </div>
    {(full || notesAllowed) ? <footer className={styles.footer}>{full ? <div className={styles.total}><span>{rootLines.length} <WorkspaceText text={rootLines.length === 1 ? "service" : "services"} /> · {duration(elapsed)} <WorkspaceText text="min" /></span><strong>{authoritative ? money(Number(authoritative.total)) : "…"}</strong></div> : null}<button type="button" className={styles.primary} disabled={pending || stale && !savedDetailsPending || !dirty || !savedDetailsPending && full && (!preview || previewLoading || Boolean(previewError) || !preview.available)} onClick={() => uncertain || savedDetailsPending ? void save() : saveRequested()}><WorkspaceText text={pending ? savedDetailsPending ? "Loading details…" : "Saving…" : uncertain || savedDetailsPending ? "Try again" : "Save changes"} /></button></footer> : null}
    {sheet ? <EditorSheet key={sheet.kind === "staff" || sheet.kind === "addons" ? `${sheet.kind}:${sheet.key}` : sheet.kind} title={sheetTitle} pending={pending} onClose={() => setSheet(null)} footer={sheet.kind === "catalog" ? <button type="button" className={styles.primary} disabled={!staged.length} onClick={applyServices}>{sheet.mode === "replace" ? translate("Replace service") : `${translate("Add")} ${staged.length || ""} ${translate(staged.length === 1 ? "service" : "services")}`}</button> : sheet.kind === "notes" || sheet.kind === "addons" ? <button type="button" className={styles.primary} onClick={() => setSheet(null)}><WorkspaceText text="Done" /></button> : sheet.kind === "review" ? <button type="button" className={styles.primary} disabled={pending || !savedDetailsPending && (!preview?.available || previewLoading || stale)} onClick={() => void save()}><WorkspaceText text={pending ? savedDetailsPending ? "Loading details…" : "Saving…" : uncertain || savedDetailsPending ? "Try again" : "Save changes"} /></button> : sheet.kind === "discard" ? <><button type="button" className={styles.primary} onClick={() => setSheet(null)}><WorkspaceText text="Keep editing" /></button><button type="button" className={styles.text} onClick={() => callbacks.current.onBack()}><WorkspaceText text="Discard changes" /></button></> : undefined}>
      {sheet.kind === "catalog" ? <><input type="search" value={query} aria-label={translate("Search services")} placeholder={translate("Search services")} onChange={event => setQuery(event.target.value)} /><div className={styles.tabs} role="tablist" aria-label={translate("Service categories")}>{categories.map(item => <button type="button" className={styles.tab} role="tab" key={item} aria-selected={category === item} onClick={() => setCategory(item)}>{translate(item)}</button>)}</div>{catalogMatches.map(item => <button type="button" key={item.id} className={styles.choice} aria-pressed={staged.includes(item.id)} onClick={() => setStaged(current => sheet.mode === "replace" ? [item.id] : current.includes(item.id) ? current.filter(id => id !== item.id) : current.length + rootLines.length < 20 ? [...current, item.id] : current)}><span><strong>{item.name}</strong><small>{item.durationMinutes} <WorkspaceText text="min" /></small></span><span className={styles.money}>{money(Number(item.basePrice))}</span><span className={styles.check} aria-hidden="true">{staged.includes(item.id) ? "✓" : "＋"}</span></button>)}{!catalogMatches.length ? <p className={styles.empty}><WorkspaceText text="No matching services" /></p> : null}</> : null}
      {sheet.kind === "staff" && selectedLine ? <><p className={styles.context}>{rowName(selectedLine.key)}{row(selectedLine.key)?.startAt ? ` · ${lineDate(row(selectedLine.key)!.startAt!)}` : ""}</p><input type="search" role="combobox" aria-expanded={Boolean(visibleCandidates)} aria-controls="appointment-staff-options" aria-label={translate("Search staff")} placeholder={translate("Search staff")} value={query} maxLength={100} onChange={event => { setQuery(event.target.value); setCandidateError(""); }} onKeyDown={event => { if (event.key === "ArrowDown") { event.preventDefault(); document.getElementById("appointment-staff-options")?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus(); } }} />{candidateError ? <p className={styles.error} role="alert"><WorkspaceText text={candidateError} /> <button type="button" className={styles.text} onClick={() => { setCandidates(null); setCandidateError(""); setCandidateRetry(value => value + 1); }}><WorkspaceText text="Try again" /></button></p> : !visibleCandidates ? <p className={styles.pending} role="status"><WorkspaceText text="Checking availability…" /></p> : <div role="listbox" id="appointment-staff-options" aria-label={translate("Staff")}>{context.anyProfessionalEnabled && searchTextMatches([translate("Unassigned")], query) ? <button type="button" className={styles.choice} role="option" aria-selected={!selectedLine.staffId} onClick={() => { setDraft(current => ({ ...current, lines: assignAppointmentDraftStaff(current.lines, selectedLine.key, null) })); setSheet(null); }}><strong><WorkspaceText text="Unassigned" /></strong><span className={styles.check} aria-hidden="true">{!selectedLine.staffId ? "✓" : ""}</span></button> : null}{visibleCandidates.candidates.filter(item => searchTextMatches([staffName(item.staffId)], query)).map(item => <button type="button" className={styles.choice} role="option" aria-selected={selectedLine.staffId === item.staffId} disabled={!item.selectable} key={item.staffId} onClick={() => { setDraft(current => ({ ...current, lines: assignAppointmentDraftStaff(current.lines, selectedLine.key, item.staffId) })); setSheet(null); }}><span><strong>{staffName(item.staffId)}</strong><small>{item.ownConflicts[0]?.message ? translate(item.ownConflicts[0].message) : !item.available ? translate("Other services need review.") : `${item.startAt ? lineDate(item.startAt) : translate("No scheduled time")} · ${money(Number(item.lineTotal))}`}</small></span><span className={styles.check} aria-hidden="true">{selectedLine.staffId === item.staffId ? "✓" : ""}</span></button>)}{!visibleCandidates.candidates.some(item => searchTextMatches([staffName(item.staffId)], query)) ? <p className={styles.empty}><WorkspaceText text="No matching staff" /></p> : null}{visibleCandidates.hasMore ? <p className={styles.pending}><WorkspaceText text="Keep typing to find more staff." /></p> : null}</div>}</> : null}
      {sheet.kind === "addons" && selectedLine ? <><p className={styles.context}>{rowName(selectedLine.key)}</p>{compatibleAddons(selectedLine.serviceId).map(id => service(id)).filter((item): item is NonNullable<typeof item> => Boolean(item)).map(item => { const chosen = draft.lines.some(line => line.parentKey === selectedLine.key && line.serviceId === item.id); return <button type="button" className={styles.choice} aria-pressed={chosen} key={item.id} onClick={() => setDraft(current => ({ ...current, lines: setAppointmentDraftAddon(current.lines, selectedLine.key, item.id, compatibleAddons(selectedLine.serviceId).filter(id => service(id)?.addOnGroup === "one"), crypto.randomUUID()) }))}><span><strong>{item.name}</strong><small>{item.durationMinutes} <WorkspaceText text="min" /></small></span><span>{money(Number(item.basePrice))}</span><span className={styles.check} aria-hidden="true">{chosen ? "✓" : "＋"}</span></button>; })}</> : null}
      {sheet.kind === "notes" ? <><label className={styles.noteField}><span><WorkspaceText text="Customer note" /></span><textarea maxLength={2000} rows={2} value={draft.publicNotes} onChange={event => setDraft(current => ({ ...current, publicNotes: event.target.value }))} disabled={pending} /></label><label className={styles.noteField}><span><WorkspaceText text="Internal note" /></span><textarea maxLength={2000} rows={2} value={draft.internalNotes} onChange={event => setDraft(current => ({ ...current, internalNotes: event.target.value }))} disabled={pending} /></label>{full && context.overrideAllowed ? <details className={styles.more}><summary><WorkspaceText text="More options" /></summary><label className={styles.noteField}><span><WorkspaceText text="Reason for overlapping appointments" /></span><input maxLength={2000} value={draft.overrideReason} onChange={event => setDraft(current => ({ ...current, overrideReason: event.target.value }))} /></label></details> : null}</> : null}
      {sheet.kind === "review" ? <><p className={styles.context}>{booking.customer?.name} · {preview ? lineDate(preview.startAt) : ""}</p>{reviewRows().map((item, index) => <div className={styles.reviewRow} key={index}><span><WorkspaceText text={item.label} /></span><div>{item.before ? <span className={styles.old}>{item.before}</span> : null}{item.before && item.after ? <span aria-hidden="true">→ </span> : null}{item.after ? <strong>{item.after}</strong> : null}</div></div>)}{Number(booking.deposit_paid_cents) > 0 ? <div className={styles.reviewRow}><span><WorkspaceText text="Deposit" /></span><strong>{money(Number(booking.deposit_paid_cents) / 100)} <WorkspaceText text="paid" /></strong></div> : null}{saveError ? <p className={styles.error} role="alert"><WorkspaceText text={saveError} /></p> : null}</> : null}
      {sheet.kind === "discard" ? <p><WorkspaceText text="Your appointment has not been changed." /></p> : null}
    </EditorSheet> : null}
  </div>;
}
