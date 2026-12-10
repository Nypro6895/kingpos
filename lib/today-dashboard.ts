import { getCustomerDisplayName } from "@/lib/customer-identity";
import { appointmentSummary } from "@/lib/appointment-state";
import { withDashboardDeadline } from "@/lib/dashboard-deadline";
import { getContextBusinessTimezone } from "@/lib/salon-business-clock";
import { backlogTone, waitingAssessment } from "@/lib/today-metric-assessment";
import {
  TODAY_DASHBOARD_SECTIONS,
  isTodayDashboardSection,
  type TodayDashboardSection,
} from "@/lib/today-dashboard-sections";
import {
  parseTodayCheckinOperations,
  type TodayCheckinOperations,
} from "@/lib/today-checkin-operations";
import "server-only";
import { loadTodayStatistics } from "@/lib/today-statistics-server";
import { buildDayStatistics, type DayStatistics } from "@/lib/today-statistics";
import {
  getReadAbortSignal,
  getReadRequestTiming,
} from "@/lib/read-context-scope";
import type { ReadStage } from "@/lib/read-request-timing";

import {
  BOOKING_LINE_SELECT,
  BOOKING_SELECT,
  zonedDateTimeToUtcIso,
} from "@/lib/bookings";
import {
  DAILY_POS_REPORT_PERMISSIONS,
  createDailyPosReadContext,
  getDailyPosTodayFinancialData,
  getDailyPosReport,
  type DailyPosStaffAttributionSource,
  type DailyPosTipAttributionSource,
  type DailyPosTodayFinancialData,
  type DailyPosReadContext,
} from "@/lib/daily-pos-report";
import type { DailyPosSalesComparison } from "@/lib/daily-pos-sales-comparison";
import {
  isOwnerMembership,
  type CurrentBusinessContext,
} from "@/lib/current-context";
import {
  buildSalonActivityBuckets,
  getLocalDateHour,
  getSalonBusinessHoursForDate,
  unavailableSalonBusinessHours,
  type SalonBusinessHoursWindow,
} from "@/lib/salon-business-hours";
import {
  getCurrentSalonStaffActivitySummaries,
  getCurrentSalonStaffTodayBoard,
  STAFF_WORKDAY_STATUS_LABELS,
  type StaffDailyActivitySummary,
  type StaffWithTodayWorkday,
} from "@/lib/staff-workdays";
import { createAuthenticatedSupabaseServerClient } from "@/lib/supabase/server";
import { getCustomerVisitQueueForSalon } from "@/lib/customer-visits";
import {
  getTodayQuickAccessConfiguration,
  type TodayQuickAccessConfiguration,
} from "@/lib/today-quick-accesses";
import {
  normalizeBookingStatus,
  type BookingLine,
  type BookingStatus,
} from "@/types/booking";
import type { CustomerVisitQueueItem } from "@/types/customer-visit";
import type { DailyPosReport } from "@/types/pos-daily-closing";
import type { StaffWorkdayStatus } from "@/types/staff-workday";

function measureTodayRead<T>(
  stage: ReadStage,
  read: () => Promise<T>,
): Promise<T> {
  const timing = getReadRequestTiming();
  // Financial stages are complete, permission-checked report pipelines, not a
  // single optional widget read. Their dependent SELECTs routinely outlive the
  // 1.8s decorative-section budget; cutting them there made every retry fail.
  // Clock (8s) + financial stage (10s) remain below native's 20s resource limit.
  const deadline =
    stage === "clock"
      ? 8000
      : stage === "financial_report" || stage === "financial_compare"
        ? 10000
        : 1800;
  const bounded = () => withDashboardDeadline(read(), deadline);
  return timing ? timing.measure(stage, bounded) : bounded();
}

export type TodayClientPresence = {
  appointmentAt?: string;
  appointmentId?: string;
  assignedStaff: TodayStaffReference | null;
  checkedInAt: string;
  customerId?: string;
  displayName: string;
  href: string | null;
  id: string;
  serviceLabel: string | null;
  source: "appointment" | "customer_screen" | "walk_in";
  status: "waiting" | "in_service" | "completed";
};

export type TodayDashboard = {
  checkinOperations?: TodayCheckinOperations | null;
  /** Missing groups remain pending; a failed group is settled with loadErrors. */
  pendingSections?: {
    metrics: Array<keyof TodayDashboard["summary"]>;
    details: boolean;
    sections?: TodayDashboardSection[];
  };
  attention: TodayAttentionItem[];
  businessHours: SalonBusinessHoursWindow;
  date: string;
  dayView: TodayDayView;
  generatedAt: string;
  greetingName: string;
  loadErrors: TodayLoadError[];
  noAccess: boolean;
  performance: TodayPerformance;
  permissions: TodayDashboardPermissions;
  quickAccesses: TodayQuickAccessConfiguration;
  rightNow: {
    scheduleHref: string | null;
    upcomingBookings: TodayUpcomingBooking[];
    waitingClients: TodayClientPresence[];
  };
  salonName: string;
  salonId: string;
  summary: {
    customers: TodayMetric;
    sales: TodayMetric;
    staff: TodayMetric;
    waiting: TodayMetric;
  };
  team: TodayTeamMember[];
  timezone: string;
};

export type TodayDashboardPermissions = {
  canViewBookings: boolean;
  canViewDashboard: boolean;
  canViewReports: boolean;
  canViewStaffFinancials: boolean;
  canViewTickets: boolean;
};

export type TodayLoadError = {
  section?: TodayDashboardSection;
  area:
    | "bookings"
    | "business_hours"
    | "financials"
    | "notifications"
    | "checkin_operations"
    | "quick_accesses"
    | "reports"
    | "staff"
    | "waiting";
  message: string;
};

export type TodayMetric = {
  chart: TodayMetricChart | null;
  detail: string | null;
  href: string | null;
  label: string;
  restricted?: boolean;
  tone?: "default" | "good" | "warning" | "danger";
  assessment?: string;
  trend?: TodayMetricTrend | null;
  value: string;
};

export type TodayMetricChart = {
  ariaLabel: string;
  kind: "bars" | "sparkline";
  points: TodayMetricChartPoint[];
};

export type TodayMetricChartPoint = {
  afterHours?: boolean;
  highlight?: boolean;
  label: string;
  value: number;
};

export type TodayMetricTrend = {
  direction: "down" | "flat" | "up";
  label: string;
};

export type TodayDayView = {
  currentDate: string;
  invalidDate: string | null;
  isCurrentDate: boolean;
  maxDate: string;
  nextDate: string | null;
  previousDate: string;
  selectedDate: string;
  todayHref: string;
};

export type TodayStaffReference = {
  id: string;
  name: string;
};

export type TodayUpcomingBooking = {
  assignedStaff: TodayStaffReference | null;
  customerName: string;
  href: string;
  id: string;
  serviceLabel: string | null;
  startAt: string;
  status: Exclude<BookingStatus, "scheduled">;
};

export type TodayAttentionItem = {
  actionLabel?: string;
  detail: string;
  href: string | null;
  id: string;
  label: string;
  tone: "good" | "notice" | "warning" | "danger";
  count?: number;
};

export type TodayTeamMember = {
  operationalState?: "busy" | "available" | "offDuty";
  checkInAt: string | null;
  checkOutAt: string | null;
  displayName: string;
  earnings?: number;
  financialAttribution?: TodayStaffFinancialAttribution;
  id: string;
  jobTitle: string | null;
  serviceSales?: number;
  status: StaffWorkdayStatus | "not_checked_in";
  statusLabel: string;
  tips?: number;
  turns: {
    large: number;
    small: number;
    total: number;
  };
};

export type TodayStaffFinancialAttribution = {
  services: DailyPosStaffAttributionSource | "unavailable";
  tips: DailyPosTipAttributionSource | "unavailable";
};

export type TodayPerformance = {
  statistics?: DayStatistics | null;
  bookingStatus: {
    active: number;
    completed: number;
    upcoming: number;
    total?: number;
    inService?: number;
    cancelled?: number;
    other?: number;
    statisticsUpcoming?: number;
    overdue?: number;
    arrived?: number;
  };
  emptyLabel: string | null;
  salesTrend: TodayPerformancePoint[];
  sales: {
    comparison: TodayMetricTrend | null;
    discount: number;
    service: number;
    ticketCount: number;
    tip: number;
    total: number;
  } | null;
  staffBars: TodayPerformanceStaffBar[];
};

export type TodayPerformancePoint = {
  afterHours: boolean;
  label: string;
  latest: boolean;
  service: number;
  ticketCount: number;
  tip: number;
  total: number;
};

export type TodayPerformanceStaffBar = {
  label: string;
  staffId: string;
  value: number;
};

type TodayBookingLineRow = Pick<
  BookingLine,
  "assigned_staff_id" | "display_order" | "service_name_snapshot"
>;

type TodayBookingRow = {
  booking_lines?: TodayBookingLineRow[] | null;
  confirmation_status: string;
  customer: {
    customer_user_id?: string | null;
    email: string | null;
    id: string;
    name: string | null;
    phone: string | null;
  } | null;
  customer_id: string;
  end_at: string;
  id: string;
  staff: { display_name: string; id: string } | null;
  staff_id: string | null;
  start_at: string;
  status: BookingStatus;
};

type BusinessClock = {
  date: string;
  timezone: string;
};

export type TodayDashboardOptions = {
  date?: string | string[];
  phase?: "core" | "full" | "shell" | TodayDashboardSection;
};

type DashboardData<T> =
  | { data: T; error: TodayLoadError | null }
  | { data: null; error: TodayLoadError };

const ACTIVE_STAFF_STATUSES = new Set<StaffWorkdayStatus>([
  "break",
  "checked_in",
  "working",
]);
const INACTIVE_BOOKING_STATUSES = new Set<Exclude<BookingStatus, "scheduled">>([
  "cancelled",
  "completed",
  "no_show",
]);
const MONEY_PERFORMANCE_LIMIT = 5;

function emptyQuickAccessConfiguration(): TodayQuickAccessConfiguration {
  return {
    available: [],
    canCustomize: false,
    loadError: null,
    maxSelected: 0,
    selected: [],
  };
}

function canUsePermission(
  context: CurrentBusinessContext,
  permissionCode: string,
) {
  if (isOwnerMembership(context.currentMembership)) {
    return true;
  }

  return (
    context.permissionCodes.includes("*") ||
    context.permissionCodes.includes(permissionCode)
  );
}

function canUseAnyPermission(
  context: CurrentBusinessContext,
  permissionCodes: string[],
) {
  return permissionCodes.some((permissionCode) =>
    canUsePermission(context, permissionCode),
  );
}

function errorMessage(error: unknown) {
  return error instanceof Error
    ? error.message
    : "Unable to load this section.";
}

function pad(value: number) {
  return value.toString().padStart(2, "0");
}

function addDays(date: string, days: number) {
  const [year, month, day] = date.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + days));

  return `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(
    next.getUTCDate(),
  )}`;
}

function isDateInputValue(value: string | null | undefined) {
  return Boolean(value?.match(/^\d{4}-\d{2}-\d{2}$/));
}

function firstDateParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function buildDayView(input: {
  currentDate: string;
  selectedDateInput?: string | string[];
}) {
  const rawDate = firstDateParam(input.selectedDateInput)?.trim() ?? "";
  let invalidDate: string | null = null;
  let selectedDate = input.currentDate;

  if (rawDate) {
    if (!isDateInputValue(rawDate)) {
      invalidDate = rawDate;
    } else if (rawDate > input.currentDate) {
      invalidDate = rawDate;
    } else {
      selectedDate = rawDate;
    }
  }

  return {
    currentDate: input.currentDate,
    invalidDate,
    isCurrentDate: selectedDate === input.currentDate,
    maxDate: input.currentDate,
    nextDate:
      selectedDate < input.currentDate ? addDays(selectedDate, 1) : null,
    previousDate: addDays(selectedDate, -1),
    selectedDate,
    todayHref: "/staff/today",
  } satisfies TodayDayView;
}

function fallbackDateInTimeZone(timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    month: "2-digit",
    timeZone,
    year: "numeric",
  }).formatToParts(new Date());
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;

  return year && month && day
    ? `${year}-${month}-${day}`
    : new Date().toISOString().slice(0, 10);
}

function getDayBounds(date: string, timeZone: string) {
  const nextDate = addDays(date, 1);

  return {
    endIso:
      zonedDateTimeToUtcIso({ date: nextDate, time: "00:00", timeZone }) ??
      `${nextDate}T00:00:00.000Z`,
    startIso:
      zonedDateTimeToUtcIso({ date, time: "00:00", timeZone }) ??
      `${date}T00:00:00.000Z`,
  };
}

async function loadBusinessClock(
  context: CurrentBusinessContext,
): Promise<BusinessClock> {
  const salonId = context.currentSalon?.id;
  // Both RPCs authorize independently and take only the already selected salon.
  // The business-date RPC resolves its own timezone; it need not wait for the
  // display timezone. Concurrent factories can join existing in-flight auth.
  const [fallbackTimezone, dateResult] = await Promise.all([
    getContextBusinessTimezone(context),
    (async () => {
      if (!salonId) return null;
      const supabase = await createAuthenticatedSupabaseServerClient();
      if (!supabase) return null;
      const read = supabase.rpc("get_salon_business_date", {
        p_salon_id: salonId,
      });
      const signal = getReadAbortSignal();
      return await (signal ? read.abortSignal(signal) : read);
    })(),
  ]);
  const fallback: BusinessClock = {
    date: fallbackDateInTimeZone(fallbackTimezone),
    timezone: fallbackTimezone,
  };
  if (!dateResult) return fallback;

  if (dateResult.error) {
    console.error("Supabase load Today salon business clock failed", {
      dateError: dateResult.error?.message,
      salonId,
    });
    return fallback;
  }

  const timezone = fallback.timezone;
  const date =
    typeof dateResult.data === "string" && dateResult.data
      ? dateResult.data.slice(0, 10)
      : fallbackDateInTimeZone(timezone);

  return { date, timezone };
}

async function loadBusinessHoursDashboardData(input: {
  context: CurrentBusinessContext;
  date: string;
  timezone: string;
}): Promise<DashboardData<SalonBusinessHoursWindow>> {
  try {
    const businessHours = await getSalonBusinessHoursForDate({
      context: input.context,
      date: input.date,
      timeZone: input.timezone,
    });

    return {
      data: businessHours,
      error: businessHours.isFallback
        ? {
            area: "business_hours",
            message:
              businessHours.fallbackReason ??
              "Salon business hours could not be resolved.",
          }
        : null,
    };
  } catch (error) {
    console.error("Today business hours dashboard data failed", {
      error: errorMessage(error),
      salonId: input.context.currentSalon?.id,
      userId: input.context.user?.id,
    });

    return {
      data: null,
      error: {
        area: "business_hours",
        message: errorMessage(error),
      },
    };
  }
}

async function loadTodayBookings(input: {
  context: CurrentBusinessContext;
  date: string;
  timezone: string;
}): Promise<TodayBookingRow[]> {
  const salonId = input.context.currentSalon?.id;

  if (!salonId) {
    return [];
  }

  const supabase = await createAuthenticatedSupabaseServerClient();

  if (!supabase) {
    throw new Error(
      "This feature is temporarily unavailable. Please try again later.",
    );
  }

  const bounds = getDayBounds(input.date, input.timezone);
  const { data, error } = await supabase
    .from("bookings")
    .select(
      `${BOOKING_SELECT}, customer:customers(id, name, phone, email, customer_user_id), staff:staff(id, display_name), booking_lines(${BOOKING_LINE_SELECT})`,
    )
    .eq("salon_id", salonId)
    .lt("start_at", bounds.endIso)
    .gt("end_at", bounds.startIso)
    .order("start_at", { ascending: true })
    .returns<TodayBookingRow[]>();

  if (error) {
    console.error("Supabase load Today bookings failed", {
      code: error.code,
      details: error.details,
      hint: error.hint,
      message: error.message,
      salonId,
      userId: input.context.user?.id,
    });
    throw new Error(error.message);
  }

  return data ?? [];
}

async function loadStaffDashboardData(input: {
  context: CurrentBusinessContext;
  canViewFinancials: boolean;
  date: string;
}): Promise<
  DashboardData<{
    activityByStaffId: Map<string, StaffDailyActivitySummary>;
    staff: StaffWithTodayWorkday[];
  }>
> {
  try {
    const board = await measureTodayRead("staff_board", () =>
      getCurrentSalonStaffTodayBoard(input.context, {
        workDate: input.date,
      }),
    );
    const staffIds = board.staff.map((member) => member.id);
    const activityByStaffId = input.canViewFinancials
      ? await measureTodayRead("staff_activity", () =>
          getCurrentSalonStaffActivitySummaries(staffIds, input.context, {
            workDate: input.date,
          }),
        )
      : new Map<string, StaffDailyActivitySummary>();

    return {
      data: {
        activityByStaffId,
        staff: board.staff,
      },
      error: null,
    };
  } catch (error) {
    console.error("Today staff dashboard data failed", {
      error: errorMessage(error),
      salonId: input.context.currentSalon?.id,
      userId: input.context.user?.id,
    });

    return {
      data: null,
      error: {
        area: "staff",
        message: errorMessage(error),
      },
    };
  }
}

async function loadCheckinOperations(
  context: CurrentBusinessContext,
  date: string,
): Promise<DashboardData<TodayCheckinOperations>> {
  try {
    const supabase = await createAuthenticatedSupabaseServerClient();
    if (!supabase || !context.currentSalon?.id)
      throw new Error("Check-in activity could not be loaded.");
    const result = await withDashboardDeadline(
      Promise.resolve(
        supabase.rpc("phone_checkin_operations", {
          p_salon: context.currentSalon.id,
          p_date: date,
        }),
      ),
    );
    if (result.error) throw new Error(result.error.message);
    return {
      data: parseTodayCheckinOperations(result.data, date),
      error: null,
    };
  } catch (error) {
    return {
      data: null,
      error: { area: "checkin_operations", message: errorMessage(error) },
    };
  }
}

async function loadBookingDashboardData(input: {
  context: CurrentBusinessContext;
  date: string;
  timezone: string;
}): Promise<DashboardData<TodayBookingRow[]>> {
  try {
    return {
      data: await measureTodayRead("bookings", () => loadTodayBookings(input)),
      error: null,
    };
  } catch (error) {
    return {
      data: null,
      error: {
        area: "bookings",
        message: errorMessage(error),
      },
    };
  }
}

async function loadReportDashboardData(input: {
  context: CurrentBusinessContext;
  date: string;
  readContext?: DailyPosReadContext;
  timeZone?: string;
  businessHours?:
    SalonBusinessHoursWindow | null | Promise<SalonBusinessHoursWindow | null>;
}): Promise<DashboardData<DailyPosReport>> {
  try {
    return {
      data: await measureTodayRead("financial_report", () =>
        getDailyPosReport(input.date, input.context, input.readContext, {
          includeCorrectionDetails: false,
          timeZone: input.timeZone,
          businessHours: input.businessHours,
        }),
      ),
      error: null,
    };
  } catch (error) {
    console.error("Today report dashboard data failed", {
      error: errorMessage(error),
      salonId: input.context.currentSalon?.id,
      userId: input.context.user?.id,
    });

    return {
      data: null,
      error: {
        area: "reports",
        message: errorMessage(error),
      },
    };
  }
}

async function loadFinancialDashboardData(input: {
  businessHours: SalonBusinessHoursWindow | Promise<SalonBusinessHoursWindow>;
  context: CurrentBusinessContext;
  date: string;
  timezone: string;
  readContext?: DailyPosReadContext;
}): Promise<DashboardData<DailyPosTodayFinancialData>> {
  try {
    return {
      data: await measureTodayRead("financial_compare", () =>
        getDailyPosTodayFinancialData({
          businessHours: input.businessHours,
          context: input.context,
          reportDate: input.date,
          timeZone: input.timezone,
          readContext: input.readContext,
        }),
      ),
      error: null,
    };
  } catch (error) {
    console.error("Today financial dashboard data failed", {
      error: errorMessage(error),
      salonId: input.context.currentSalon?.id,
      userId: input.context.user?.id,
    });

    return {
      data: null,
      error: {
        area: "financials",
        message: errorMessage(error),
      },
    };
  }
}

async function loadQuickAccessDashboardData(
  context: CurrentBusinessContext,
): Promise<DashboardData<TodayQuickAccessConfiguration>> {
  try {
    return {
      data: await getTodayQuickAccessConfiguration(context),
      error: null,
    };
  } catch (error) {
    console.error("Today quick access dashboard data failed", {
      error: errorMessage(error),
      salonId: context.currentSalon?.id,
      userId: context.user?.id,
    });

    return {
      data: null,
      error: {
        area: "quick_accesses",
        message: errorMessage(error),
      },
    };
  }
}

function customerDisplayName(booking: TodayBookingRow) {
  return getCustomerDisplayName(booking.customer, booking.customer?.phone?.trim() || booking.customer?.email?.trim() || "Walk-in Customer");
}

function bookingServiceLabel(booking: TodayBookingRow) {
  const serviceNames = [
    ...new Set(
      (booking.booking_lines ?? [])
        .map((line) => line.service_name_snapshot?.trim())
        .filter((value): value is string => Boolean(value)),
    ),
  ];

  return serviceNames.length > 0 ? serviceNames.join(", ") : null;
}

function bookingStaffReference(
  booking: TodayBookingRow,
): TodayStaffReference | null {
  if (booking.staff) {
    return {
      id: booking.staff.id,
      name: booking.staff.display_name,
    };
  }

  const assignedLine = (booking.booking_lines ?? []).find(
    (line) => line.assigned_staff_id,
  );

  if (!assignedLine?.assigned_staff_id) {
    return null;
  }

  return {
    id: assignedLine.assigned_staff_id,
    name: "Assigned staff",
  };
}

function bookingHref(bookingId: string, date: string) {
  return `/bookings?${new URLSearchParams({
    bookingId,
    date,
    range: "day",
  }).toString()}`;
}

function isActiveBookingStatus(status: Exclude<BookingStatus, "scheduled">) {
  return !INACTIVE_BOOKING_STATUSES.has(status);
}

function isActiveStaffStatus(status: StaffWorkdayStatus | "not_checked_in") {
  return status !== "not_checked_in" && ACTIVE_STAFF_STATUSES.has(status);
}

function mapWaitingVisits(
  visits: CustomerVisitQueueItem[],
  date: string,
): TodayClientPresence[] {
  return visits.map((visit) => ({
    appointmentAt: visit.appointmentStartAt ?? undefined,
    appointmentId: visit.appointmentId ?? undefined,
    assignedStaff: visit.assignedStaffId
      ? {
          id: visit.assignedStaffId,
          name: visit.assignedStaffName ?? "Assigned staff",
        }
      : null,
    checkedInAt: visit.checkedInAt,
    customerId: visit.customerId,
    displayName: visit.customerName,
    href: visit.appointmentId ? bookingHref(visit.appointmentId, date) : null,
    id: `visit:${visit.id}`,
    serviceLabel: visit.serviceLabel,
    source: visit.source,
    status: "waiting" as const,
  }));
}

function mapUpcomingBookings(input: {
  bookings: TodayBookingRow[];
  date: string;
  isCurrentDate: boolean;
  nowIso: string;
}) {
  return input.bookings
    .filter((booking) => {
      const status = normalizeBookingStatus(booking.status);

      if (!input.isCurrentDate) {
        return status !== "cancelled" && status !== "no_show";
      }

      return (
        isActiveBookingStatus(status) &&
        status !== "checked_in" &&
        status !== "in_service" &&
        booking.start_at >= input.nowIso
      );
    })
    .sort((left, right) => left.start_at.localeCompare(right.start_at))
    .slice(0, 5)
    .map<TodayUpcomingBooking>((booking) => ({
      assignedStaff: bookingStaffReference(booking),
      customerName: customerDisplayName(booking),
      href: bookingHref(booking.id, input.date),
      id: booking.id,
      serviceLabel: bookingServiceLabel(booking),
      startAt: booking.start_at,
      status: normalizeBookingStatus(booking.status),
    }));
}

function normalizeTeamMember(input: {
  activity: StaffDailyActivitySummary | undefined;
  attribution: TodayStaffFinancialAttribution | undefined;
  canViewFinancials: boolean;
  financialRow: DailyPosTodayFinancialData["staffRows"][number] | undefined;
  member: StaffWithTodayWorkday;
}): TodayTeamMember {
  const workday = input.member.today_workday;
  const largeTurns =
    typeof workday?.queue_turn_count === "number"
      ? Math.max(0, workday.queue_turn_count)
      : (input.activity?.bigTurns ?? 0);
  const smallTurns = input.activity?.smallTurns ?? 0;
  const serviceSales =
    input.financialRow?.totalEarned ??
    (input.attribution?.services && input.attribution.services !== "unavailable"
      ? 0
      : (input.activity?.assignedServiceAmount ?? 0));
  const tips =
    input.attribution?.tips === "unallocated"
      ? undefined
      : (input.financialRow?.tipAmount ??
        (input.attribution?.tips && input.attribution.tips !== "unavailable"
          ? 0
          : (input.activity?.tipAmount ?? 0)));
  const financials = input.canViewFinancials
    ? {
        earnings: serviceSales + (tips ?? 0),
        financialAttribution: input.attribution ?? {
          services: "unavailable" as const,
          tips: "unavailable" as const,
        },
        serviceSales,
        tips,
      }
    : {};

  return {
    ...financials,
    checkInAt: workday?.check_in_at ?? null,
    checkOutAt: workday?.check_out_at ?? null,
    displayName: input.member.display_name,
    id: input.member.id,
    jobTitle: input.member.job_title,
    status: input.member.today_status,
    statusLabel: STAFF_WORKDAY_STATUS_LABELS[input.member.today_status],
    turns: {
      large: largeTurns,
      small: smallTurns,
      total: largeTurns + smallTurns,
    },
  };
}

function buildTeam(input: {
  activityByStaffId: Map<string, StaffDailyActivitySummary>;
  canViewFinancials: boolean;
  financialData: DailyPosTodayFinancialData | null;
  staff: StaffWithTodayWorkday[];
}) {
  const financialRowsByStaffId = new Map(
    (input.financialData?.staffRows ?? []).map((row) => [row.staffId, row]),
  );
  const attribution = input.financialData
    ? {
        services: input.financialData.staffAttributionSource,
        tips: input.financialData.tipAttributionSource,
      }
    : undefined;

  return input.staff.map((member) =>
    normalizeTeamMember({
      activity: input.activityByStaffId.get(member.id),
      attribution,
      canViewFinancials: input.canViewFinancials,
      financialRow: financialRowsByStaffId.get(member.id),
      member,
    }),
  );
}

function summarizeBookings(
  bookings: TodayBookingRow[],
  nowIso: string,
  _isCurrentDate: boolean,
) {
  void _isCurrentDate;
  const states = appointmentSummary(bookings, Date.parse(nowIso));
  const active = bookings.filter((booking) =>
    isActiveBookingStatus(normalizeBookingStatus(booking.status)),
  ).length;
  const pending = bookings.filter(
    (booking) =>
      normalizeBookingStatus(booking.status) === "pending" ||
      booking.confirmation_status === "requested",
  ).length;
  return {
    active,
    pending,
    ...states,
    statisticsUpcoming: states.upcoming,
    other: 0,
    total: bookings.length,
  };
}

function buildHourlyMetricPoints(input: {
  buckets: Map<number, number>;
  businessHours: SalonBusinessHoursWindow;
  cumulative?: boolean;
  date: string;
  timeZone: string;
}) {
  const orderedBuckets = buildSalonActivityBuckets({
    activeHours: input.buckets.keys(),
    businessHours: input.businessHours,
    date: input.date,
    timeZone: input.timeZone,
  });

  const points: TodayMetricChartPoint[] = [];
  let runningValue = 0;

  for (const bucket of orderedBuckets) {
    const value = bucket.hours.reduce(
      (total, hour) => total + (input.buckets.get(hour) ?? 0),
      0,
    );
    runningValue += value;
    points.push({
      afterHours: bucket.exceptional,
      highlight: false,
      label: bucket.label,
      value: input.cumulative ? runningValue : value,
    });
  }

  if (points.length > 0) {
    points[points.length - 1] = {
      ...points[points.length - 1],
      highlight: true,
    };
  }

  return points;
}

function buildBookingMetricChart(input: {
  businessHours: SalonBusinessHoursWindow;
  bookings: TodayBookingRow[];
  date: string;
  timeZone: string;
}): TodayMetricChart | null {
  const buckets = new Map<number, number>();

  for (const booking of input.bookings) {
    const status = normalizeBookingStatus(booking.status);

    if (status === "cancelled" || status === "no_show") {
      continue;
    }

    const local = getLocalDateHour(booking.start_at, input.timeZone);

    if (!local || local.date !== input.date) {
      continue;
    }

    buckets.set(local.hour, (buckets.get(local.hour) ?? 0) + 1);
  }

  const points = buildHourlyMetricPoints({
    buckets,
    businessHours: input.businessHours,
    date: input.date,
    timeZone: input.timeZone,
  });

  return points.length > 0
    ? {
        ariaLabel: "Appointments by scheduled hour for the selected day",
        kind: "sparkline",
        points,
      }
    : null;
}

function buildStaffMetricChart(input: {
  businessHours: SalonBusinessHoursWindow;
  date: string;
  team: TodayTeamMember[];
  timeZone: string;
}): TodayMetricChart | null {
  const buckets = new Map<number, number>();

  for (const member of input.team) {
    if (!member.checkInAt) {
      continue;
    }

    const local = getLocalDateHour(member.checkInAt, input.timeZone);

    if (!local || local.date !== input.date) {
      continue;
    }

    buckets.set(local.hour, (buckets.get(local.hour) ?? 0) + 1);
  }

  const points = buildHourlyMetricPoints({
    buckets,
    businessHours: input.businessHours,
    cumulative: true,
    date: input.date,
    timeZone: input.timeZone,
  });

  return points.length > 0
    ? {
        ariaLabel: "Staff check-ins by hour for the selected day",
        kind: "bars",
        points,
      }
    : null;
}

function buildSalesMetric(input: {
  financialData: DailyPosTodayFinancialData | null;
  isCurrentDate: boolean;
  report: DailyPosReport | null;
}): TodayMetric {
  let runningTotal = 0;
  const chartPoints =
    input.financialData?.activityPoints.map((point) => {
      runningTotal += point.total;

      return {
        afterHours: point.isExceptional,
        highlight: point.isLatest,
        label: point.label,
        value: runningTotal,
      };
    }) ?? [];

  if (!input.report) {
    return {
      chart: null,
      detail: "Financial totals require Reports permission.",
      href: "/reports",
      label: input.isCurrentDate ? "Sales Today" : "Sales",
      restricted: true,
      value: "--",
    };
  }

  return {
    detail:
      input.report.metadata.finalizedTicketCount > 0
        ? `${input.report.metadata.finalizedTicketCount} closed ticket${
            input.report.metadata.finalizedTicketCount === 1 ? "" : "s"
          }`
        : input.isCurrentDate
          ? "No sales yet today"
          : "No sales on this day",
    chart:
      chartPoints.length > 0
        ? {
            ariaLabel:
              "Hourly sales from finalized tickets for the selected day",
            kind: "sparkline",
            points: chartPoints,
          }
        : null,
    href: `/reports?${new URLSearchParams({
      date: input.report.reportDate,
    }).toString()}`,
    label: input.isCurrentDate ? "Sales Today" : "Sales",
    tone:
      input.financialData?.salesComparison?.direction === "up"
        ? "good"
        : input.financialData?.salesComparison?.direction === "down"
          ? "warning"
          : "default",
    trend: visibleSalesTrend(input.financialData?.salesComparison ?? null),
    value: formatCompactMoney(input.report.totals.expectedTotal),
  };
}

function visibleSalesTrend(
  comparison: DailyPosSalesComparison | null,
): TodayMetricTrend | null {
  if (!comparison)
    return { direction: "flat", label: "Comparison unavailable" };

  return {
    direction: comparison.direction,
    label: comparison.label,
  };
}

function buildCustomerMetric(input: {
  bookingChart: TodayMetricChart | null;
  bookingSummary: ReturnType<typeof summarizeBookings> | null;
  canViewBookings: boolean;
  date: string;
  financialData: DailyPosTodayFinancialData | null;
  isCurrentDate: boolean;
  report: DailyPosReport | null;
}) {
  if (input.canViewBookings && input.bookingSummary) {
    const appointmentCount = input.bookingSummary.total;

    return {
      chart: input.bookingChart,
      detail:
        appointmentCount > 0
          ? input.isCurrentDate
            ? `${input.bookingSummary.completed} completed / ${input.bookingSummary.upcoming} upcoming / ${input.bookingSummary.overdue} needs action`
            : `${input.bookingSummary.completed} completed / ${input.bookingSummary.upcoming} scheduled`
          : "No appointments on this day",
      href: `/bookings?${new URLSearchParams({
        date: input.date,
        range: "day",
      }).toString()}`,
      label: "Appointments",
      tone:
        input.bookingSummary.pending > 0
          ? backlogTone(input.bookingSummary.pending)
          : appointmentCount > 0 &&
              input.bookingSummary.completed === appointmentCount
            ? "good"
            : "default",
      assessment:
        input.bookingSummary.pending > 0
          ? `${input.bookingSummary.pending} awaiting review`
          : appointmentCount > 0 &&
              input.bookingSummary.completed === appointmentCount
            ? "All appointments completed"
            : appointmentCount > 0
              ? "Appointments in progress or scheduled"
              : "No appointments to assess",
      value: `${appointmentCount}`,
    } satisfies TodayMetric;
  }

  if (input.report) {
    const chartPoints =
      input.financialData?.activityPoints.map((point) => ({
        afterHours: point.isExceptional,
        highlight: point.isLatest,
        label: point.label,
        value: point.ticketCount,
      })) ?? [];

    return {
      chart:
        chartPoints.length > 0
          ? {
              ariaLabel: "Hourly finalized tickets for the selected day",
              kind: "bars",
              points: chartPoints,
            }
          : null,
      detail:
        input.report.metadata.finalizedTicketCount > 0
          ? "Completed POS tickets"
          : input.isCurrentDate
            ? "No sales yet today"
            : "No sales on this day",
      href: `/reports?${new URLSearchParams({
        date: input.report.reportDate,
      }).toString()}`,
      label: "Tickets",
      value: `${input.report.metadata.finalizedTicketCount}`,
    } satisfies TodayMetric;
  }

  return {
    chart: null,
    detail: "Appointment counts require booking access.",
    href: null,
    label: "Appointments",
    restricted: true,
    value: "--",
  } satisfies TodayMetric;
}

function buildStaffMetric(input: {
  waitingCount: number;
  chart: TodayMetricChart | null;
  isCurrentDate: boolean;
  team: TodayTeamMember[];
}) {
  const count = input.isCurrentDate
    ? input.team.filter((member) => isActiveStaffStatus(member.status)).length
    : input.team.filter(
        (member) => member.checkInAt || member.status !== "not_checked_in",
      ).length;

  return {
    chart: input.chart,
    detail:
      count > 0
        ? input.isCurrentDate
          ? `${count} checked in now`
          : `${count} checked in on this day`
        : input.isCurrentDate
          ? "No staff checked in right now"
          : "No staff check-ins recorded",
    href: "/pos/check-in",
    label: input.isCurrentDate ? "Staff Working" : "Staff Worked",
    tone: !input.isCurrentDate
      ? "default"
      : input.waitingCount > 0 && count === 0
        ? "danger"
        : input.waitingCount > count
          ? "warning"
          : count > 0
            ? "good"
            : "default",
    assessment: !input.isCurrentDate
      ? "Recorded check-ins"
      : input.waitingCount > 0 && count === 0
        ? "Clients waiting, no staff checked in"
        : input.waitingCount > count
          ? "Queue exceeds checked-in staff"
          : count > 0
            ? "Staff checked in"
            : "No staffing activity",
    value: `${count}`,
  } satisfies TodayMetric;
}

function buildWaitingMetric(input: {
  nowIso: string;
  canViewBookings: boolean;
  isCurrentDate: boolean;
  waitingClients: TodayClientPresence[];
}) {
  if (!input.canViewBookings) {
    return {
      chart: null,
      detail: "Booking access is required to view waiting clients.",
      href: null,
      label: "Waiting",
      restricted: true,
      value: "--",
    } satisfies TodayMetric;
  }

  if (!input.isCurrentDate) {
    return {
      chart: null,
      detail: "Waiting state is only available for the current business date.",
      href: null,
      label: "Waiting",
      value: "Live only",
    } satisfies TodayMetric;
  }

  return {
    chart: null,
    detail:
      input.waitingClients.length > 0
        ? "Appointment arrivals waiting for service"
        : "No clients waiting right now",
    href: "/bookings",
    label: "Waiting",
    tone: waitingAssessment(
      input.waitingClients.map((client) => client.checkedInAt),
      input.nowIso,
    ).tone,
    assessment: waitingAssessment(
      input.waitingClients.map((client) => client.checkedInAt),
      input.nowIso,
    ).label,
    value: `${input.waitingClients.length}${input.waitingClients.length >= 25 ? "+" : ""}`,
  } satisfies TodayMetric;
}

function buildPerformance(input: {
  bookingSummary: ReturnType<typeof summarizeBookings> | null;
  businessHours: SalonBusinessHoursWindow;
  financialData: DailyPosTodayFinancialData | null;
  report: DailyPosReport | null;
  team: TodayTeamMember[];
}) {
  const staffBars = input.team
    .map((member) => ({
      label: member.displayName,
      staffId: member.id,
      value: member.serviceSales ?? 0,
    }))
    .filter((row) => row.value > 0)
    .sort((left, right) => right.value - left.value)
    .slice(0, MONEY_PERFORMANCE_LIMIT);
  const sales = input.report
    ? {
        comparison: visibleSalesTrend(
          input.financialData?.salesComparison ?? null,
        ),
        discount: input.report.totals.totalDiscount,
        service: input.report.totals.totalStaffEarned,
        ticketCount: input.report.metadata.finalizedTicketCount,
        tip: input.report.totals.totalTip,
        total: input.report.totals.expectedTotal,
      }
    : null;
  const bookingStatus = input.bookingSummary ?? {
    active: 0,
    completed: 0,
    upcoming: 0,
  };
  const salesTrend =
    input.financialData?.activityPoints.map((point) => ({
      afterHours: point.isExceptional,
      label: point.label,
      latest: point.isLatest,
      service: point.service,
      ticketCount: point.ticketCount,
      tip: point.tip,
      total: point.total,
    })) ?? [];
  const hasSalesActivity = Boolean(
    sales &&
    (sales.ticketCount > 0 ||
      sales.total > 0 ||
      sales.service > 0 ||
      sales.tip > 0),
  );
  const emptyLabel =
    !hasSalesActivity && staffBars.length === 0
      ? input.businessHours.isClosed
        ? "Closed day."
        : "No sales activity yet."
      : null;

  return {
    bookingStatus,
    emptyLabel,
    salesTrend,
    sales,
    staffBars,
  } satisfies TodayPerformance;
}

function formatCompactMoney(value: number) {
  return new Intl.NumberFormat("en-US", {
    currency: "USD",
    maximumFractionDigits: value >= 1000 ? 0 : 2,
    style: "currency",
  }).format(value);
}

function getGreetingName(context: CurrentBusinessContext) {
  return (
    context.user?.first_name?.trim() ||
    context.user?.display_name?.trim()?.split(/\s+/)[0] ||
    context.user?.email?.split("@")[0] ||
    "there"
  );
}

function emptyDashboard(input: {
  businessHours: SalonBusinessHoursWindow;
  clock: BusinessClock;
  context: CurrentBusinessContext;
  dayView: TodayDayView;
  permissions: TodayDashboardPermissions;
}): TodayDashboard {
  return {
    attention: [
      {
        detail:
          "Today requires staff view permission for this salon workspace.",
        href: null,
        id: "restricted",
        label: "Permission required",
        tone: "warning",
      },
    ],
    businessHours: input.businessHours,
    date: input.clock.date,
    dayView: input.dayView,
    generatedAt: new Date().toISOString(),
    greetingName: getGreetingName(input.context),
    loadErrors: [],
    noAccess: true,
    performance: {
      bookingStatus: {
        active: 0,
        completed: 0,
        upcoming: 0,
      },
      emptyLabel: "No dashboard data is available for this permission set.",
      salesTrend: [],
      sales: null,
      staffBars: [],
    },
    permissions: input.permissions,
    quickAccesses: emptyQuickAccessConfiguration(),
    rightNow: {
      scheduleHref: null,
      upcomingBookings: [],
      waitingClients: [],
    },
    salonName: input.context.currentSalon?.name ?? "Current salon",
    salonId: input.context.currentSalon?.id ?? "",
    summary: {
      customers: {
        chart: null,
        detail: null,
        href: null,
        label: "Appointments",
        restricted: true,
        value: "--",
      },
      sales: {
        chart: null,
        detail: null,
        href: null,
        label: "Sales Today",
        restricted: true,
        value: "--",
      },
      staff: {
        chart: null,
        detail: null,
        href: null,
        label: "Staff Working",
        restricted: true,
        value: "--",
      },
      waiting: {
        chart: null,
        detail: null,
        href: null,
        label: "Waiting",
        restricted: true,
        value: "--",
      },
    },
    team: [],
    timezone: input.clock.timezone,
  };
}

export async function getTodayDashboard(
  context: CurrentBusinessContext,
  options: TodayDashboardOptions = {},
): Promise<TodayDashboard> {
  const core = options.phase === "core";
  const section = isTodayDashboardSection(options.phase) ? options.phase : null;
  const progressive = options.phase === "shell" || section !== null;
  const readStaff =
    !progressive || section === "staff" || section === "financials";
  const readBookings = !progressive || section === "bookings";
  const readWaiting = !progressive || section === "waiting";
  const readFinancials = !core && (!progressive || section === "financials");
  const readExtras = !core && (!progressive || section === "extras");
  const readHours =
    !core &&
    (!progressive ||
      section === "staff" ||
      section === "bookings" ||
      section === "financials");
  const currentClock = await measureTodayRead("clock", () =>
    loadBusinessClock(context),
  );
  const dayView = buildDayView({
    currentDate: currentClock.date,
    selectedDateInput: undefined,
  });
  const clock: BusinessClock = {
    date: dayView.selectedDate,
    timezone: currentClock.timezone,
  };
  const permissions: TodayDashboardPermissions = {
    canViewBookings: canUsePermission(context, "booking.view"),
    canViewDashboard: canUsePermission(context, "staff.view"),
    canViewReports: canUsePermission(
      context,
      DAILY_POS_REPORT_PERMISSIONS.view,
    ),
    canViewStaffFinancials: canUseAnyPermission(context, [
      "payroll.view",
      "payroll.manage",
      "reports.view",
      "tickets.view",
      "tickets.manage",
    ]),
    canViewTickets: canUseAnyPermission(context, [
      "tickets.view",
      "tickets.manage",
    ]),
  };
  const unavailableBusinessHours = unavailableSalonBusinessHours({
    date: clock.date,
    fallbackReason: "Today dashboard access is unavailable.",
    timeZone: clock.timezone,
  });

  if (!permissions.canViewDashboard) {
    return emptyDashboard({
      businessHours: unavailableBusinessHours,
      clock,
      context,
      dayView,
      permissions,
    });
  }

  const businessHoursRead: Promise<DashboardData<SalonBusinessHoursWindow>> =
    !readHours
      ? Promise.resolve({ data: unavailableBusinessHours, error: null })
      : measureTodayRead("hours", () =>
          loadBusinessHoursDashboardData({
            context,
            date: clock.date,
            timezone: clock.timezone,
          }),
        );
  // Operations do not need business hours until their chart is assembled. Start
  // both reads together; the financial loader still receives resolved hours.
  let businessHoursResult: DashboardData<SalonBusinessHoursWindow> = {
    data: unavailableBusinessHours,
    error: null,
  };
  let businessHours =
    businessHoursResult.data ??
    unavailableSalonBusinessHours({
      date: clock.date,
      fallbackReason: "Salon business hours could not be resolved.",
      timeZone: clock.timezone,
    });
  const waitingSalonId = context.currentSalon?.id ?? null;
  const financialReads =
    readFinancials &&
    permissions.canViewReports &&
    permissions.canViewStaffFinancials
      ? createDailyPosReadContext(context)
      : undefined;
  const [
    staffResult,
    bookingsResult,
    waitingVisitsResult,
    reportResult,
    financialResult,
    notificationsResult,
    quickAccessResult,
    statisticsResult,
    operationsResult,
  ] = await Promise.all([
    readStaff &&
    (section !== "financials" || permissions.canViewStaffFinancials)
      ? loadStaffDashboardData({
          canViewFinancials:
            readFinancials && permissions.canViewStaffFinancials,
          context,
          date: clock.date,
        })
      : Promise.resolve({ data: null, error: null }),
    readBookings && permissions.canViewBookings
      ? loadBookingDashboardData({
          context,
          date: clock.date,
          timezone: clock.timezone,
        })
      : Promise.resolve({ data: [] as TodayBookingRow[], error: null }),
    readWaiting &&
    permissions.canViewBookings &&
    dayView.isCurrentDate &&
    waitingSalonId
      ? (async () => {
          const supabase = await createAuthenticatedSupabaseServerClient();

          if (!supabase) {
            return {
              data: [] as CustomerVisitQueueItem[],
              error: {
                area: "waiting" as const,
                message: "Waiting clients could not be loaded.",
              },
            };
          }

          try {
            return {
              data: await measureTodayRead("waiting", () =>
                getCustomerVisitQueueForSalon({
                  limit: 25,
                  salonId: waitingSalonId,
                  supabase,
                }),
              ),
              error: null,
            };
          } catch (error) {
            return {
              data: [] as CustomerVisitQueueItem[],
              error: {
                area: "waiting" as const,
                message:
                  error instanceof Error
                    ? error.message
                    : "Waiting clients could not be loaded.",
              },
            };
          }
        })()
      : Promise.resolve({
          data: [] as CustomerVisitQueueItem[],
          error: null,
        }),
    readFinancials && permissions.canViewReports
      ? loadReportDashboardData({
          context,
          date: clock.date,
          readContext: financialReads,
          timeZone: clock.timezone,
          businessHours: businessHoursRead.then((result) => result.data),
        })
      : Promise.resolve({ data: null, error: null }),
    readFinancials && permissions.canViewStaffFinancials
      ? loadFinancialDashboardData({
          businessHours: businessHoursRead.then(
            (result) => result.data ?? businessHours,
          ),
          context,
          date: clock.date,
          timezone: clock.timezone,
          readContext: financialReads,
        })
      : Promise.resolve({ data: null, error: null }),
    Promise.resolve({ data: [] as TodayAttentionItem[], error: null }),
    readExtras
      ? measureTodayRead("extras", () => loadQuickAccessDashboardData(context))
      : Promise.resolve({ data: emptyQuickAccessConfiguration(), error: null }),
    !core && (readBookings || readFinancials)
      ? loadTodayStatistics(context, clock.date, clock.timezone, {
          visits: readBookings,
          tickets: readFinancials,
        })
          .then((data) => ({ data }))
          .catch(() => ({
            data: buildDayStatistics({
              date: clock.date,
              timeZone: clock.timezone,
              now: new Date().toISOString(),
              visits: null,
              tickets: null,
              errors: [
                readFinancials
                  ? "Service statistics could not be loaded."
                  : "Check-ins could not be loaded.",
              ],
            }),
          }))
      : Promise.resolve({ data: null }),
    !progressive || section === "staff"
      ? loadCheckinOperations(context, clock.date)
      : Promise.resolve({ data: null, error: null }),
  ]);
  if (readHours) {
    businessHoursResult = await businessHoursRead;
    businessHours =
      businessHoursResult.data ??
      unavailableSalonBusinessHours({
        date: clock.date,
        fallbackReason: "Salon business hours could not be resolved.",
        timeZone: clock.timezone,
      });
  }
  const loadErrors = [
    businessHoursResult.error,
    staffResult.error,
    bookingsResult.error,
    waitingVisitsResult.error,
    reportResult.error,
    financialResult.error,
    notificationsResult.error,
    quickAccessResult.error,
    operationsResult.error,
  ]
    .filter((error): error is TodayLoadError => Boolean(error))
    .map((error) => (section ? { ...error, section } : error));
  const financialData = financialResult.data;
  const checkinOperations = operationsResult.data?.enabled
    ? operationsResult.data
    : null;
  const team: TodayTeamMember[] = staffResult.data
    ? buildTeam({
        activityByStaffId: staffResult.data.activityByStaffId,
        canViewFinancials: readFinancials && permissions.canViewStaffFinancials,
        financialData,
        staff: staffResult.data.staff,
      })
    : [];
  const bookings = bookingsResult.data ?? [];
  const nowIso = new Date().toISOString();
  const bookingSummary =
    readBookings && permissions.canViewBookings
      ? summarizeBookings(bookings, nowIso, dayView.isCurrentDate)
      : null;
  const bookingChart =
    !core && readBookings && permissions.canViewBookings
      ? buildBookingMetricChart({
          businessHours,
          bookings,
          date: clock.date,
          timeZone: clock.timezone,
        })
      : null;
  const staffChart =
    core || !readStaff
      ? null
      : buildStaffMetricChart({
          businessHours,
          date: clock.date,
          team,
          timeZone: clock.timezone,
        });
  const waitingClients =
    permissions.canViewBookings && dayView.isCurrentDate
      ? mapWaitingVisits(waitingVisitsResult.data ?? [], clock.date)
      : [];
  const upcomingBookings = permissions.canViewBookings
    ? mapUpcomingBookings({
        bookings,
        date: clock.date,
        isCurrentDate: dayView.isCurrentDate,
        nowIso,
      })
    : [];
  const report = reportResult.data;

  // Workday attendance and an active service are different facts. Keep both.
  if (checkinOperations?.currentDay) {
    const states = new Map(
      checkinOperations.staffStates.map((row) => [row.staffId, row.state]),
    );
    for (const member of team) member.operationalState = states.get(member.id);
  }

  const dashboard: TodayDashboard = {
    checkinOperations,
    pendingSections: {
      metrics: core
        ? [
            ...(permissions.canViewReports ? ["sales" as const] : []),
            ...(!permissions.canViewBookings && permissions.canViewReports
              ? ["customers" as const]
              : []),
          ]
        : [],
      details: core,
    },
    attention: [],
    businessHours,
    date: clock.date,
    dayView,
    generatedAt: nowIso,
    greetingName: getGreetingName(context),
    loadErrors,
    noAccess: false,
    performance: {
      ...buildPerformance({
        bookingSummary,
        businessHours,
        financialData,
        report,
        team,
      }),
      statistics: statisticsResult.data,
    },
    permissions,
    quickAccesses: quickAccessResult.data ?? emptyQuickAccessConfiguration(),
    rightNow: {
      scheduleHref: permissions.canViewBookings
        ? `/bookings?${new URLSearchParams({
            date: clock.date,
            range: "day",
          }).toString()}`
        : null,
      upcomingBookings,
      waitingClients: waitingClients.slice(0, 5),
    },
    salonName: context.currentSalon?.name ?? "Current salon",
    salonId: context.currentSalon?.id ?? "",
    summary: {
      customers: buildCustomerMetric({
        bookingChart,
        bookingSummary,
        canViewBookings: permissions.canViewBookings,
        date: clock.date,
        financialData,
        isCurrentDate: dayView.isCurrentDate,
        report,
      }),
      sales: buildSalesMetric({
        financialData,
        isCurrentDate: dayView.isCurrentDate,
        report,
      }),
      staff: buildStaffMetric({
        waitingCount: waitingClients.length,
        chart: staffChart,
        isCurrentDate: dayView.isCurrentDate,
        team,
      }),
      waiting: buildWaitingMetric({
        nowIso,
        canViewBookings: permissions.canViewBookings,
        isCurrentDate: dayView.isCurrentDate,
        waitingClients,
      }),
    },
    team,
    timezone: clock.timezone,
  };
  const unavailable = (metric: TodayMetric): TodayMetric => ({
    ...metric,
    value: "--",
    tone: "default",
    chart: null,
    trend: null,
    detail: "Data temporarily unavailable",
    assessment: undefined,
  });
  if (bookingsResult.error)
    dashboard.summary.customers = unavailable(dashboard.summary.customers);
  if (waitingVisitsResult.error)
    dashboard.summary.waiting = unavailable(dashboard.summary.waiting);
  if (staffResult.error)
    dashboard.summary.staff = unavailable(dashboard.summary.staff);
  if (checkinOperations) {
    dashboard.pendingSections!.metrics =
      dashboard.pendingSections!.metrics.filter((key) => key !== "customers");
    dashboard.summary.customers = {
      chart: null,
      detail:
        "Visits checked in on this business date; each visit counts once.",
      href: permissions.canViewTickets ? "/pos/check-in" : null,
      label: "Checked in",
      value: String(checkinOperations.counts.checkedIn),
    };
    dashboard.summary.waiting = {
      chart: null,
      detail: dayView.isCurrentDate
        ? "Checked-in clients waiting to start service"
        : "Current state of visits checked in on this date",
      href: permissions.canViewTickets ? "/pos" : null,
      label: "Waiting",
      value: String(checkinOperations.counts.waiting),
      tone:
        checkinOperations.counts.waiting > 0 &&
        checkinOperations.staff?.available === 0
          ? "warning"
          : "default",
    };
    if (
      checkinOperations.currentDay &&
      dayView.isCurrentDate &&
      checkinOperations.staff
    ) {
      dashboard.summary.staff = {
        chart: null,
        detail: `${checkinOperations.staff.busy} busy · ${checkinOperations.staff.offDuty} off duty`,
        href: "/staff",
        label: "Staff available",
        value: String(checkinOperations.staff.available),
        tone:
          checkinOperations.staff.available > 0
            ? "good"
            : checkinOperations.counts.waiting > 0
              ? "warning"
              : "default",
      };
    }
    dashboard.attention = dashboard.attention.filter(
      (item) => item.id !== "waiting-clients",
    );
    if (dayView.isCurrentDate && checkinOperations.counts.waiting > 0) {
      dashboard.attention = dashboard.attention.filter(
        (item) => item.id !== "all-good",
      );
      dashboard.attention.unshift({
        id: "waiting-clients",
        label: `${checkinOperations.counts.waiting} waiting clients`,
        detail:
          "Checked-in visits waiting for service. Staff Stand by remains in service.",
        count: checkinOperations.counts.waiting,
        tone: "warning",
        href: permissions.canViewTickets ? "/pos" : null,
      });
    }
  }
  if (operationsResult.error) {
    dashboard.summary.customers = unavailable({
      ...dashboard.summary.customers,
      label: "Checked in",
      restricted: false,
    });
    dashboard.summary.waiting = unavailable({
      ...dashboard.summary.waiting,
      restricted: false,
    });
    if (dayView.isCurrentDate)
      dashboard.summary.staff = unavailable({
        ...dashboard.summary.staff,
        label: "Staff available",
      });
    dashboard.pendingSections!.metrics =
      dashboard.pendingSections!.metrics.filter((key) => key !== "customers");
  }
  if (reportResult.error)
    dashboard.summary.sales = unavailable(dashboard.summary.sales);
  if (
    loadErrors.some((error) =>
      [
        "bookings",
        "waiting",
        "reports",
        "notifications",
        "checkin_operations",
      ].includes(error.area),
    )
  ) {
    dashboard.attention = dashboard.attention.filter(
      (item) => item.id !== "all-good",
    );
    dashboard.attention.push({
      id: "incomplete-attention",
      label: "Some checks unavailable",
      detail: "Refresh to check all items needing attention.",
      href: null,
      tone: "notice",
      count: 0,
    });
  }
  if (progressive) {
    const pending = TODAY_DASHBOARD_SECTIONS.filter((item) => {
      if (item === section) return false;
      if (item === "bookings") return permissions.canViewBookings;
      if (item === "waiting")
        return permissions.canViewBookings && dayView.isCurrentDate;
      if (item === "financials")
        return permissions.canViewReports || permissions.canViewStaffFinancials;
      return true;
    });
    const metrics: Array<keyof TodayDashboard["summary"]> = [];
    if (pending.includes("staff")) metrics.push("staff");
    if (pending.includes("waiting") && !checkinOperations?.enabled) metrics.push("waiting");
    if (
      !checkinOperations?.enabled && (pending.includes("bookings") ||
      (!permissions.canViewBookings &&
        permissions.canViewReports &&
        pending.includes("financials")))
    )
      metrics.push("customers");
    if (permissions.canViewReports && pending.includes("financials"))
      metrics.push("sales");
    dashboard.pendingSections = {
      sections: [...pending],
      metrics,
      details: pending.length > 0,
    };
    for (const metric of metrics) {
      dashboard.summary[metric] = {
        ...unavailable(dashboard.summary[metric]),
        detail: "Loading…",
        restricted: false,
      };
    }
    // An unread source is unknown, never an empty/zero or an "All good" result.
    dashboard.attention = dashboard.attention.filter(
      (item) => item.id !== "all-good",
    );
    if (!readFinancials) dashboard.performance.emptyLabel = null;
  }
  return dashboard;
}
