"use client";
import { useEffect, useMemo, useState } from "react";
import { rewardMoney, type RewardReport } from "@/types/rewardlumi";
import styles from "./rewardlumi.module.css";

type ReportTransport = (day?: string) => Promise<RewardReport>;
type ReportRequest = { source: { transport?: ReportTransport }; day?: string };
async function readReport({ source, day }: ReportRequest, signal: AbortSignal): Promise<RewardReport> {
  if (source.transport) return source.transport(day);
  const response = await fetch("/api/rewards", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ scope: "owner", op: "report", args: { day: day || null } }),
    cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error ?? "Could not load reward activity.");
  return data;
}

export function RewardActivity({ transport }: { transport?: ReportTransport }) {
  // OwnerSetup is keyed by salon scope. A replaced transport must also hide
  // the previous result immediately, before the next effect runs.
  const initial = useMemo<ReportRequest>(() => ({ source: { transport } }), [transport]);
  const [submitted, setSubmitted] = useState<ReportRequest>();
  const request = submitted?.source === initial.source ? submitted : initial;
  const [view, setView] = useState<{ request: ReportRequest; day: string; report?: RewardReport; error?: string }>();
  const active = view?.request.source === request.source ? view : undefined;
  const busy = active?.request !== request;
  const day = active?.day ?? "";
  const report = active?.report?.day === day ? active.report : undefined;
  const error = busy ? undefined : active?.error;
  useEffect(() => {
    const controller = new AbortController();
    readReport(request, controller.signal).then(value => {
      if (!controller.signal.aborted) setView({ request, day: value.day, report: value });
    }).catch(e => {
      if (!controller.signal.aborted) setView({ request, day: request.day ?? "", error: e instanceof Error ? e.message : "Could not load reward activity." });
    });
    return () => controller.abort();
  }, [request]);
  return <section className={styles.panel} aria-label="Reward activity"><h2>Reward activity</h2>
    <p className={styles.muted}>Rewards used are included in your ticket discounts. This history shows their separate reward source, including returns.</p>
    <div className={styles.actions}><label>Business date<input aria-label="Reward activity date" type="date" value={day} disabled={busy} onChange={e => setView({ ...active, request, day: e.target.value })} /></label><button disabled={busy || !day} onClick={() => setSubmitted({ source: initial.source, day })}>{busy ? "Loading…" : "View activity"}</button></div>
    {report && <><p className={styles.muted}>Salon timezone: {report.timezone}</p><div className={styles.summary}>
      <span><strong>{rewardMoney(report.summary.netValueCents)}</strong>Reward discounts</span><span><strong>{report.summary.activeUses}</strong>Used</span><span><strong>{rewardMoney(report.summary.reversedValueCents)}</strong>Returned</span><span><strong>{report.summary.pointsSpent}</strong>Points used</span>
    </div>{report.entries.length === 0 && <p>No reward use on this business date.</p>}
      {report.entries.map(entry => <div className={styles.row} key={entry.requestId}><span><strong>{entry.ticketNumber} · {entry.title}</strong><br /><small className={styles.muted}>{entry.netPoints ? `${entry.netPoints} points used` : "Returned"} · {entry.ticketStatus}</small></span><strong>{rewardMoney(entry.netValueCents)}</strong></div>)}
      {report.hasMore && <p className={styles.muted}>Showing the most recent 100 records. Totals include every record on this date.</p>}</>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
  </section>;
}
