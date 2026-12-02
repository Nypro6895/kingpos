"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { WorkspaceText as T } from "@/components/workspace-language";
import { callOwnerAttention } from "./owner-attention-panel";
import s from "./owner-attention.module.css";

type WaitingState = { viewerId?: string; revisions: Record<string, string>; ignored: string[]; operations: Record<string, string> };
type Reminders = { state: WaitingState; busy: string[]; ignore: (visitId: string) => Promise<void>; undo: (visitId: string) => Promise<void> };
const Context = createContext<Reminders | null>(null);
const empty: WaitingState = { revisions: {}, ignored: [], operations: {} };

/** Hides only this owner's reminder. Actual visit state and queue totals are untouched. */
export function OwnerWaitingReminders({ salonId, children }: { salonId: string; children: ReactNode }) {
  const [state, setState] = useState<WaitingState>(empty), [busy, setBusy] = useState<string[]>([]), [error, setError] = useState("");
  const active = useRef(true), requests = useRef(new Map<string, string>()), running = useRef(new Set<string>());
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const data = await callOwnerAttention(salonId, { op: "read", mode: "waiting" }, signal) as WaitingState;
      if (active.current && !signal?.aborted) { setState(data); setError(""); }
    } catch (e) { if (active.current && !signal?.aborted) setError(e instanceof Error ? e.message : "Waiting reminders unavailable"); }
  }, [salonId]);
  useEffect(() => {
    active.current = true; const controller = new AbortController();
    const initial = setTimeout(() => void load(controller.signal), 0);
    const refresh = () => { if (document.visibilityState === "visible" && !running.current.size) void load(controller.signal); };
    const reset = () => { active.current = false; controller.abort(); setState(empty); setBusy([]); requests.current.clear(); running.current.clear(); };
    const timer = setInterval(refresh, 60000);
    document.addEventListener("visibilitychange", refresh); window.addEventListener("owner-waiting-reminders-updated", refresh); window.addEventListener("reylumi:experience-reset", reset);
    return () => { active.current = false; controller.abort(); clearTimeout(initial); clearInterval(timer); document.removeEventListener("visibilitychange", refresh); window.removeEventListener("owner-waiting-reminders-updated", refresh); window.removeEventListener("reylumi:experience-reset", reset); };
  }, [load]);
  async function mutate(visitId: string, undo: boolean) {
    if (!active.current || running.current.has(visitId) || !state.revisions[visitId] || undo && !state.operations[visitId]) return;
    running.current.add(visitId); setBusy([...running.current]); setError("");
    const requestKey = `${visitId}:${state.revisions[visitId]}`;
    if (!requests.current.has(requestKey)) requests.current.set(requestKey, crypto.randomUUID());
    try {
      await callOwnerAttention(salonId, undo ? { op: "undo", operationId: state.operations[visitId], viewerId: state.viewerId } : { op: "ignore-waiting", visitId, revision: state.revisions[visitId], requestId: requests.current.get(requestKey), viewerId: state.viewerId });
      if (active.current) { if (undo) requests.current.delete(requestKey); await load(); }
    } catch (e) { if (active.current) setError(e instanceof Error ? e.message : "Unable to save reminder"); }
    finally { running.current.delete(visitId); if (active.current) setBusy([...running.current]); }
  }
  return <Context.Provider value={{ state, busy, ignore: id => mutate(id, false), undo: id => mutate(id, true) }}>{children}{error && <p className={s.error} role="alert">{error} <button type="button" className={s.waitingReminderAction} onClick={() => void load()}><T text="Try again" /></button></p>}</Context.Provider>;
}

export function OwnerWaitingReminder({ visitId, children }: { visitId: string; children: ReactNode }) {
  const reminders = useContext(Context);
  const id = visitId.replace(/^visit:/, "");
  if (!reminders || !/^[0-9a-f-]{36}$/i.test(id)) return children;
  const busy = reminders.busy.includes(id), ignored = reminders.state.ignored.includes(id);
  return ignored ? <div className={s.waitingReminder} data-waiting-reminder-hidden={id}>
    <p className={s.waitingReminderNote}><T text="Reminder hidden" /></p>
    <button className={s.waitingReminderAction} type="button" disabled={busy} onClick={() => void reminders.undo(id)}><T text="Undo" /></button>
  </div> : <div className={s.waitingReminder}>
    <div className={s.waitingReminderContent}>{children}</div>
    <button className={s.waitingReminderAction} type="button" disabled={busy || !reminders.state.revisions[id]} onClick={() => void reminders.ignore(id)}><T text="Ignore" /></button>
  </div>;
}
