"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { trafficSources } from "@/lib/admin-traffic";
import { AdminIcon } from "../_components/admin-icon";
import { scheduleAdminPoll } from "../inbox/inbox-refresh";

const PAGE_SIZE = 50;
const accountId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clock = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit", timeZone: "America/Chicago" });
const number = new Intl.NumberFormat("en-US");
type Member = { id: string; name: string; channel: string; location: string; seenAt: string };
type MemberPage = { asOf: string; total: number; items: Member[] };
type State = { status: "loading" | "denied" | "error" } | { status: "ready"; page: MemberPage };

function validatePage(page: MemberPage) {
  const asOf = Date.parse(page.asOf);
  if (!Number.isFinite(asOf) || !Number.isSafeInteger(page.total) || page.total < 0 ||
      !Array.isArray(page.items) || page.items.length > Math.min(page.total, PAGE_SIZE)) return false;
  const ids = new Set<string>();
  return page.items.every(member => {
    const age = asOf - Date.parse(member.seenAt);
    if (typeof member.id !== "string" || !accountId.test(member.id) || ids.has(member.id) ||
        typeof member.name !== "string" || typeof member.channel !== "string" || typeof member.location !== "string" ||
        !Number.isFinite(age) || age < 0 || age > 300_000) return false;
    ids.add(member.id);
    return true;
  });
}

function useOnlineMembers() {
  const [query, setQuery] = useState({ offset: 0 });
  const [state, setState] = useState<State>({ status: "loading" });
  useEffect(() => {
    let request: AbortController | undefined;
    let denied = false;
    function clear() {
      request?.abort();
      request = undefined;
      setState({ status: denied ? "denied" : "loading" });
    }
    function revoke() { denied = true; clear(); }
    async function refresh() {
      if (denied || request) return;
      const controller = new AbortController();
      request = controller;
      const timeout = window.setTimeout(() => controller.abort(), 15_000);
      try {
        const response = await fetch("/api/admin/traffic/online?offset=" + query.offset, {
          cache: "no-store", credentials: "same-origin", mode: "same-origin", redirect: "error", signal: controller.signal,
        });
        if (request !== controller) return;
        if (response.status === 401 || response.status === 403) { revoke(); return; }
        if (!response.ok) throw new Error();
        const page: MemberPage = await response.json();
        if (request !== controller) return;
        if (controller.signal.aborted || !validatePage(page)) throw new Error();
        // The last page can disappear as accounts leave the live window.
        if (query.offset && query.offset >= page.total) {
          setState({ status: "loading" });
          setQuery({ offset: Math.max(0, Math.ceil(page.total / PAGE_SIZE) - 1) * PAGE_SIZE });
        } else setState({ status: "ready", page });
      } catch {
        if (request === controller) setState({ status: "error" });
      } finally {
        window.clearTimeout(timeout);
        if (request === controller) request = undefined;
      }
    }
    const events = ["reylumi:experience-reset", "reylumi:experience-scope-changed", "reylumi:experience-access-changed"];
    for (const event of events) window.addEventListener(event, revoke);
    const unsubscribe = scheduleAdminPoll(30_000, refresh, { pause: clear });
    return () => {
      unsubscribe();
      for (const event of events) window.removeEventListener(event, revoke);
    };
  }, [query]);

  function load(offset = query.offset) {
    setState({ status: "loading" });
    setQuery({ offset });
  }
  return { state, load, offset: query.offset };
}

export function OnlineMembers({ close }: { close: () => void }) {
  const { state, load, offset } = useOnlineMembers();
  const page = state.status === "ready" ? state.page : null;
  return <section className="traffic-panel traffic-online" id="traffic-online" aria-label="Signed-in members"
    aria-busy={state.status === "loading"} onKeyDown={event => { if (event.key === "Escape") close(); }}>
    <div className="traffic-heading">
      <div>
        <h2>Signed-in members</h2>
        <p>Last 5 minutes{page && <> · Updated {clock.format(Date.parse(page.asOf))} CT</>}</p>
      </div>
      <div className="traffic-controls">
        {state.status !== "denied" && <button className="dashboard-button" type="button" aria-label="Refresh members"
          disabled={state.status === "loading"} onClick={() => load()}><AdminIcon name="refresh" /></button>}
        <button className="dashboard-button" type="button" aria-label="Close member list" onClick={close}><AdminIcon name="close" /></button>
      </div>
    </div>
    {state.status === "loading" && <p role="status">Loading members…</p>}
    {state.status === "denied" && <div role="alert" className="traffic-notice">Member access could not be verified. Reopen Traffic to check your permissions.</div>}
    {state.status === "error" && <div role="alert" className="traffic-notice">Could not load members. Refresh the list to try again.</div>}
    {page && (page.total === 0 ? <p className="traffic-empty">No signed-in members were active in the last five minutes.</p> : <>
      <div className="traffic-online-list">
        <table aria-label="Active member accounts">
          <thead><tr><th scope="col">Member</th><th scope="col">App or browser</th><th scope="col">Approximate location</th><th scope="col">Last active (CT)</th></tr></thead>
          <tbody>{page.items.map(member => <tr key={member.id}>
            <th scope="row"><Link prefetch={false} onNavigate={close} href={"/admin/users?user=" + member.id + "&tab=profile"}>
              <span>{member.name.trim() || "Unnamed member"}</span><AdminIcon name="next" />
            </Link></th>
            <td>{Object.hasOwn(trafficSources, member.channel) ? trafficSources[member.channel] : "Other browser"}</td>
            <td><span className="traffic-area-label">Approx. </span>{member.location.trim() || "Unknown"}</td>
            <td><time dateTime={member.seenAt}>{clock.format(Date.parse(member.seenAt))}<span className="traffic-area-label"> CT</span></time></td>
          </tr>)}</tbody>
        </table>
      </div>
      <div className="traffic-heading">
        <p>{number.format(offset + 1)}–{number.format(offset + page.items.length)} of {number.format(page.total)}</p>
        {page.total > PAGE_SIZE && <div className="traffic-controls">
          <button type="button" aria-label="Previous members" className="dashboard-button" disabled={!offset}
            onClick={() => load(offset - PAGE_SIZE)}><AdminIcon name="previous" /></button>
          <button type="button" aria-label="Next members" className="dashboard-button" disabled={offset + PAGE_SIZE >= page.total}
            onClick={() => load(offset + PAGE_SIZE)}><AdminIcon name="next" /></button>
        </div>}
      </div>
    </>)}
  </section>;
}
