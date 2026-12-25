"use client";
import { useEffect, useState } from "react";
import { defaultRewardProgram } from "@/types/rewardlumi";
import styles from "./rewardlumi.module.css";

type Data = {
  promotions: { id: string; name: string; starts_at: string; ends_at: string; status: string; salons: number }[];
  activeSalons: number;
  members: number;
  paidConversions: number;
};

async function command(op: "load" | "save", args = {}, signal?: AbortSignal): Promise<Data> {
  const response = await fetch("/api/rewards", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ scope: "admin", op, args }), signal,
  });
  const result = await response.json();
  if (!response.ok || !Array.isArray(result?.promotions) ||
      ![result.activeSalons, result.members, result.paidConversions].every(Number.isFinite)) {
    throw new Error("Campaign data unavailable.");
  }
  return result;
}

export function RewardAdmin() {
  const [data, setData] = useState<Data>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [name, setName] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [status, setStatus] = useState("draft");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    command("load", {}, controller.signal).then(result => {
      if (!controller.signal.aborted) setData(result);
    }).catch(() => {
      if (!controller.signal.aborted) setLoadFailed(true);
    });
    return () => controller.abort();
  }, [attempt]);

  const invalidRange = Boolean(start && end && new Date(end) <= new Date(start));
  const canSave = !!data && !busy && !!name.trim() && !!start && !!end && !invalidRange;
  async function save() {
    if (!canSave) return;
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      setData(await command("save", {
        name, startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString(),
        status, template: { ...defaultRewardProgram, nearby: true },
      }));
      setName("");
      setSaved(true);
    } catch {
      setError("Save could not be confirmed. Reload the campaign list before trying again.");
    } finally {
      setBusy(false);
    }
  }

  const timeZone = data ? Intl.DateTimeFormat().resolvedOptions().timeZone : "";
  const inputClass = "w-full min-w-0 min-h-11 rounded-md border border-zinc-300 bg-white px-2 py-2 text-sm";
  const panel = "min-w-0 rounded-lg border border-zinc-200 bg-white p-4 text-sm";
  return <div className="mx-auto grid max-w-4xl gap-4 [overflow-wrap:anywhere]">
    <header><h1 className="text-2xl font-semibold">Reward campaigns</h1>
      <p className={styles.muted}>Internal names stay here. Owners see Reward System and choose their own rules.</p>
    </header>
    {!data ? <section className={panel}>
      {loadFailed ? <div className="flex flex-wrap items-center justify-between gap-3">
        <p role="alert">Reward campaigns could not load. Totals are unavailable.</p>
        <button type="button" className="dashboard-button" onClick={() => { setLoadFailed(false); setAttempt(value => value + 1); }}>Retry</button>
      </div> : <p role="status">Loading reward campaigns…</p>}
    </section> : <>
      <section className={panel}><div className="grid grid-cols-3 gap-3 text-xs [&_strong]:block [&_strong]:text-xl">
        <span><strong>{data.activeSalons}</strong>Active salons</span>
        <span><strong>{data.members}</strong>Members</span>
        <span><strong>{data.paidConversions}</strong>Paid conversions</span>
      </div></section>
      <section className={panel}>
        <h2 className="mb-1 text-lg font-semibold">New invitation</h2>
        <p className={styles.muted}>All dates use your device time zone{timeZone ? " (" + timeZone + ")" : ""}.</p>
        <fieldset className="admin-compact-editor mt-3 grid min-w-0 gap-3" disabled={busy} onChange={() => setSaved(false)}>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <label className="grid min-w-0 gap-1">Internal name<input className={inputClass} value={name} maxLength={120} onChange={e => setName(e.target.value)}/></label>
            <label className="grid min-w-0 gap-1">Status<select className={inputClass} value={status} onChange={e => setStatus(e.target.value)}>
              <option value="draft">Draft</option><option value="active">Active</option><option value="ended">Ended</option>
            </select></label>
            <label className="grid min-w-0 gap-1">Starts<input className={inputClass} type="datetime-local" value={start} onChange={e => setStart(e.target.value)}/></label>
            <label className="grid min-w-0 gap-1">Ends<input className={inputClass} type="datetime-local" value={end} onChange={e => setEnd(e.target.value)}/></label>
          </div>
          {invalidRange && <p role="alert" className={styles.error}>End time must be after start time.</p>}

          <p className="text-sm text-zinc-600">Uses the default editable reward template. Owners must explicitly confirm participation and save their program. No messages are sent automatically.</p>
          <button type="button" className="dashboard-button dashboard-button-primary justify-self-start" disabled={!canSave} onClick={() => void save()}>
            {busy ? "Saving…" : "Save internal campaign"}
          </button>
        </fieldset>
        {error && <p role="alert" className={styles.error}>{error}</p>}
        {saved && <p role="status">Internal campaign saved.</p>}
      </section>
      {!data.promotions.length && <p className={styles.muted}>No internal campaigns yet.</p>}
      {data.promotions.map(p => <section className={panel} key={p.id}>
        <h2 className="mb-1 font-semibold">{p.name}</h2><p>{p.status} · {p.salons} {p.salons === 1 ? "salon" : "salons"} joined</p>
        <p className={styles.muted}>{new Date(p.starts_at).toLocaleString()} – {new Date(p.ends_at).toLocaleString()}</p>
      </section>)}
    </>}
  </div>;
}
