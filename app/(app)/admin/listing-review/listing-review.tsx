"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { PLATFORM_ADMIN_PERMISSIONS as P } from "@/types/platform-admin";
import { SALON_REPORT_REASONS } from "@/lib/salon-report";
import { AdminActionForm } from "../_components/action-form";
import { AdminIcon } from "../_components/admin-icon";
import { EntityPicker } from "../_components/entity-picker";
import { useSupportViewport } from "../inbox/support-editing";
import { updateListingLink, updateListingVisibility } from "./actions";
import { canReadListing, listingAction, resolutionOptions, type ListingContext, type ListingRecord, type ListingSalon, type ListingSource } from "./model";
import { ResolveReply } from "./resolve-reply";
import { ListingReviewContext } from "./slot";
import s from "./listing-review.module.css";

export type ListingReviewProps = {
  source: ListingSource;
  sourceId: string;
  permissions: readonly string[];
  onChange?: (message: string) => void;
  fallback?: ReactNode;
  fallbackSalonId?: string | null;
};
type Mode = "link" | "unlink" | "hide" | "restore";
type Load = { url: string; data?: ListingContext; error?: string };
const ownership = { claimed: "Claimed", pending: "Claim pending", unclaimed: "Unclaimed" };
const activity = { hide: "Hidden from Explore", restore: "Restored to Explore", link: "Business linked", unlink: "Business unlinked" };
const format = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Chicago" });
function date(value: string) {
  return Number.isFinite(Date.parse(value)) ? format.format(new Date(value)) + " CT" : "Date unavailable";
}

function useListing(source: ListingSource, id: string, page: number) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Load>();
  const url = id ? "/admin/listing-review/context?" + new URLSearchParams({ source, id, page: String(page) }) : "";
  const key = url + ":" + attempt;
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(url, { cache: "no-store", signal: controller.signal });
        if (!response.ok) {
          if (!controller.signal.aborted) setResult({ url: key, error: response.status === 403
            ? "Access to this listing is restricted." : "Listing details could not load." });
          return;
        }
        const data: ListingContext = await response.json();
        if (!data || !Array.isArray(data.items) || !Array.isArray(data.history)) throw new Error();
        if (!controller.signal.aborted) setResult({ url: key, data });
      } catch {
        if (!controller.signal.aborted) setResult({ url: key, error: "Check your connection and try again." });
      }
    }
    void load();
    return () => controller.abort();
  }, [url, key]);
  return { ...(result?.url === key ? result : {}), reload: () => setAttempt(n => n + 1) };
}

function visibility(salon: ListingSalon) {
  if (salon.admin_hidden) return "Hidden by Admin";
  if (salon.is_public) return "Public on Explore";
  return salon.status === "active" ? "Not public" : "Business inactive";
}

function recordLabel(item: ListingRecord) {
  if (item.kind === "thread") return "Inbox · " + (item.customer_name || item.title || "Support request");
  return SALON_REPORT_REASONS.find(([reason]) => item.reason === reason)?.[1] || item.title || "Support case";
}

function Related({ data, source, sourceId, onPage, disabled }: {
  data: ListingContext; source: ListingSource; sourceId: string; onPage: (page: number) => void; disabled: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const rows = expanded ? data.items : data.items.slice(0, 3);
  const pages = Math.ceil(data.total / data.page_size);
  return <div className={s.related}>
    <div className={s.line}><h3>Related reports & inbox ({data.total})</h3>
      {data.items.length > 3 && <button type="button" className={s.textButton} aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}>{expanded ? "Show fewer" : `Show all ${data.items.length} on this page`}</button>}
    </div>
    {rows.length ? <ul className={s.list}>{rows.map(item => {
      const current = item.kind === source && item.id === sourceId;
      const content = <>
        <span className={s.reference}><AdminIcon name={item.kind === "thread" ? "mail" : "reports"} />
          {item.kind === "thread" && !item.reference.startsWith("#") ? "#" : ""}{item.reference}
        </span>
        <span className={s.topic}>{recordLabel(item)}<small>{date(item.created_at)}{current && " · Current"}</small></span>
        <span className={s.state} data-done={["closed", "resolved"].includes(item.status)}>{item.status.replaceAll("_", " ")}</span>
      </>;
      return <li key={item.kind + item.id}>
        {current ? <div className={s.row} aria-current="page">{content}</div> :
          <Link prefetch={false} className={s.row} href={`/admin/${item.kind === "thread" ? "inbox" : "reports"}/${item.id}`}>{content}</Link>}
      </li>;
    })}</ul> : <p className={s.muted}>No related requests on this page.</p>}
    {pages > 1 && <div className={s.line}>
      <button type="button" className={s.textButton} disabled={disabled || data.page <= 1} onClick={() => onPage(data.page - 1)}>Previous</button>
      <span>Page {data.page} of {pages}</span>
      <button type="button" className={s.textButton} disabled={disabled || data.page >= pages} onClick={() => onPage(data.page + 1)}>Next</button>
    </div>}
  </div>;
}

function ReviewForm({ data, source, sourceId, mode, onSaved, onCancel, onBusyChange }: Pick<ListingReviewProps, "source" | "sourceId"> & {
  data: ListingContext; mode: Mode; onSaved: (message: string) => void; onCancel: () => void; onBusyChange: (busy: boolean) => void;
}) {
  const [selected, setSelected] = useState("");
  const preview = useListing("location", selected, 1);
  const salon = data.salon;
  const target = preview.data?.salon;
  const linking = mode === "link";
  const changing = linking || mode === "unlink";
  const heading = useRef<HTMLHeadingElement>(null);
  useSupportViewport();
  useEffect(() => { heading.current?.focus(); }, []);
  const label = { link: "Save link", unlink: "Confirm unlink", hide: "Confirm hide", restore: "Confirm restore" }[mode];
  return <div className={s.editor}>
    <h3 tabIndex={-1} ref={heading}>{linking ? "Find the correct business" : mode === "unlink" ? "Unlink this conversation?"
      : mode === "hide" ? "Hide this listing from Explore?" : "Restore this listing to Explore?"}</h3>
    <AdminActionForm protectDraft refreshOnSuccess={false} action={async form => {
      const reason = String(form.get("reason") ?? "");
      onBusyChange(true);
      try {
        const result = mode === "link" || mode === "unlink"
          ? await updateListingLink({ threadId: sourceId, salonId: mode === "link" ? selected : null, version: data.link_version, reason })
          : await updateListingVisibility({ source, sourceId, salonId: salon!.id, version: salon!.version, action: mode,
            reason, verified: form.get("verified") === "on" });
        if (result.ok) onSaved(result.message);
        return result;
      } finally {
        onBusyChange(false);
      }
    }} className={s.form}>
      {linking && <>
        <EntityPicker kind="location" name="salon" label="Business name" inlineResults required onSelectionChange={option => setSelected(option?.id || "")} />
        {selected && (preview.error ? <p role="alert">{preview.error} <button className={s.textButton} type="button" onClick={preview.reload}>Retry</button></p>
          : !preview.data ? <p role="status">Checking business…</p>
          : !target ? <p role="alert">This business is unavailable.</p>
          : <div className={s.identity}><strong>{target.name}</strong><p>{target.address || "No address recorded"}</p>
            <small>{ownership[target.ownership]} · {visibility(target)}{target.id === salon?.id && " · Already linked"}</small></div>)}
      </>}
      <p className={s.muted}>{changing
        ? "Only this conversation’s link changes. Reports and public visibility stay the same."
        : mode === "hide" ? "Customers will lose access to the public page and its booking link. The business stays active and its records are kept."
          : "Customers will be able to find this business and open its public page again."}</p>
      {!changing && salon && <label className={s.check}><input type="checkbox" required name="verified" />
        <span>I verified the request and the correct business, <strong>{salon.name}</strong> · {salon.address || salon.id}.</span></label>}
      <label className={s.reason}>Internal reason<textarea name="reason" required minLength={3} maxLength={1000} rows={2} data-support-input /></label>
      <div className={s.tools}>
        <button type="submit" className={s.primary} data-support-primary disabled={linking && (!target || target.id !== selected || target.id === salon?.id)}>{label}</button>
        <button type="button" className={s.textButton} onClick={onCancel}>Cancel</button>
      </div>
    </AdminActionForm>
  </div>;
}

function Review({ source, sourceId, permissions, onChange, fallbackSalonId, fallback }: ListingReviewProps) {
  const original = fallback ?? (fallbackSalonId && <Link data-full-page className={s.textButton}
    href={`/admin/locations/${fallbackSalonId}`}>View business</Link>);
  const router = useRouter();
  const [page, setPage] = useState(1);
  const { data, error, reload } = useListing(source, sourceId, page);
  const [mode, setMode] = useState<Mode | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const panel = useRef<HTMLElement>(null);
  const salon = data?.salon;
  const action = salon && listingAction(salon, permissions);
  const canLink = source === "thread" && data?.can_link && permissions.includes(P.inboxManage);
  const canHistory = permissions.includes(P.auditRead) || permissions.includes(P.locationsUpdateStatus) || canLink;
  const { reports, threads } = data ? resolutionOptions(data, permissions, row => recordLabel(row) + " · " + date(row.created_at)) : { reports: [], threads: [] };
  const allowLeave = () => !busy && (!panel.current?.querySelector('[data-admin-draft="true"]') || window.confirm("Discard unsaved listing changes?"));
  function focus() { panel.current?.focus({ preventScroll: true }); panel.current?.scrollIntoView({ block: "nearest" }); }
  function saved(message: string) {
    setMode(null);
    setBusy(false);
    setNotice(message);
    setPage(1);
    reload();
    focus();
  }
  function start(next: Mode) {
    if (!allowLeave()) return;
    setNotice("");
    setMode(next);
  }
  function refresh(nextPage = page) {
    if (!allowLeave()) return;
    setMode(null);
    setNotice("");
    if (page === nextPage) reload();
    else setPage(nextPage);
    focus();
  }
  return <section ref={panel} className={s.panel} data-listing-review="" aria-label="Listing review" tabIndex={-1}>
    {notice && <p className={s.success} role="status">{notice}</p>}
    {!data ? error ? <><div className={s.line}><p role="alert">{error}</p>
      <button type="button" onClick={reload} className={s.textButton}>Retry</button></div>{original}</>
      : <p role="status" className={s.muted}>Checking for related requests…</p> :
    <>
      <div className={s.line}>
        <h3 className={s.heading}><AdminIcon name="business" size={18} />Listing review</h3>
        {salon && <span className={s.badge} data-public={salon.is_public}>{visibility(salon)}</span>}
        <button type="button" className={s.refresh} disabled={busy} aria-label="Refresh listing" title="Refresh listing" onClick={() => refresh()}><AdminIcon name="refresh" /></button>
      </div>
      {salon ? <>
        <div className={s.identity}>
          <strong>{salon.name}</strong>
          <p>{salon.address || "No address recorded"}</p>
          <small>{ownership[salon.ownership]}{data.link_kind === "url" ? " · Matched from the message URL. Verify the address before acting."
            : data.link_kind === "explicit" ? " · Linked by Admin" : ""}</small>
        </div>
        <div className={s.tools}>
          {action && !mode && <button type="button" className={s.primary} disabled={busy} onClick={() => start(action)}>
            {action === "hide" ? "Hide from Explore" : "Restore listing"}</button>}
          {source !== "location" && <Link data-full-page className={s.textButton} href={`/admin/locations/${salon.id}`}>View business</Link>}
          {salon.is_public && <Link className={s.textButton} href={`/explore/salons/${salon.id}`} prefetch={false} target="_blank" rel="noopener noreferrer">Public page ↗</Link>}
          {canLink && !mode && <>
            <button className={s.textButton} type="button" disabled={busy} onClick={() => start("link")}>Change link</button>
            <button className={s.textButton} type="button" disabled={busy} onClick={() => start("unlink")}>Unlink</button>
          </>}
        </div>
        {!action && permissions.includes(P.locationsUpdateStatus) && !salon.is_public &&
          <p className={s.muted}>{salon.admin_hidden ? "Restore is unavailable. Check the business status and publication requirements."
            : "Only listings hidden by Admin can be restored here."}</p>}
      </> : <div className={s.line}>
        <p className={s.muted}>{data.link_kind === "ambiguous" ? "Several listings mentioned. Choose the correct business."
          : data.link_kind === "missing" ? "The referenced business is unavailable." : "No business linked."}</p>
        {canLink && !mode && <button type="button" className={s.textButton} onClick={() => start("link")}>Link business</button>}
        {original}
      </div>}
      {mode && <ReviewForm data={data} source={source} sourceId={sourceId} mode={mode} onBusyChange={setBusy} onSaved={saved} onCancel={() => { setMode(null); focus(); }} />}
      {salon && (permissions.includes(P.reportsRead) || permissions.includes(P.inboxRead)) &&
        <Related data={data} source={source} sourceId={sourceId} onPage={refresh} disabled={busy || !!mode} />}
      {salon && !mode && (reports.length > 0 || threads.length > 0) &&
        <ResolveReply key={salon.id} locationId={salon.id} version={salon.version} listingName={salon.name} threads={threads} reports={reports}
          permissions={permissions} currentThreadId={source === "thread" ? sourceId : undefined}
          currentReportId={source === "report" ? sourceId : undefined} onBusyChange={setBusy}
          onComplete={message => {
            const result = message || "";
            saved(result);
            if (onChange && result) onChange(result);
            else router.refresh();
          }} />}
      {canHistory && (salon || data.history.length > 0) && <details className={s.history}>
        <summary>Activity history ({data.history.length})</summary>
        {data.history.length ? <ol>{data.history.map(entry => <li key={entry.id}>
          <strong>{activity[entry.action]}</strong>
          <small>{entry.actor_name || "Admin"} · {date(entry.created_at)}</small>
          <p>{entry.reason}</p>
        </li>)}</ol> : <p className={s.muted}>No listing decisions recorded yet.</p>}
        {salon && permissions.includes(P.auditRead) &&
          <Link data-full-page className={s.textButton} href={`/admin/audit?targetId=${salon.id}`}>Full business audit →</Link>}
      </details>}
    </>}
  </section>;
}

// Keeping the component in the shared Admin layout avoids duplicating
// client bundles and styles across three page entries and the lazy Dashboard.
export function ListingReviewProvider({ children }: { children: ReactNode }) {
  return <ListingReviewContext.Provider value={renderListingReview}>{children}</ListingReviewContext.Provider>;
}

function renderListingReview(props: ListingReviewProps) {
  if (!canReadListing(props.source, props.permissions)) return null;
  return <Review key={props.source + props.sourceId} {...props} />;
}
