import { PLATFORM_ADMIN_PERMISSIONS as P, type PlatformAdminContext } from "@/types/platform-admin";

export const trafficPeriods = { hour: "Hourly", day: "Daily", week: "Weekly", month: "Monthly" } as const;
export type TrafficPeriod = keyof typeof trafficPeriods;
export type TrafficCount = { members: number; guests: number };
type Ranking = { label: string; count: number };
export type TrafficBreakdown = TrafficCount & { channels: Ranking[]; locations: Ranking[] };
export type TrafficReport = {
  asOf: string;
  coverageStart: string | null;
  period: TrafficPeriod;
  offset: number;
  canGoBack: boolean;
  start: string;
  end: string;
  live: TrafficBreakdown;
  history: TrafficBreakdown;
  buckets: (TrafficCount & { start: string })[];
};

export function canReadTraffic(actor: PlatformAdminContext | null) {
  return actor?.roleSlug === "platform_owner" && actor.permissions.includes(P.access) && actor.permissions.includes(P.dashboardRead);
}

export function trafficQuery(params: URLSearchParams) {
  const period = params.get("period") ?? "hour";
  const offset = params.get("offset") ?? "0";
  if (!Object.hasOwn(trafficPeriods, period) || !/^(0|[1-9]\d{0,2})$/.test(offset) || Number(offset) > 400) return null;
  return { period: period as TrafficPeriod, offset: Number(offset) };
}

export const trafficTotal = (value: TrafficCount) => value.members + value.guests;

export const trafficSources: Record<string, string> = {
  ios: "iPhone & iPad app", android: "Android app", windows: "Windows app", pwa: "Installed web app",
  chrome: "Chrome", edge: "Edge", safari: "Safari", firefox: "Firefox", samsung: "Samsung Internet",
  opera: "Opera", other: "Other browser",
};

export function trafficSourceTotals({ channels }: TrafficBreakdown) {
  const result = { apps: 0, browsers: 0, installedWeb: 0 };
  for (const { label, count } of channels) {
    if (label === "pwa") result.installedWeb += count;
    else if (label === "ios" || label === "android" || label === "windows") result.apps += count;
    else result.browsers += count;
  }
  return result;
}

const local = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", ...options });
const shortDay = local({ month: "short", day: "numeric" });
const shortMonth = local({ month: "short", year: "numeric" });
const shortHour = local({ hour: "numeric", hour12: true });
const dayAndHour = local({ month: "short", day: "numeric", hour: "numeric", timeZoneName: "short" });
const timestamp = local({ month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
const date = local({ month: "short", day: "numeric", year: "numeric" });

export function trafficDate(value: string, includeTime = false) {
  return (includeTime ? timestamp : date).format(Date.parse(value));
}

export function trafficLabel(period: TrafficPeriod, value: string, compact = false) {
  const instant = Date.parse(value);
  if (period === "hour") return (compact ? shortHour : dayAndHour).format(instant);
  if (period === "month") return shortMonth.format(instant);
  return (compact ? shortDay : date).format(instant);
}

export function trafficRange(report: TrafficReport) {
  const end = Math.min(Date.parse(report.asOf), Date.parse(report.end) - 1);
  const format = report.period === "hour" ? timestamp : report.period === "month" ? shortMonth : date;
  return format.formatRange(new Date(report.start), new Date(end));
}

// A zero before the first signal would incorrectly imply that measurement was in place.
export function measuredBucket(report: TrafficReport, index: number) {
  const end = report.buckets[index + 1]?.start ?? report.end;
  return report.coverageStart !== null && Date.parse(end) > Date.parse(report.coverageStart);
}
