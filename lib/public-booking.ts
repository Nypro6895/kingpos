import "server-only";
import { marketServiceClient } from "@/lib/market-payments";
import { bookingAttemptKey, findBookingAcknowledgement } from "@/lib/public-booking-attempt";
import { changedBookingReview, reviewedBooking, reviewedDeposit } from "@/lib/public-booking-review";
import { getReadAbortSignal } from "@/lib/read-context-scope";
import { prepareBookingDeposit, publicBookingDeposit } from "@/lib/booking-deposit";
import type { BookingDepositSettings } from "@/types/booking-deposit";
import { publicBookingContactErrors } from "@/lib/public-booking-contact";
import { publicBookingLinkServiceIds } from "@/lib/public-booking-link-selection";
import { salonBookingIntervalAvailable } from "@/lib/salon-booking-availability";
import { getPublicSalonOperatingHours } from "@/lib/salon-operating-status";
import type { SalonOperatingStatusInput } from "@/types/salon-operating-status";

import { BEAUTY_POST_BOOKING_SOURCE_TYPE } from "@/lib/beauty-booking-verification";
import { formatDateInTimeZone, zonedDateTimeToUtcIso } from "@/lib/bookings";
import { mapBookingInspiration } from "@/lib/booking-inspirations";
import { appendBookingPostNote } from "@/lib/booking-post-note";
import { resolveBookingPostHref } from "@/lib/booking-post-note-server";
import { loadPublicContentBookingOptions } from "@/lib/content-booking";
import { getSalonProfileMediaUrl } from "@/lib/salon-profile";
import { getStaffProfileAvatarUrl } from "@/lib/staff-profile";
import {
  createAuthenticatedSupabaseServerClient,
  createSupabaseServerClient,
  getSupabaseAuthUser,
} from "@/lib/supabase/server";
import { getCurrentKingUser } from "@/lib/users/current-user";
import { bookingAccountContact } from "@/lib/booking-account-contact";
import type {
  BookingInspiration,
  BookingInspirationView,
} from "@/types/booking";
import type {
  ContentBookingReadinessState,
  ContentBookingSourceType,
  PublicContentBookingOption,
} from "@/types/content-booking";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_PUBLIC_SLOT_DAYS = 45;
const AVAILABILITY_HINT_HORIZON_DAYS = 30;
const MAX_AVAILABILITY_HINT_SCOPES = 80;
const MAX_SELECTED_ADD_ONS = 6;

export type PublicBookingSource = "explore" | "public_profile";
export type PublicBookingStaffMode = "any" | "specific" | "split";
export type PublicBookingPageState =
  | "booking_disabled"
  | "incomplete"
  | "no_slots"
  | "not_found"
  | "not_public"
  | "ready";

export type PublicBookingSearchParams = {
  startAt?: string | string[];
  date?: string | string[];
  inspiration?: string | string[];
  lookId?: string | string[];
  serviceId?: string | string[];
  serviceIds?: string | string[];
  source?: string | string[];
  staffId?: string | string[];
};

export type PublicBookingSalon = {
  addressLine1: string | null;
  city: string | null;
  coverUrl: string | null;
  email: string | null;
  logoUrl: string | null;
  name: string;
  phone: string | null;
  publicProfileEnabled: boolean;
  salonId: string;
  state: string | null;
  tagline: string | null;
  website: string | null;
};

export type PublicBookingSettings = {
  anyProfessionalEnabled: boolean;
  confirmationMode: "instant_booking" | "request_confirmation";
  defaultCleanupBufferMinutes: number;
  guestBookingEnabled: boolean;
  onlineBookingWindowEnabled?: boolean;
  maximumAdvanceWindowDays: number;
  minimumLeadTimeMinutes: number;
  sameDayBookingEnabled: boolean;
  slotIntervalMinutes: number;
  splitStaffAppointmentEnabled: boolean;
  timezoneIana: string;
};

export type PublicBookingService = {
  showDurationOnBooking?: boolean;
  imageEnabled?: boolean;
  imagePath?: string | null;
  priceIsStarting?: boolean;
  imageUrl?: string | null;
  booking_category_order?: number | null;
  booking_service_order?: number | null;
  addOnIds: string[];
  basePrice: number;
  category: string | null;
  description: string | null;
  durationMinutes: number;
  id: string;
  isAddOnOnly: boolean;
  addOnGroup?: "one" | "many";
  name: string;
};

export type PublicBookingStaff = {
  avatarUrl: string | null;
  bio: string | null;
  displayName: string;
  id: string;
  jobTitle: string | null;
  specialties: string[];
};

export type PublicBookingLook = {
  bookingNote: string | null;
  caption: string | null;
  imageUrl: string | null;
  id: string;
  recommendedStaffId: string | null;
  recommendedStaffName: string | null;
  serviceId: string | null;
  serviceName: string | null;
  title: string;
};

export type PublicBookingInspirationStatus =
  | "inspiration_only"
  | "ready"
  | "service_unavailable"
  | "staff_unavailable"
  | "unavailable";

export type PublicBookingInspiration = {
  bookingNote: string | null;
  caption: string | null;
  contentType: PublicContentBookingOption["contentType"];
  id: string;
  imageUrl: string | null;
  message: string | null;
  originalServiceId: string | null;
  originalServiceName: string | null;
  originalStaffId: string | null;
  originalStaffName: string | null;
  readinessState: ContentBookingReadinessState;
  sourceType: ContentBookingSourceType;
  addOnSelections: PublicBookingAddOnSelection[];
  additionalServiceIds: string[];
  serviceId: string | null;
  serviceName: string | null;
  staffId: string | null;
  staffName: string | null;
  status: PublicBookingInspirationStatus;
  title: string;
};

export type PublicBookingSlotLine = {
  showDurationOnBooking?: boolean;
  cleanupBufferMinutes: number;
  displayOrder: number;
  durationMinutes: number;
  endAt: string;
  lineType: "add_on" | "service";
  parentServiceId: string | null;
  serviceId: string;
  serviceName: string;
  staffId: string;
  staffName: string;
  startAt: string;
  unitPrice: number;
};

export type PublicBookingSlot = {
  date: string;
  endAt: string;
  label: string;
  lines: PublicBookingSlotLine[];
  startAt: string;
};

export type PublicBookingInitialSelection = {
  dateExplicit?: boolean;
  requestedTimeUnavailable?: boolean;
  startAt?: string | null;
  addOnSelections: PublicBookingAddOnSelection[];
  addOnServiceIds: string[];
  date: string;
  initialStep: number;
  inspiration: PublicBookingInspiration | null;
  lookId: string | null;
  serviceId: string | null;
  serviceIds: string[];
  source: PublicBookingSource;
  staffId: string | null;
  staffMode: PublicBookingStaffMode;
};

export type PublicBookingReadinessItem = {
  complete: boolean;
  id: string;
  label: string;
};

export type PublicBookingPageData = {
  staffLink?: { staffId: string; available: boolean };
  availabilityResolved?: boolean;
  bookingPolicy?: string | null;
  bookingDeposit?: BookingDepositSettings | null;
  currentUser: PublicBookingCurrentUser | null;
  initialSelection: PublicBookingInitialSelection;
  looks: PublicBookingLook[];
  message: string;
  readiness: PublicBookingReadinessItem[];
  salon: PublicBookingSalon | null;
  services: PublicBookingService[];
  settings: PublicBookingSettings | null;
  slots: PublicBookingSlot[];
  staff: PublicBookingStaff[];
  staffByService: Record<string, string[]>;
  state: PublicBookingPageState;
  title: string;
};

export type PublicBookingCurrentUser = {
  avatarUrl: string | null;
  displayName: string | null;
  email: string | null;
  firstName: string | null;
  id: string;
  lastName: string | null;
  phone: string | null;
};

export type PublicBookingSlotRequest = {
  findEarliest?: boolean;
  addOnSelections?: PublicBookingAddOnSelection[];
  addOnServiceIds?: string[];
  date?: string | null;
  lineStaffIds?: (string | null | undefined)[];
  serviceId?: string | null;
  serviceIds?: string[];
  staffId?: string | null;
  staffMode?: PublicBookingStaffMode;
};

export type PublicBookingAvailabilityScope = Omit<
  PublicBookingSlotRequest,
  "date"
> & {
  key: string;
};

export type PublicBookingAvailabilityHint = {
  timezoneIana?: string;
  key: string;
  startAt: string | null;
};

export type PublicBookingCreateInput = PublicBookingSlotRequest & {
  /** Installed clients predating review v1 omit all three fields. */
  review?: string;
  attemptProof?: string;
  retry?: boolean;
  expectedAccountId?: string | null;
  customerEmail?: string | null;
  customerFirstName?: string | null;
  customerLastName?: string | null;
  customerPhone?: string | null;
  honeypot?: string | null;
  idempotencyKey?: string | null;
  paymentCheckout?: "embedded" | "hosted";
  inspirationId?: string | null;
  lookId?: string | null;
  publicNotes?: string | null;
  salonId: string;
  source?: PublicBookingSource;
  sourceReferenceType?: ContentBookingSourceType | null;
  startAt?: string | null;
};

export type PublicBookingActionResult = {
  currentDeposit?: BookingDepositSettings | null;
  savedContact?: { name: string | null; email: string | null; phone: string | null };
  payment?: { token: string; checkout: "embedded" | "hosted"; account: string; amountCents: number; url?: string; clientSecret?: string; testMode?: boolean };
  receipt?: { amountCents: number; refundedCents: number; url?: string | null; testMode?: boolean };
  accountLinked?: boolean;
  bookingId?: string;
  code?: string;
  confirmationStatus?: string;
  manageToken?: string | null;
  message: string;
  ok: boolean;
  status?: string;
};

export type PublicBookingAddOnSelection = {
  parentServiceId: string;
  serviceId: string;
};

export type GuestManageBooking = {
  booking: {
    canChange: boolean;
    cancellationReason: string | null;
    cancelledAt: string | null;
    confirmationStatus: string | null;
    endAt: string;
    id: string;
    publicNotes: string | null;
    salonId: string;
    source: string | null;
    startAt: string;
    status: string;
    timezone: string;
  };
  customer: {
    email: string | null;
    name: string | null;
    phone: string | null;
  };
  inspiration: BookingInspirationView | null;
  lines: PublicBookingSlotLine[];
  salon: {
    addressLine1: string | null;
    city: string | null;
    name: string;
    phone: string | null;
    state: string | null;
    timezone: string;
  };
};

export type GuestManagePageData =
  | {
      booking: GuestManageBooking;
      ok: true;
      slots: PublicBookingSlot[];
    }
  | {
      code: string;
      message: string;
      ok: false;
    };

type RawContext = {
  operating?: SalonOperatingStatusInput;
  assignments: AssignmentRow[];
  availabilityRules: AvailabilityRuleRow[];
  busyLines: BusyLineRow[];
  staffCycle: { lastStaffId: string | null; balances: ReadonlyMap<string, number> };
  contentOptions: PublicContentBookingOption[];
  looks: PublicBookingLook[];
  profile: PublicBookingSalon | null;
  serviceMap: Map<string, PublicBookingService>;
  services: PublicBookingService[];
  settings: PublicBookingSettings | null;
  staff: PublicBookingStaff[];
  state: PublicBookingPageState | "booking_disabled";
  timeBlocks: TimeBlockRow[];
};

type AssignmentRow = {
  effectiveStartDate: string | null;
  effectiveEndDate: string | null;
  customDurationMinutes: number | null;
  customPrice: number | null;
  serviceId: string;
  staffId: string;
};

type AvailabilityRuleRow = {
  dayOfWeek: number;
  effectiveEndDate: string | null;
  effectiveStartDate: string | null;
  endsAtLocal: string;
  ruleType: "break" | "working";
  staffId: string | null;
  startsAtLocal: string;
};

type TimeBlockRow = {
  endsAt: string;
  staffId: string | null;
  startsAt: string;
};

type BusyLineRow = {
  bookingId: string;
  endsAt: string;
  staffId: string;
  startsAt: string;
};

type DraftLine = {
  lineType: "add_on" | "service";
  parentServiceId: string | null;
  service: PublicBookingService;
};

type SlotBuildOptions = {
  targetStart?: string;
  horizonDays?: number;
  ignoreBookingId?: string | null;
  limit?: number;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function stringValue(value: unknown) {
  return typeof value === "string" ? value : null;
}

function nonEmptyString(value: unknown) {
  const text = stringValue(value)?.trim() ?? "";
  return text || null;
}

function numberValue(value: unknown, fallback = 0) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  return fallback;
}

function booleanValue(value: unknown, fallback = false) {
  return typeof value === "boolean" ? value : fallback;
}

function singleParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function cleanUuid(value: unknown) {
  const text = nonEmptyString(value);
  return text && UUID_PATTERN.test(text) ? text : null;
}

function cleanDate(value: unknown) {
  const text = nonEmptyString(value);
  return text && DATE_PATTERN.test(text) ? text : null;
}

function cleanSource(value: unknown): PublicBookingSource {
  return value === "explore" ? "explore" : "public_profile";
}

function isValidTimeZone(timezone: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function toIso(value: unknown) {
  const text = nonEmptyString(value);
  if (!text) {
    return null;
  }

  const date = new Date(text);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function timeToMinutes(value: string) {
  const [hour, minute] = value.slice(0, 5).split(":").map(Number);
  return hour * 60 + minute;
}

function dayOfWeek(date: string) {
  return new Date(`${date}T12:00:00Z`).getUTCDay();
}

function timeZoneParts(value: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
    minute: "2-digit",
    month: "2-digit",
    timeZone,
    year: "numeric",
  }).formatToParts(value);
  const read = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);

  return {
    date: `${read("year")}-${String(read("month")).padStart(2, "0")}-${String(
      read("day"),
    ).padStart(2, "0")}`,
    minutes: read("hour") * 60 + read("minute"),
  };
}

function slotLabel(startAt: string, timezone: string) {
  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: timezone,
  }).format(new Date(startAt));
}

function parseSettings(value: unknown): PublicBookingSettings | null {
  const row = asRecord(value);
  const timezone = nonEmptyString(row.timezone_iana) ?? "America/Chicago";
  const onlineBookingWindowEnabled = row.online_booking_window_enabled === true;
  const lead = numberValue(row.minimum_lead_time_minutes, 120);
  const advance = numberValue(row.maximum_advance_window_days, 60);

  if (!isValidTimeZone(timezone) || (onlineBookingWindowEnabled && (
    !Number.isInteger(lead) || lead < 0 || lead > 10080 ||
    !Number.isInteger(advance) || advance < 1 || advance > 730 || lead >= advance * 1440
  ))) {
    return null;
  }

  return {
    anyProfessionalEnabled: booleanValue(row.any_professional_enabled, true),
    confirmationMode:
      row.confirmation_mode === "instant_booking"
        ? "instant_booking"
        : "request_confirmation",
    defaultCleanupBufferMinutes: Math.max(
      0,
      Math.round(numberValue(row.default_cleanup_buffer_minutes, 0)),
    ),
    guestBookingEnabled: booleanValue(row.guest_booking_enabled, false),
    onlineBookingWindowEnabled,
    maximumAdvanceWindowDays: onlineBookingWindowEnabled ? advance : MAX_PUBLIC_SLOT_DAYS,
    minimumLeadTimeMinutes: onlineBookingWindowEnabled ? lead : 0,
    sameDayBookingEnabled: true,
    slotIntervalMinutes: Math.max(
      5,
      Math.round(numberValue(row.slot_interval_minutes, 15)),
    ),
    splitStaffAppointmentEnabled: booleanValue(
      row.split_staff_appointment_enabled,
      false,
    ),
    timezoneIana: timezone,
  };
}

function parseContextPayload(payload: unknown): RawContext {
  const row = asRecord(payload);
  const profileRow = asRecord(row.profile);
  const cycle = asRecord(row.staff_cycle);
  const state = nonEmptyString(row.state) ?? "not_found";
  const services: PublicBookingService[] = asArray(row.services)
    .map((item) => {
      const service = asRecord(item);
      return {
        showDurationOnBooking: service.show_duration_on_booking !== false,
        imageEnabled: service.image_enabled === true,
        imagePath: nonEmptyString(service.image_path),
        priceIsStarting: service.price_is_starting === true,
        addOnIds: [],
        booking_category_order: typeof service.booking_category_order === "number" ? service.booking_category_order : null,
        booking_service_order: typeof service.booking_service_order === "number" ? service.booking_service_order : null,
        basePrice: numberValue(service.base_price, 0),
        category: nonEmptyString(service.category),
        description: nonEmptyString(service.description),
        durationMinutes: Math.max(
          1,
          Math.round(numberValue(service.duration_minutes, 30)),
        ),
        id: cleanUuid(service.id) ?? "",
        isAddOnOnly: Boolean(cleanUuid(service.booking_parent_service_id)) || service.booking_add_on_group === "one" || service.booking_add_on_group === "many" || /^add[\s-]?ons?$/i.test(nonEmptyString(service.category) ?? ""),
        addOnGroup: service.booking_add_on_group === "one" ? "one" as const : "many" as const,
        name: nonEmptyString(service.name) ?? "Service",
      } satisfies PublicBookingService;
    })
    .filter((service) => service.id);
  const serviceMap = new Map(services.map((service) => [service.id, service]));

  for (const item of asArray(row.add_on_links)) {
    const link = asRecord(item);
    const parentId = cleanUuid(link.parent_service_id);
    const addOnId = cleanUuid(link.add_on_service_id);
    const parent = parentId ? serviceMap.get(parentId) : null;

    const addOn = addOnId ? serviceMap.get(addOnId) : null;

    if (parent && addOnId && addOn && !parent.addOnIds.includes(addOnId)) {
      parent.addOnIds.push(addOnId);
    }
  }

  return {
    staffCycle: {
      lastStaffId: cleanUuid(cycle.last_staff_id),
      balances: new Map(Object.entries(asRecord(cycle.balances)).map(([id, score]) => [id, numberValue(score, 0)])),
    },
    assignments: asArray(row.assignments)
      .map((item) => {
        const assignment = asRecord(item);
        const serviceId = cleanUuid(assignment.service_id);
        const staffId = cleanUuid(assignment.staff_id);

        if (!serviceId || !staffId) {
          return null;
        }

        return {
          customDurationMinutes:
            assignment.custom_duration_minutes == null
              ? null
              : Math.max(1, Math.round(numberValue(assignment.custom_duration_minutes, 0))),
          customPrice:
            assignment.custom_price == null
              ? null
              : numberValue(assignment.custom_price, 0),
          effectiveStartDate: cleanDate(assignment.effective_start_date),
          effectiveEndDate: cleanDate(assignment.effective_end_date),
          serviceId,
          staffId,
        } satisfies AssignmentRow;
      })
      .filter((item): item is AssignmentRow => Boolean(item)),
    availabilityRules: asArray(row.availability_rules)
      .map((item) => {
        const rule = asRecord(item);
        const ruleType = rule.rule_type === "break" ? "break" : "working";
        return {
          dayOfWeek: Math.round(numberValue(rule.day_of_week, -1)),
          effectiveEndDate: cleanDate(rule.effective_end_date),
          effectiveStartDate: cleanDate(rule.effective_start_date),
          endsAtLocal: nonEmptyString(rule.ends_at_local) ?? "17:00:00",
          ruleType,
          staffId: cleanUuid(rule.staff_id),
          startsAtLocal: nonEmptyString(rule.starts_at_local) ?? "09:00:00",
        } satisfies AvailabilityRuleRow;
      })
      .filter((rule) => rule.dayOfWeek >= 0 && rule.dayOfWeek <= 6),
    busyLines: asArray(row.busy_lines)
      .map((item) => {
        const line = asRecord(item);
        const staffId = cleanUuid(line.staff_id);
        const startsAt = toIso(line.scheduled_start_at);
        const endsAt = toIso(line.scheduled_end_at);
        const bookingId = cleanUuid(line.booking_id);

        if (!staffId || !startsAt || !endsAt || !bookingId) {
          return null;
        }

        return { bookingId, endsAt, staffId, startsAt } satisfies BusyLineRow;
      })
      .filter((item): item is BusyLineRow => Boolean(item)),
    contentOptions: [],
    looks: asArray(row.looks)
      .map((item) => {
        const look = asRecord(item);
        const id = cleanUuid(look.id);

        if (!id) {
          return null;
        }

        return {
          bookingNote: nonEmptyString(look.booking_note),
          caption: nonEmptyString(look.caption),
          imageUrl: getSalonProfileMediaUrl(nonEmptyString(look.media_path)),
          id,
          recommendedStaffId: cleanUuid(look.recommended_staff_id),
          recommendedStaffName: nonEmptyString(look.recommended_staff_name),
          serviceId: cleanUuid(look.service_id),
          serviceName: nonEmptyString(look.service_name),
          title: nonEmptyString(look.title) ?? "Look",
        } satisfies PublicBookingLook;
      })
      .filter((item): item is PublicBookingLook => Boolean(item)),
    profile: cleanUuid(profileRow.salon_id)
      ? {
          addressLine1: nonEmptyString(profileRow.address_line1),
          city: nonEmptyString(profileRow.city),
          coverUrl: getSalonProfileMediaUrl(nonEmptyString(profileRow.cover_path)),
          email: nonEmptyString(profileRow.email),
          logoUrl: getSalonProfileMediaUrl(nonEmptyString(profileRow.logo_path)),
          name: nonEmptyString(profileRow.name) ?? "Salon",
          phone: nonEmptyString(profileRow.phone),
          publicProfileEnabled: booleanValue(
            profileRow.public_discovery_enabled,
            false,
          ),
          salonId: cleanUuid(profileRow.salon_id) ?? "",
          state: nonEmptyString(profileRow.state),
          tagline: nonEmptyString(profileRow.tagline),
          website: nonEmptyString(profileRow.website),
        }
      : null,
    serviceMap,
    services,
    settings: parseSettings(row.settings),
    staff: asArray(row.staff)
      .map((item) => {
        const staff = asRecord(item);
        const id = cleanUuid(staff.id);

        if (!id) {
          return null;
        }

        return {
          avatarUrl: getStaffProfileAvatarUrl({
            accountAvatarUrl: nonEmptyString(staff.account_avatar_url),
            staffProfilePhotoPath: nonEmptyString(staff.avatar_path),
          }),
          bio: nonEmptyString(staff.bio),
          displayName: nonEmptyString(staff.display_name) ?? "Professional",
          id,
          jobTitle: nonEmptyString(staff.job_title),
          specialties: asArray(staff.specialties).filter(
            (value): value is string => typeof value === "string" && value.trim().length > 0,
          ),
        } satisfies PublicBookingStaff;
      })
      .filter((item): item is PublicBookingStaff => Boolean(item)),
    state:
      state === "not_public" ||
      state === "booking_disabled" ||
      state === "ready"
        ? state
        : "not_found",
    timeBlocks: asArray(row.time_blocks)
      .map((item) => {
        const block = asRecord(item);
        const startsAt = toIso(block.starts_at);
        const endsAt = toIso(block.ends_at);

        if (!startsAt || !endsAt) {
          return null;
        }

        return {
          endsAt,
          staffId: cleanUuid(block.staff_id),
          startsAt,
        } satisfies TimeBlockRow;
      })
      .filter((item): item is TimeBlockRow => Boolean(item)),
  };
}

async function loadRawContext(salonId: string, options?: { includeContentOptions?: boolean; metadataOnly?: boolean; contentId?: string | null; rangeDate?: string | null }) {
  const supabase = createSupabaseServerClient();

  if (!supabase) {
    throw new Error("This feature is temporarily unavailable. Please try again later.");
  }

  const now = new Date();
  // A selected salon date only needs nearby conflicts, not the whole booking window.
  // UTC padding covers all salon offsets and conflicts crossing local midnight.
  const rangeDate = options?.metadataOnly ? null : cleanDate(options?.rangeDate);
  const rangeAnchor = rangeDate ? new Date(`${rangeDate}T00:00:00Z`) : null;
  const signal = getReadAbortSignal();
  if (signal?.aborted) throw signal.reason ?? new DOMException("Read cancelled", "AbortError");
  const range = {
    p_range_end: options?.metadataOnly ? new Date(now.getTime() + 1).toISOString() : rangeAnchor ? addDays(rangeAnchor, 2).toISOString() : addDays(now, MAX_PUBLIC_SLOT_DAYS + 1).toISOString(),
    p_range_start: rangeAnchor ? addDays(rangeAnchor, -1).toISOString() : now.toISOString(),
    target_salon_id: salonId,
  };
  // Only the server-side planner reads balances. This RPC calls the original
  // public visibility checks and returns only online staff in this salon.
  const contextRead = options?.metadataOnly
    ? supabase.rpc("get_public_booking_context", range)
    : marketServiceClient().rpc("get_booking_opportunity_context", range);
  const [{ data, error }, contentOptions, operating] = await Promise.all([signal ? contextRead.abortSignal(signal) : contextRead, options?.includeContentOptions === false ? Promise.resolve([]) : loadPublicContentBookingOptions([salonId], options?.contentId), getPublicSalonOperatingHours(salonId)]);
  if (signal?.aborted) throw signal.reason ?? new DOMException("Read cancelled", "AbortError");

  if (error) {
    console.error("Public booking context RPC failed", {
      code: error.code,
      details: error.details,
      hint: error.hint,
      message: error.message,
      salonId,
    });
    throw new Error("Online booking is temporarily unavailable.");
  }

  const context = parseContextPayload(data);
  if (context.state === "ready" && !operating) throw new Error("Salon availability could not load. Please try again.");
  if (operating) context.operating = { ...operating, lifecycleStatus: operating.status.kind === "permanently_closed" ? "permanently_closed" : "active" };

  context.contentOptions = contentOptions;

  // Reuse public content already linked to this exact service in this salon.
  // Never substitute the salon cover or an unrelated content/service image.
  for (const service of context.services ?? []) {
    service.imageUrl = (context.looks ?? []).find(look => look.serviceId === service.id && look.imageUrl)?.imageUrl ??
      contentOptions.find(option => option.salonId === salonId && option.primaryServiceId === service.id &&
        (option.sourceType === "salon_profile_look" || option.sourceType === "salon_profile_update") && option.imageUrl)?.imageUrl ?? null;
  }

  return context;
}

function unavailablePage(
  state: PublicBookingPageState,
  title: string,
  message: string,
  context?: Partial<PublicBookingPageData>,
): PublicBookingPageData {
  return {
    initialSelection: {
      addOnSelections: [],
      addOnServiceIds: [],
      date: formatDateInTimeZone(new Date(), "America/Chicago"),
      initialStep: 0,
      inspiration: null,
      lookId: null,
      serviceId: null,
      serviceIds: [],
      source: "public_profile",
      staffId: null,
      staffMode: "any",
    },
    currentUser: null,
    looks: [],
    readiness: [],
    salon: null,
    services: [],
    settings: null,
    slots: [],
    staff: [],
    staffByService: {},
    ...context,
    message,
    state,
    title,
  };
}

function staffByService(context: RawContext) {
  const visibleStaffIds = new Set(context.staff.map((staff) => staff.id));
  const result: Record<string, string[]> = {};

  for (const assignment of context.assignments) {
    if (!visibleStaffIds.has(assignment.staffId) || !context.serviceMap.has(assignment.serviceId)) {
      continue;
    }

    result[assignment.serviceId] ??= [];

    if (!result[assignment.serviceId].includes(assignment.staffId)) {
      result[assignment.serviceId].push(assignment.staffId);
    }
  }

  return result;
}

function readinessForContext(context: RawContext): PublicBookingReadinessItem[] {
  const byService = staffByService(context);
  const hasBookableService = context.services.some(
    (service) => !service.isAddOnOnly && (byService[service.id] ?? []).length > 0,
  );

  return [
    {
      complete: Boolean(context.profile),
      id: "profile",
      label: "Public profile is published",
    },
    {
      complete: Boolean(context.settings && isValidTimeZone(context.settings.timezoneIana)),
      id: "timezone",
      label: "Booking timezone is valid",
    },
    {
      complete: hasBookableService,
      id: "services",
      label: "At least one active service has an online professional",
    },
    {
      complete: context.availabilityRules.some((rule) => rule.ruleType === "working"),
      id: "availability",
      label: "Future working hours are configured",
    },
  ];
}

/** Public promotion links use the booking page's own metadata/readiness gate.
 * This confirms that the wizard can open, not that a particular slot is free.
 */
export async function getPublicBookingReadiness(salonIdInput: string): Promise<boolean> {
  const salonId = cleanUuid(salonIdInput);
  if (!salonId) return false;
  const context = await loadRawContext(salonId, { includeContentOptions: false, metadataOnly: true });
  return context.state === "ready" && Boolean(context.settings)
    && readinessForContext(context).every((item) => item.complete);
}

function serviceAssignment(context: RawContext, serviceId: string, staffId: string) {
  return context.assignments.find(
    (assignment) => assignment.serviceId === serviceId && assignment.staffId === staffId,
  );
}

function availabilityRulesForStaff(
  context: RawContext,
  staffId: string,
  ruleType: AvailabilityRuleRow["ruleType"],
  date: string,
) {
  // Match booking_staff_available. Only an effective shift on this weekday
  // replaces shared hours. Shared and personal breaks always apply together.
  const day = dayOfWeek(date);
  const rules = context.availabilityRules.filter((rule) =>
    rule.ruleType === ruleType && (!rule.staffId || rule.staffId === staffId) &&
    rule.dayOfWeek === day &&
    (!rule.effectiveStartDate || rule.effectiveStartDate <= date) &&
    (!rule.effectiveEndDate || rule.effectiveEndDate >= date),
  );
  if (ruleType === "break") return rules;
  const staffRules = rules.filter((rule) => rule.staffId === staffId);
  return staffRules.length ? staffRules : rules;
}

function eligibleStaffIds(context: RawContext, serviceId: string) {
  const staffIds = staffByService(context)[serviceId] ?? [];
  return staffIds.filter((staffId) => context.staff.some((staff) => staff.id === staffId));
}

function staffCanPerformLines(context: RawContext, lines: DraftLine[], staffId: string) {
  return lines.every((line) => Boolean(serviceAssignment(context, line.service.id, staffId)));
}

function groupStaffChoice(request: PublicBookingSlotRequest, index: number, anyProfessionalEnabled: boolean) {
  const mode = request.staffMode ?? "any";
  const staffId = mode === "split" ? cleanUuid(request.lineStaffIds?.[index])
    : mode === "specific" || !anyProfessionalEnabled ? cleanUuid(request.staffId) : null;
  return { staffId, automatic: !staffId && mode !== "specific" && anyProfessionalEnabled };
}

function normalizedPrimaryServices(
  context: RawContext,
  request: PublicBookingSlotRequest,
): PublicBookingService[] {
  const rawIds =
    request.serviceIds && request.serviceIds.length > 0
      ? request.serviceIds
      : request.serviceId
        ? [request.serviceId]
        : [];
  const services: PublicBookingService[] = [];

  for (const rawId of rawIds) {
    const serviceId = cleanUuid(rawId);
    const service = serviceId ? context.serviceMap.get(serviceId) : null;

    if (
      service &&
      !service.isAddOnOnly &&
      !services.some((item) => item.id === service.id)
    ) {
      services.push(service);
    }
  }

  return services;
}

function normalizedAddOnSelections(
  context: RawContext,
  primaryServices: PublicBookingService[],
  request: PublicBookingSlotRequest,
) {
  const primaryIds = new Set(primaryServices.map((service) => service.id));
  const selections: PublicBookingAddOnSelection[] = [];
  const requestedSelections =
    request.addOnSelections && request.addOnSelections.length > 0
      ? request.addOnSelections
      : primaryServices.length === 1
        ? (request.addOnServiceIds ?? []).map((serviceId) => ({
            parentServiceId: primaryServices[0]?.id ?? "",
            serviceId,
          }))
        : [];

  for (const selection of requestedSelections) {
    if (selections.length >= MAX_SELECTED_ADD_ONS) {
      break;
    }

    const parentServiceId = cleanUuid(selection.parentServiceId);
    const addOnServiceId = cleanUuid(selection.serviceId);
    const parent = parentServiceId ? context.serviceMap.get(parentServiceId) : null;
    const addOn = addOnServiceId ? context.serviceMap.get(addOnServiceId) : null;

    if (
      !parentServiceId ||
      !addOnServiceId ||
      !parent ||
      !addOn ||
      !primaryIds.has(parentServiceId) ||
      primaryIds.has(addOnServiceId) ||
      !parent.addOnIds.includes(addOnServiceId) ||
      selections.some(
        (item) =>
          item.parentServiceId === parentServiceId &&
          item.serviceId === addOnServiceId,
      )
    ) {
      continue;
    }

    selections.push({
      parentServiceId,
      serviceId: addOnServiceId,
    });
    if (addOn.addOnGroup === "one" && selections.some(item => item.parentServiceId === parentServiceId &&
      item.serviceId !== addOnServiceId && context.serviceMap.get(item.serviceId)?.addOnGroup === "one")) {
      throw new Error("Choose at most one add-on from the single-choice group.");
    }
  }

  return selections;
}

function selectionLines(
  context: RawContext,
  request: PublicBookingSlotRequest,
): DraftLine[] {
  const primaryServices = normalizedPrimaryServices(context, request);

  if (primaryServices.length === 0) {
    return [];
  }

  const addOnSelections = normalizedAddOnSelections(
    context,
    primaryServices,
    request,
  );
  const lines: DraftLine[] = [];

  for (const service of primaryServices) {
    lines.push({ lineType: "service", parentServiceId: null, service });

    for (const selection of addOnSelections) {
      if (selection.parentServiceId !== service.id) {
        continue;
      }

      const addOn = context.serviceMap.get(selection.serviceId);

      if (addOn) {
        lines.push({
          lineType: "add_on",
          parentServiceId: service.id,
          service: addOn,
        });
      }
    }
  }

  return lines;
}

function lineAvailable(input: {
  assignment: AssignmentRow;
  context: RawContext;
  endMs: number;
  ignoreBookingId?: string | null;
  staffId: string;
  startMs: number;
}) {
  const settings = input.context.settings;

  if (!settings) {
    return false;
  }

  const start = new Date(input.startMs);
  const end = new Date(input.endMs);
  const localStart = timeZoneParts(start, settings.timezoneIana);
  const localEnd = timeZoneParts(end, settings.timezoneIana);

  const { effectiveStartDate, effectiveEndDate } = input.assignment;
  if (localStart.date !== localEnd.date ||
    (effectiveStartDate && localStart.date < effectiveStartDate) ||
    (effectiveEndDate && localStart.date > effectiveEndDate)) {
    return false;
  }

  if (input.context.operating && !salonBookingIntervalAvailable({
    startAt: start.toISOString(), endAt: end.toISOString(), operating: input.context.operating,
    fallbackHours: input.context.availabilityRules.filter(rule => rule.ruleType === "working" &&
      (!rule.effectiveStartDate || rule.effectiveStartDate <= localStart.date) && (!rule.effectiveEndDate || rule.effectiveEndDate >= localStart.date))
      .map(rule => ({ dayOfWeek: rule.dayOfWeek, opensAtLocal: rule.startsAtLocal, closesAtLocal: rule.endsAtLocal })),
  })) return false;
  const isWorking = availabilityRulesForStaff(input.context, input.staffId, "working", localStart.date).some(
    (rule) =>
      timeToMinutes(rule.startsAtLocal) <= localStart.minutes &&
      timeToMinutes(rule.endsAtLocal) >= localEnd.minutes,
  );

  if (!isWorking) {
    return false;
  }

  const hasBreak = availabilityRulesForStaff(input.context, input.staffId, "break", localStart.date).some(
    (rule) =>
      timeToMinutes(rule.startsAtLocal) < localEnd.minutes &&
      timeToMinutes(rule.endsAtLocal) > localStart.minutes,
  );

  if (hasBreak) {
    return false;
  }

  const overlaps = (startsAt: string, endsAt: string) =>
    new Date(startsAt).getTime() < input.endMs &&
    new Date(endsAt).getTime() > input.startMs;
  const hasBlock = input.context.timeBlocks.some(
    (block) =>
      (!block.staffId || block.staffId === input.staffId) &&
      overlaps(block.startsAt, block.endsAt),
  );

  if (hasBlock) {
    return false;
  }

  return !input.context.busyLines.some(
    (line) =>
      line.staffId === input.staffId &&
      line.bookingId !== input.ignoreBookingId &&
      overlaps(line.startsAt, line.endsAt),
  );
}

// Mirror booking_opportunity_choose. Every eligible person earns the same
// fraction, so rank before crediting it. PostgreSQL rounds ties away from zero.
function compareOpportunity(a: string, b: string, balances: ReadonlyMap<string, number>, last: string | null) {
  const score = (id: string) => {
    const value = balances.get(id) ?? 0;
    return Math.sign(value) * Math.round(Math.abs(value) * 1e9);
  };
  const side = (id: string) => last && id <= last ? 1 : 0;
  return score(b) - score(a) || side(a) - side(b) || a.localeCompare(b);
}

// Build assignments and quotes once per request, before scanning possible starts.
// selectionLines places each main service immediately before its selected extras.
function slotGroups(context: RawContext, request: PublicBookingSlotRequest) {
  const settings = context.settings;
  if (!settings) return [];
  const lines = selectionLines(context, request);
  const groups = [];
  for (let index = 0; index < lines.length;) {
    const first = index++;
    while (lines[index]?.lineType === "add_on") index++;
    const group = lines.slice(first, index);
    const choice = groupStaffChoice(request, first, settings.anyProfessionalEnabled);
    if (!choice.automatic && !choice.staffId) return [];
    const candidates = context.staff
      .filter(staff => !choice.staffId || staff.id === choice.staffId)
      .flatMap(staff => {
        const quotes = [];
        let offsetMs = 0;
        for (const line of group) {
          const assignment = serviceAssignment(context, line.service.id, staff.id);
          if (!assignment) return [];
          const duration = assignment.customDurationMinutes ?? line.service.durationMinutes;
          const startOffset = offsetMs;
          offsetMs += (duration + settings.defaultCleanupBufferMinutes) * 60_000;
          quotes.push({
            assignment, line, duration, startOffset, endOffset: offsetMs,
            price: assignment.customPrice ?? line.service.basePrice,
          });
        }
        return [{ staff, quotes, totalMs: offsetMs }];
      })
      .sort((a, b) => compareOpportunity(a.staff.id, b.staff.id,
        context.staffCycle.balances, context.staffCycle.lastStaffId));
    if (!candidates.length) return [];
    groups.push({ automatic: choice.automatic, candidates });
  }
  return groups;
}

function buildSlotPlan(
  context: RawContext,
  groups: ReturnType<typeof slotGroups>,
  startMs: number,
  options: SlotBuildOptions,
): PublicBookingSlot | null {
  const settings = context.settings;
  if (!settings) return null;
  const slotLines: PublicBookingSlotLine[] = [];
  let cursorMs = startMs;
  // Virtual balances belong to this start only. Viewing another time must
  // never spend credit; only the locked database writer advances the salon.
  let last = context.staffCycle.lastStaffId;
  const balances = new Map(context.staffCycle.balances);
  type Candidate = (typeof groups)[number]["candidates"][number];
  const valid = (candidate: Candidate, at: number) =>
    candidate.quotes.every(({ assignment, startOffset, endOffset }) =>
      lineAvailable({
        assignment, context, ignoreBookingId: options.ignoreBookingId, staffId: candidate.staff.id,
        startMs: at + startOffset, endMs: at + endOffset,
      }),
    );

  // Equal start times share the same remaining choices. Count a professional
  // only if their duration leaves a feasible continuation for this visit.
  const suffix = new Map<string, boolean>();
  function canFinish(index: number, at: number): boolean {
    if (index === groups.length) return true;
    const key = index + ":" + at;
    const known = suffix.get(key);
    if (known !== undefined) return known;
    const possible = groups[index].candidates.some(candidate =>
      valid(candidate, at) && canFinish(index + 1, at + candidate.totalMs));
    suffix.set(key, possible);
    return possible;
  }

  for (const [index, { automatic, candidates }] of groups.entries()) {
    const final = index === groups.length - 1;
    const ordered = index === 0 || !automatic ? candidates : [...candidates].sort((a, b) =>
      compareOpportunity(a.staff.id, b.staff.id, balances, last));
    // For the last service the top feasible candidate suffices. No later
    // choice depends on the denominator and daily slot grids stay cheap.
    const eligible = final ? [] : ordered.filter(candidate =>
      valid(candidate, cursorMs) && canFinish(index + 1, cursorMs + candidate.totalMs));
    const winner = final ? ordered.find(candidate => valid(candidate, cursorMs)) : eligible[0];
    if (!winner) return null;
    const { staff, quotes, totalMs } = winner;
    if (automatic && eligible.length > 1) {
      const share = 1 / eligible.length;
      for (const { staff: { id } } of eligible) {
        balances.set(id, (balances.get(id) ?? 0) + share - Number(id === staff.id));
      }
      last = staff.id;
    }

    for (const { line, duration, price, startOffset, endOffset } of quotes) {
      slotLines.push({
        showDurationOnBooking: line.service.showDurationOnBooking !== false,
        cleanupBufferMinutes: settings.defaultCleanupBufferMinutes,
        displayOrder: slotLines.length,
        durationMinutes: duration,
        endAt: new Date(cursorMs + endOffset).toISOString(),
        lineType: line.lineType,
        parentServiceId: line.parentServiceId,
        serviceId: line.service.id,
        serviceName: line.service.name,
        staffId: staff.id,
        staffName: staff.displayName,
        startAt: new Date(cursorMs + startOffset).toISOString(),
        unitPrice: price,
      });
    }
    cursorMs += totalMs;
  }

  const startAt = new Date(startMs).toISOString();
  return {
    date: formatDateInTimeZone(new Date(startMs), settings.timezoneIana),
    endAt: new Date(cursorMs).toISOString(),
    label: slotLabel(startAt, settings.timezoneIana),
    lines: slotLines,
    startAt,
  };
}

function candidateStartsForDate(
  context: RawContext,
  firstGroup: ReturnType<typeof slotGroups>[number],
  date: string,
) {
  const settings = context.settings;
  if (!settings) return [];
  const starts = new Set<number>();

  for (const { staff } of firstGroup.candidates) {
    for (const rule of availabilityRulesForStaff(context, staff.id, "working", date)) {
      const startIso = zonedDateTimeToUtcIso({
        date,
        time: rule.startsAtLocal.slice(0, 5),
        timeZone: settings.timezoneIana,
      });
      const endIso = zonedDateTimeToUtcIso({
        date,
        time: rule.endsAtLocal.slice(0, 5),
        timeZone: settings.timezoneIana,
      });

      if (!startIso || !endIso) {
        continue;
      }

      const endMs = new Date(endIso).getTime();
      let cursorMs = new Date(startIso).getTime();

      while (cursorMs < endMs) {
        starts.add(cursorMs);
        cursorMs += settings.slotIntervalMinutes * 60_000;
      }
    }
  }

  return [...starts].sort((left, right) => left - right);
}

export function generatePublicBookingSlots(
  context: RawContext,
  request: PublicBookingSlotRequest,
  options: SlotBuildOptions = {},
) {
  const settings = context.settings;

  if (!settings) {
    return [];
  }

  const groups = slotGroups(context, request);
  if (!groups.length) return [];
  const targetMs = options.targetStart === undefined ? null : Date.parse(options.targetStart);
  const now = new Date();
  const horizonDays = Math.min(
    MAX_PUBLIC_SLOT_DAYS,
    Math.max(
      1,
      Math.round(options.horizonDays ?? settings.maximumAdvanceWindowDays),
    ),
  );
  const earliestMs = now.getTime() + settings.minimumLeadTimeMinutes * 60_000;
  const latestMs = now.getTime() + (settings.onlineBookingWindowEnabled
    ? settings.maximumAdvanceWindowDays : horizonDays) * 24 * 60 * 60_000;
  const today = formatDateInTimeZone(now, settings.timezoneIana);
  const requestedDate = cleanDate(request.date);
  const dates = requestedDate
    ? [requestedDate]
    : Array.from(
        {
          length: horizonDays + 1,
        },
        // Calendar dates must advance by day even across 23/25-hour DST days.
        (_, index) => new Date(Date.parse(`${today}T12:00:00Z`) + index * 86_400_000).toISOString().slice(0, 10),
      );
  const slots: PublicBookingSlot[] = [];

  for (const date of dates) {
    for (const startMs of candidateStartsForDate(context, groups[0], date)) {
      // A direct confirmation must still be on the salon's actual slot grid.
      if (targetMs !== null && startMs !== targetMs) continue;
      if (startMs <= now.getTime() || startMs < earliestMs ||
        ((settings.onlineBookingWindowEnabled || !requestedDate) && startMs > latestMs)) {
        continue;
      }

      const slot = buildSlotPlan(context, groups, startMs, options);
      if (!slot) continue;
      slots.push(slot);
      if (targetMs !== null || (options.limit !== undefined && slots.length >= options.limit)) return slots;
    }

    // The picker displays one salon day. Return every start on that day,
    // including late shifts even at five-minute intervals. Hints still stop at one.
    if (slots.length) break;
  }

  return slots;
}

function inspirationParam(params: PublicBookingSearchParams) {
  return (
    cleanUuid(singleParam(params.inspiration)) ??
    cleanUuid(singleParam(params.lookId))
  );
}

function lookServiceEligible(context: RawContext, look: PublicBookingLook | null) {
  if (!look?.serviceId) {
    return false;
  }

  const service = context.serviceMap.get(look.serviceId);

  return Boolean(
    service &&
      !service.isAddOnOnly &&
      eligibleStaffIds(context, service.id).length > 0,
  );
}

function buildInspiration(input: {
  id: string;
  look: PublicBookingLook | null;
  serviceEligible: boolean;
  staffEligible: boolean;
  staffId: string | null;
}): PublicBookingInspiration {
  const { id, look, serviceEligible, staffEligible, staffId } = input;

  if (!look) {
    return {
      addOnSelections: [],
      additionalServiceIds: [],
      bookingNote: null,
      caption: null,
      contentType: "look",
      id,
      imageUrl: null,
      message: "This look is no longer available for public booking.",
      originalServiceId: null,
      originalServiceName: null,
      originalStaffId: null,
      originalStaffName: null,
      readinessState: "invalid",
      serviceId: null,
      serviceName: null,
      sourceType: "salon_profile_look",
      staffId: null,
      staffName: null,
      status: "unavailable",
      title: "Look unavailable",
    };
  }

  if (!serviceEligible) {
    return {
      addOnSelections: [],
      additionalServiceIds: [],
      bookingNote: look.bookingNote,
      caption: look.caption,
      contentType: "look",
      id: look.id,
      imageUrl: look.imageUrl,
      message:
        "The original service for this look is no longer available. Choose another service to continue.",
      originalServiceId: look.serviceId,
      originalServiceName: look.serviceName,
      originalStaffId: look.recommendedStaffId,
      originalStaffName: look.recommendedStaffName,
      readinessState: "invalid",
      serviceId: null,
      serviceName: null,
      sourceType: "salon_profile_look",
      staffId: null,
      staffName: null,
      status: "service_unavailable",
      title: look.title,
    };
  }

  if (look.recommendedStaffId && !staffEligible) {
    return {
      addOnSelections: [],
      additionalServiceIds: [],
      bookingNote: look.bookingNote,
      caption: look.caption,
      contentType: "look",
      id: look.id,
      imageUrl: look.imageUrl,
      message: "This look's credited professional is not available online for the selected service.",
      originalServiceId: look.serviceId,
      originalServiceName: look.serviceName,
      originalStaffId: look.recommendedStaffId,
      originalStaffName: look.recommendedStaffName,
      readinessState: "service_ready",
      serviceId: look.serviceId,
      serviceName: look.serviceName,
      sourceType: "salon_profile_look",
      staffId: null,
      staffName: null,
      status: "staff_unavailable",
      title: look.title,
    };
  }

  return {
    addOnSelections: [],
    additionalServiceIds: [],
    bookingNote: look.bookingNote,
    caption: look.caption,
    contentType: "look",
    id: look.id,
      imageUrl: look.imageUrl,
      message: null,
      originalServiceId: look.serviceId,
      originalServiceName: look.serviceName,
      originalStaffId: look.recommendedStaffId,
      originalStaffName: look.recommendedStaffName,
      readinessState: "quick_ready",
    serviceId: look.serviceId,
    serviceName: look.serviceName,
    sourceType: "salon_profile_look",
    staffId,
    staffName: look.recommendedStaffName,
    status: "ready",
    title: look.title,
  };
}

function contentOptionForInspiration(
  context: RawContext,
  inspirationId: string | null,
) {
  if (!inspirationId) {
    return null;
  }

  return (
    context.contentOptions.find((option) => option.contentId === inspirationId) ??
    null
  );
}

function addOnSelectionsFromOption(
  context: RawContext,
  primaryServiceIds: string[],
  option: PublicContentBookingOption,
): PublicBookingAddOnSelection[] {
  const primaryServices = primaryServiceIds
    .map((id) => context.serviceMap.get(id))
    .filter((service): service is PublicBookingService => Boolean(service));

  return normalizedAddOnSelections(context, primaryServices, {
    addOnSelections: option.addOns.map((addOn) => ({
      parentServiceId: addOn.parentServiceId ?? "",
      serviceId: addOn.serviceId,
    })),
  });
}

function buildContentInspiration(input: {
  addOnSelections: PublicBookingAddOnSelection[];
  additionalServiceIds: string[];
  message: string | null;
  option: PublicContentBookingOption;
  serviceId: string | null;
  staffId: string | null;
  staffName: string | null;
  status: PublicBookingInspirationStatus;
}): PublicBookingInspiration {
  const {
    addOnSelections,
    additionalServiceIds,
    message,
    option,
    serviceId,
    staffId,
    staffName,
    status,
  } = input;

  return {
    addOnSelections,
    additionalServiceIds,
    bookingNote: option.bookingNote,
    caption: option.caption,
    contentType: option.contentType,
    id: option.contentId,
    imageUrl: option.imageUrl,
    message,
    originalServiceId: option.primaryServiceId,
    originalServiceName: option.primaryServiceName,
    originalStaffId: option.creditedStaffId,
    originalStaffName: option.creditedStaffName,
    readinessState: option.readinessState,
    serviceId,
    serviceName: serviceId ? option.primaryServiceName : null,
    sourceType: option.sourceType,
    staffId,
    staffName: staffId ? staffName : null,
    status,
    title: option.title,
  };
}

function normalizeInitialSelection(
  context: RawContext,
  params: PublicBookingSearchParams,
): PublicBookingInitialSelection {
  const settings = context.settings;
  const source = cleanSource(singleParam(params.source));
  const inspirationId = inspirationParam(params);
  const option = contentOptionForInspiration(context, inspirationId);

  if (inspirationId && option) {
    const primaryService =
      option.primaryServiceId &&
      context.serviceMap.has(option.primaryServiceId) &&
      !context.serviceMap.get(option.primaryServiceId)?.isAddOnOnly &&
      eligibleStaffIds(context, option.primaryServiceId).length > 0
        ? context.serviceMap.get(option.primaryServiceId) ?? null
        : null;
    const additionalServiceIds = primaryService
      ? option.additionalServices
          .map((service) => service.serviceId)
          .filter(
            (serviceId) =>
              context.serviceMap.has(serviceId) &&
              !context.serviceMap.get(serviceId)?.isAddOnOnly &&
              eligibleStaffIds(context, serviceId).length > 0,
          )
      : [];
    const serviceIds = primaryService
      ? [
          primaryService.id,
          ...additionalServiceIds.filter((id) => id !== primaryService.id),
        ]
      : [];
    const addOnSelections = primaryService
      ? addOnSelectionsFromOption(context, serviceIds, option)
      : [];
    const recipeIncomplete = Boolean(primaryService && (additionalServiceIds.length !== option.additionalServices.length || addOnSelections.length !== option.addOns.length));
    const staffCandidate = option.creditedStaffId;
    const selectionLinesForStaff = selectionLines(context, {
      addOnSelections,
      serviceIds,
    });
    const professionalOnlyStaffValid = Boolean(
      option.readinessState === "professional_ready" &&
        staffCandidate &&
        context.staff.some((staff) => staff.id === staffCandidate),
    );
    const staffEligible = Boolean(
      staffCandidate &&
        (selectionLinesForStaff.length > 0
          ? staffCanPerformLines(context, selectionLinesForStaff, staffCandidate)
          : professionalOnlyStaffValid),
    );
    const staffId = staffEligible ? staffCandidate : null;
    const timezone = settings?.timezoneIana ?? "America/Chicago";
    const date =
      cleanDate(singleParam(params.date)) ??
      formatDateInTimeZone(new Date(), timezone);
    const originalServiceMissing =
      (option.primaryServiceId !== null && primaryService === null) || recipeIncomplete;
    const status: PublicBookingInspirationStatus = originalServiceMissing
      ? "service_unavailable"
      : option.primaryServiceId && option.creditedStaffId && !staffEligible
        ? "staff_unavailable"
        : primaryService
          ? "ready"
          : "inspiration_only";
    const inspiration = buildContentInspiration({
      addOnSelections,
      additionalServiceIds,
      message:
        status === "service_unavailable"
          ? "One or more services for this look are no longer available. Review your services to continue."
          : status === "ready" || status === "inspiration_only"
          ? option.readinessState === "inspiration_only"
            ? "Choose services and a professional. We'll keep this inspiration attached to your appointment."
            : null
          : option.readinessMessage,
      option,
      serviceId: primaryService?.id ?? null,
      staffId,
      staffName: option.creditedStaffName,
      status,
    });
    const staffMode = staffId
      ? "specific"
      : settings?.anyProfessionalEnabled === false
        ? "specific"
        : "any";
    const initialStep = serviceIds.length > 0 && !recipeIncomplete ? (staffId ? 2 : 1) : 0;

    return {
      addOnSelections,
      addOnServiceIds: addOnSelections.map((selection) => selection.serviceId),
      date,
      initialStep,
      inspiration,
      lookId: option.sourceType === "salon_profile_look" ? option.contentId : null,
      serviceId: primaryService?.id ?? null,
      serviceIds,
      source,
      staffId,
      staffMode,
    };
  }

  const look = inspirationId
    ? context.looks.find((item) => item.id === inspirationId) ?? null
    : null;
  const hasInspiration = Boolean(inspirationId);
  const requestedServiceIds = hasInspiration ? [] : publicBookingLinkServiceIds(params.serviceIds ?? params.serviceId);
  const requestedServiceId = requestedServiceIds[0] ?? null;
  const requestedStaffId = hasInspiration ? null : cleanUuid(singleParam(params.staffId));
  const inspirationServiceEligible = lookServiceEligible(context, look);
  let serviceId = hasInspiration
    ? inspirationServiceEligible
      ? look?.serviceId ?? null
      : null
    : (requestedServiceId &&
      context.serviceMap.has(requestedServiceId) &&
      !context.serviceMap.get(requestedServiceId)?.isAddOnOnly
        ? requestedServiceId
        : null);
  let serviceIds = hasInspiration ? (serviceId ? [serviceId] : []) : requestedServiceIds.every(id => context.serviceMap.has(id))
    ? normalizedPrimaryServices(context, { serviceIds: requestedServiceIds }).map(service => service.id) : [];
  let addOnSelections: PublicBookingAddOnSelection[] = [];
  if (!hasInspiration && serviceIds.length) {
    const primary = serviceIds.map(id => context.serviceMap.get(id)!);
    const linked = requestedServiceIds.filter(id => context.serviceMap.get(id)?.isAddOnOnly).flatMap(id => {
      const parents = primary.filter(service => service.addOnIds.includes(id));
      return parents.length === 1 ? [{ parentServiceId: parents[0].id, serviceId: id }] : [];
    });
    try { addOnSelections = normalizedAddOnSelections(context, primary, { addOnSelections: linked }); }
    catch { serviceIds = []; }
  }
  const serviceStaff = serviceId ? eligibleStaffIds(context, serviceId) : [];
  // A personal link keeps its professional even if an old service link is no longer eligible.
  const requestedStaffAvailable = Boolean(requestedStaffId && context.staff.some(staff => staff.id === requestedStaffId));
  if (requestedStaffAvailable && [...serviceIds, ...addOnSelections.map(item => item.serviceId)].some(id => !eligibleStaffIds(context, id).includes(requestedStaffId!))) {
    serviceIds = []; addOnSelections = [];
  }
  serviceId = serviceIds[0] ?? null;
  const inspirationStaffEligible = Boolean(
    look?.recommendedStaffId && serviceStaff.includes(look.recommendedStaffId),
  );
  const staffId =
    requestedStaffId && requestedStaffAvailable
      ? requestedStaffId
      : look?.recommendedStaffId && inspirationStaffEligible
        ? look.recommendedStaffId
        : null;
  const timezone = settings?.timezoneIana ?? "America/Chicago";
  const date = cleanDate(singleParam(params.date)) ?? formatDateInTimeZone(new Date(), timezone);
  const inspiration = inspirationId
    ? buildInspiration({
        id: inspirationId,
        look,
        serviceEligible: inspirationServiceEligible,
        staffEligible: inspirationStaffEligible,
        staffId,
      })
    : null;
  const staffMode = staffId
    ? "specific"
    : settings?.anyProfessionalEnabled === false
      ? "specific"
      : "any";
  const initialStep =
    inspiration && serviceId
      ? staffId || settings?.anyProfessionalEnabled !== false
        ? 2
        : 1
      : requestedServiceIds.length && serviceIds.length ? staffId ? 2 : 1 : 0;

  return {
    addOnSelections,
    addOnServiceIds: addOnSelections.map(item => item.serviceId),
    date,
    initialStep,
    inspiration,
    lookId: look?.id ?? null,
    serviceId,
    serviceIds,
    source,
    staffId,
    staffMode,
  };
}

async function loadBookingAccount() {
  const authenticatedSupabase = await createAuthenticatedSupabaseServerClient();
  const profile = authenticatedSupabase ? await getCurrentKingUser() : null;
  if (!profile) return { authenticatedSupabase, currentUser: null };
  // Auth reads are shared with getCurrentKingUser inside the request. Resolve
  // missing contact without writing a profile or invoking a history claim.
  const saved = bookingAccountContact(profile);
  const identity = !saved.phone || !saved.email ? await getSupabaseAuthUser() : null;
  const contact = bookingAccountContact(profile, identity);
  return { authenticatedSupabase, currentUser: { ...profile, ...contact } };
}

export async function getPublicBookingPageData(
  salonIdInput: string,
  params: PublicBookingSearchParams,
  options?: { deferAvailability?: boolean; resolveKnownAvailability?: boolean },
): Promise<PublicBookingPageData> {
  const salonId = cleanUuid(salonIdInput);

  if (!salonId) {
    return unavailablePage(
      "not_found",
      "Salon not found",
      "This booking link is not valid.",
    );
  }

  const [context, currentUser, bookingPolicy, bookingDeposit] = await Promise.all([
    loadRawContext(salonId, { includeContentOptions: Boolean(inspirationParam(params)), metadataOnly: options?.deferAvailability && !options.resolveKnownAvailability, contentId: inspirationParam(params), rangeDate: cleanDate(singleParam(params.date)) ?? toIso(singleParam(params.startAt))?.slice(0, 10) }),
    loadBookingAccount().then(account => account.currentUser),
    (async () => { const client = await createSupabaseServerClient(); if (!client) return null; const { data } = await client.rpc("public_booking_policy", { p_salon: salonId }); return typeof data === "string" ? data : null; })(),
    publicBookingDeposit(salonId),
  ]);
  const initialSelection = normalizeInitialSelection(context, params);
  const requestedStart = toIso(singleParam(params.startAt));
  initialSelection.dateExplicit = Boolean(requestedStart || cleanDate(singleParam(params.date)));
  if (requestedStart && context.settings) initialSelection.date = formatDateInTimeZone(new Date(requestedStart), context.settings.timezoneIana);
  const readiness = readinessForContext(context);
  const byService = staffByService(context);
  const directStaffId = !inspirationParam(params) ? singleParam(params.staffId) : null;
  const staffLink = directStaffId ? {
    staffId: cleanUuid(directStaffId) ?? "",
    available: context.staff.some(staff => staff.id === cleanUuid(directStaffId)) &&
      context.services.some(service => !service.isAddOnOnly && (byService[service.id] ?? []).includes(cleanUuid(directStaffId) ?? "")),
  } : undefined;
  const base = {
    staffLink,
    currentUser: currentUser
      ? {
          avatarUrl: currentUser.avatar_url,
          displayName: currentUser.display_name,
          email: currentUser.email,
          firstName: currentUser.first_name,
          id: currentUser.id,
          lastName: currentUser.last_name,
          phone: currentUser.phone,
        }
      : null,
    bookingPolicy,
    bookingDeposit,
    initialSelection,
    looks: context.looks,
    readiness,
    salon: context.profile,
    services: context.services,
    settings: context.settings,
    staff: context.staff,
    staffByService: byService,
  };
  const unavailableBase = {
    ...base,
    readiness: [] as PublicBookingReadinessItem[],
  };

  if (context.state === "not_found") {
    return unavailablePage(
      "not_found",
      "Salon not found",
      "This booking link does not match an active salon.",
      unavailableBase,
    );
  }

  if (context.state === "not_public") {
    return unavailablePage(
      "not_public",
      "This salon is not public yet",
      "Online booking opens after the salon publishes a public profile.",
      unavailableBase,
    );
  }

  if (context.state === "booking_disabled") {
    return unavailablePage(
      "booking_disabled",
      "Online booking is not open yet",
      "This salon has not enabled public online booking.",
      unavailableBase,
    );
  }

  if (!context.settings || readiness.some((item) => !item.complete)) {
    return unavailablePage(
      "incomplete",
      "Online booking is not ready",
      "This booking page is not available yet. Please contact the salon directly or check their profile for updates.",
      unavailableBase,
    );
  }

  if (options?.deferAvailability && !(options.resolveKnownAvailability && initialSelection.initialStep >= 2)) return { ...base, message: "Choose services, a professional, and a time.", slots: [], state: "ready", title: `Book ${context.profile?.name ?? "appointment"}` };

  const slots = generatePublicBookingSlots(
    context,
    {
      date: initialSelection.dateExplicit ? initialSelection.date : null,
      serviceId: initialSelection.serviceId,
      serviceIds: initialSelection.serviceIds,
      staffId: initialSelection.staffId,
      staffMode: initialSelection.staffMode,
      addOnSelections: initialSelection.addOnSelections,
    },
  );
  if (!initialSelection.dateExplicit && slots[0]) {
    initialSelection.date = slots[0].date;
  }
  if (requestedStart && initialSelection.initialStep === 2 && slots.some(slot => slot.startAt === requestedStart)) {
    initialSelection.startAt = requestedStart;
    initialSelection.initialStep = 3;
  } else if (requestedStart && initialSelection.initialStep === 2) {
    initialSelection.requestedTimeUnavailable = true;
  }
  // Availability belongs to the selected service, professional, and date.
  // An empty result (including a required professional not yet selected) must
  // keep the booking wizard open so the customer can choose another option.

  return {
    ...base,
    availabilityResolved: true,
    message: "Choose services, a professional, and a time.",
    slots,
    state: "ready",
    title: `Book ${context.profile?.name ?? "appointment"}`,
  };
}

export async function loadPublicBookingSlots(input: {
  salonId: string;
  selection: PublicBookingSlotRequest;
}) {
  const salonId = cleanUuid(input.salonId);

  if (!salonId) {
    return [];
  }

  const context = await loadRawContext(salonId, { includeContentOptions: false, rangeDate: input.selection.findEarliest ? null : input.selection.date });

  if (context.state !== "ready") {
    return [];
  }

  return initialAvailableSlots(context, input.selection);
}

function initialAvailableSlots(
  context: RawContext,
  selection: PublicBookingSlotRequest,
  ignoreBookingId?: string,
  targetStart?: string,
) {
  return generatePublicBookingSlots(context, selection.findEarliest ? { ...selection, date: null } : selection, {
    ignoreBookingId, targetStart,
  });
}

export async function loadPublicBookingRescheduleSlots(input: {
  targetStart?: string;
  bookingId: string;
  salonId: string;
  selection: PublicBookingSlotRequest;
}) {
  const salonId = cleanUuid(input.salonId);
  const bookingId = cleanUuid(input.bookingId);

  if (!salonId || !bookingId) {
    return [];
  }

  const context = await loadRawContext(salonId, { includeContentOptions: false, rangeDate: input.selection.findEarliest ? null : input.selection.date });

  if (context.state !== "ready") {
    return [];
  }

  return initialAvailableSlots(context, input.selection, bookingId, input.targetStart);
}

export async function loadPublicBookingAvailabilityHints(input: {
  salonId: string;
  scopes: PublicBookingAvailabilityScope[];
  selection: PublicBookingSlotRequest;
}): Promise<PublicBookingAvailabilityHint[]> {
  const salonId = cleanUuid(input.salonId);
  const scopes = input.scopes.slice(0, MAX_AVAILABILITY_HINT_SCOPES);
  const fallbackHints = scopes
    .map((scope) => nonEmptyString(scope.key))
    .filter((key): key is string => Boolean(key))
    .map((key) => ({ key, startAt: null }));

  if (!salonId || scopes.length === 0) {
    return fallbackHints;
  }

  const context = await loadRawContext(salonId, { includeContentOptions: false });

  if (context.state !== "ready" || !context.settings) {
    return fallbackHints;
  }

  const hints: PublicBookingAvailabilityHint[] = [];
  const seenKeys = new Set<string>();

  for (const scope of scopes) {
    const key = nonEmptyString(scope.key);

    if (!key || seenKeys.has(key)) {
      continue;
    }

    seenKeys.add(key);

    const scopeSelection: PublicBookingSlotRequest = {
      ...input.selection,
      date: null,
    };

    if (scope.addOnSelections !== undefined) {
      scopeSelection.addOnSelections = scope.addOnSelections;
    }

    if (scope.addOnServiceIds !== undefined) {
      scopeSelection.addOnServiceIds = scope.addOnServiceIds;
    }

    if (scope.lineStaffIds !== undefined) {
      scopeSelection.lineStaffIds = scope.lineStaffIds;
    }

    if (scope.serviceId !== undefined) {
      scopeSelection.serviceId = scope.serviceId;
    }

    if (scope.serviceIds !== undefined) {
      scopeSelection.serviceIds = scope.serviceIds;
    }

    if (scope.staffId !== undefined) {
      scopeSelection.staffId = scope.staffId;
    }

    if (scope.staffMode !== undefined) {
      scopeSelection.staffMode = scope.staffMode;
    }

    const slots = generatePublicBookingSlots(
      context,
      scopeSelection,
      { horizonDays: AVAILABILITY_HINT_HORIZON_DAYS, limit: 1 },
    );

    hints.push({
      key,
      startAt: slots[0]?.startAt ?? null,
      timezoneIana: context.settings.timezoneIana,
    });
  }

  return hints;
}

function publicBookingFailure(
  message: string,
  code = "invalid_input",
): PublicBookingActionResult {
  return { code, message, ok: false };
}

async function claimCurrentUserBookingByManageToken(input: {
  manageToken: string;
  supabase: NonNullable<
    Awaited<ReturnType<typeof createAuthenticatedSupabaseServerClient>>
  >;
}) {
  const { data, error } = await input.supabase.rpc(
    "claim_guest_booking_by_manage_token",
    { raw_token: input.manageToken },
  );

  if (error) {
    console.error("Public booking account link failed", {
      code: error.code,
      details: error.details,
      hint: error.hint,
      message: error.message,
    });
    return false;
  }

  const result = asRecord(data);

  if (booleanValue(result.ok, false)) {
    return true;
  }

  console.error("Public booking account link rejected", {
    code: nonEmptyString(result.code),
  });
  return false;
}

export async function createPublicBooking(
  input: PublicBookingCreateInput,
): Promise<PublicBookingActionResult> {
  if ((input.honeypot ?? "").trim()) {
    return publicBookingFailure("Booking could not be submitted.", "invalid_request");
  }

  const salonId = cleanUuid(input.salonId);
  const startAt = toIso(input.startAt);

  if (!salonId || !startAt) {
    return publicBookingFailure("Choose a valid appointment time.");
  }

  const requestedServiceId = cleanUuid(input.serviceId);
  const requestedServiceIds =
    input.serviceIds?.filter((serviceId) => Boolean(cleanUuid(serviceId))) ??
    (requestedServiceId ? [requestedServiceId] : []);

  if (requestedServiceIds.length === 0) {
    return publicBookingFailure("Choose a service to continue.", "selection_incomplete");
  }

  const reviewed = input.review !== undefined;
  if ((reviewed && (typeof input.review !== "string" || !input.review || !input.idempotencyKey?.trim() ||
      typeof input.attemptProof !== "string" || !/^[a-f0-9]{64}$/.test(input.attemptProof))) ||
      (!reviewed && (input.attemptProof !== undefined || input.retry !== undefined || input.idempotencyKey?.trim().startsWith("review-v1-")))) {
    return publicBookingFailure("Please review your appointment again.", "invalid_request");
  }
  const accountRead = loadBookingAccount();
  // On a lost response, resolve the original identity and receipt before checking
  // availability. The saved appointment itself can now occupy this slot.
  const prior = reviewed && input.retry ? await accountRead : null;
  if (prior && (prior.currentUser?.id ?? null) === (input.expectedAccountId ?? null)) {
    const actor = prior.currentUser?.id ?? null;
    const saved = await findBookingAcknowledgement(salonId, actor, bookingAttemptKey(input, actor), startAt);
    if (saved) return saved;
  }
  const [context, account, bookingDeposit] = await Promise.all([
    loadRawContext(salonId, { includeContentOptions: false, rangeDate: startAt.slice(0, 10) }),
    accountRead,
    publicBookingDeposit(salonId),
  ]);
  const { authenticatedSupabase, currentUser } = account;
  if ((reviewed || input.expectedAccountId) && (currentUser?.id ?? null) !== (input.expectedAccountId ?? null)) {
    return publicBookingFailure("Please sign in again to confirm this booking. Your selection is saved.", "account_session_changed");
  }

  if (context.state !== "ready" || !context.settings) {
    return publicBookingFailure("Online booking is not available for this salon.", context.state);
  }

  const { anyProfessionalEnabled } = context.settings;
  const date = formatDateInTimeZone(new Date(startAt), context.settings.timezoneIana);
  const slot = generatePublicBookingSlots(
    context,
    {
      addOnSelections: input.addOnSelections,
      addOnServiceIds: input.addOnServiceIds,
      date,
      lineStaffIds: input.lineStaffIds,
      serviceId: input.serviceId,
      serviceIds: input.serviceIds,
      staffId: input.staffId,
      staffMode: input.staffMode,
    },
    { targetStart: startAt },
  ).find((candidate) => candidate.startAt === startAt);

  if (!slot) {
    return publicBookingFailure("That time is no longer available.", "unavailable_slot");
  }

  const totalCents = Math.round(slot.lines.reduce((sum, line) => sum + line.unitPrice, 0) * 100);
  if (reviewed && (input.review !== reviewedBooking(slot, context.settings.timezoneIana, bookingDeposit)
    || slot.lines.length !== requestedServiceIds.length + (input.addOnSelections?.length || input.addOnServiceIds?.length || 0))) {
    return changedBookingReview(bookingDeposit);
  }
  const supabase = authenticatedSupabase ?? createSupabaseServerClient();

  if (!supabase) {
    throw new Error("This feature is temporarily unavailable. Please try again later.");
  }

  const customerFirstName = input.customerFirstName?.trim() || null;
  const customerLastName = input.customerLastName?.trim() || null;
  const customerPhone = input.customerPhone?.trim() || null;
  const customerEmail = input.customerEmail?.trim().toLowerCase() || null;
  const accountHasName = Boolean(
    currentUser?.display_name?.trim() ||
      currentUser?.first_name?.trim() ||
      currentUser?.last_name?.trim(),
  );
  const contactErrors = publicBookingContactErrors({ firstName: customerFirstName, lastName: customerLastName, phone: customerPhone, email: customerEmail }, {
    name: !accountHasName,
    phone: !currentUser?.phone?.trim(),
    email: Boolean(bookingDeposit) && !currentUser?.email?.trim(),
  });
  if (contactErrors.email) return publicBookingFailure(bookingDeposit && !customerEmail ? "Enter an email address for your payment receipt." : contactErrors.email, customerEmail ? "invalid_customer_email" : "required_customer_details");
  if (contactErrors.phone) return publicBookingFailure(contactErrors.phone, customerPhone ? "invalid_customer_phone" : "required_customer_details");
  if (contactErrors.firstName) return publicBookingFailure(contactErrors.firstName, "required_customer_details");

  const inspirationId = cleanUuid(input.inspirationId) ?? cleanUuid(input.lookId);
  const sourceReferenceType =
    input.sourceReferenceType === BEAUTY_POST_BOOKING_SOURCE_TYPE
      ? BEAUTY_POST_BOOKING_SOURCE_TYPE
      : input.sourceReferenceType === "salon_profile_update"
      ? "salon_profile_update"
      : input.sourceReferenceType === "salon_profile_look" || inspirationId
        ? "salon_profile_look"
        : null;
  let publicNotes = input.publicNotes?.trim() || null;
  if (inspirationId && sourceReferenceType) {
    try {
      publicNotes = appendBookingPostNote(publicNotes, await resolveBookingPostHref({
        salonId,
        contentId: inspirationId,
        sourceType: sourceReferenceType,
      }));
    } catch {
      // Resolve the source before creating either a payment order or appointment.
      return publicBookingFailure("The original post could not be checked. Please try again.", "source_post_unavailable");
    }
  }
  const bookingArgs = {
    p_customer_email: customerEmail || currentUser?.email || null,
    p_customer_first_name: customerFirstName || currentUser?.first_name || currentUser?.display_name || null,
    p_customer_last_name: customerLastName || currentUser?.last_name || null,
    p_customer_phone: customerPhone || currentUser?.phone || null,
    p_end_at: slot.endAt,
    p_idempotency_key: reviewed ? bookingAttemptKey(input, currentUser?.id ?? null) : input.idempotencyKey?.trim() || crypto.randomUUID(),
    p_lines: slot.lines.map((line) => ({
      assigned_staff_id: line.staffId,
      // Existing checkout hashes include every legacy flag. SQL normalizes
      // those orders too, so a retry never needs to change an immutable quote.
      auto_assigned: reviewed
        ? line.lineType === "service" && groupStaffChoice(input, line.displayOrder, anyProfessionalEnabled).automatic
        : input.staffMode !== "specific" && !(input.staffMode === "split" && cleanUuid(input.lineStaffIds?.[line.displayOrder])),
      cleanup_buffer_minutes: line.cleanupBufferMinutes,
      display_order: line.displayOrder,
      line_type: line.lineType,
      parent_service_id: line.parentServiceId,
      scheduled_end_at: line.endAt,
      scheduled_start_at: line.startAt,
      service_id: line.serviceId,
      unit_price: line.unitPrice,
    })),
    p_public_notes: publicNotes,
    p_salon_id: salonId,
    p_source: input.source ?? "public_profile",
    p_source_reference_id: inspirationId,
    p_source_reference_type: inspirationId ? sourceReferenceType : null,
    p_start_at: slot.startAt,
  };
  const payment = await prepareBookingDeposit(bookingArgs, totalCents, currentUser?.id ?? null,
    input.paymentCheckout === "hosted" ? "hosted" : "embedded",
    reviewed ? reviewedDeposit(bookingDeposit, totalCents) : undefined);
  if (payment) return payment;
  const { data, error } = await supabase.rpc("create_public_booking", bookingArgs);

  if (error) {
    if (reviewed && error.code === "PBQ01") return changedBookingReview(bookingDeposit);
    console.error("Create public booking RPC failed", {
      code: error.code,
      details: error.details,
      hint: error.hint,
      message: error.message,
      salonId,
    });
    return publicBookingFailure(error.message, error.code);
  }

  const result = asRecord(data);

  if (!booleanValue(result.ok, false)) {
    return publicBookingFailure("Booking could not be submitted.", "database_error");
  }

  const bookingId = cleanUuid(result.booking_id) ?? undefined;
  const manageToken = nonEmptyString(result.manage_token);

  if (!bookingId || (!currentUser && !manageToken)) {
    return publicBookingFailure(
      "Booking could not be confirmed. Please try again.",
      "invalid_confirmation_payload",
    );
  }

  const accountLinked =
    Boolean(currentUser) && manageToken && authenticatedSupabase
      ? await claimCurrentUserBookingByManageToken({
          manageToken,
          supabase: authenticatedSupabase,
        })
      : Boolean(currentUser);

  // Re-read the saved booking instead of echoing editable client contact.
  // The original capability gate also handles idempotent submissions safely.
  const saved = manageToken ? await getGuestManageBooking(manageToken).catch(() => null) : null;

  return {
    savedContact: saved?.ok ? saved.booking.customer : undefined,
    bookingId,
    code: booleanValue(result.duplicate, false) ? "duplicate" : undefined,
    confirmationStatus: nonEmptyString(result.confirmation_status) ?? undefined,
    accountLinked,
    manageToken,
    message: booleanValue(result.duplicate, false)
      ? "This booking request was already submitted."
      : "Booking request submitted.",
    ok: true,
    status: nonEmptyString(result.status) ?? undefined,
  };
}

function cleanManageToken(value: string) {
  const token = value.trim();
  return /^[a-f0-9]{64}$/i.test(token) ? token : null;
}

function parseBookingInspirationPayload(value: unknown) {
  const row = asRecord(value);
  const id = cleanUuid(row.id);
  const bookingId = cleanUuid(row.booking_id);
  const sourceSalonId = cleanUuid(row.source_salon_id);

  if (!id || !bookingId || !sourceSalonId) {
    return null;
  }

  const inspiration: BookingInspiration = {
    booking_id: bookingId,
    booking_line_id: cleanUuid(row.booking_line_id),
    created_at: toIso(row.created_at) ?? new Date(0).toISOString(),
    credited_staff_id: cleanUuid(row.credited_staff_id),
    credited_staff_name_snapshot: nonEmptyString(row.credited_staff_name_snapshot),
    id,
    metadata: asRecord(row.metadata),
    salon_id: cleanUuid(row.salon_id) ?? sourceSalonId,
    salon_name_snapshot: nonEmptyString(row.salon_name_snapshot),
    service_id: cleanUuid(row.service_id),
    service_name_snapshot: nonEmptyString(row.service_name_snapshot),
    source_booking_note_snapshot: nonEmptyString(row.source_booking_note_snapshot),
    source_caption_snapshot: nonEmptyString(row.source_caption_snapshot),
    source_content_id: cleanUuid(row.source_content_id),
    source_media_asset_id: cleanUuid(row.source_media_asset_id),
    source_media_bucket: nonEmptyString(row.source_media_bucket) ?? "salon-profile-media",
    source_media_height:
      row.source_media_height === null || row.source_media_height === undefined
        ? null
        : Math.round(numberValue(row.source_media_height, 0)) || null,
    source_media_mime_type: nonEmptyString(row.source_media_mime_type),
    source_media_path: nonEmptyString(row.source_media_path),
    source_media_width:
      row.source_media_width === null || row.source_media_width === undefined
        ? null
        : Math.round(numberValue(row.source_media_width, 0)) || null,
    source_salon_id: sourceSalonId,
    source_title_snapshot: nonEmptyString(row.source_title_snapshot),
    source_type: nonEmptyString(row.source_type) ?? "salon_profile_look",
    updated_at: toIso(row.updated_at) ?? new Date(0).toISOString(),
  };

  return mapBookingInspiration(inspiration);
}

function parseGuestManagePayload(payload: unknown): GuestManagePageData {
  const row = asRecord(payload);

  if (!booleanValue(row.ok, false)) {
    return {
      code: nonEmptyString(row.code) ?? "invalid_token",
      message: "This booking management link is not valid.",
      ok: false,
    };
  }

  const booking = asRecord(row.booking);
  const salon = asRecord(row.salon);
  const customer = asRecord(row.customer);
  const inspiration = parseBookingInspirationPayload(row.inspiration);
  const salonId = cleanUuid(booking.salon_id);
  const startAt = toIso(booking.start_at);
  const endAt = toIso(booking.end_at);

  if (!salonId || !startAt || !endAt) {
    return {
      code: "invalid_payload",
      message: "This booking could not be loaded.",
      ok: false,
    };
  }

  const lines: PublicBookingSlotLine[] = asArray(row.lines)
    .map<PublicBookingSlotLine | null>((item, index) => {
      const line = asRecord(item);
      const serviceId = cleanUuid(line.service_id);
      const staffId = cleanUuid(line.staff_id);
      const lineStart = toIso(line.scheduled_start_at);
      const lineEnd = toIso(line.scheduled_end_at);

      if (!serviceId || !staffId || !lineStart || !lineEnd) {
        return null;
      }

      return {
        cleanupBufferMinutes: 0,
        displayOrder: index,
        durationMinutes: Math.max(1, Math.round(numberValue(line.duration_minutes, 30))),
        showDurationOnBooking: line.show_duration_on_booking !== false,
        endAt: lineEnd,
        lineType: line.line_type === "add_on" ? "add_on" : "service",
        parentServiceId: cleanUuid(line.parent_service_id),
        serviceId,
        serviceName: nonEmptyString(line.service_name) ?? "Service",
        staffId,
        staffName: nonEmptyString(line.staff_name) ?? "Professional",
        startAt: lineStart,
        unitPrice: numberValue(line.unit_price, 0),
      } satisfies PublicBookingSlotLine;
    })
    .filter((item): item is PublicBookingSlotLine => Boolean(item));

  return {
    booking: {
      booking: {
        canChange: booleanValue(booking.can_change, false),
        cancellationReason: nonEmptyString(booking.cancellation_reason),
        cancelledAt: toIso(booking.cancelled_at),
        confirmationStatus: nonEmptyString(booking.confirmation_status),
        endAt,
        id: cleanUuid(booking.id) ?? "",
        publicNotes: nonEmptyString(booking.public_notes),
        salonId,
        source: nonEmptyString(booking.source),
        startAt,
        status: nonEmptyString(booking.status) ?? "pending",
        timezone: nonEmptyString(booking.timezone) ?? "America/Chicago",
      },
      customer: {
        email: nonEmptyString(customer.email),
        name: nonEmptyString(customer.name),
        phone: nonEmptyString(customer.phone),
      },
      inspiration,
      lines,
      salon: {
        addressLine1: nonEmptyString(salon.address_line1),
        city: nonEmptyString(salon.city),
        name: nonEmptyString(salon.name) ?? "Salon",
        phone: nonEmptyString(salon.phone),
        state: nonEmptyString(salon.state),
        timezone: nonEmptyString(salon.timezone) ?? "America/Chicago",
      },
    },
    ok: true,
    slots: [],
  };
}

export async function getGuestManageBooking(tokenInput: string): Promise<GuestManagePageData> {
  const token = cleanManageToken(tokenInput);

  if (!token) {
    return {
      code: "invalid_token",
      message: "This booking management link is not valid.",
      ok: false,
    };
  }

  const supabase =
    (await createAuthenticatedSupabaseServerClient()) ?? createSupabaseServerClient();

  if (!supabase) {
    throw new Error("This feature is temporarily unavailable. Please try again later.");
  }

  const { data, error } = await supabase.rpc("get_public_booking_by_manage_token", {
    raw_token: token,
  });

  if (error) {
    console.error("Guest manage booking RPC failed", {
      code: error.code,
      details: error.details,
      hint: error.hint,
      message: error.message,
    });
    return {
      code: error.code,
      message: "This booking could not be loaded.",
      ok: false,
    };
  }

  return parseGuestManagePayload(data);
}

function selectionFromGuestBooking(booking: GuestManageBooking, date?: string | null) {
  const primaries = booking.lines.filter((line) => line.lineType === "service");
  const primary = primaries[0] ?? booking.lines[0];
  const serviceIds =
    primaries.length > 0
      ? primaries.map((line) => line.serviceId)
      : primary
        ? [primary.serviceId]
        : [];
  const addOnSelections = booking.lines
    .filter((line) => line.lineType === "add_on" && line.parentServiceId)
    .map((line) => ({
      parentServiceId: line.parentServiceId as string,
      serviceId: line.serviceId,
    }));

  return {
    addOnSelections,
    addOnServiceIds:
      serviceIds.length === 1
        ? booking.lines
            .filter((line) => line.lineType === "add_on")
            .map((line) => line.serviceId)
        : [],
    date: cleanDate(date) ?? formatDateInTimeZone(
      new Date(booking.booking.startAt),
      booking.booking.timezone,
    ),
    lineStaffIds: booking.lines.map((line) => line.staffId),
    serviceId: primary?.serviceId ?? null,
    serviceIds,
    staffId: primary?.staffId ?? null,
    staffMode: "split" as const,
  };
}

export async function getGuestManagePageData(
  tokenInput: string,
  options?: { deferSlots?: boolean },
): Promise<GuestManagePageData> {
  const loaded = await getGuestManageBooking(tokenInput);

  if (!loaded.ok) {
    return loaded;
  }
  if (options?.deferSlots) return { ...loaded, slots: [] };

  const selection = selectionFromGuestBooking(loaded.booking);
  const context = await loadRawContext(loaded.booking.booking.salonId, { rangeDate: selection.date });
  const slots = generatePublicBookingSlots(
    context,
    selection,
    {
      ignoreBookingId: loaded.booking.booking.id,
    },
  );

  return {
    ...loaded,
    slots,
  };
}

export async function loadGuestManageSlots(input: {
  findEarliest?: boolean;
  date?: string | null;
  token: string;
}) {
  const loaded = await getGuestManageBooking(input.token);

  if (!loaded.ok) {
    return [];
  }

  const selection = selectionFromGuestBooking(loaded.booking, input.date);
  const context = await loadRawContext(loaded.booking.booking.salonId, {
    includeContentOptions: false, rangeDate: input.findEarliest ? null : selection.date,
  });
  return initialAvailableSlots(context, { ...selection, findEarliest: input.findEarliest }, loaded.booking.booking.id);
}

export async function rescheduleGuestBooking(input: {
  startAt?: string | null;
  token: string;
}): Promise<PublicBookingActionResult> {
  const startAt = toIso(input.startAt);

  if (!startAt) {
    return publicBookingFailure("Choose a valid appointment time.");
  }

  const loaded = await getGuestManageBooking(input.token);

  if (!loaded.ok) {
    return publicBookingFailure(loaded.message, loaded.code);
  }

  const date = formatDateInTimeZone(new Date(startAt), loaded.booking.booking.timezone);
  const context = await loadRawContext(loaded.booking.booking.salonId, { rangeDate: date });
  const slot = generatePublicBookingSlots(
    context,
    selectionFromGuestBooking(loaded.booking, date),
    {
      ignoreBookingId: loaded.booking.booking.id,
      targetStart: startAt,
    },
  ).find((candidate) => candidate.startAt === startAt);

  if (!slot) {
    return publicBookingFailure("That time is no longer available.", "unavailable_slot");
  }

  const supabase =
    (await createAuthenticatedSupabaseServerClient()) ?? createSupabaseServerClient();

  if (!supabase) {
    throw new Error("This feature is temporarily unavailable. Please try again later.");
  }

  const { data, error } = await supabase.rpc("reschedule_public_booking_by_manage_token", {
    p_start_at: startAt,
    raw_token: input.token,
  });

  if (error) {
    return publicBookingFailure(error.message, error.code);
  }

  const result = asRecord(data);

  if (!booleanValue(result.ok, false)) {
    return publicBookingFailure("Booking could not be rescheduled.", nonEmptyString(result.code) ?? "failed");
  }

  return {
    bookingId: cleanUuid(result.booking_id) ?? undefined,
    message: "Booking rescheduled.",
    ok: true,
  };
}

export async function cancelGuestBooking(input: {
  reason?: string | null;
  token: string;
}): Promise<PublicBookingActionResult> {
  const token = cleanManageToken(input.token);

  if (!token) {
    return publicBookingFailure("This booking management link is not valid.", "invalid_token");
  }

  const supabase =
    (await createAuthenticatedSupabaseServerClient()) ?? createSupabaseServerClient();

  if (!supabase) {
    throw new Error("This feature is temporarily unavailable. Please try again later.");
  }

  const { data, error } = await supabase.rpc("cancel_public_booking_by_manage_token", {
    p_reason: input.reason?.trim() || "Guest cancellation",
    raw_token: token,
  });

  if (error) {
    return publicBookingFailure(error.message, error.code);
  }

  const result = asRecord(data);

  if (!booleanValue(result.ok, false)) {
    return publicBookingFailure(nonEmptyString(result.message) ?? "Booking could not be cancelled.", nonEmptyString(result.code) ?? "failed");
  }

  return {
    bookingId: cleanUuid(result.booking_id) ?? undefined,
    message: "Booking cancelled.",
    ok: true,
  };
}
