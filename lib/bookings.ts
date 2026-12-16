import "server-only";
import { isAnonymousWalkInCustomer } from "@/lib/customer-identity";
import { attachTicketFinancialSources } from "@/lib/pos-ticket-financial-sources";
import { ticketFinancialView } from "@/lib/pos-ticket-financial-view";

import {
  getCurrentBusinessContext,
  isSalonManageContext,
} from "@/lib/current-context";
import {
  BOOKING_INSPIRATION_SELECT,
  mapBookingInspirationsByBookingId,
} from "@/lib/booking-inspirations";
import {
  resolveBeautyProfilesForSalonCustomers,
  type ResolvedBeautyProfile,
} from "@/lib/beauty-relationship";
import { hasPermission, requirePermission } from "@/lib/permissions";
import { POS_TICKET_WITH_RELATIONS_SELECT } from "@/lib/pos-tickets";
import { calculateTicketTotals } from "@/lib/pos-ticket-calculations";
import { searchTextMatches } from "@/lib/search-normalization";
import { createAuthenticatedSupabaseServerClient } from "@/lib/supabase/server";
import type { CurrentBusinessContext } from "@/lib/current-context";
import type {
  Booking,
  BookingInspiration,
  BookingInspirationView,
  BookingLine,
  BookingSettings,
  BookingSource,
  BookingStatus,
  BookingStatusEvent,
  BookingWithRelations,
  StaffAvailabilityRule,
  StaffServiceAssignment,
  StaffTimeBlock,
} from "@/types/booking";
import { BOOKING_SOURCES, CANONICAL_BOOKING_STATUSES, normalizeBookingStatus } from "@/types/booking";
import type { Customer } from "@/types/customer";
import type { PosTicketStatus, PosTicketWithRelations } from "@/types/pos-ticket";
import type { Service, ServiceAddOnLink } from "@/types/service";
import type { Staff } from "@/types/staff";
import type { BookingGlanceData } from "@/lib/booking-glance";

export const BOOKING_SELECT =
  "id, salon_id, customer_id, customer_user_id, customer_account_linked_at, customer_account_linked_by_user_id, customer_account_link_method, customer_account_link_metadata, staff_id, start_at, end_at, notes, public_notes, internal_notes, status, source, confirmation_mode, confirmation_status, salon_timezone_snapshot, customer_cancellation_token_hash, pos_ticket_id, source_reference_type, source_reference_id, idempotency_key, cancellation_reason, cancelled_at, cancelled_by_user_id, no_show_at, no_show_by_user_id, no_show_reason, no_show_kind, created_by_user_id, updated_by_user_id, payment_status, deposit_paid_cents, deposit_refunded_cents, deposit_receipt_url, deposit_policy_snapshot, cancellation_policy_snapshot, created_at, updated_at";

export const BOOKING_WITH_RELATIONS_SELECT = `${BOOKING_SELECT}, customer:customers(id, customer_user_id, name, phone, email), staff:staff(id, display_name)`;

export const BOOKING_PERMISSIONS = {
  view: "booking.view",
  manage: "booking.manage",
} as const;

export const BOOKING_CUSTOMER_OPTION_SELECT =
  "id, location_id, customer_user_id, name, phone, email, notes, staff_notes, internal_notes, source, status, created_by_user_id, updated_by_user_id, created_at, updated_at";
export const BOOKING_STAFF_OPTION_SELECT =
  "id, salon_id, user_id, account_user_id, display_name, first_name, last_name, phone, email, address_line1, address_line2, city, state, postal_code, job_title, pos_enabled, public_profile_photo_path, public_bio, public_profile_visible, owner_public_enabled, staff_public_consent_status, online_booking_enabled, profile_display_order, salon_profile_content_posting_enabled, specialties, is_active, created_at, updated_at";
export const BOOKING_SERVICE_OPTION_SELECT =
  "id, salon_id, name, category, base_price, duration_minutes, description, is_active, online_booking_enabled, created_at, updated_at, booking_parent_service_id, booking_add_on_group";
export const BOOKING_SETTINGS_SELECT =
  "id, salon_id, booking_enabled, online_booking_visible, confirmation_mode, online_booking_window_enabled, minimum_lead_time_minutes, maximum_advance_window_days, slot_interval_minutes, default_cleanup_buffer_minutes, same_day_booking_enabled, cancellation_window_minutes, late_cancellation_policy, no_show_policy, auto_assign_enabled, reminder_enabled, confirmation_email_enabled, confirmation_sms_enabled, any_professional_enabled, split_staff_appointment_enabled, guest_booking_enabled, timezone_iana, ticket_creation_mode, payment_required_enabled, deposit_required_enabled, deposit_policy, created_at, updated_at";
export const BOOKING_LINE_SELECT =
  "id, salon_id, booking_id, parent_booking_line_id, line_type, service_id, service_name_snapshot, service_category_snapshot, service_description_snapshot, unit_price, quantity, line_total, duration_minutes, cleanup_buffer_minutes, display_order, assigned_staff_id, scheduled_start_at, scheduled_end_at, line_status, started_at, completed_at, performed_by_staff_id, service_note, internal_staff_note, line_status_updated_at, line_status_updated_by_user_id, overbooking_override_reason, overbooking_override_by_user_id, overbooking_override_at, created_at, updated_at";
export const BOOKING_STATUS_EVENT_SELECT =
  "id, salon_id, booking_id, event_type, old_status, new_status, actor_user_id, actor_staff_id, actor_source, metadata, created_at";

export type BookingWorkspaceView = "day" | "list" | "week";

export type BookingWorkspaceSearchParams = {
  bookingId?: string | string[];
  date?: string | string[];
  q?: string | string[];
  range?: string | string[];
  request?: string | string[];
  section?: string | string[];
  service?: string | string[];
  source?: string | string[];
  staff?: string | string[];
  staffId?: string | string[];
  status?: string | string[];
  tab?: string | string[];
  view?: string | string[];
};

export type BookingWorkspaceDateRange = "all" | "day" | "next7";

export type BookingWorkspaceFilters = {
  date: string;
  dateRange: BookingWorkspaceDateRange;
  query: string;
  selectedBookingId: string | null;
  selectedRequestId: string | null;
  serviceId: string | null;
  source: BookingSource | null;
  staffId: string | null;
  status: BookingStatus | "no_show_unexcused" | "no_show_excused" | null;
  tab: "availability" | "booking-page" | "calendar" | "settings";
  view: BookingWorkspaceView;
};

export type BookingWorkspaceRange = {
  days: {
    date: string;
    label: string;
  }[];
  endIso: string;
  label: string;
  startIso: string;
};

export type BookingWorkspaceLine = BookingLine & {
  assignedStaffName: string | null;
  performedByStaffName: string | null;
};

export type BookingWorkspaceTicketSummary = {
  closedAt: string | null;
  id: string;
  openedAt: string;
  paymentStatus: "paid" | "partial" | "unpaid";
  sourceBookingId: string | null;
  status: PosTicketStatus;
  ticketNumber: string;
  totals: ReturnType<typeof calculateTicketTotals>;
};

export type BookingWorkspaceItem = Booking & {
  noShowCount?: number;
  assignedStaffNames: string[];
  beautyProfile: ResolvedBeautyProfile | null;
  customer: (Pick<Customer, "email" | "id" | "name" | "phone"> & Partial<Pick<Customer, "customer_user_id">>) | null;
  durationMinutes: number;
  events: BookingStatusEvent[];
  hasOverbookingOverride: boolean;
  inspiration: BookingInspirationView | null;
  lines: BookingWorkspaceLine[];
  normalizedStatus: Exclude<BookingStatus, "scheduled">;
  posTicket: BookingWorkspaceTicketSummary | null;
  serviceNames: string[];
  staff: Pick<Staff, "display_name" | "id"> | null;
  subtotal: number;
};

export type BookingWorkspaceRequest = {
  customerEmail: string | null;
  customerName: string;
  customerPhone: string | null;
  customerUserId: string;
  createdAt: string;
  id: string;
  lookId: string | null;
  privateNote: string | null;
  requestedStartAt: string | null;
  serviceId: string | null;
  serviceName: string | null;
  staffId: string | null;
  staffName: string | null;
  status: "approved" | "cancelled" | "declined" | "requested";
};

export type BookingWorkspaceOptions = {
  addOnLinks?: ServiceAddOnLink[];
  assignments: StaffServiceAssignment[];
  availabilityRules: StaffAvailabilityRule[];
  customers: (Pick<Customer, "email" | "id" | "name" | "phone"> & Partial<Pick<Customer, "customer_user_id">>)[];
  services: Service[];
  staff: Staff[];
  timeBlocks: StaffTimeBlock[];
};

export type BookingWorkspaceSetupPermissions = {
  canManageAvailability: boolean;
  canManageBooking: boolean;
  canManageServices: boolean;
  canManageStaff: boolean;
};

export type BookingWorkspaceConfigWarning = {
  code:
    | "missing_active_services"
    | "missing_availability"
    | "missing_online_services"
    | "missing_staff_assignments";
  message: string;
};

export type BookingWorkspaceData = {
  bookings: BookingWorkspaceItem[];
  canManageBookings: boolean;
  canViewBookings: boolean;
  context: CurrentBusinessContext;
  filters: BookingWorkspaceFilters;
  options: BookingWorkspaceOptions;
  range: BookingWorkspaceRange;
  requests: BookingWorkspaceRequest[];
  setupPermissions: BookingWorkspaceSetupPermissions;
  settings: BookingSettings;
  timezone: string;
  warnings: BookingWorkspaceConfigWarning[];
};

type BookingWithCustomerStaffRow = Booking & {
  customer: (Pick<Customer, "email" | "id" | "name" | "phone"> & Partial<Pick<Customer, "customer_user_id">>) | null;
  staff: Pick<Staff, "display_name" | "id"> | null;
};

type BookingRequestRow = {
  created_at: string;
  customer_user_id: string;
  id: string;
  look_id: string | null;
  private_note: string | null;
  requested_start_at: string | null;
  service_id: string | null;
  staff_id: string | null;
  status: "approved" | "cancelled" | "declined" | "requested";
};

type RequestUserRow = {
  display_name: string | null;
  email: string | null;
  first_name: string | null;
  id: string;
  last_name: string | null;
  phone: string | null;
};

function requireCurrentAccountAndSalon(context: CurrentBusinessContext) {
  if (!isSalonManageContext(context)) {
    throw new Error("Open bookings from a Business workspace.");
  }

  if (!context.currentAccount) {
    throw new Error("Choose a salon workspace before managing bookings.");
  }

  if (!context.currentSalon) {
    throw new Error("Please select a salon first.");
  }

  return {
    Account: context.currentAccount,
    salon: context.currentSalon,
  };
}

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function cleanParam(value: string | string[] | undefined) {
  return firstParam(value)?.trim() ?? "";
}

function isIsoDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function pad(value: number) {
  return value.toString().padStart(2, "0");
}

function addDays(date: string, days: number) {
  const [year, month, day] = date.split("-").map(Number);
  const utcDate = new Date(Date.UTC(year, month - 1, day + days));
  return `${utcDate.getUTCFullYear()}-${pad(utcDate.getUTCMonth() + 1)}-${pad(
    utcDate.getUTCDate(),
  )}`;
}

function addMonths(date: string, months: number) {
  const [year, month] = date.split("-").map(Number);
  const utcDate = new Date(Date.UTC(year, month - 1 + months, 1));
  return `${utcDate.getUTCFullYear()}-${pad(utcDate.getUTCMonth() + 1)}-01`;
}

function monthStart(date: string) {
  const [year, month] = date.split("-").map(Number);
  return `${year}-${pad(month)}-01`;
}

function dayOfWeek(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

function timeZoneParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
    minute: "2-digit",
    month: "2-digit",
    second: "2-digit",
    timeZone,
    year: "numeric",
  }).formatToParts(date);
  const getPart = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);

  return {
    day: getPart("day"),
    hour: getPart("hour"),
    minute: getPart("minute"),
    month: getPart("month"),
    second: getPart("second"),
    year: getPart("year"),
  };
}

function timeZoneOffsetMs(date: Date, timeZone: string) {
  const parts = timeZoneParts(date, timeZone);
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );

  return asUtc - date.getTime();
}

export function zonedDateTimeToUtcIso(input: {
  date: string;
  time: string;
  timeZone: string;
}) {
  if (!isIsoDate(input.date) || !/^\d{2}:\d{2}$/.test(input.time)) {
    return null;
  }

  const [year, month, day] = input.date.split("-").map(Number);
  const [hour, minute] = input.time.split(":").map(Number);

  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    !Number.isInteger(hour) ||
    !Number.isInteger(minute) ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59
  ) {
    return null;
  }

  const utcGuess = new Date(Date.UTC(year, month - 1, day, hour, minute));
  const firstOffset = timeZoneOffsetMs(utcGuess, input.timeZone);
  const firstResult = new Date(utcGuess.getTime() - firstOffset);
  const secondOffset = timeZoneOffsetMs(firstResult, input.timeZone);

  return new Date(utcGuess.getTime() - secondOffset).toISOString();
}

export function localDateTimeToUtcIso(value: string, timeZone: string) {
  const match = value.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/);

  if (!match) {
    return null;
  }

  return zonedDateTimeToUtcIso({
    date: match[1],
    time: match[2],
    timeZone,
  });
}

export function formatDateInTimeZone(date: Date, timeZone: string) {
  const parts = timeZoneParts(date, timeZone);
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
}

function labelForDate(date: string, timeZone: string) {
  const startIso = zonedDateTimeToUtcIso({
    date,
    time: "12:00",
    timeZone,
  });

  return new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "short",
    timeZone,
    weekday: "short",
  }).format(startIso ? new Date(startIso) : new Date(`${date}T12:00:00Z`));
}

function normalizeView(value: string): BookingWorkspaceView {
  return value === "day" || value === "week" ? value : "list";
}

function normalizeDateRange(value: string): BookingWorkspaceDateRange {
  if (value === "next7") {
    return "next7";
  }

  if (value === "all" || value === "month") {
    return "all";
  }

  return "day";
}

function normalizeTab(
  value: string,
  section: string,
): BookingWorkspaceFilters["tab"] {
  if (value === "availability" || section === "availability") {
    return "availability";
  }

  if (value === "booking-page" || value === "booking_page") {
    return "booking-page";
  }

  if (value === "settings") {
    return "settings";
  }

  return "calendar";
}

function normalizeStatusFilter(value: string) {
  if (value === "no_show_unexcused" || value === "no_show_excused") return value;
  if (!value) {
    return null;
  }

  if (value === "scheduled") {
    return "scheduled" as const;
  }

  if (CANONICAL_BOOKING_STATUSES.includes(value as Exclude<BookingStatus, "scheduled">)) {
    return value as BookingStatus;
  }

  return null;
}

function normalizeSourceFilter(value: string) {
  if (BOOKING_SOURCES.includes(value as BookingSource)) {
    return value as BookingSource;
  }

  return null;
}

export function defaultBookingSettings(input: {
  accountId: string;
  salonId: string;
  timezone: string;
}): BookingSettings {
  const now = new Date(0).toISOString();

  return {
    any_professional_enabled: false,
    booking_enabled: false,
    cancellation_window_minutes: 1440,
    confirmation_mode: "request_confirmation",
    created_at: now,
    default_cleanup_buffer_minutes: 0,
    deposit_policy: {},
    deposit_required_enabled: false,
    guest_booking_enabled: false,
    id: "",
    late_cancellation_policy: {},
    online_booking_window_enabled: false,
    maximum_advance_window_days: 60,
    minimum_lead_time_minutes: 120,
    no_show_policy: {},
    online_booking_visible: false,
    payment_required_enabled: false,
    same_day_booking_enabled: false,
    salon_id: input.salonId,
    slot_interval_minutes: 15,
    split_staff_appointment_enabled: true,
    ticket_creation_mode: "manual",
    timezone_iana: input.timezone,
    updated_at: now,
  };
}

function buildFilters(
  rawSearchParams: BookingWorkspaceSearchParams,
  timeZone: string,
): BookingWorkspaceFilters {
  const requestedDate = cleanParam(rawSearchParams.date);
  const today = formatDateInTimeZone(new Date(), timeZone);
  const dateRange = normalizeDateRange(cleanParam(rawSearchParams.range));
  const view = normalizeView(cleanParam(rawSearchParams.view));

  return {
    date: isIsoDate(requestedDate) ? requestedDate : today,
    dateRange,
    query: cleanParam(rawSearchParams.q),
    selectedBookingId: cleanParam(rawSearchParams.bookingId) || null,
    selectedRequestId: cleanParam(rawSearchParams.request) || null,
    serviceId: cleanParam(rawSearchParams.service) || null,
    source: normalizeSourceFilter(cleanParam(rawSearchParams.source)),
    staffId: cleanParam(rawSearchParams.staff) || null,
    status: normalizeStatusFilter(cleanParam(rawSearchParams.status)),
    tab: normalizeTab(
      cleanParam(rawSearchParams.tab),
      cleanParam(rawSearchParams.section),
    ),
    view: dateRange === "day" ? view : "list",
  };
}

function buildRange(filters: BookingWorkspaceFilters, timeZone: string) {
  const rangeKind = filters.dateRange;
  const startDate =
    rangeKind === "all"
      ? monthStart(filters.date)
      : rangeKind === "next7"
        ? filters.date
        : filters.view === "week"
          ? addDays(filters.date, -dayOfWeek(filters.date))
          : filters.date;
  const endDate =
    rangeKind === "all"
      ? addMonths(startDate, 1)
      : addDays(startDate, rangeKind === "next7" || filters.view === "week" ? 7 : 1);
  const startIso =
    zonedDateTimeToUtcIso({ date: startDate, time: "00:00", timeZone }) ??
    `${startDate}T00:00:00.000Z`;
  const endIso =
    zonedDateTimeToUtcIso({ date: endDate, time: "00:00", timeZone }) ??
    `${endDate}T00:00:00.000Z`;
  const days: BookingWorkspaceRange["days"] = [];
  let cursorDate = startDate;

  while (cursorDate < endDate && days.length < 31) {
    days.push({
      date: cursorDate,
      label: labelForDate(cursorDate, timeZone),
    });
    cursorDate = addDays(cursorDate, 1);
  }

  return {
    days,
    endIso,
    label: rangeLabel({
      dateRange: rangeKind,
      endDate,
      startDate,
      timeZone,
      view: filters.view,
    }),
    startIso,
  };
}

function rangeLabel(input: {
  dateRange: BookingWorkspaceDateRange;
  endDate: string;
  startDate: string;
  timeZone: string;
  view: BookingWorkspaceView;
}) {
  if (input.dateRange === "all") {
    const startIso = zonedDateTimeToUtcIso({
      date: input.startDate,
      time: "12:00",
      timeZone: input.timeZone,
    });

    return new Intl.DateTimeFormat("en-US", {
      month: "long",
      timeZone: input.timeZone,
      year: "numeric",
    }).format(startIso ? new Date(startIso) : new Date(`${input.startDate}T12:00:00Z`));
  }

  if (input.dateRange === "next7" || input.view === "week") {
    return `${labelForDate(input.startDate, input.timeZone)} - ${labelForDate(
      addDays(input.endDate, -1),
      input.timeZone,
    )}`;
  }

  return labelForDate(input.startDate, input.timeZone);
}

function numberValue(value: string | number | null | undefined) {
  const numeric = Number(value ?? 0);
  return Number.isFinite(numeric) ? numeric : 0;
}

function groupByBookingId<T extends { booking_id: string }>(rows: T[]) {
  const grouped = new Map<string, T[]>();

  for (const row of rows) {
    const currentRows = grouped.get(row.booking_id) ?? [];
    currentRows.push(row);
    grouped.set(row.booking_id, currentRows);
  }

  return grouped;
}

function paymentStatusFromTotals(
  totals: ReturnType<typeof calculateTicketTotals>,
): BookingWorkspaceTicketSummary["paymentStatus"] {
  const totalCents = Math.round(totals.total * 100);
  const paidCents = Math.round(totals.paid * 100);

  if (totalCents > 0 && paidCents >= totalCents) {
    return "paid";
  }

  return paidCents > 0 ? "partial" : "unpaid";
}

function buildTicketSummary(
  ticket: PosTicketWithRelations,
): BookingWorkspaceTicketSummary {
  const totals = ticketFinancialView(ticket,calculateTicketTotals({
    discountType: ticket.discount_type,
    discountValue: ticket.discount_value,
    items: ticket.ticket_items ?? [],
    payments: ticket.payments ?? [],
    taxRate: ticket.tax_rate,
    tipType: ticket.tip_type,
    tipValue: ticket.tip_value,
  })).totals;

  return {
    closedAt: ticket.closed_at,
    id: ticket.id,
    openedAt: ticket.opened_at,
    paymentStatus: paymentStatusFromTotals(totals),
    sourceBookingId: ticket.source_booking_id,
    status: ticket.status,
    ticketNumber: ticket.ticket_number,
    totals,
  };
}

function mapTicketsToBookings(
  tickets: PosTicketWithRelations[],
  bookings: BookingWithCustomerStaffRow[],
) {
  const bookingIdByTicketId = new Map(
    bookings
      .filter((booking) => booking.pos_ticket_id)
      .map((booking) => [booking.pos_ticket_id as string, booking.id]),
  );
  const byBookingId = new Map<string, BookingWorkspaceTicketSummary>();

  for (const ticket of tickets) {
    const bookingId =
      ticket.source_booking_id ?? bookingIdByTicketId.get(ticket.id) ?? null;

    if (bookingId && !byBookingId.has(bookingId)) {
      byBookingId.set(bookingId, buildTicketSummary(ticket));
    }
  }

  return byBookingId;
}

function customerName(user: RequestUserRow | null) {
  if (!user) {
    return "Customer";
  }

  return (
    user.display_name?.trim() ||
    [user.first_name, user.last_name]
      .map((part) => part?.trim())
      .filter(Boolean)
      .join(" ") ||
    user.email ||
    user.phone ||
    "Customer"
  );
}

type BookingFilterInput = Pick<BookingWorkspaceItem,
  "id" | "idempotency_key" | "source_reference_id" | "normalizedStatus" | "no_show_kind" |
  "source" | "staff_id" | "customer" | "serviceNames" | "assignedStaffNames"
> & { lines: Pick<BookingLine, "assigned_staff_id" | "service_id">[] };

function matchesBookingFilters(input: {
  booking: BookingFilterInput;
  filters: BookingWorkspaceFilters;
}) {
  const { booking, filters } = input;

  if (filters.status) {
    if (filters.status === "no_show_unexcused" || filters.status === "no_show_excused") {
      if (booking.normalizedStatus !== "no_show" || booking.no_show_kind !== (filters.status === "no_show_excused" ? "excused" : "unexcused")) return false;
    } else if (booking.normalizedStatus !== normalizeBookingStatus(filters.status)) {
      return false;
    }
  }

  if (filters.source && booking.source !== filters.source) {
    return false;
  }

  if (filters.staffId) {
    const lineStaffMatch = booking.lines.some(
      (line) => line.assigned_staff_id === filters.staffId,
    );

    if (booking.staff_id !== filters.staffId && !lineStaffMatch) {
      return false;
    }
  }

  if (
    filters.serviceId &&
    !booking.lines.some((line) => line.service_id === filters.serviceId)
  ) {
    return false;
  }

  if (filters.query) {
    const matchesQuery = searchTextMatches([
      booking.id,
      booking.idempotency_key,
      booking.source_reference_id,
      booking.customer?.name,
      booking.customer?.phone,
      booking.customer?.email,
      ...booking.serviceNames,
      ...booking.assignedStaffNames,
    ], filters.query);

    if (!matchesQuery) {
      return false;
    }
  }

  return true;
}

function mapBookings(input: {
  bookings: BookingWithCustomerStaffRow[];
  events: BookingStatusEvent[];
  inspirationsByBookingId?: Map<string, BookingInspirationView>;
  lines: BookingLine[];
  staff: Staff[];
  ticketsByBookingId?: Map<string, BookingWorkspaceTicketSummary>;
}) {
  const linesByBookingId = groupByBookingId(input.lines);
  const eventsByBookingId = groupByBookingId(input.events);
  const staffById = new Map(input.staff.map((staff) => [staff.id, staff]));

  return input.bookings.map((booking) => {
    const lines = (linesByBookingId.get(booking.id) ?? [])
      .slice()
      .sort((left, right) => left.display_order - right.display_order)
      .map((line) => ({
        ...line,
        assignedStaffName: line.assigned_staff_id
          ? (staffById.get(line.assigned_staff_id)?.display_name ?? null)
          : null,
        performedByStaffName: line.performed_by_staff_id
          ? (staffById.get(line.performed_by_staff_id)?.display_name ?? null)
          : null,
      }));
    const events = (eventsByBookingId.get(booking.id) ?? [])
      .slice()
      .sort(
        (left, right) =>
          new Date(right.created_at).getTime() - new Date(left.created_at).getTime(),
      );
    const assignedStaffNames = [
      ...new Set(
        [
          booking.staff?.display_name,
          ...lines.map((line) => line.assignedStaffName),
        ].filter((value): value is string => Boolean(value)),
      ),
    ];
    const serviceNames = [
      ...new Set(lines.map((line) => line.service_name_snapshot).filter(Boolean)),
    ];

    return {
      ...booking,
      assignedStaffNames,
      beautyProfile: null,
      durationMinutes: Math.max(
        0,
        Math.round(
          (new Date(booking.end_at).getTime() -
            new Date(booking.start_at).getTime()) /
            60000,
        ),
      ),
      events,
      hasOverbookingOverride: lines.some((line) =>
        Boolean(line.overbooking_override_reason),
      ),
      inspiration: input.inspirationsByBookingId?.get(booking.id) ?? null,
      lines,
      normalizedStatus: normalizeBookingStatus(booking.status),
      posTicket: input.ticketsByBookingId?.get(booking.id) ?? null,
      serviceNames,
      subtotal: lines.reduce((sum, line) => sum + numberValue(line.line_total), 0),
    } satisfies BookingWorkspaceItem;
  });
}

function buildWarnings(input: {
  assignments: StaffServiceAssignment[];
  availabilityRules: StaffAvailabilityRule[];
  services: Service[];
  staff: Staff[];
}) {
  const warnings: BookingWorkspaceConfigWarning[] = [];

  if (input.services.filter((service) => service.is_active).length === 0) {
    warnings.push({
      code: "missing_active_services",
      message: "No active services are available for appointment creation.",
    });
  }

  const onlineServiceIds = new Set(
    input.services
      .filter(
        (service) =>
          service.is_active && service.online_booking_enabled,
      )
      .map((service) => service.id),
  );

  if (onlineServiceIds.size === 0) {
    warnings.push({
      code: "missing_online_services",
      message: "No active services are enabled for online booking.",
    });
  }

  if (
    input.assignments.filter(
      (assignment) => {
        const member = input.staff.find(
          (candidate) => candidate.id === assignment.staff_id,
        );

        return (
          assignment.is_active &&
          assignment.online_bookable &&
          onlineServiceIds.has(assignment.service_id) &&
          member?.is_active === true &&
          member.online_booking_enabled === true
        );
      },
    ).length === 0
  ) {
    warnings.push({
      code: "missing_staff_assignments",
      message: "No booking staff are selected for an online service.",
    });
  }

  if (input.availabilityRules.filter((rule) => rule.is_active).length === 0) {
    warnings.push({
      code: "missing_availability",
      message: "No active staff availability rules are configured.",
    });
  }

  return warnings;
}

async function loadRequestUsers(
  supabase: NonNullable<Awaited<ReturnType<typeof createAuthenticatedSupabaseServerClient>>>,
  userIds: string[],
) {
  if (userIds.length === 0) {
    return new Map<string, RequestUserRow>();
  }

  const { data, error } = await supabase
    .from("users")
    .select("id, email, phone, first_name, last_name, display_name")
    .in("id", userIds)
    .returns<RequestUserRow[]>();

  if (error) {
    throw error;
  }

  return new Map((data ?? []).map((user) => [user.id, user]));
}

function mapRequests(input: {
  requests: BookingRequestRow[];
  services: Service[];
  staff: Staff[];
  usersById: Map<string, RequestUserRow>;
}) {
  const servicesById = new Map(input.services.map((service) => [service.id, service]));
  const staffById = new Map(input.staff.map((staff) => [staff.id, staff]));

  return input.requests.map((request) => {
    const user = input.usersById.get(request.customer_user_id) ?? null;

    return {
      customerEmail: user?.email ?? null,
      customerName: customerName(user),
      customerPhone: user?.phone ?? null,
      customerUserId: request.customer_user_id,
      createdAt: request.created_at,
      id: request.id,
      lookId: request.look_id,
      privateNote: request.private_note,
      requestedStartAt: request.requested_start_at,
      serviceId: request.service_id,
      serviceName: request.service_id
        ? (servicesById.get(request.service_id)?.name ?? null)
        : null,
      staffId: request.staff_id,
      staffName: request.staff_id
        ? (staffById.get(request.staff_id)?.display_name ?? null)
        : null,
      status: request.status,
    } satisfies BookingWorkspaceRequest;
  });
}

/** The visible schedule is independent of editor configuration, history, money,
 * Beauty and no-show enrichment. Every query retains the original permission,
 * salon, date overlap, bounded ordering and filter semantics. */
export async function getCurrentSalonBookingGlance(
  rawSearchParams: BookingWorkspaceSearchParams,
  context: CurrentBusinessContext,
): Promise<BookingGlanceData> {
  await requirePermission(BOOKING_PERMISSIONS.view, context);
  const { salon } = requireCurrentAccountAndSalon(context);
  const supabase = await createAuthenticatedSupabaseServerClient();
  if (!supabase) throw new Error("This feature is temporarily unavailable. Please try again later.");
  const settingsResult = await supabase.from("booking_settings").select("timezone_iana")
    .eq("salon_id", salon.id).maybeSingle<Pick<BookingSettings, "timezone_iana">>();
  if (settingsResult.error) throw new Error(settingsResult.error.message);
  const timezone = settingsResult.data?.timezone_iana || "America/Chicago";
  const filters = buildFilters(rawSearchParams, timezone);
  const range = buildRange(filters, timezone);
  const limit = filters.dateRange === "all" ? 500 : filters.view === "list" ? 200 : 300;
  type GlanceLine = Pick<BookingLine, "service_id" | "service_name_snapshot" | "assigned_staff_id" | "display_order">;
  type GlanceBooking = Pick<Booking, "id" | "start_at" | "end_at" | "status" | "source" | "staff_id" | "idempotency_key" | "source_reference_id" | "no_show_kind"> & {
    customer: BookingWithCustomerStaffRow["customer"];
    staff: BookingWithCustomerStaffRow["staff"];
    booking_lines: GlanceLine[];
  };
  const [bookingsResult, staffResult] = await Promise.all([
    supabase.from("bookings")
      .select("id, start_at, end_at, status, source, staff_id, idempotency_key, source_reference_id, no_show_kind, customer:customers(id, name, phone, email), staff:staff(id, display_name), booking_lines(service_id, service_name_snapshot, assigned_staff_id, display_order)")
      .eq("salon_id", salon.id).lt("start_at", range.endIso).gt("end_at", range.startIso)
      .order("start_at", { ascending: true }).limit(limit + 1).returns<GlanceBooking[]>(),
    // Same roster as the complete mapper: inactive assignment names remain unknown.
    supabase.from("staff").select("id, display_name").eq("salon_id", salon.id)
      .eq("is_active", true).returns<Pick<Staff, "id" | "display_name">[]>(),
  ]);
  if (bookingsResult.error || staffResult.error) throw new Error((bookingsResult.error ?? staffResult.error)!.message);
  const sourceRows = bookingsResult.data ?? [];
  const staffById = new Map((staffResult.data ?? []).map(member => [member.id, member.display_name]));
  const rows = sourceRows.slice(0, limit).flatMap(booking => {
    const lines = (booking.booking_lines ?? []).slice().sort((left, right) => left.display_order - right.display_order);
    const staffNames = [...new Set([booking.staff?.display_name, ...lines.map(line => line.assigned_staff_id ? staffById.get(line.assigned_staff_id) : null)].filter((value): value is string => Boolean(value)))];
    const serviceNames = [...new Set(lines.map(line => line.service_name_snapshot).filter(Boolean))];
    const status = normalizeBookingStatus(booking.status);
    if (!matchesBookingFilters({ booking: { ...booking, lines, normalizedStatus: status, assignedStaffNames: staffNames, serviceNames }, filters })) return [];
    return [{ id: booking.id, startAt: booking.start_at, endAt: booking.end_at, customerName: booking.customer?.name || "Customer", staffNames, serviceNames, status }];
  });
  return { salonId: salon.id, timezone, filters, range, rows, hasMore: sourceRows.length > limit, verifiedAt: Date.now() };
}

export async function getCurrentSalonBookingWorkspace(
  rawSearchParams: BookingWorkspaceSearchParams,
  context: CurrentBusinessContext,
  refresh: {detailOnly?:boolean;ids?:string[]} = {},
): Promise<BookingWorkspaceData> {
  await requirePermission(BOOKING_PERMISSIONS.view, context);

  const { Account, salon } = requireCurrentAccountAndSalon(context);
  const supabase = await createAuthenticatedSupabaseServerClient();

  if (!supabase) {
    throw new Error("This feature is temporarily unavailable. Please try again later.");
  }

  const [
    canManageBookings,
    canManageServices,
    canManageStaff,
  ] = await Promise.all([
    hasPermission(BOOKING_PERMISSIONS.manage, context),
    hasPermission("services.manage", context),
    hasPermission("staff.manage", context),
  ]);
  const { data: settingsData, error: settingsError } = await supabase
    .from("booking_settings")
    .select(BOOKING_SETTINGS_SELECT)
    .eq("salon_id", salon.id)
    .maybeSingle<BookingSettings>();

  if (settingsError) {
    console.error("Supabase load booking settings failed", {
      code: settingsError.code,
      details: settingsError.details,
      hint: settingsError.hint,
      message: settingsError.message,
      accountId: Account.id,
      salonId: salon.id,
      userId: context.user?.id,
    });
    throw new Error(settingsError.message);
  }

  const settings =
    settingsData ??
    defaultBookingSettings({
      accountId: Account.id,
      salonId: salon.id,
      timezone: "America/Chicago",
    });
  const timezone = settings.timezone_iana || "America/Chicago";
  const filters = buildFilters(rawSearchParams, timezone);
  const range = buildRange(filters, timezone);
  const timeBlockWindow =
    filters.tab === "availability"
      ? {
          endIso: new Date(Date.now() + 180 * 24 * 60 * 60 * 1000).toISOString(),
          startIso: new Date().toISOString(),
        }
      : {
          endIso: range.endIso,
          startIso: range.startIso,
        };

  const filteredBookingsQuery = supabase
    .from("bookings")
    .select(BOOKING_WITH_RELATIONS_SELECT)
    .eq("salon_id", salon.id)
    .lt("start_at", range.endIso)
    .gt("end_at", range.startIso);
  if (refresh.ids?.length) filteredBookingsQuery.in("id",refresh.ids);
  const bookingsQuery=filteredBookingsQuery
    .order("start_at", { ascending: true })
    .limit(filters.dateRange === "all" ? 500 : filters.view === "list" ? 200 : 300)
    .returns<BookingWithCustomerStaffRow[]>();
  const customersQuery = canManageBookings && !refresh.detailOnly
    ? supabase
        .rpc("get_salon_selectable_customers", { p_salon_id: salon.id })
        .select(BOOKING_CUSTOMER_OPTION_SELECT)
        .eq("location_id", salon.id)
        .eq("status", "active")
        .order("name", { ascending: true })
        .limit(300)
        .returns<Customer[]>()
    : Promise.resolve({ data: [] as Customer[], error: null });
  const staffQuery = supabase
    .from("staff")
    .select(BOOKING_STAFF_OPTION_SELECT)
    .eq("salon_id", salon.id)
    .eq("is_active", true)
    .order("display_name", { ascending: true })
    .returns<Staff[]>();
  const servicesQuery = supabase
    .from("services")
    .select(BOOKING_SERVICE_OPTION_SELECT)
    .eq("salon_id", salon.id)
    .eq("is_active", true)
    .order("name", { ascending: true })
    .returns<Service[]>();
  const assignmentsQuery = supabase
    .from("staff_service_assignments")
    .select("*")
    .eq("salon_id", salon.id)
    .eq("is_active", true)
    .returns<StaffServiceAssignment[]>();
  const availabilityRulesQuery = supabase
    .from("staff_availability_rules")
    .select("*")
    .eq("salon_id", salon.id)
    .eq("is_active", true)
    .returns<StaffAvailabilityRule[]>();
  const timeBlocksQuery = supabase
    .from("staff_time_blocks")
    .select("*")
    .eq("salon_id", salon.id)
    .eq("is_active", true)
    .lt("starts_at", timeBlockWindow.endIso)
    .gt("ends_at", timeBlockWindow.startIso)
    .order("starts_at", { ascending: true })
    .returns<StaffTimeBlock[]>();
  const requestsQuery = supabase
    .from("salon_profile_booking_requests")
    .select(
      "id, customer_user_id, look_id, service_id, staff_id, requested_start_at, private_note, status, created_at",
    )
    .eq("salon_id", salon.id)
    .order("created_at", { ascending: false })
    .limit(25)
    .returns<BookingRequestRow[]>();

  // One promise per query: PostgREST builders are lazy, so awaiting the same
  // builder in two dependent branches would issue the request twice. Observe
  // early branch rejections immediately while the owning read still awaits its
  // original required-result/error checks below.
  const observeRead = <T>(read: PromiseLike<T>): Promise<T> => {
    const pending = Promise.resolve(read);
    void pending.catch(() => {});
    return pending;
  };
  const bookingsRead = observeRead(bookingsQuery);
  const staffRead = observeRead(staffQuery);
  const requestsRead = observeRead(requestsQuery);
  const addOnLinksRead = observeRead((async () => {
    const { data, error } = await supabase.from("service_add_on_links")
      .select("id,parent_service_id,add_on_service_id,is_active,display_order")
      .eq("salon_id", salon.id).eq("is_active", true).order("display_order");
    if (error) throw new Error(error.message);
    return (data ?? []) as ServiceAddOnLink[];
  })());
  const bookingBasis = observeRead(bookingsRead.then(result => {
    const rows = result.error ? [] : result.data ?? [];
    const ids = rows.map(booking => booking.id);
    const ticketIds = rows.map(booking => booking.pos_ticket_id).filter((id): id is string => Boolean(id));
    return { ids, ticketLookupOr: [
      ticketIds.length ? `id.in.(${ticketIds.join(",")})` : null,
      ids.length ? `source_booking_id.in.(${ids.join(",")})` : null,
    ].filter((clause): clause is string => Boolean(clause)).join(",") };
  }));
  const linesRead = observeRead(bookingBasis.then(async ({ ids }) => ids.length
    ? await supabase.from("booking_lines").select(BOOKING_LINE_SELECT).in("booking_id", ids)
      .order("display_order", { ascending: true }).returns<BookingLine[]>()
    : { data: [] as BookingLine[], error: null }));
  const eventsRead = observeRead(bookingBasis.then(async ({ ids }) => ids.length
    ? await supabase.from("booking_status_events").select(BOOKING_STATUS_EVENT_SELECT).in("booking_id", ids)
      .order("created_at", { ascending: false }).returns<BookingStatusEvent[]>()
    : { data: [] as BookingStatusEvent[], error: null }));
  const ticketsRead = observeRead(bookingBasis.then(async ({ ids, ticketLookupOr }) => ids.length
    ? await supabase.from("pos_tickets").select(POS_TICKET_WITH_RELATIONS_SELECT).eq("salon_id", salon.id)
      .or(ticketLookupOr).returns<PosTicketWithRelations[]>()
    : { data: [] as PosTicketWithRelations[], error: null }));
  const inspirationsRead = observeRead(bookingBasis.then(async ({ ids }) => ids.length
    ? await supabase.from("booking_inspirations").select(BOOKING_INSPIRATION_SELECT).in("booking_id", ids)
      .returns<BookingInspiration[]>()
    : { data: [] as BookingInspiration[], error: null }));
  const requestUsersRead = observeRead(requestsRead.then(result => result.error
    ? new Map<string, RequestUserRow>()
    : loadRequestUsers(supabase, [...new Set((result.data ?? []).map(request => request.customer_user_id))])));
  const enrichedTicketsRead = observeRead(ticketsRead.then(async result => {
    if (result.error) return [] as PosTicketWithRelations[];
    const canViewTickets = (await hasPermission("tickets.view", context)) || (await hasPermission("tickets.manage", context));
    return canViewTickets ? attachTicketFinancialSources(supabase, salon.id, result.data ?? []) : result.data ?? [];
  }));
  // Filters depend on booking/line/staff facts, never on history, money,
  // inspirations or editor catalogs. Resolve optional customer enrichment as
  // soon as those same filter inputs are available; map the final full DTO once
  // all of its original required data has completed below.
  const bookingEnrichmentRead = observeRead(Promise.all([bookingsRead, linesRead, staffRead]).then(async ([rows, lines, staff]) => {
    const matching = rows.error || lines.error || staff.error ? [] : mapBookings({
      bookings: rows.data ?? [], events: [], lines: lines.data ?? [], staff: staff.data ?? [],
    }).filter(booking => matchesBookingFilters({ booking, filters }));
    const [beautyProfilesByCustomerId, noShowCounts] = await Promise.all([
      resolveBeautyProfilesForSalonCustomers({ context, customerIds: matching.map(booking => booking.customer_id) }),
      matching.length ? supabase.rpc("get_booking_no_show_counts", { p_booking_ids: matching.map(booking => booking.id) })
        : Promise.resolve({ data: {}, error: null }),
    ]);
    return { beautyProfilesByCustomerId, noShowCounts };
  }));

  const [
    bookingsResult,
    customersResult,
    staffResult,
    servicesResult,
    assignmentsResult,
    availabilityRulesResult,
    timeBlocksResult,
    requestsResult,
  ] = await Promise.all([
    bookingsRead,
    customersQuery,
    staffRead,
    servicesQuery,
    refresh.detailOnly ? Promise.resolve({data:[] as StaffServiceAssignment[],error:null}) : assignmentsQuery,
    refresh.detailOnly ? Promise.resolve({data:[] as StaffAvailabilityRule[],error:null}) : availabilityRulesQuery,
    timeBlocksQuery,
    requestsRead,
  ]);

  const resultErrors = [
    bookingsResult.error,
    customersResult.error,
    staffResult.error,
    servicesResult.error,
    assignmentsResult.error,
    availabilityRulesResult.error,
    timeBlocksResult.error,
    requestsResult.error,
  ].filter(Boolean);

  if (resultErrors.length > 0) {
    const error = resultErrors[0];
    console.error("Supabase load booking workspace failed", {
      code: error?.code,
      details: error?.details,
      hint: error?.hint,
      message: error?.message,
      accountId: Account.id,
      salonId: salon.id,
      userId: context.user?.id,
    });
    throw new Error(error?.message ?? "Unable to load booking workspace.");
  }

  const loadedBookingRows = bookingsResult.data ?? [];
  const [linesResult, eventsResult, ticketsResult, inspirationsResult] = await Promise.all([
    linesRead, eventsRead, ticketsRead, inspirationsRead,
  ]);

  if (linesResult.error || eventsResult.error || ticketsResult.error || inspirationsResult.error) {
    const error =
      linesResult.error ??
      eventsResult.error ??
      ticketsResult.error ??
      inspirationsResult.error;
    console.error("Supabase load booking details failed", {
      code: error?.code,
      details: error?.details,
      hint: error?.hint,
      message: error?.message,
      accountId: Account.id,
      salonId: salon.id,
      userId: context.user?.id,
    });
    throw new Error(error?.message ?? "Unable to load booking details.");
  }

  const [requestUsersById, enrichedTickets] = await Promise.all([
    requestUsersRead, enrichedTicketsRead,
  ]);
  const ticketsByBookingId = mapTicketsToBookings(enrichedTickets, loadedBookingRows);
  const mappedBookings = mapBookings({
    bookings: loadedBookingRows,
    events: eventsResult.data ?? [],
    inspirationsByBookingId: mapBookingInspirationsByBookingId(
      inspirationsResult.data ?? [],
    ),
    lines: linesResult.data ?? [],
    staff: staffResult.data ?? [],
    ticketsByBookingId,
  }).filter((booking) => matchesBookingFilters({ booking, filters }));
  const { beautyProfilesByCustomerId, noShowCounts: { data: noShowCounts, error: noShowCountsError } } = await bookingEnrichmentRead;
  if (noShowCountsError) throw new Error(noShowCountsError.message);
  const counts = noShowCounts as Record<string, number> | null;
  const bookings = mappedBookings.map((booking) => ({
    ...booking,
    beautyProfile: beautyProfilesByCustomerId.get(booking.customer_id) ?? null,
    noShowCount: counts?.[booking.id] ?? 0,
  }));
  const options = {
    addOnLinks: await addOnLinksRead,
    assignments: assignmentsResult.data ?? [],
    availabilityRules: availabilityRulesResult.data ?? [],
    customers: ((customersResult.data ?? []) as Customer[]).filter(customer => !isAnonymousWalkInCustomer(customer)).map((customer) => ({
      customer_user_id: customer.customer_user_id,
      email: customer.email,
      id: customer.id,
      name: customer.name,
      phone: customer.phone,
    })),
    services: servicesResult.data ?? [],
    staff: staffResult.data ?? [],
    timeBlocks: timeBlocksResult.data ?? [],
  };

  return {
    bookings,
    canManageBookings,
    canViewBookings: true,
    context,
    filters,
    options,
    range,
    requests: mapRequests({
      requests: requestsResult.data ?? [],
      services: servicesResult.data ?? [],
      staff: staffResult.data ?? [],
      usersById: requestUsersById,
    }),
    setupPermissions: {
      canManageAvailability: canManageBookings || canManageStaff,
      canManageBooking: canManageBookings,
      canManageServices,
      canManageStaff,
    },
    settings,
    timezone,
    warnings: buildWarnings({
      assignments: options.assignments,
      availabilityRules: options.availabilityRules,
      services: options.services,
      staff: options.staff,
    }),
  };
}

export async function getCurrentSalonBookings() {
  const context = await getCurrentBusinessContext();

  if (!context.user) {
    return { context, bookings: [] };
  }

  await requirePermission(BOOKING_PERMISSIONS.view, context);

  const { salon } = requireCurrentAccountAndSalon(context);
  const supabase = await createAuthenticatedSupabaseServerClient();

  if (!supabase) {
    throw new Error("This feature is temporarily unavailable. Please try again later.");
  }

  const { data, error } = await supabase
    .from("bookings")
    .select(BOOKING_WITH_RELATIONS_SELECT)
    .eq("salon_id", salon.id)
    .order("start_at", { ascending: true })
    .returns<BookingWithRelations[]>();

  if (error) {
    console.error("Supabase load bookings failed", {
      code: error.code,
      details: error.details,
      hint: error.hint,
      message: error.message,
      accountId: context.currentAccount?.id,
      salonId: salon.id,
      userId: context.user.id,
    });
    throw new Error(error.message);
  }

  return { context, bookings: data ?? [] };
}

export async function getCurrentSalonBookingOptions(context: CurrentBusinessContext) {
  await requirePermission(BOOKING_PERMISSIONS.manage, context);

  const { salon } = requireCurrentAccountAndSalon(context);
  const supabase = await createAuthenticatedSupabaseServerClient();

  if (!supabase) {
    throw new Error("This feature is temporarily unavailable. Please try again later.");
  }

  const [customersResult, staffResult] = await Promise.all([
    supabase
      .rpc("get_salon_selectable_customers", { p_salon_id: salon.id })
        .select(BOOKING_CUSTOMER_OPTION_SELECT)
      .eq("location_id", salon.id)
      .eq("status", "active")
      .order("name", { ascending: true })
      .returns<Customer[]>(),
    supabase
      .from("staff")
      .select(BOOKING_STAFF_OPTION_SELECT)
      .eq("salon_id", salon.id)
      .eq("is_active", true)
      .order("display_name", { ascending: true })
      .returns<Staff[]>(),
  ]);

  if (customersResult.error) {
    console.error("Supabase load booking customers failed", {
      code: customersResult.error.code,
      details: customersResult.error.details,
      hint: customersResult.error.hint,
      message: customersResult.error.message,
      accountId: context.currentAccount?.id,
      salonId: salon.id,
      userId: context.user?.id,
    });
    throw new Error(customersResult.error.message);
  }

  if (staffResult.error) {
    console.error("Supabase load booking staff failed", {
      code: staffResult.error.code,
      details: staffResult.error.details,
      hint: staffResult.error.hint,
      message: staffResult.error.message,
      accountId: context.currentAccount?.id,
      salonId: salon.id,
      userId: context.user?.id,
    });
    throw new Error(staffResult.error.message);
  }

  return {
    customers: ((customersResult.data ?? []) as Customer[]).filter(customer => !isAnonymousWalkInCustomer(customer)),
    staff: staffResult.data ?? [],
  };
}

export type BookingCreationLineDraft = {
  cleanupBufferMinutes: number;
  durationMinutes: number;
  scheduledEndAt: string;
  scheduledStartAt: string;
  serviceId: string;
  staffId: string | null;
};

export type BookingCreationSchedule = {
  endAt: string;
  lines: BookingCreationLineDraft[];
  subtotal: number;
};

export async function deriveBookingCreationSchedule(input: {
  cleanupBufferMinutes: number;
  accountId: string;
  salonId: string;
  serviceIds: string[];
  staffIds: (string | null)[];
  startAt: string;
}) {
  const supabase = await createAuthenticatedSupabaseServerClient();

  if (!supabase) {
    throw new Error("This feature is temporarily unavailable. Please try again later.");
  }

  const uniqueServiceIds = [...new Set(input.serviceIds)];

  if (uniqueServiceIds.length === 0) {
    throw new Error("At least one service is required.");
  }

  const { data: services, error } = await supabase
    .from("services")
    .select(BOOKING_SERVICE_OPTION_SELECT)
    .eq("salon_id", input.salonId)
    .eq("is_active", true)
    .in("id", uniqueServiceIds)
    .returns<Service[]>();

  if (error) {
    throw error;
  }

  const { data: assignments, error: assignmentError } = await supabase.from("staff_service_assignments")
    .select("staff_id,service_id,custom_duration_minutes,custom_price")
    .eq("salon_id", input.salonId).eq("is_active", true).in("service_id", uniqueServiceIds);
  if (assignmentError) throw assignmentError;
  const servicesById = new Map((services ?? []).map((service) => [service.id, service]));
  let cursorMs = new Date(input.startAt).getTime();
  let subtotal = 0;
  const lines: BookingCreationLineDraft[] = [];

  if (!Number.isFinite(cursorMs)) {
    throw new Error("Start time is invalid.");
  }

  input.serviceIds.forEach((serviceId, index) => {
    const service = servicesById.get(serviceId);

    if (!service) {
      throw new Error("Booking service must be active for this salon.");
    }

    const scheduledStartAt = new Date(cursorMs).toISOString();
    const assignment = assignments?.find(row => row.service_id === serviceId && row.staff_id === input.staffIds[index]);
    const durationMinutes = assignment?.custom_duration_minutes ?? service.duration_minutes;
    const scheduledEndMs =
      cursorMs + (durationMinutes + input.cleanupBufferMinutes) * 60000;
    const scheduledEndAt = new Date(scheduledEndMs).toISOString();

    subtotal += Number(assignment?.custom_price ?? service.base_price ?? 0);
    lines.push({
      cleanupBufferMinutes: input.cleanupBufferMinutes,
      durationMinutes,
      scheduledEndAt,
      scheduledStartAt,
      serviceId,
      staffId: input.staffIds[index] ?? null,
    });
    cursorMs = scheduledEndMs;
  });

  return {
    endAt: new Date(cursorMs).toISOString(),
    lines,
    subtotal,
  } satisfies BookingCreationSchedule;
}

