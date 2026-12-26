"use client";
import { PersonalQrClient } from "@/app/qr/personal-qr-client";
import { PersonalQrLoading } from "@/app/qr/personal-qr-loading";
import type { PersonalQrWorkspace } from "@/types/personal-qr";
import { MyReviewsList } from "@/app/activity/my-reviews-list";
import type { MyReviewsData } from "@/types/customer-review";

import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import { AppLocalHelp } from "@/components/app-local-help";
import { AppLocalCustomerReceipt } from "@/components/app-local-customer-views";
import { AppLocalSavedPosts, AppLocalFollowing, AppLocalFavorites } from "@/components/app-local-social-views";
import { AppLocalMore } from "@/components/app-local-more";
import { WorkspaceText } from "@/components/workspace-language";
import { AppLocalSupport, AppLocalSupportConversation } from "@/components/app-local-support";
import { CustomerActivityView } from "@/app/activity/customer-activity-view";
import { CustomerJourneyLoading } from "@/app/activity/customer-journey";
import { customerJourneyTab } from "./customer-journey";
import { StaffMyWorkView } from "@/app/staff/my-work/staff-my-work-view";
import { StaffScheduleView } from "@/app/staff/appointments/staff-schedule-view";
import { StaffWorkdayView } from "@/app/staff/workday/staff-workday-view";
import { AppLocalTodayClient } from "@/app/staff/today/today-progressive-client";
import { AttentionDetail, AttentionList } from "@/app/staff/today/attention-detail";
import type { OwnerAttentionData } from "@/types/owner-financial-attention";
import { AppLocalMarket } from "./app-local-market";
import { MarketClient } from "@/app/market/market-client";
import { BookingDepositProduct } from "@/app/market/booking-deposit-product";
import { SettingsLoading } from "@/app/settings/settings-loading";
import { SettingsHubClient } from "@/app/settings/settings-hub-client";
import { MyPlaceClient, MyPlaceLoading } from "@/app/my-place/my-place-client";
import { ServicesCatalogNativePage } from "@/app/services/services-catalog-native-page";
import { servicesCatalogNativePilotEnabled } from "./services-catalog-native-flag";
import { installServicesCatalogNativeLifecycle } from "./services-catalog-native-runtime";
import { marketBrowseFromQuery } from "@/app/market/market-browse";
import { useAppLocalResource } from "./app-local-resource";
import { appLocalStaffOnlineIdentity } from "./app-local-staff-online-access";
import { AppLocalStaffRelay } from "./app-local-staff-relay";
import { getAppLocalHost, type AppLocalHost, type AppLocalContext } from "./app-local-host";
import { servicesSettingsEntry, staffSettingsEntry } from "./settings-entry";
import { getStaffTeamSectionSalonId } from "./staff-settings-navigation";
import { getAppLocalHelpGuide } from "./app-local-reference-content";
import type { CustomerActivityResource } from "@/app/activity/customer-activity-client";
import type { StaffMyWorkResource, StaffMyWorkSearchParams } from "./staff-my-work-experience";
import {ticketNotificationDate} from "./ticket-history-navigation";
import type { StaffScheduleResource, StaffWorkdayResource } from "./staff-read-view";
import type { MarketExperienceData } from "@/types/market-experience";
import type { AppLocalReceiptData, AppLocalSavedPostsData, AppLocalFollowingData, AppLocalFavoritesData, AppLocalSettingsData, AppLocalStaffIdentityData, AppLocalMyPlaceData, AppLocalMoreData, AppLocalSupportData, AppLocalSupportCaseData } from "./app-local-platform-types";

export type AppLocalPageProps = { path: string; context: AppLocalContext | null; navigate: (href: string, replace?: boolean) => void; host?: AppLocalHost };
export type AppLocalPage = { id: string; title: string; requiresContext: boolean; Component: ComponentType<AppLocalPageProps>; features: readonly string[] };
type ReadViewProps<T> = AppLocalPageProps & { name: string; args?: Record<string, unknown>; title: string; children: (data: T, refresh: () => Promise<void>, feedback:{error?:string;refreshing:boolean;verifiedAt?:number;revalidate:()=>Promise<void>}) => ReactNode; publicView?: (scope?: string) => ReactNode; pendingView?: ReactNode };
function ReadView<T>({ context, name, args = {}, title, children, publicView, pendingView }: ReadViewProps<T>) {
  const scope = context?.context.scope;
  const state = useAppLocalResource<T>(scope, name, args, { enabled: Boolean(scope) });
  if (state.data !== undefined && context) return children(state.data, state.refresh,{error:state.error,refreshing:state.refreshing,verifiedAt:state.verifiedAt,revalidate:state.ensureFresh});
  if (publicView) return publicView(scope);
  if (pendingView && context && state.available && !state.error && !state.accessDenied) return pendingView;
  if (name === "page.personal-qr") return <PersonalQrLoading error={state.error} onRetry={() => void state.refresh()} />;
  if (name === "page.my-place") return <MyPlaceLoading error={state.error} onRetry={() => void state.refresh()} />;
  if (name === "customer.activity") return <CustomerJourneyLoading failed={state.error} onRetry={()=>void state.refresh()}/>;
  if (name === "page.settings") return <main className="settings-hub settings-route-loading"><h1>{title}</h1>{state.error?<div role="alert"><p>{state.error}</p><button type="button" onClick={()=>void state.refresh()}>Try again</button></div>:<SettingsLoading/>}</main>;
  return <main className="mx-auto grid max-w-5xl gap-4 p-6"><h1 className="text-2xl font-semibold">{title}</h1>{state.error ? <div role="alert"><p>{state.error}</p><button type="button" onClick={() => void state.refresh()}>Try again</button></div> : <p role="status">{context ? "Opening…" : "Connect to verify your account."}</p>}</main>;
}
const urlFor = (path: string) => new URL(path, "https://reylumi.com");
const queryFor = (path: string, names: readonly string[]) => Object.fromEntries(names.flatMap(name => { const value = urlFor(path).searchParams.get(name); return value === null ? [] : [[name, value]]; }));
const privatePage = (page: AppLocalPage): AppLocalPage => ({ ...page, Component(props) { return props.context?.context.authenticated ? <page.Component {...props} key={props.context.context.scope} /> : <main className="mx-auto max-w-4xl p-6"><h1 className="text-2xl font-semibold">{page.title}</h1><p>Sign in to view your account.</p><a href={`/login?next=${encodeURIComponent(props.path)}`} onClick={event => { if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); void (props.host ?? getAppLocalHost()).openOnline(`/login?next=${encodeURIComponent(props.path)}`); }}>Sign in</a></main>; } });

function HelpPage(props: AppLocalPageProps) {
  const url = urlFor(props.path), language = url.searchParams.get("lang") === "vi" ? "vi" : "en";
  return <AppLocalHelp slug={url.pathname.startsWith("/help/") ? url.pathname.slice(6) : undefined} language={language} navigate={props.navigate} />;
}
function SupportPage(props: AppLocalPageProps) {
  if (props.context?.context.authenticated) return <ReadView<AppLocalSupportData> {...props} name="page.support" title="Support">{data => <AppLocalSupport data={data} from={urlFor(props.path).searchParams.get("from") ?? undefined} />}</ReadView>;
  return <AppLocalHelp support language={urlFor(props.path).searchParams.get("lang") === "vi" ? "vi" : "en"} navigate={href => {
    if (["/support", "/contact-support", "/account-recovery", "/login"].includes(urlFor(href).pathname)) void (props.host ?? getAppLocalHost()).openOnline(href);
    else props.navigate(href);
  }} />;
}
function SupportCasePage(props: AppLocalPageProps) { return <ReadView<AppLocalSupportCaseData> {...props} name="page.support-case" args={{ caseId: urlFor(props.path).pathname.split("/").at(-1)! }} title="Support">{(data, refresh) => <AppLocalSupportConversation data={data} refresh={refresh} />}</ReadView>; }
function MarketPage(props: AppLocalPageProps) {
  const browse = marketBrowseFromQuery(queryFor(props.path, ["q", "category", "plugin"]));
  return <ReadView<MarketExperienceData> {...props} name="page.market" title="Market" publicView={scope => <MarketClient paymentsAvailable={false} experienceScope={scope} initialBrowse={browse} />} >{(data,refresh,feedback) => <AppLocalMarket data={data} refresh={refresh} verifiedAt={feedback.verifiedAt} returnSequence={urlFor(props.path).searchParams.get("marketReturn")} initialBrowse={browse} />}</ReadView>;
}
function DepositPage(props: AppLocalPageProps) {
  const cancelled = urlFor(props.path).searchParams.get("cancelled") === "1";
  return <ReadView<{ salonId?: string; installed: boolean }> {...props} name="page.market-deposit" title="Booking Deposit" publicView={() => <BookingDepositProduct cancelled={cancelled} />} >{data => <BookingDepositProduct {...data} cancelled={cancelled} />}</ReadView>;
}
function SettingsPage(props: AppLocalPageProps) {
  const url = urlFor(props.path), section = url.pathname === "/settings/login-security" ? "login-security" : url.pathname === "/staff/connections" ? "connections" : url.pathname === "/account" ? "personal-profile" : url.searchParams.get("section") ?? undefined;
  const staffSection = Boolean(getStaffTeamSectionSalonId(section));
  const query = url.searchParams.get("q") ?? undefined;
  return <ReadView<AppLocalSettingsData> {...props} name="page.settings" title="All Settings">{data => <SettingsHubClient {...data} initialSection={section} initialQuery={staffSection ? undefined : query} initialStaffQuery={staffSection ? query : undefined} initialServiceId={url.searchParams.get("service")} initialGuidedSetup={url.searchParams.get("setup") === "1"} initialAddStaff={url.searchParams.get("add") === "1"} />}</ReadView>;
}
function MyPlaceContent({ data, path }: { data: AppLocalMyPlaceData; path: string }) {
  useEffect(() => {
    // pushState does not scroll to the asynchronously loaded Staff section.
    if (location.hash !== "#staff") return;
    const frame = requestAnimationFrame(() => {
      if (location.pathname !== "/my-place" || location.hash !== "#staff") return;
      for (const section of document.querySelectorAll("section#staff")) {
        if (section.getClientRects().length) { section.scrollIntoView({ block: "start" }); break; }
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [path]);
  return <MyPlaceClient {...data} error={urlFor(path).searchParams.get("error") ?? undefined} />;
}
function MyPlacePage(props: AppLocalPageProps) { return <ReadView<AppLocalMyPlaceData> {...props} name="page.my-place" title="My Place">{data => <MyPlaceContent data={data} path={props.path} />}</ReadView>; }
installServicesCatalogNativeLifecycle(servicesCatalogNativePilotEnabled());
function ServicesSettingsShortcut(props: AppLocalPageProps) {
  const {navigate} = props;
  const salonId = props.context?.access?.ownerWorkspace ? props.context.context.salonId : null;
  const href = salonId ? servicesSettingsEntry(salonId, urlFor(props.path).searchParams.get("service")) : null;
  useEffect(() => {
    if (href) navigate(href, true);
  }, [href, navigate]);
  return href ? <SettingsLoading /> : <p role="alert"><WorkspaceText text="Choose a salon you manage to open these settings." /></p>;
}

function ServicesPage(props: AppLocalPageProps) {
  const params = urlFor(props.path).searchParams;
  if (servicesCatalogNativePilotEnabled() && (props.host ?? getAppLocalHost()).isNative && !params.has("service") && params.get("live") !== "1")
    return <ServicesCatalogNativePage {...props} />;
  return <ServicesSettingsShortcut {...props} />;
}
function PersonalQrPage(props: AppLocalPageProps) {
  const url = urlFor(props.path);
  return <ReadView<PersonalQrWorkspace> {...props} name="page.personal-qr" title="My QR">{data => <PersonalQrClient key={props.context!.context.scope+props.path} viewerId={props.context!.context.viewerId!} initial={data} initialVisitId={url.searchParams.get("visit") ?? undefined} entry={url.searchParams.get("entry") ?? undefined} initialScan={url.searchParams.get("scan") === "1"} customerName={props.context!.display.name}/>}</ReadView>;
}
function MorePage(props: AppLocalPageProps) {
  const access = props.context?.access;
  // The shell supplies owner access. Keep campaignInstalled in the page DTO for older installed builds.
  const roleKind = access && !(access.ownerWorkspace && access.staffWorkspace)
    ? access.ownerWorkspace ? "owner" : access.staffWorkspace ? "staff" : "personal" : null;
  return <ReadView<AppLocalMoreData> {...props} name="page.more" title="More"
    pendingView={roleKind ? <AppLocalMore roleKind={roleKind} campaignInstalled={false} salonId={props.context?.context.salonId} /> : undefined}>
    {data => <AppLocalMore {...data} salonId={props.context?.context.salonId} />}
  </ReadView>;
}
function ActivityPage(props: AppLocalPageProps) { return <ReadView<CustomerActivityResource> {...props} name="customer.activity" title="Bookings">{(data,refresh,feedback) => <CustomerActivityView activity={data.result} initialTab="history" onRefresh={refresh} onRevalidate={feedback.revalidate} error={feedback.error} refreshing={feedback.refreshing}/>}</ReadView>; }
function BookingsPage(props: AppLocalPageProps) {
  const url = urlFor(props.path), tab = customerJourneyTab(url.searchParams.get("tab"));
  const details = url.pathname.startsWith("/my-bookings/") ? url.pathname.slice("/my-bookings/".length) : url.searchParams.get("details")??undefined;
  return <ReadView<CustomerActivityResource> {...props} name="customer.activity" title="Bookings">{(data,refresh,feedback) => <CustomerActivityView key={`${tab}:${details??""}:${url.searchParams.get("tab")??""}`} activity={data.result} initialTab={tab} initialStatus={url.searchParams.get("tab")==="cancelled"?"cancelled":"all"} initialSelectedBookingId={details} onRefresh={refresh} onRevalidate={feedback.revalidate} refreshing={feedback.refreshing} error={feedback.error??url.searchParams.get("error")??undefined} message={url.searchParams.get("message")??undefined}/>}</ReadView>;
}
function ReceiptPage(props: AppLocalPageProps) { return <ReadView<AppLocalReceiptData> {...props} name="page.customer-receipt" args={{ ticketId: urlFor(props.path).pathname.split("/").at(-1)! }} title="Receipt">{data => <AppLocalCustomerReceipt {...data} />}</ReadView>; }
function SavedPage(props: AppLocalPageProps) { return <ReadView<AppLocalSavedPostsData> {...props} name="customer.saved-posts" args={queryFor(props.path, ["filter", "page", "q"])} title="Saved posts">{data => <AppLocalSavedPosts data={data} />}</ReadView>; }
function ReviewsPage(props: AppLocalPageProps) { return <ReadView<MyReviewsData> {...props} name="customer.reviews" args={queryFor(props.path,["page","experience"])} title="My reviews">{data => <main className="mx-auto w-full max-w-3xl px-4 py-5"><MyReviewsList {...data} /></main>}</ReadView>; }
function FollowingPage(props: AppLocalPageProps) {
  const args = queryFor(props.path, ["filter", "page", "q"]);
  if (urlFor(props.path).pathname === "/more/favorite-shop") args.filter = "shop";
  if (urlFor(props.path).pathname === "/more/favorite-customer") args.filter = "beauty";
  return <ReadView<AppLocalFollowingData> {...props} name="customer.following" args={args} title="Following">{data => <AppLocalFollowing data={data} />}</ReadView>;
}
function FavoritesPage(props: AppLocalPageProps) { return <ReadView<AppLocalFavoritesData> {...props} name="customer.favorites" args={queryFor(props.path, ["salons", "after"])} title="Your favorites">{data => <AppLocalFavorites data={data} />}</ReadView>; }

/** Both trusted leases and fresh online-only proofs already resolve identity. */
function useStaffIdentity(props: AppLocalPageProps, view: string) {
  const scope = props.context?.context.scope, grant = props.context?.grant, binding = grant?.staffBinding;
  const leased = grant?.kind === "staff" && scope && grant.scopes.includes(scope) && binding && binding.viewerId === props.context?.context.viewerId && binding.salonId === grant.salonId
    ? { resourceScope: scope, staffId: binding.staffId, salonId: binding.salonId } : null;
  const supplied = leased ?? appLocalStaffOnlineIdentity(props.context, {path:props.path,online:typeof navigator !== "undefined" && navigator.onLine});
  const hasIdentity = Boolean(supplied), validatedAt = props.context?.onlineValidatedAt;
  const [loaded, setLoaded] = useState<{ scope: string; view: string; data?: AppLocalStaffIdentityData; error?: string } | null>(null);
  useEffect(() => {
    if (!scope || hasIdentity || !navigator.onLine) return;
    const controller = new AbortController(), host = props.host ?? getAppLocalHost();
    void host.read<AppLocalStaffIdentityData>("page.staff-identity", { view }, { scope, signal: controller.signal }).then(response => {
      if (!controller.signal.aborted && response.scope === scope && response.data) setLoaded({ scope, view, data: response.data });
    }).catch(error => { if (!controller.signal.aborted) setLoaded({ scope, view, error: error instanceof Error ? error.message : "Staff profile could not be loaded." }); });
    return () => controller.abort();
  }, [scope, view, hasIdentity, props.host, validatedAt]);
  const current = loaded && loaded.scope === scope && loaded.view === view ? loaded : null;
  return { data: supplied ?? current?.data, error: current?.error };
}
function StaffPage(props: AppLocalPageProps) {
  const params = urlFor(props.path).searchParams;
  if (urlFor(props.path).pathname === "/staff/my-work" && params.get("profile") === "1" && (!params.get("tab") || params.get("tab") === "daily"))
    return <OwnStaffSettingsShortcut {...props} />;
  return <StaffWorkspacePage {...props} />;
}
function OwnStaffSettingsShortcut({context,navigate}: AppLocalPageProps) {
  const salonId = context?.access?.staffWorkspace ? context.context.salonId : null;
  const href = salonId ? staffSettingsEntry(salonId,"profile") : null;
  useEffect(() => { if (href) navigate(href, true); }, [href,navigate]);
  return href ? <SettingsLoading /> : <p role="alert"><WorkspaceText text="Choose your staff workspace to open these settings." /></p>;
}
function StaffWorkspacePage(props: AppLocalPageProps) {
  const path = urlFor(props.path).pathname, view = path === "/staff/workday" ? "workday" : path === "/staff/appointments" ? "schedule" : "my-work";
  const identity = useStaffIdentity(props, view), params = queryFor(props.path, ["range", "status", "bookingId", "date", "quickId", "view", "tab", "payPeriodStart", "ticketDate", "profile", "error"]);
  const args = { ...queryFor(props.path, view === "schedule" ? ["range", "status", "bookingId", "date", "quickId", "view"] : view === "my-work" ? ["tab", "payPeriodStart", "ticketDate"] : []), staffId: identity.data?.staffId ?? "" };
  const state = useAppLocalResource<StaffMyWorkResource | StaffScheduleResource | StaffWorkdayResource>(identity.data?.resourceScope, view === "my-work" ? "staff.my-work" : `staff.${view}`, args, { enabled: Boolean(identity.data) });
  if (!identity.data || !state.data) return <main className="mx-auto grid max-w-5xl gap-4 p-6"><h1 className="text-2xl font-semibold">{view === "my-work" ? "My Work" : view === "schedule" ? "Bookings" : "Workday"}</h1>{identity.error || state.error ? <p role="alert">{identity.error ?? state.error}</p> : <p role="status">Opening…</p>}</main>;
  if (view === "my-work") return <StaffMyWorkView resource={state.data as StaffMyWorkResource} params={params as StaffMyWorkSearchParams} scope={identity.data.resourceScope} historyQuery={urlFor(props.path).search} relay={<AppLocalStaffRelay scope={identity.data.resourceScope} salonId={identity.data.salonId} staffId={identity.data.staffId}/>} />;
  if (view === "workday") return <StaffWorkdayView data={(state.data as StaffWorkdayResource).result} error={params.error} />;
  const schedule = state.data as StaffScheduleResource;
  return <StaffScheduleView key={`${identity.data.resourceScope}:${schedule.staffId}`} scope={identity.data.resourceScope} onRefresh={state.refresh} data={schedule.result} salonId={schedule.salonId} params={params} />;
}
function TodayPage(props: AppLocalPageProps) { return <AppLocalTodayClient scope={props.context!.context.scope} salonId={props.context!.context.salonId ?? ""} requestedDate={ticketNotificationDate(queryFor(props.path, ["date","inputEvent","eventDate"]))} historyQuery={urlFor(props.path).search} />; }
function OwnerAttentionPage(props: AppLocalPageProps) {
  const query = queryFor(props.path, ["item", "page"]);
  return <ReadView<OwnerAttentionData> {...props} name="page.owner-attention" args={query} title="Financial attention">{(data, refresh) => <main className="mx-auto max-w-4xl p-4"><a href="/staff/today">← Today</a>{query.item ? data.items[0] ? <AttentionDetail data={data} item={data.items[0]} onSaved={() => void refresh()} /> : <p>This item changed or was resolved. <a href="/staff/today/attention">Open current attention</a></p> : <AttentionList data={data} page={Number(query.page ?? 0)} onSaved={() => void refresh()} />}</main>}</ReadView>;
}

const definitions = [
  {id:"personal.qr",title:"My QR",requiresContext:true,Component:PersonalQrPage,features:["original-guarded-checkin","spa-navigation"]},
  { id: "help.home", title: "Help", requiresContext: false, Component: HelpPage, features: ["complete-guides", "search", "role-filters", "illustrations", "en-vi"] },
  { id: "support", title: "Support", requiresContext: false, Component: SupportPage, features: ["public-contact", "original-request-form", "scoped-inbox", "guest-history-online"] },
  { id: "support.case", title: "Support", requiresContext: true, Component: SupportCasePage, features: ["original-conversation", "original-replies", "original-evidence-upload"] },
  { id: "market", title: "Market", requiresContext: false, Component: MarketPage, features: ["full-catalog", "search", "categories", "original-feature-panels"] },
  { id: "market.booking-deposit", title: "Booking Deposit", requiresContext: false, Component: DepositPage, features: ["full-product", "original-checkout"] },
  { id: "settings.hub", title: "All Settings", requiresContext: true, Component: SettingsPage, features: ["original-settings-hub", "original-panels", "original-online-confirmations"] },
  { id: "my-place", title: "My Place", requiresContext: true, Component: MyPlacePage, features: ["original-workspaces", "original-requests", "original-invitations", "original-lifecycle"] },
  { id: "services", title: "Services", requiresContext: true, Component: ServicesPage, features: ["original-complete-service-manager", "original-configurations", "original-confirmations"] },
  { id: "more", title: "More", requiresContext: true, Component: MorePage, features: ["complete-role-menu", "original-workspace-actions"] },
  { id: "customer.activity", title: "Bookings", requiresContext: true, Component: ActivityPage, features: ["shared-journey", "history", "original-detail-drawers"] },
  { id: "customer.bookings", title: "Bookings", requiresContext: true, Component: BookingsPage, features: ["shared-journey", "upcoming", "history", "legacy-deep-links"] },
  { id: "customer.receipt", title: "Receipt", requiresContext: true, Component: ReceiptPage, features: ["complete-services", "totals", "recorded-payments", "original-visit-review"] },
  { id: "customer.saved-posts", title: "Saved posts", requiresContext: true, Component: SavedPage, features: ["complete-list", "search", "filters", "pagination", "original-remove"] },
  { id: "customer.following", title: "Following", requiresContext: true, Component: FollowingPage, features: ["complete-list", "search", "filters", "pagination", "original-unfollow"] },
  { id: "customer.reviews", title: "My reviews", requiresContext: true, Component: ReviewsPage, features: ["own-reviews","salon-replies","pagination","original-customer-edit"] },
  { id: "customer.favorites", title: "Your favorites", requiresContext: true, Component: FavoritesPage, features: ["salons", "inspiration", "original-favorite-controls"] },
  { id: "staff.work", title: "My Work", requiresContext: true, Component: StaffPage, features: ["original-daily", "pay", "analysis", "schedule", "workday", "original-commands"] },
  { id: "owner.today", title: "Today", requiresContext: true, Component: TodayPage, features: ["original-complete-dashboard", "today-only", "owner-money-attention", "original-shortcuts"] },
  { id: "owner.attention", title: "Financial attention", requiresContext: true, Component: OwnerAttentionPage, features: ["owner-financial-checks", "exact-event-detail", "persistent-ignore"] },
] satisfies AppLocalPage[];
const pages = new Map(definitions.map(page => [page.id, page.requiresContext ? privatePage(page) : page]));
export const APP_LOCAL_PAGE_IDS = definitions.map(({ id, title, requiresContext, features }) => ({ id, title, requiresContext, features }));
/** Only actual registered views are returned. Unimplemented routes stay explicit. */
export function getAppLocalPage(path: string): AppLocalPage | null {
  try {
    if (!path.startsWith("/") || path.startsWith("//") || /\\|%2f|%5c|%00/i.test(path)) return null;
    const url = urlFor(path), pathname = url.pathname.replace(/\/$/, "") || "/";
    const financialAnchor = ["/staff/today", "/staff/my-work"].includes(pathname) && ["#input-history", "#ticket-record"].includes(url.hash);
    const settingsAnchor = pathname === "/settings" && /^#(?:booking-access|booking-hours|opening-hours|salon-media|special-hours|temporary-salon-status|staff-booking-preferences|staff-(?:services-)?[0-9a-f-]{36})$/i.test(url.hash);
    const staffAnchor = pathname === "/my-place" && url.hash === "#staff";
    const securityAnchor = pathname === "/settings" && url.searchParams.get("section") === "login-security"
      && (url.hash === "#sessions" || url.hash === "#trusted-devices");
    if ((url.hash && !financialAnchor && !settingsAnchor && !staffAnchor && !securityAnchor) || path.length > 4096 ||
      (pathname === "/settings" && (url.searchParams.has("invite_token") || url.searchParams.get("hosted") === "1")) ||
      [...url.searchParams].some(([key, value]) => /^(token|access_token|refresh_token|code|secret|signature|session|session_id|password|payment|bookingStripe|checkout|payment_intent|payment_intent_client_secret|setup_intent|setup_intent_client_secret|redirect_status|client_secret|key|invite|next|return_to)$/i.test(key) || value.length > 512)) return null;
    let id: string | undefined;
    if (pathname === "/help" || pathname.startsWith("/help/") && getAppLocalHelpGuide(pathname.slice(6))) id = "help.home";
    else if (pathname === "/support") id = "support";
    else if (/^\/support\/[0-9a-f-]{36}$/i.test(pathname)) id = "support.case";
    else if (pathname === "/market") id = "market";
    else if (pathname === "/market/booking-deposit") id = "market.booking-deposit";
    else if (["/settings", "/settings/login-security", "/staff/connections", "/account", "/roles", "/permissions"].includes(pathname)) id = "settings.hub";
    else if (pathname === "/my-place") id = "my-place";
    else if (pathname === "/services") id = "services";
    else if (pathname === "/qr") id = "personal.qr";
    else if (pathname === "/more") id = "more";
    else if (pathname === "/activity") id = "customer.activity";
    else if (/^\/activity\/receipts\/[0-9a-f-]{36}$/i.test(pathname)) id = "customer.receipt";
    else if (pathname === "/my-bookings" || /^\/my-bookings\/[0-9a-f-]{36}$/i.test(pathname)) id = "customer.bookings";
    else if (["/more/saved-post", "/more/saved-posts", "/more/saved-designs"].includes(pathname)) id = "customer.saved-posts";
    else if (["/more/following", "/more/favorite-shop", "/more/favorite-customer"].includes(pathname)) id = "customer.following";
    else if (pathname === "/explore/favorites") id = "customer.favorites";
    else if (pathname === "/more/reviews") id = "customer.reviews";
    else if (["/staff/my-work", "/staff/workday", "/staff/appointments"].includes(pathname)) id = "staff.work";
    else if (pathname === "/staff/today") id = "owner.today";
    else if (pathname === "/staff/today/attention") id = "owner.attention";
    return id ? pages.get(id) ?? null : null;
  } catch { return null; }
}
