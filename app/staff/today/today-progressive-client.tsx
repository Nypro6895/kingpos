"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { discardAppLocalResources, hydrateAppLocalResource, invalidateAppLocalResource, refreshAppLocalResource, seedAppLocalResource, useAppLocalResource } from "@/lib/app-local-resource";
import { useExperienceScope } from "@/components/experience-scope";
import { experienceResourceCache } from "@/lib/experience-resource-cache";
import { fetchLiveExperienceResource } from "@/lib/fetch-live-experience-resource";
import type { LiveResourceSnapshot } from "@/lib/experience-live-resource";
import type { PosResource } from "@/lib/pos-workspace-sync";
import type { TodayDashboard } from "@/lib/today-dashboard";
import { TODAY_DASHBOARD_SECTIONS, failTodayDashboardSection, getTodayDashboardPermissionsIdentity, getTodayDashboardSections, hasTodayDashboardSectionError, mergeTodayDashboardSection, type TodayDashboardSection } from "@/lib/today-dashboard-sections";
import { useExperienceResource } from "@/lib/use-experience-resource";
import { useLiveExperienceRefresh } from "@/lib/use-live-experience-refresh";
import { TodayDashboardView } from "./today-dashboard-view";
import {FinancialHistoryProvider} from "@/app/payroll/inline-financial-history";
import { recordExperienceTrace } from "@/lib/experience-trace";
import { WorkspaceText } from "@/components/workspace-language";
import { getTodayPrioritySections, retainedTodayFrame, type TodaySectionReadState, type TodaySectionReadStates } from "@/lib/today-priority";

const tags: Record<TodayDashboardSection, readonly PosResource[]> = {
  staff: ["staff", "settings"], bookings: ["booking", "catalog", "settings"],
  waiting: ["waiting", "booking"], financials: ["tickets", "report", "staff", "settings"],
  extras: ["settings", "catalog"],
};
const titles: Record<TodayDashboardSection, string> = { staff: "Team", bookings: "Bookings", waiting: "Waiting", financials: "Performance", extras: "Quick access and notifications" };
type PageData = { dashboard: TodayDashboard; isOwner: boolean };
type Recovery = { run(): Promise<void>; busy: boolean; error: boolean };
type ReaderProps = { scope: string; salonId: string; date: string; currentDate: string; section: TodayDashboardSection; initialReadPending?: boolean; accept: (section: TodayDashboardSection, dashboard: TodayDashboard) => void; fail: (section: TodayDashboardSection) => void; deny: () => void; report: (section: TodayDashboardSection, state: TodaySectionReadState) => void };

function ReadFailure({ section, error, retry, refreshing }: { section: TodayDashboardSection; error: unknown; retry: () => unknown; refreshing: boolean }) {
  if (!error || refreshing) return null;
  return <div role="status" data-today-retry={section} className="flex items-center justify-between gap-3 border-y border-zinc-200 bg-white px-4 py-3 text-sm">
    <span><WorkspaceText text={titles[section]} /> <WorkspaceText text="could not update. Please try again." /></span>
    <button type="button" className="shrink-0 rounded-lg border px-3 py-2" onClick={() => void retry()}><WorkspaceText text="Try again" /></button>
  </div>;
}

function WebSectionReader({ scope, salonId, date, currentDate, section, accept, fail, deny, report }: ReaderProps) {
  const endpoint = `/api/experience/today?${new URLSearchParams({ date, phase: section })}`;
  const key = `today-section:${date}:${currentDate}:${section}`;
  const resource = useExperienceResource<LiveResourceSnapshot<TodayDashboard> | undefined>({
    scope, key, tags: tags[section], initialData: undefined, initialUpdatedAt: 0,
    freshForMs: section === "bookings" || section === "waiting" ? 5000 : 10000, retainForMs: 30 * 60 * 1000,
    persistence: { domain: "owner-today", params: { date, phase: section }, retainForMs: 24 * 60 * 60 * 1000 },
    fetcher: ({ signal, etag, cached }) => fetchLiveExperienceResource<TodayDashboard>(endpoint, scope)({ signal, etag, cached }),
  });
  const forceRefresh = resource.refresh;
  const refresh = useCallback(async () => {
    // A mutation can arrive during the hook's initial automatic read. Join it,
    // then reconcile once more so an earlier read cannot consume the change.
    const pending = experienceResourceCache.isLoading({ scope, key });
    await forceRefresh();
    if (pending) await forceRefresh();
  }, [scope, key, forceRefresh]);
  useLiveExperienceRefresh(salonId, tags[section], refresh, resource.available, { automaticRefresh: resource.ensureFresh });
  useEffect(() => { if (resource.data) accept(section, resource.data.data); }, [accept, section, resource.data]);
  useEffect(() => { if (!resource.available) deny(); }, [deny, resource.available]);
  useEffect(() => { if (resource.error && !resource.refreshing && resource.available) fail(section); }, [fail, section, resource.error, resource.refreshing, resource.available]);
  useEffect(() => report(section, { refreshing: resource.refreshing || !resource.data && !resource.error, error: Boolean(resource.error || resource.data && hasTodayDashboardSectionError(resource.data.data, section)), updatedAt: resource.data?.data.generatedAt }), [report, section, resource.refreshing, resource.error, resource.data]);
  return <ReadFailure section={section} error={resource.error || Boolean(resource.data && hasTodayDashboardSectionError(resource.data.data, section))} retry={refresh} refreshing={resource.refreshing} />;
}

function NativeSectionReader({ scope, salonId, date, section, initialReadPending, accept, fail, deny, report }: ReaderProps) {
  const state = useAppLocalResource<PageData>(scope, "page.owner-today", { date, phase: section }, {enabled:!initialReadPending, refreshAfterMs:section === "bookings" || section === "waiting" ? 5000 : 10000});
  const refresh = useCallback(() => invalidateAppLocalResource(scope, "page.owner-today", { date, phase: section }), [scope, date, section]);
  useLiveExperienceRefresh(salonId, tags[section], refresh, Boolean(salonId) && state.available && !state.accessDenied && !initialReadPending, { automaticRefresh: state.ensureFresh });
  useEffect(() => { if (state.data) accept(section, state.data.dashboard); }, [accept, section, state.data]);
  useEffect(() => { if (!state.available || state.accessDenied) deny(); }, [deny, state.available, state.accessDenied]);
  useEffect(() => { if (state.error && !state.refreshing && state.available && !state.accessDenied) fail(section); }, [fail, section, state.error, state.refreshing, state.available, state.accessDenied]);
  useEffect(() => report(section, { refreshing: state.refreshing || !state.data && !state.error, error: Boolean(state.error || state.data && hasTodayDashboardSectionError(state.data.dashboard, section)), updatedAt: state.data?.dashboard.generatedAt, offline: state.offline }), [report, section, state.refreshing, state.error, state.data, state.offline]);
  return <ReadFailure section={section} error={state.error || Boolean(state.data && hasTodayDashboardSectionError(state.data.dashboard,section))} retry={refresh} refreshing={state.refreshing} />;
}

function TodaySections({ initialDashboard, scope, salonId, isOwner, native = false, nativeInitialPending, recovery,historyQuery }: { initialDashboard: TodayDashboard; scope: string; salonId: string; isOwner: boolean; native?: boolean; nativeInitialPending?: boolean; recovery?: Recovery;historyQuery?:string }) {
  const [dashboard, setDashboard] = useState(initialDashboard);
  const [blocked, setBlocked] = useState(false);
  const [sectionReads, setSectionReads] = useState<TodaySectionReadStates>({});
  const report = useCallback((section: TodayDashboardSection, next: TodaySectionReadState) => setSectionReads(previous => {
    const old = previous[section];
    return old && old.refreshing === next.refreshing && old.error === next.error && old.updatedAt === next.updatedAt && old.offline === next.offline ? previous : { ...previous, [section]: next };
  }), []);
  const acceptedAt = useRef<Partial<Record<TodayDashboardSection, number>>>({});
  const tracedSections = useRef<readonly TodayDashboardSection[] | null>(null);
  useLayoutEffect(() => {
    if (blocked || dashboard.noAccess) return;
    const pending = dashboard.pendingSections?.sections ?? [];
    if (tracedSections.current === null) recordExperienceTrace("data.visible", { source: native ? "app-local" : "web", area: "today", phase: pending.length ? "shell" : "full" });
    else for (const section of tracedSections.current) if (!pending.includes(section)) recordExperienceTrace("data.visible", { source: native ? "app-local" : "web", area: "today", phase: section });
    tracedSections.current = pending;
  }, [dashboard, blocked, native]);
  const [clockChanged, setClockChanged] = useState(false);
  const permissionsIdentity = getTodayDashboardPermissionsIdentity(initialDashboard.permissions);
  const deny = useCallback(() => setBlocked(true), []);
  const fail = useCallback((section: TodayDashboardSection) => setDashboard(previous => failTodayDashboardSection(previous, section)), []);
  const accept = useCallback((section: TodayDashboardSection, next: TodayDashboard) => {
    const olderThanShell = Date.parse(next.generatedAt) < Date.parse(initialDashboard.generatedAt);
    if (next.noAccess || getTodayDashboardPermissionsIdentity(next.permissions) !== permissionsIdentity) {
      // A prior authorized snapshot can predate the shell's permission set.
      // Ignore it; a newly validated permission change withdraws the view.
      if (!olderThanShell) deny();
      return;
    }
    if (next.date !== initialDashboard.date || next.timezone !== initialDashboard.timezone || next.dayView.currentDate !== initialDashboard.dayView.currentDate || next.dayView.isCurrentDate !== initialDashboard.dayView.isCurrentDate) {
      // Persisted historical reads legitimately predate today's business clock.
      // Never merge those fields or mistake their age for revoked access.
      if (!olderThanShell) setClockChanged(true);
      return;
    }
    // A new shell is not newer booking data. Retained same-day sections can
    // paint immediately, but must never overwrite a newer accepted section.
    const minimum = acceptedAt.current[section] ?? (initialDashboard.pendingSections?.sections?.includes(section) ? 0 : Date.parse(initialDashboard.generatedAt));
    const timestamp = Date.parse(next.generatedAt);
    if (!Number.isFinite(timestamp) || timestamp < minimum) return;
    acceptedAt.current[section] = timestamp;
    setClockChanged(false);
    setDashboard(previous => mergeTodayDashboardSection(previous, next, section));
  }, [permissionsIdentity, initialDashboard.timezone, initialDashboard.date, initialDashboard.dayView.currentDate, initialDashboard.dayView.isCurrentDate, initialDashboard.generatedAt, initialDashboard.pendingSections?.sections, deny]);
  useEffect(() => {
    const block = (event?: Event) => {
      const eventScope = (event as CustomEvent<{ scope?: string }> | undefined)?.detail?.scope;
      if (!eventScope || eventScope === scope) setBlocked(true);
    };
    const names = ["reylumi:experience-reset", "reylumi:offline-clear", "reylumi:offline-grant-invalidated", "reylumi:experience-access-changed", "reylumi:app-local-access-changed"];
    const nativeReset = (event: Event) => { if ((event as CustomEvent<{ reason?: string }>).detail?.reason !== "context") block(); };
    names.forEach(name => window.addEventListener(name, block));
    window.addEventListener("reylumi:app-local-reset", nativeReset);
    const stop = native ? () => {} : experienceResourceCache.subscribe({ scope, key: `today-section:${dashboard.date}:${dashboard.dayView.currentDate}:staff` }, event => { if (event === "reset" || !experienceResourceCache.isAvailable({ scope, key: "today" })) block(); });
    return () => { names.forEach(name => window.removeEventListener(name, block)); window.removeEventListener("reylumi:app-local-reset", nativeReset); stop(); };
  }, [scope, dashboard.date, dashboard.dayView.currentDate, native]);
  if (blocked) return <main className="p-6" role="status"><p>Your workspace access must be checked again.</p>{recovery ? <><button type="button" disabled={recovery.busy} onClick={() => void recovery.run()}>Open Today</button>{recovery.error && <p>Access could not be confirmed. Please try again.</p>}</> : <a href="/staff/today">Open Today</a>}</main>;
  const Reader = native ? NativeSectionReader : WebSectionReader;
  return <FinancialHistoryProvider salonId={salonId} scope={scope} surface="today" start={dashboard.date} end={dashboard.date} refreshKey={dashboard.generatedAt} query={historyQuery}>
    {getTodayPrioritySections(dashboard).map(section => <Reader key={section} scope={scope} salonId={salonId} date={dashboard.date} currentDate={dashboard.dayView.currentDate} section={section} initialReadPending={nativeInitialPending} accept={accept} fail={fail} deny={deny} report={report} />)}
    {clockChanged && <p role="status" data-today-clock-refresh className="px-4 py-3 text-sm">The business day or time zone has changed. <a href="/staff/today" className="underline">Open Today</a> to refresh.</p>}
    <TodayDashboardView dashboard={dashboard} isOwner={isOwner} sectionRecovery sectionReads={sectionReads} />
  </FinancialHistoryProvider>;
}

export function TodayProgressiveClient(props: { initialDashboard: TodayDashboard; scope: string; salonId: string; requestedDate?: string; isOwner: boolean; native?: boolean; nativeInitialPending?: boolean; recovery?: Recovery;historyQuery?:string }) {
  const identity = `${props.scope}:${props.initialDashboard.date}:${props.initialDashboard.dayView.currentDate}:${props.initialDashboard.timezone}:${props.initialDashboard.salonName}:${getTodayDashboardPermissionsIdentity(props.initialDashboard.permissions)}:${props.initialDashboard.noAccess}`;
  return <TodaySections key={identity} {...props} />;
}

/** Native uses the existing named-read bridge and its signed argument policy. */
export function AppLocalTodayClient({ scope, salonId, requestedDate,historyQuery }: { scope: string; salonId: string; requestedDate?: string;historyQuery?:string }) {
  return <NativeTodayFrame scope={scope} salonId={salonId} requestedDate={requestedDate} historyQuery={historyQuery} />;
}

function NativeTodayFrame({scope,salonId,requestedDate,historyQuery}: {scope:string;salonId:string;requestedDate?:string;historyQuery?:string}) {
  const fullArgs = useMemo(() => requestedDate ? {date:requestedDate} : {}, [requestedDate]);
  const args = useMemo(() => ({ ...fullArgs, phase:"shell" }), [fullArgs]);
  // A cheap authorized clock/permission shell starts immediately. Restoring an
  // existing full DTO is local-only and never starts the former full request.
  const full = useAppLocalResource<PageData>(scope, "page.owner-today", fullArgs, {enabled:false});
  const state = useAppLocalResource<PageData>(scope, "page.owner-today", args, {refreshAfterMs:5000});
  useEffect(() => { void hydrateAppLocalResource(scope, "page.owner-today", fullArgs); }, [scope,fullArgs]);
  const frame = state.available && !state.accessDenied && full.available && !full.accessDenied
    ? retainedTodayFrame(state.data?.dashboard, full.data?.dashboard) : undefined;
  const isOwner = state.data?.isOwner ?? full.data?.isOwner ?? false;
  useLayoutEffect(() => {
    const age = Date.now() - full.updatedAt;
    if (!frame || frame !== full.data?.dashboard || full.offline || age < 0 || age >= 5000) return;
    // Reuse an already accepted recent full DTO without fetching it again.
    // Disk-restored data stays stale and goes through the ordinary readers.
    for (const phase of getTodayDashboardSections(frame)) {
      if (hasTodayDashboardSectionError(frame, phase)) continue;
      seedAppLocalResource(scope, "page.owner-today", {date:frame.date,phase}, {
        schemaVersion:1,status:200,scope,etag:`"full-${full.updatedAt}-${phase}"`,
        updatedAt:full.updatedAt,data:full.data!,offline:false,
      });
    }
  }, [scope,frame,full.data,full.updatedAt,full.verifiedAt,full.offline]);
  const gate = useExperienceScope();
  const active = useRef({ epoch: 0, mounted: false }), pending = useRef<object | null>(null), needsRecovery = useRef(false), recoveryDate = useRef(requestedDate);
  const [recovering, setRecovering] = useState(false), [recoveryError, setRecoveryError] = useState(false);
  useLayoutEffect(() => {
    active.current = { epoch: active.current.epoch + 1, mounted: true };
    recoveryDate.current = requestedDate; needsRecovery.current = false;
    return () => { active.current.mounted = false; active.current.epoch++; pending.current = null; setRecovering(false); };
  }, [scope, requestedDate]);
  const recover = async () => {
    if (pending.current || !active.current.mounted) return;
    const attempt = {};
    pending.current = attempt; needsRecovery.current = true; setRecovering(true); setRecoveryError(false);
    const path = location.pathname + location.search, started = active.current.epoch;
    const current = () => active.current.mounted && active.current.epoch === started && location.pathname + location.search === path;
    try {
      if (!gate || !await gate.validate(true) || !current()) { if (current()) setRecoveryError(true); return; }
      const hostEpoch = window.__reylumiAppLocalContext?.scopeEpoch, generation = window.__reylumiAppLocalContext?.generation;
      const date = frame?.date ?? recoveryDate.current;
      if (!date) { setRecoveryError(true); return; }
      recoveryDate.current = date;
      const discarded = await discardAppLocalResources(scope, "page.owner-today", [args, fullArgs, ...TODAY_DASHBOARD_SECTIONS.map(phase => ({ date, phase }))]);
      if (!discarded || !current() || window.__reylumiAppLocalContext?.scopeEpoch !== hostEpoch || window.__reylumiAppLocalContext?.generation !== generation) return;
      // Reauthorize the shell once; individual section retries stay scoped.
      await refreshAppLocalResource(scope, "page.owner-today", args);
    } catch {
      if (current()) setRecoveryError(true);
    } finally {
      if (pending.current === attempt) { pending.current = null; setRecovering(false); }
    }
  };
  if (!frame) return <main className="mx-auto grid max-w-5xl gap-4 p-6"><h1 className="text-2xl font-semibold"><WorkspaceText text="Today" /></h1>
    {state.error || !state.loading && !state.refreshing ? <div role="status"><p><WorkspaceText text={state.error ?? "Connect to load Today."} /></p><button type="button" disabled={recovering} onClick={() => void (needsRecovery.current ? recover() : state.refresh())}><WorkspaceText text="Try again" /></button></div> : <p role="status"><WorkspaceText text="Checking today's activity…" /></p>}
  </main>;
  return <>{(!state.data || state.offline) && <p role="status" className="px-4 py-2 text-sm text-zinc-600"><WorkspaceText text="Saved Today · checking the current business day…" /></p>}{state.error && <div role="status"><p><WorkspaceText text={state.error} /></p><button type="button" onClick={() => void state.refresh()}><WorkspaceText text="Try again" /></button></div>}<TodayProgressiveClient initialDashboard={frame} scope={scope} salonId={salonId} isOwner={isOwner} native recovery={{ run: recover, busy: recovering, error: recoveryError }} historyQuery={historyQuery} /></>;
}
