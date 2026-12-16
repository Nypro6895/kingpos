"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CustomerDisplayPhoneResult } from "@/app/pos/actions";
import type { PairedDisplayTransport } from "@/lib/portable-workstation-client";
import { reportedCheckInCommands } from "@/lib/reported-check-in-client";
import type { ReportedCheckInAttempt, ReportedCheckInCompleteResult } from "@/lib/reported-check-in-types";
import { useSupplementalKeyboard } from "@/lib/portable-keyboard-preference";
import { WorkspaceText } from "@/components/workspace-language";
import styles from "./reported-check-in-panel.module.css";

type Props = {
  token: string; phone: string; transport?: PairedDisplayTransport;
  disabled: boolean; appOnly?: boolean; name: string;
  onName(value: string): void; onBack(): void;
  getScope(): string;
  onNameConfirm(name: string, retry?: boolean): Promise<ReportedCheckInCompleteResult>;
  onConfirmed(result: CustomerDisplayPhoneResult): void;
};
type Phase = "idle" | "opening" | "waiting" | "finishing" | "blocked" | "retry_begin" | "retry_complete";
const terminalStatus = new Set(["declined", "expired", "cancelled"]);
const requestMessage = (status: string) => status === "declined" ? "This check-in was not confirmed. Start again to try another request."
  : status === "expired" ? "This request expired. Start again to confirm your check-in."
    : status === "identity_name_mismatch" ? "The name doesn’t match. Start again to try another name or confirm in your app."
      : "This check-in request is no longer available. Start again to continue.";
function deadline<T>(operation: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([operation, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), 12000); })]).finally(() => clearTimeout(timer));
}

/** Only this screen's current attempt can advance the existing check-in path. */
export function ReportedCheckInPanel(props: Props) {
  const customerKeyboard = useSupplementalKeyboard("customer");
  const current = useRef(props);
  useLayoutEffect(() => { current.current = props; });
  const scope = useRef<string | null>(null);
  useLayoutEffect(() => { scope.current = current.current.getScope(); }, []);
  const commands = useMemo(() => reportedCheckInCommands(props.token, props.transport), [props.token, props.transport]);
  const [phase, setPhase] = useState<Phase>("idle"), [attempt, setAttempt] = useState<ReportedCheckInAttempt | null>(null), [message, setMessage] = useState("");
  const active = useRef<ReportedCheckInAttempt | null>(null), generation = useRef(0), busy = useRef(false), applied = useRef(false), mounted = useRef(true), requestId = useRef<string | null>(null);
  const lastSubmission = useRef<{ kind: "app" } | { kind: "name"; name: string } | null>(null);
  const live = (version: number) => mounted.current && version === generation.current && !applied.current && scope.current === current.current.getScope();
  const cancel = (value: ReportedCheckInAttempt | null) => { if (value && ["pending", "approved"].includes(value.status)) void commands.cancel(value.id).catch(() => {}); };
  const retire = () => { mounted.current = false; generation.current++; busy.current = false; cancel(active.current); };
  useLayoutEffect(() => {
    mounted.current = true;
    return () => retire();
    // Commands are scoped by the parent screen's token/phone/draft key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commands]);

  function blocked(status: string) {
    generation.current++; busy.current = false; requestId.current = null;
    setPhase("blocked"); setMessage(requestMessage(status));
  }
  function accept(result: ReportedCheckInCompleteResult, version: number) {
    if (!live(version)) return;
    if (result.ok) {
      applied.current = true; busy.current = false; generation.current++;
      if (active.current) active.current = { ...active.current, status: "completed" };
      current.current.onConfirmed(result.data);
    } else if (result.code === "approval_pending") { busy.current = false; setPhase("waiting"); }
    else if (result.code === "profile_required" && current.current.appOnly) { busy.current = false; setPhase("idle"); setMessage("Confirm in your Reylumi app to continue."); }
    else if (result.code && (result.code.startsWith("approval_") || result.code === "identity_name_mismatch")) {
      cancel(active.current); blocked(result.code.replace(/^approval_/, ""));
    } else { busy.current = false; setPhase("retry_complete"); setMessage(result.error || "Unable to confirm. Reconnect and try again."); }
  }
  async function finish(value: ReportedCheckInAttempt, version: number) {
    if (!live(version) || busy.current) return;
    lastSubmission.current = { kind: "app" };
    busy.current = true; setPhase("finishing"); setMessage("");
    try { accept(await deadline(commands.complete(value.id, current.current.phone)), version); }
    catch { if (live(version)) { busy.current = false; setPhase("retry_complete"); setMessage("Confirmation received. Reconnect and try again to finish this check-in."); } }
  }
  async function begin() {
    if (busy.current || props.disabled) return;
    const version = ++generation.current;
    busy.current = true; applied.current = false; setPhase("opening"); setMessage("");
    requestId.current ??= crypto.randomUUID();
    const operation = commands.begin(current.current.phone, requestId.current);
    // A late begin still needs cancellation when Back/reset already retired it.
    void operation.then(result => { if (result.ok) { if (!live(version)) cancel(result.attempt); else active.current = result.attempt; } }).catch(() => {});
    try {
      const result = await deadline(operation);
      if (!live(version)) return;
      busy.current = false;
      if (!result.ok) { setPhase("retry_begin"); setMessage(result.error); return; }
      active.current = result.attempt; setAttempt(result.attempt);
      if (terminalStatus.has(result.attempt.status)) { blocked(result.attempt.status); return; }
      if (result.attempt.status === "approved" || result.attempt.status === "completed") await finish(result.attempt, version);
      else setPhase("waiting");
    } catch { if (live(version)) { busy.current = false; setPhase("retry_begin"); setMessage("Unable to connect. Reconnect and try again."); } }
  }
  useEffect(() => {
    if (phase !== "waiting" || !attempt) return;
    let alive = true; let timer: ReturnType<typeof setTimeout>;
    const version = generation.current, id = attempt.id;
    const poll = async () => {
      try {
        const result = await deadline(commands.read(id));
        if (!alive || !live(version)) return;
        if (!result.ok) {
          if (result.code === "approval_unavailable") { blocked("cancelled"); return; }
          setMessage(current.current.appOnly ? "Waiting for a connection. Reconnect to check this request." : "Waiting for a connection. You can still confirm your name.");
        } else {
          active.current = result.attempt; setAttempt(result.attempt); setMessage("");
          if (terminalStatus.has(result.attempt.status)) { blocked(result.attempt.status); return; }
          if (result.attempt.status === "approved" || result.attempt.status === "completed") { await finish(result.attempt, version); return; }
        }
      } catch { if (!alive || !live(version)) return; setMessage(current.current.appOnly ? "Waiting for a connection. Reconnect to check this request." : "Waiting for a connection. You can still confirm your name."); }
      if (alive && live(version)) timer = setTimeout(() => void poll(), 1500);
    };
    timer = setTimeout(() => void poll(), 500);
    return () => { alive = false; clearTimeout(timer); };
    // Re-rendered kiosk clocks must not restart an in-flight approval read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, attempt?.id, commands]);

  async function confirmName(retry = false) {
    const previous = lastSubmission.current;
    const name = retry && previous?.kind === "name" ? previous.name : current.current.name.trim();
    if (busy.current || props.disabled || !name || phase === "blocked" || phase === "retry_begin" || phase === "retry_complete" && !retry) return;
    const version = ++generation.current;
    lastSubmission.current = { kind: "name", name };
    busy.current = true; setPhase("finishing"); setMessage("");
    try {
      const pending = active.current;
      const result = pending ? await deadline(commands.name(pending.id, current.current.phone, name)) : await deadline(current.current.onNameConfirm(name, retry));
      accept(result, version);
    } catch { if (live(version)) { busy.current = false; setPhase("retry_complete"); setMessage("Unable to confirm. Reconnect and try again."); } }
  }
  function startAgain() { generation.current++; busy.current = false; cancel(active.current); active.current = null; setAttempt(null); requestId.current = null; lastSubmission.current = null; current.current.onName(""); setPhase("idle"); setMessage(""); }
  function back() { generation.current++; busy.current = false; cancel(active.current); current.current.onBack(); }
  const locked = props.disabled || phase === "opening" || phase === "finishing";
  const restart = phase === "blocked";
  const resumable = phase === "retry_begin" || phase === "retry_complete";
  const maskedPhone = props.phone.replace(/\D/g, "").slice(-4);
  return <section className={styles.root} data-reported-check-in data-customer-display-interaction-panel>
    <header className={styles.header}><div><p className={styles.eyebrow}><WorkspaceText text="Confirm check-in" /></p><h2><WorkspaceText text={props.appOnly ? "Confirm in your app" : "Confirm your name"} /></h2><p className={styles.phone}>••• ••• {maskedPhone}</p></div><button className={styles.back} disabled={props.disabled} type="button" onClick={back}><WorkspaceText text="Back" /></button></header>
    {!props.appOnly ? <form className={styles.form} onSubmit={event => { event.preventDefault(); void confirmName(); }}><label><WorkspaceText text="Name on your Reylumi account" /><input autoFocus autoComplete="name" data-touch-keyboard-type="name" data-touch-keyboard-native-mode="text" inputMode={customerKeyboard ? "none" : "text"} maxLength={80} value={props.name} disabled={locked || restart || resumable} onChange={event => { current.current.onName(event.target.value); setMessage(""); }} /></label><button className={styles.primary} type="submit" disabled={locked || restart || resumable || !props.name.trim()}><WorkspaceText text={phase === "finishing" ? "Checking…" : "Confirm name"} /></button></form> : null}
    <div className={styles.app}>
      {phase === "waiting" ? <p role="status"><WorkspaceText text="Waiting for confirmation in your Reylumi app…" /></p> : null}
      {phase === "opening" ? <p role="status"><WorkspaceText text="Requesting confirmation…" /></p> : null}
      {message ? <p role={restart || resumable ? "alert" : "status"}><WorkspaceText text={message} /></p> : null}
      {restart ? <button className={styles.secondary} type="button" disabled={props.disabled} onClick={startAgain}><WorkspaceText text="Start again" /></button> : resumable ? <button className={styles.secondary} type="button" disabled={props.disabled} onClick={() => { const value = active.current; if (phase === "retry_complete" && lastSubmission.current?.kind === "name") void confirmName(true); else if (phase === "retry_complete" && value) void finish(value, ++generation.current); else void begin(); }}><WorkspaceText text="Try again" /></button> : phase !== "waiting" ? <button className={props.appOnly ? styles.primary : styles.secondary} type="button" disabled={locked} onClick={() => void begin()}><WorkspaceText text="Confirm in app" /></button> : null}
    </div>
  </section>;
}
