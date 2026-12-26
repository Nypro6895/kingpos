"use client";

import { useEffect, useRef, useState } from "react";
import { AdminIcon } from "../_components/admin-icon";
import { scheduleAdminPoll } from "../inbox/inbox-refresh";
import { OnlineMembers } from "./online-members";
import {
  measuredBucket, trafficDate, trafficLabel, trafficPeriods, trafficRange, trafficSources, trafficSourceTotals, trafficTotal,
  type TrafficBreakdown, type TrafficPeriod, type TrafficReport,
} from "@/lib/admin-traffic";

const number = Intl.NumberFormat("en-US");
const format = (value: number) => number.format(value);
const periodOptions = Object.keys(trafficPeriods) as TrafficPeriod[];
type Result = { report: TrafficReport; collecting: boolean };
type ReportState = { data?: Result; error?: string; pending?: boolean };

function useTrafficReport() {
  const [query, setQuery] = useState({ period: "hour" as TrafficPeriod, offset: 0 });
  const [state, setState] = useState<ReportState>({ pending: true });

  useEffect(() => {
    let request: AbortController | null = null;
    let disposed = false;
    function stop() {
      request?.abort();
      request = null;
    }
    function pause() {
      stop();
      if (disposed) return;
      setState(navigator.onLine === false ? { error: "Offline. Traffic will reload when you reconnect." } : { pending: true });
    }
    async function refresh() {
      if (request) return;
      const controller = new AbortController();
      request = controller;
      const timeout = window.setTimeout(() => controller.abort(), 15_000);
      try {
        const response = await fetch(`/api/admin/traffic?period=${query.period}&offset=${query.offset}`, {
          signal: controller.signal, cache: "no-store", redirect: "error",
        });
        if (request !== controller) return;
        if (response.status === 401 || response.status === 403) {
          setState({ error: "Owner access could not be verified. Sign in again to view traffic." });
          return;
        }
        if (response.status === 400 && query.offset > 0) {
          setQuery({ period: query.period, offset: 0 });
          return;
        }
        if (!response.ok) throw new Error();
        const result: Result = await response.json();
        if (request === controller) setState({ data: result });
      } catch {
        if (request === controller) setState({ error: "Traffic could not load. Check your connection and refresh." });
      } finally {
        window.clearTimeout(timeout);
        if (request === controller) request = null;
      }
    }
    const unsubscribe = scheduleAdminPoll(60_000, refresh, { pause });
    return () => { disposed = true; unsubscribe(); };
  }, [query]);

  function load(period = query.period, offset = query.offset) {
    setState(previous => ({ data: previous.data, pending: true }));
    setQuery({ period, offset });
  }
  return { ...state, load };
}

function LiveSummary({ live, canViewMembers }: { live: TrafficBreakdown; canViewMembers: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  return <>
    <section className="traffic-panel traffic-live" aria-label="Active in the last five minutes">
      <div><h2>Active now</h2><strong>{format(trafficTotal(live))}</strong><p>Last 5 minutes</p></div>
      <div><h3>Signed in</h3>
        {canViewMembers ? <button ref={toggle} type="button" className="traffic-member-toggle"
          aria-label={expanded ? "Hide signed-in members" : "View signed-in members"}
          aria-expanded={expanded} aria-controls={expanded ? "traffic-online" : undefined}
          aria-describedby="traffic-member-count" onClick={() => setExpanded(!expanded)}>
          <strong id="traffic-member-count">{format(live.members)}</strong><AdminIcon name="next" />
        </button> : <strong>{format(live.members)}</strong>}
        <p>Distinct accounts</p>
      </div>
      <div><h3>Guests</h3><strong>{format(live.guests)}</strong><p>Estimated by session</p></div>
    </section>
    {canViewMembers && expanded && <OnlineMembers close={() => { setExpanded(false); toggle.current?.focus(); }} />}
  </>;
}

function SessionChart({ report }: { report: TrafficReport }) {
  const { buckets, period, history } = report;
  const peak = Math.max(1, ...buckets.map(trafficTotal));
  const total = trafficTotal(history);
  const markers = [...new Set([0, Math.floor(buckets.length / 2), buckets.length - 1])];
  const headings = { hour: "Hour", day: "Date", week: "Week of", month: "Month" };
  return <>
    <div className="traffic-legend">
      <strong>{format(total)} {total === 1 ? "session" : "sessions"}</strong>
      <span><i className="traffic-member" />Signed in <b>{format(history.members)}</b></span>
      <span><i className="traffic-guest" />Guests <b>{format(history.guests)}</b></span>
    </div>
    {total === 0 ? <p className="traffic-empty">No sessions recorded for this period.</p> :
      <figure aria-label={`Sessions by ${period}. Peak ${format(peak)}. See the breakdown below for exact counts.`}>
        <div className="traffic-plot" aria-hidden="true">
          <div className="traffic-scale"><span>{format(peak)}</span><span>0</span></div>
          <div className="traffic-bars">
            {buckets.map((bucket, index) => {
              const measured = measuredBucket(report, index);
              const title = trafficLabel(period, bucket.start) + (measured ? ` · ${format(bucket.members)} signed in · ${format(bucket.guests)} guests` : " · Before first record");
              return <div key={bucket.start} title={title} className={measured ? "" : "traffic-unmeasured"}>
                <span className="traffic-member" style={{ height: bucket.members / peak * 100 + "%" }} />
                <span className="traffic-guest" style={{ height: bucket.guests / peak * 100 + "%" }} />
              </div>;
            })}
          </div>
          <div className="traffic-ticks">{markers.map(index =>
            <span key={index}>{trafficLabel(period, buckets[index].start, true)}</span>)}</div>
        </div>
      </figure>}
    <details>
      <summary>View {trafficPeriods[period].toLowerCase()} counts</summary>
      <table>
        <thead><tr><th scope="col">{headings[period]} (CT)</th><th scope="col">Signed in</th><th scope="col">Guests</th><th scope="col">Total</th></tr></thead>
        <tbody>{buckets.map((bucket, index) =>
          <tr key={bucket.start}>
            <th scope="row">{trafficLabel(period, bucket.start)}</th>
            {measuredBucket(report, index) ?
              <><td>{format(bucket.members)}</td><td>{format(bucket.guests)}</td><td>{format(trafficTotal(bucket))}</td></> :
              <td colSpan={3}>No data</td>}
          </tr>)}</tbody>
      </table>
    </details>
  </>;
}

function Ranking({ locations = false, data }: { locations?: boolean; data: TrafficBreakdown }) {
  const rows = locations ? data.locations : data.channels;
  const total = trafficTotal(data);
  const sources = trafficSourceTotals(data);
  return <section className="traffic-panel">
    <h3>{locations ? "Approximate locations" : "Apps & browsers"}</h3>
    {locations ? <p>Estimated from IP. VPNs and mobile networks can shift the area.</p> :
      <p>Apps {format(sources.apps)} · Browsers {format(sources.browsers)} · Installed web apps {format(sources.installedWeb)}</p>}
    {rows.length ? <ol>{rows.map(({ label, count }) => {
      const share = total ? count / total * 100 : 0;
      return <li key={label}>
        <div><span>{locations ? label : (trafficSources[label] ?? "Other")}</span><strong>{format(count)}</strong>
          <small>{share > 0 && share < 1 ? "<1" : Math.round(share)}%</small></div>
        <div className="traffic-track" aria-hidden="true"><div style={{ width: share + "%" }} /></div>
      </li>;
    })}</ol> : <p className="traffic-empty">No activity recorded.</p>}
  </section>;
}

export function TrafficDashboard({ canViewMembers = false }: { canViewMembers?: boolean }) {
  const { data, pending, error, load } = useTrafficReport();
  const [live, setLive] = useState(true);
  const report = data?.report;
  return <div className="traffic-dashboard" aria-busy={!!pending}>
    <header className="dashboard-page-heading">
      <h1>Traffic</h1>
      <div className="traffic-controls">
        {report && <p>Updated {trafficDate(report.asOf, true)} CT</p>}
        <button className="dashboard-button" type="button" disabled={pending} onClick={() => load()}>
          <AdminIcon name="refresh" />{pending ? "Loading…" : "Refresh"}
        </button>
      </div>
    </header>
    {error && <div role="alert" className="traffic-notice">{error}</div>}
    {!report && pending && <p role="status">Loading traffic…</p>}
    {report && <>
      {!data.collecting && <div role="status" className="traffic-notice">Collection is off. Only previously recorded sessions are available.</div>}
      {data.collecting && <LiveSummary live={report.live} canViewMembers={canViewMembers} />}
      <section className="traffic-panel traffic-history">
        <div className="traffic-heading">
          <h2>Session history</h2>
          <div className="traffic-options" role="group" aria-label="Time interval">
            {periodOptions.map(period => <button type="button" key={period} aria-pressed={report.period === period}
              onClick={() => load(period, 0)}>{trafficPeriods[period]}</button>)}
          </div>
        </div>
        <div className="traffic-heading">
          <p>{trafficRange(report)} CT</p>
          <div className="traffic-controls">
            <button type="button" aria-label="Previous period" className="dashboard-button" disabled={pending || !report.canGoBack}
              onClick={() => load(report.period, report.offset + 1)}><AdminIcon name="previous" /></button>
            <button type="button" className="dashboard-button" disabled={pending || !report.offset}
              onClick={() => load(report.period, 0)}>Latest</button>
            <button type="button" aria-label="Next period" className="dashboard-button" disabled={pending || !report.offset}
              onClick={() => load(report.period, report.offset - 1)}><AdminIcon name="next" /></button>
          </div>
        </div>
        <SessionChart report={report} />
        <p>Sessions are counted when they start. Signing in during a guest visit moves that session to signed in. A new session starts after 30 minutes of inactivity.</p>
        {report.coverageStart && Date.parse(report.coverageStart) > Date.parse(report.start) &&
          <p>First recorded hour in this report began {trafficDate(report.coverageStart, true)} CT. Earlier intervals have no data.</p>}
      </section>
      <section>
        <div className="traffic-heading">
          <h2>Traffic sources</h2>
          {data.collecting && <div className="traffic-options" role="group" aria-label="Traffic sources">
            <button type="button" aria-pressed={live} onClick={() => setLive(true)}>Active now</button>
            <button type="button" aria-pressed={!live} onClick={() => setLive(false)}>Selected period</button>
          </div>}
        </div>
        <div className="traffic-rankings">
          <Ranking data={live && data.collecting ? report.live : report.history} />
          <Ranking locations data={live && data.collecting ? report.live : report.history} />
        </div>
      </section>
      <p>Times use Chicago time. Weeks start Monday. Visitors who opt out, stay offline or use an older app may be missing. Admin pages are excluded.</p>
    </>}
  </div>;
}
