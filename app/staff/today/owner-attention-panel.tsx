"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { WorkspaceText as T } from "@/components/workspace-language";
import type { OwnerAttentionData, OwnerAttentionItem, OwnerAttentionOperation, OwnerAttentionSelection } from "@/types/owner-financial-attention";
import { attentionMoney, attentionPresentation, attentionTargetHref, attentionTime } from "@/lib/owner-attention-presentation";
import s from "./owner-attention.module.css";

export const attentionHref = (key: string) => `/staff/today/attention?item=${encodeURIComponent(key)}`;
export async function callOwnerAttention(salonId: string, args: Record<string, unknown>, signal?: AbortSignal) {
  const transport = new AbortController(), abort = () => transport.abort();
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  const timer = setTimeout(abort, 12000);
  try {
    const read = args.op === "read";
    const query = new URLSearchParams({ salonId });
    for (const key of ["item", "page", "mode"]) if (args[key] !== undefined) query.set(key, String(args[key]));
    const response = await fetch(read ? `/api/owner-attention?${query}` : "/api/owner-attention", {
      method: read ? "GET" : "POST", ...(read ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ salonId, ...args }) }), cache: "no-store", signal: transport.signal,
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error ?? "Unable to load financial checks");
    return data;
  } catch (error) {
    if (transport.signal.aborted && !signal?.aborted) throw new Error("Financial checks timed out. Please retry.");
    throw error;
  } finally { clearTimeout(timer); signal?.removeEventListener("abort", abort); }
}

type RowSelection = { selected: boolean; disabled: boolean; selecting: boolean; toggle: () => void };
export function AttentionNotification({ data, item, selection }: { data: OwnerAttentionData; item: OwnerAttentionItem; selection?: RowSelection; onSaved?: () => void }) {
  const view = attentionPresentation(item);
  const title = item.kind === "closing" ? `${item.label}` : view.compactTitle;
  const body = item.kind === "closing" ? `Collected ${attentionMoney(item.collected ?? item.facts?.actualService)} · Expected ${attentionMoney(item.expected ?? item.facts?.expectedService)}` : view.primary;
  const content = <><span className={s.selectionTitle}>{title}</span>{!view.compactAmount && <span className={s.selectionChange}>{body}</span>}
    <span className={s.selectionMeta}>{attentionTime(item, data.timezone, data.today)}{view.ticket && <> · <T text="Edited by" /> {view.actor}</>}{view.reason && <> · {view.reason}</>}</span>
    {data.mode === "history" && <span className={s.selectionMeta}><T text={item.restored_at ? "Restored" : "Ignored"} />{item.acknowledged_at && <> · {new Intl.DateTimeFormat("en-US", { dateStyle: "short", timeStyle: "short", timeZone: data.timezone }).format(new Date(item.acknowledged_at))}</>}</span>}
  </>;
  return <article className={s.selectionRow} data-owner-attention-item={item.item_key} data-selected={selection?.selected || undefined}>
    {selection?.selecting ? <button type="button" className={s.selectionOpen} disabled={selection.disabled} onClick={selection.toggle}>{content}</button>
      : <Link className={s.selectionOpen} href={attentionTargetHref(item)}>{content}</Link>}
    {selection && <label className={s.selectionCheckbox}><input type="checkbox" aria-label={`Select ${title}`} checked={selection.selected} disabled={selection.disabled} onChange={selection.toggle} /></label>}
  </article>;
}

export function OwnerAttentionPanel({ salonId, initialData, initialPage = 0, fullPage = false }: { salonId: string; initialData?: OwnerAttentionData; initialPage?: number; fullPage?: boolean }) {
  const [data, setData] = useState<OwnerAttentionData | null>(initialData ?? null), [error, setError] = useState("");
  const [page, setPage] = useState(initialPage), [history, setHistory] = useState(false);
  const [selecting, setSelecting] = useState(false), [snapshot, setSnapshot] = useState<OwnerAttentionSelection | null>(null);
  const [selected, setSelected] = useState<Record<string, string>>({}), [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false), [operation, setOperation] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; count?: number; requested?: number } | null>(null);
  const [pending, setPending] = useState<OwnerAttentionData | null>(null);
  const controller = useRef<AbortController | null>(null), mutation = useRef<{ signature: string; id: string } | null>(null);
  const live = useRef(true), locked = useRef(false), dataRef = useRef(data), selectingRef = useRef(selecting);
  dataRef.current = data; selectingRef.current = selecting;
  const load = useCallback(async (replace = false) => {
    controller.current?.abort(); const current = new AbortController(); controller.current = current;
    try {
      const next = await callOwnerAttention(salonId, { op: "read", page, mode: history ? "history" : "active" }, current.signal) as OwnerAttentionData;
      if (!live.current || current.signal.aborted) return;
      const old = dataRef.current;
      if (!replace && old && !history && (selectingRef.current || next.items.some(item => !old.items.some(previous => previous.item_key === item.item_key && previous.revision === item.revision)))) setPending(next);
      else { setData(next); setPending(null); }
      setError("");
    } catch (e) { if (live.current && !current.signal.aborted) setError(e instanceof Error ? e.message : "Checks unavailable"); }
  }, [salonId, page, history]);
  useEffect(() => {
    live.current = true;
    const initial = setTimeout(() => void load(true), 0);
    const refresh = () => { if (document.visibilityState === "visible") void load(); };
    const reset = () => { live.current = false; controller.current?.abort(); setData(null); setSnapshot(null); setSelected({}); setAll(false); setSelecting(false); setPending(null); setOperation(null); };
    const update = (event: Event) => { if ((event as CustomEvent).detail?.salonId === salonId) void load(); };
    const timer = setInterval(refresh, 30000);
    document.addEventListener("visibilitychange", refresh); window.addEventListener("owner-attention-updated", update); window.addEventListener("shop-money-updated", refresh); window.addEventListener("reylumi:experience-reset", reset);
    return () => { live.current = false; clearTimeout(initial); controller.current?.abort(); clearInterval(timer); document.removeEventListener("visibilitychange", refresh); window.removeEventListener("owner-attention-updated", update); window.removeEventListener("shop-money-updated", refresh); window.removeEventListener("reylumi:experience-reset", reset); };
  }, [load, salonId]);
  const cancel = () => { setSelecting(false); setSnapshot(null); setSelected({}); setAll(false); mutation.current = null; };
  async function begin(item?: OwnerAttentionItem) {
    if (locked.current || history) return;
    if (selecting && snapshot) { toggle(item); return; }
    locked.current = true; setBusy(true); setError(""); setSelecting(true);
    setSelected(item?.revision ? { [item.item_key]: item.revision } : {});
    try {
      const result = await callOwnerAttention(salonId, { op: "selection", requestId: crypto.randomUUID(), viewerId: data?.viewerId }) as OwnerAttentionSelection;
      if (!live.current) return;
      setSnapshot(result); setAll(false); setSelected(item?.revision ? { [item.item_key]: item.revision } : {});
    } catch (e) { if (live.current) { setError(e instanceof Error ? e.message : "Unable to select"); setSelecting(false); setSelected({}); } }
    finally { locked.current = false; if (live.current) setBusy(false); }
  }
  function toggle(item?: OwnerAttentionItem) {
    if (!item?.revision || locked.current) return;
    mutation.current = null;
    setSelected(previous => { const next = { ...previous }; if (next[item.item_key]) delete next[item.item_key]; else next[item.item_key] = item.revision!; return next; });
  }
  const selectedCount = all ? Math.max(0, (snapshot?.count ?? 0) - Object.keys(selected).length) : Object.keys(selected).length;
  async function ignore() {
    if (!snapshot || !selectedCount || locked.current) return;
    const items = Object.entries(selected).map(([key, revision]) => ({ key, revision }));
    const signature = JSON.stringify({ snapshotId: snapshot.snapshotId, all, items });
    if (mutation.current?.signature !== signature) mutation.current = { signature, id: crypto.randomUUID() };
    locked.current = true; setBusy(true); setError("");
    try {
      const result = await callOwnerAttention(salonId, { op: "ignore-selection", snapshotId: snapshot.snapshotId, requestId: mutation.current.id, all, items, viewerId: data?.viewerId }) as OwnerAttentionOperation;
      if (!live.current) return;
      if (!Number.isInteger(result.ignoredCount) || result.ignoredCount < 0 || result.ignoredCount > selectedCount) throw new Error("Unable to confirm saved changes");
      setOperation(!result.undone && result.ignoredCount > 0 ? result.operationId : null);
      setMessage(result.undone ? { text: "Already restored" } : {
        text: result.ignoredCount === 0 ? "No items ignored" : result.ignoredCount < selectedCount ? "Some items ignored" : "Ignored",
        count: result.ignoredCount, requested: selectedCount,
      });
      cancel(); await load(true);
    } catch (e) { if (live.current) setError(e instanceof Error ? e.message : "Unable to save"); }
    finally { locked.current = false; if (live.current) setBusy(false); }
  }
  async function undo() {
    if (!operation || locked.current) return; locked.current = true; setBusy(true);
    try {
      const result = await callOwnerAttention(salonId, { op: "undo", operationId: operation, viewerId: data?.viewerId });
      if (live.current) {
        setOperation(null);
        setMessage({ text: result.restoredCount ? "Restored" : "Already restored", count: result.restoredCount });
        await load(true);
      }
    }
    catch (e) { if (live.current) setError(e instanceof Error ? e.message : "Unable to restore"); }
    finally { locked.current = false; if (live.current) setBusy(false); }
  }
  // The effect owns the read when page/mode changes. Never expose rows from
  // the previous mode under the new mode's actions, even on a failed read.
  function navigate(nextPage: number, nextHistory = history) {
    if (busy || selecting) return;
    controller.current?.abort(); setData(null); setPending(null); setError("");
    setPage(nextPage); setHistory(nextHistory);
  }
  const visible = data?.salonId === salonId ? (fullPage ? data.items : data.items.slice(0, 5)) : [];
  return <section className={s.panel} aria-busy={busy || !data && !error}>
    <div className={s.selectionHeading}><h2><T text={history ? "Attention history" : "Needs Attention"} /> <span className={s.selectionCount}>{data?.total ?? "…"}</span></h2>
      {!history && !selecting && !!data?.total && <button type="button" disabled={busy} onClick={() => void begin()}><T text="Select" /></button>}
      {selecting && <div className={s.selectionToolbar} role="group" aria-label="Attention selection">
        <button type="button" disabled={busy || !snapshot} onClick={() => { setAll(true); setSelected({}); mutation.current = null; }}><T text="Select all" /> ({snapshot?.count ?? data?.total ?? 0})</button>
        <button type="button" disabled={busy || !selectedCount} onClick={() => void ignore()}><T text="Mark ignored" /> ({selectedCount})</button>
        <button type="button" disabled={busy} onClick={cancel}><T text="Cancel" /></button>
      </div>}
    </div>
    {error && <div role="alert" className={s.error}>{error} <button type="button" onClick={() => void load(true)}><T text="Try again" /></button></div>}
    {pending && !selecting && <button className={s.newItems} type="button" onClick={() => { setData(pending); setPending(null); }}><T text="New or changed items" /> · <T text="Show updates" /></button>}
    {visible.map(item => <AttentionNotification key={`${item.item_key}:${item.operation_id ?? item.revision ?? ""}`} data={data!} item={item} selection={!history ? { selected: all ? !Object.hasOwn(selected, item.item_key) : Object.hasOwn(selected, item.item_key), disabled: busy || !item.revision, selecting, toggle: () => selecting && snapshot ? toggle(item) : void begin(item) } : undefined} />)}
    {data && !error && !data.total && <p className={s.detail}><T text={history ? "No acknowledgment history." : "No financial items awaiting review."} /></p>}
    <div className={s.selectionFooter}>
      <button type="button" disabled={busy || selecting} onClick={() => navigate(0, !history)}><T text={history ? "Back to active items" : "History"} /></button>
      {!fullPage && !history && data && data.total > 5 && <Link href="/staff/today/attention"><T text={`View all ${data.total} items`} /></Link>}
      {fullPage && <>{page > 0 && <button type="button" disabled={busy || selecting} onClick={() => navigate(page - 1)}><T text="Previous" /></button>}{data && (page + 1) * 50 < data.total && <button type="button" disabled={busy || selecting} onClick={() => navigate(page + 1)}><T text="Next" /></button>}</>}
    </div>
    <div className={s.selectionStatus} role="status">{message && <span><T text={message.text} />{message.count !== undefined && <> · {message.count}{message.requested !== undefined && <>/{message.requested}</>}</>}</span>}{operation && <button type="button" disabled={busy} onClick={() => void undo()}><T text="Undo" /></button>}</div>
  </section>;
}

/** Existing saved detail URLs remain readable; normal rows now open the actual ticket. */
export function AttentionActions({ salonId, viewerId, item, onSaved }: { salonId: string; viewerId: string; item: OwnerAttentionItem; onSaved?: () => void; closing?: boolean; compact?: boolean; ignoreOnly?: boolean }) {
  const [error, setError] = useState("");
  return <div className={s.selectionFooter}><Link href={attentionTargetHref(item)}><T text={item.kind === "closing" ? "Daily Report" : "Open ticket"} /></Link>{!item.ignored && <button type="button" onClick={() => void callOwnerAttention(salonId, { op: "ignore", item: item.item_key, viewerId }).then(() => onSaved?.()).catch(e => setError(e.message))}><T text="Mark ignored" /></button>}{error && <p role="alert">{error}</p>}</div>;
}
export function ClosingNotification({ data, item }: { data: Pick<OwnerAttentionData, "salonId" | "viewerId" | "today">; item: OwnerAttentionItem; onSaved?: () => void }) {
  return <article className={s.item}><Link href={attentionTargetHref(item)}>{item.label}</Link><p className={s.detail}>Collected {attentionMoney(item.collected ?? item.facts?.actualService)} · Expected {attentionMoney(item.expected ?? item.facts?.expectedService)}</p><AttentionActions salonId={data.salonId} viewerId={data.viewerId} item={item} /></article>;
}
