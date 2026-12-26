"use client";
import { SalonName } from "@/components/salon-member-badge";

import { BookingRewardPending } from "@/components/rewardlumi/booking-reward-pending";
import { BookingSuccess } from "@/components/booking-ui/booking-success";
import { browserPublicOrigin } from "@/lib/browser-public-origin";
import { useNativeDialogNavigation } from "@/components/overlay-dismissal";
import { useTransientOverlay } from "@/components/overlay-dismissal";
import { BookingAddress } from "@/components/booking-ui/booking-address";
import { SalonAddressLink } from "@/components/salon-address-link";
import { groupServiceCatalog, serviceCategoryKey } from "@/lib/service-order";
import "@/components/booking-ui/public-booking.css";
import { useExperienceScope } from "@/components/experience-scope";
import { useScopedUiDraft } from "@/lib/use-scoped-ui-draft";

import {
  createPublicBookingAction,
} from "@/lib/public-booking-submit-client";
import { loadPublicBookingAvailabilityHintsAction, loadPublicBookingSlotsAction } from "@/lib/public-booking-availability-client";
import type {
  PublicBookingAddOnSelection,
  PublicBookingAvailabilityHint,
  PublicBookingAvailabilityScope,
  PublicBookingPageData,
  PublicBookingSlot,
  PublicBookingStaffMode,
} from "@/lib/public-booking";
import { useEffect, useId, useMemo, useRef, useState, useTransition } from "react";
import { BookingCardPayment } from "@/components/booking-card-payment";
import { openBookingPayment } from "@/lib/open-market-payment";
import { reviewedBooking } from "@/lib/public-booking-review";
import { bookingDepositCents } from "@/types/booking-deposit";
import type { PublicBookingActionResult } from "@/lib/public-booking";

import { useRouter } from "next/navigation";
import { ReylumiIcon } from "@/components/reylumi-icons";
import compact from "./booking-wizard.module.css";
import { BookingAddOnGroups } from "./booking-addon-groups";
import { BookingServiceRow } from "./booking-service-row";
import { publicBookingContactErrors, splitPublicBookingName } from "@/lib/public-booking-contact";
import { clampPublicBookingCalendarDate, publicBookingCalendarBounds, publicBookingCalendarStartAllowed } from "@/lib/public-booking-calendar-bounds";

type PublicBookingClientProps = {
  data: PublicBookingPageData;
  embedded?: boolean;
  onClose?: () => void;
  onBusyChange?: (busy: boolean) => void;
};

type CustomerDraft = {
  fullName?: string;
  email: string;
  firstName: string;
  lastName: string;
  notes: string;
  phone: string;
};

type CustomerFieldKey = keyof Pick<
  CustomerDraft,
  "email" | "firstName" | "lastName" | "phone"
>;

type CustomerFieldErrors = Partial<Record<CustomerFieldKey, string>>;

type BookingIdentityMode = "choice" | "guest";

type StoredBookingDraft = {
  accountId: string | null;
  authHandoff: boolean;
  context: string;
  date: string;
  identityMode?: BookingIdentityMode;
  inspirationId?: string | null;
  inspirationRemoved?: boolean;
  staffLinkReleased?: boolean;
  lineStaffByKey: Record<string, string>;
  notes: string;
  salonId: string;
  savedAt: number;
  selectedAddOnSelections: PublicBookingAddOnSelection[];
  selectedServiceIds: string[];
  selectedSlotStart: string;
  staffId: string;
  staffMode: PublicBookingStaffMode;
  step: number;
  version: 3;
};

type BookingDraftSelection = Pick<StoredBookingDraft,
  "date" | "identityMode" | "inspirationRemoved" | "staffLinkReleased" | "lineStaffByKey" | "notes" |
  "selectedAddOnSelections" | "selectedServiceIds" | "selectedSlotStart" | "staffId" | "staffMode" | "step"
>;

type SummaryLine = {
  key: string;
  lineType: "add_on" | "service";
  parentName: string | null;
  service: PublicBookingPageData["services"][number];
};

type AvailabilityHintMap = Record<string, PublicBookingAvailabilityHint | undefined>;

const STEPS = [{ label: "Services", index: 0 }, { label: "Time & staff", index: 2 }, { label: "Details", index: 3 }] as const;

const styles = {
  addButton: "public-booking-add-button",
  addButtonSelected: "public-booking-add-button-selected",
  addonCard: "public-booking-addon-card",
  addonCardSelected: "public-booking-addon-card-selected",
  addonGrid: "public-booking-addon-grid",
  addonPanel: "public-booking-addon-panel",
  bookingSurface: "public-booking-surface",
  brandBar: "public-booking-brand-bar",
  brandLink: "public-booking-brand-link",
  brandLogo: "public-booking-brand-logo",
  checkboxInput: "public-booking-checkbox-input",
  checkboxVisual: "public-booking-checkbox-visual",
  editorialImage: "public-booking-editorial-image",
  editorialRail: "public-booking-editorial",
  eyebrow: "public-booking-eyebrow",
  field: "public-booking-field",
  pageTitle: "public-booking-page-title",
  pill: "public-booking-pill",
  pillActive: "public-booking-pill-active",
  pillRow: "public-booking-pill-row",
  priceColumn: "public-booking-price-column",
  professionalAvatar: "public-booking-professional-avatar",
  professionalGrid: "public-booking-professional-grid",
  professionalGridScroll: "public-booking-professional-grid-scroll",
  professionalList: "public-booking-professional-list",
  professionalMeta: "public-booking-professional-meta",
  professionalName: "public-booking-professional-name",
  professionalNext: "public-booking-professional-next",
  professionalNextLoading: "public-booking-professional-next-loading",
  professionalOption: "public-booking-professional-option",
  professionalOptionAuto: "public-booking-professional-option-auto",
  professionalOptionCompact: "public-booking-professional-option-compact",
  professionalOptionSelected: "public-booking-professional-option-selected",
  professionalRadio: "public-booking-professional-radio",
  professionalRadioVisual: "public-booking-professional-radio-visual",
  professionalRole: "public-booking-professional-role",
  professionalShowMore: "public-booking-professional-show-more",
  professionalSplitHeader: "public-booking-professional-split-header",
  professionalSplitPanel: "public-booking-professional-split-panel",
  professionalSplitSection: "public-booking-professional-split-section",
  primaryButton: "public-booking-primary-button",
  progress: "public-booking-progress",
  progressActive: "public-booking-progress-active",
  progressCircle: "public-booking-progress-circle",
  progressDone: "public-booking-progress-done",
  progressStep: "public-booking-progress-step",
  quickBookStrip: "public-booking-quick-book-strip",
  publicCard: "public-booking-card",
  publicCopy: "public-booking-copy",
  publicHeading: "public-booking-heading",
  publicMain: "public-booking-content",
  publicRoot: "public-booking-root",
  publicShell: "public-booking-shell",
  mobileActionBar: "public-booking-mobile-action-bar",
  publicTitle: "public-booking-title",
  secondaryButton: "public-booking-secondary-button",
  select: "public-booking-select",
  serviceCard: "public-booking-service-card",
  serviceCardSelected: "public-booking-service-card-selected",
  serviceIcon: "public-booking-service-icon",
  statusArrived: "public-booking-status-arrived",
  statusBadge: "public-booking-status-badge",
  statusPending: "public-booking-status-pending",
  summary: "public-booking-summary",
  summaryDivider: "public-booking-summary-divider",
  summaryMedia: "public-booking-summary-media",
  summaryPrimary: "public-booking-summary-primary",
} as const;

const STEP_SERVICES = 0;
const STEP_PROFESSIONAL = 1;
const STEP_TIME = 2;
const STEP_REVIEW = 3;
const STEP_DONE = 4;
const PUBLIC_BOOKING_DRAFT_VERSION = 3;
const PUBLIC_BOOKING_DRAFT_PREFIX = "kingpos.publicBookingDraft.v3.";
const PUBLIC_BOOKING_DRAFT_TTL = 2 * 60 * 60 * 1000;
const PUBLIC_BOOKING_AUTH_DRAFT_TTL = 15 * 60 * 1000;

function classNames(...classes: (false | null | string | undefined)[]) {
  return classes.filter(Boolean).join(" ");
}

function initialsFor(value: string | null | undefined) {
  const parts = (value ?? "")
    .split(/\s+/)
    .map((part) => part.trim())
    .filter(Boolean);

  return parts.length
    ? parts
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase())
        .join("")
    : "K";
}

function normalizeWebsite(value: string | null | undefined) {
  if (!value) {
    return null;
  }

  return /^https?:\/\//i.test(value) ? value : `https://${value}`;
}

function displayWebsite(value: string | null | undefined) {
  return value?.replace(/^https?:\/\//i, "").replace(/\/$/, "") ?? null;
}

function bookingDraftContext(data: PublicBookingPageData) {
  const initial = data.initialSelection;
  return JSON.stringify({
    inspiration: initial.inspiration?.id ?? null,
    look: initial.lookId,
    services: initial.serviceIds,
    service: initial.serviceId,
    staff: initial.staffId,
    staffLink: data.staffLink?.staffId,
    source: initial.source,
    start: initial.startAt ?? null,
    date: initial.dateExplicit ? initial.date : null,
  });
}

function draftStorageKey(data: PublicBookingPageData, authHandoff = false) {
  if (!data.salon) return null;
  const base = `${PUBLIC_BOOKING_DRAFT_PREFIX}${data.salon.salonId}.`;
  return authHandoff ? `${base}auth` : `${base}${data.currentUser?.id ?? "guest"}.${encodeURIComponent(bookingDraftContext(data))}`;
}

function writeStoredBookingDraft(data: PublicBookingPageData, selection: BookingDraftSelection, authHandoff = false) {
  const key = draftStorageKey(data, authHandoff);
  if (!key || !data.salon || typeof window === "undefined") return false;
  // Deliberately enumerate fields: contact details, payment data and tokens never enter storage.
  const draft: StoredBookingDraft = {
    accountId: data.currentUser?.id ?? null,
    authHandoff,
    context: bookingDraftContext(data),
    date: selection.date,
    identityMode: selection.identityMode,
    inspirationId: data.initialSelection.inspiration?.id ?? null,
    inspirationRemoved: selection.inspirationRemoved,
    staffLinkReleased: selection.staffLinkReleased === true,
    lineStaffByKey: selection.lineStaffByKey,
    notes: selection.notes.slice(0, 2000),
    salonId: data.salon.salonId,
    savedAt: Date.now(),
    selectedAddOnSelections: selection.selectedAddOnSelections,
    selectedServiceIds: selection.selectedServiceIds,
    selectedSlotStart: selection.selectedSlotStart,
    staffId: selection.staffId,
    staffMode: selection.staffMode,
    step: Math.min(STEP_REVIEW, Math.max(STEP_SERVICES, selection.step)),
    version: PUBLIC_BOOKING_DRAFT_VERSION,
  };
  try {
    window.sessionStorage.removeItem(`kingpos.publicBookingDraft.${data.salon.salonId}`);
    const records: { key: string; savedAt: number }[] = [];
    for (let index = window.sessionStorage.length - 1; index >= 0; index--) {
      const candidate = window.sessionStorage.key(index);
      if (!candidate?.startsWith(PUBLIC_BOOKING_DRAFT_PREFIX) || candidate === key) continue;
      try {
        const stored = JSON.parse(window.sessionStorage.getItem(candidate) ?? "null");
        const ttl = stored?.authHandoff ? PUBLIC_BOOKING_AUTH_DRAFT_TTL : PUBLIC_BOOKING_DRAFT_TTL;
        if (!stored?.savedAt || Date.now() - stored.savedAt > ttl) window.sessionStorage.removeItem(candidate);
        else records.push({ key: candidate, savedAt: stored.savedAt });
      } catch { window.sessionStorage.removeItem(candidate); }
    }
    records.sort((left, right) => right.savedAt - left.savedAt);
    for (const record of records.slice(19)) window.sessionStorage.removeItem(record.key);
    window.sessionStorage.setItem(key, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

function readStoredBookingDraft(data: PublicBookingPageData) {
  if (!data.salon || typeof window === "undefined") return null;
  try {
    window.sessionStorage.removeItem(`kingpos.publicBookingDraft.${data.salon.salonId}`);
    for (const authHandoff of [true, false]) {
      const key = draftStorageKey(data, authHandoff)!;
      let parsed: Partial<StoredBookingDraft> | null;
      try { parsed = JSON.parse(window.sessionStorage.getItem(key) ?? "null") as Partial<StoredBookingDraft> | null; }
      catch { window.sessionStorage.removeItem(key); continue; }
      if (!parsed) continue;
      const ttl = authHandoff ? PUBLIC_BOOKING_AUTH_DRAFT_TTL : PUBLIC_BOOKING_DRAFT_TTL;
      const valid = parsed.version === PUBLIC_BOOKING_DRAFT_VERSION && parsed.authHandoff === authHandoff &&
        parsed.salonId === data.salon.salonId && typeof parsed.savedAt === "number" &&
        Date.now() - parsed.savedAt <= ttl && parsed.savedAt <= Date.now() + 60000 &&
        Array.isArray(parsed.selectedServiceIds) && Array.isArray(parsed.selectedAddOnSelections) &&
        parsed.lineStaffByKey !== null && typeof parsed.lineStaffByKey === "object" &&
        typeof parsed.notes === "string" && typeof parsed.date === "string" &&
        typeof parsed.staffId === "string" && typeof parsed.selectedSlotStart === "string" &&
        ["any", "specific", "split"].includes(parsed.staffMode ?? "") && Number.isInteger(parsed.step);
      if (!valid) { window.sessionStorage.removeItem(key); continue; }
      const sameAccount = parsed.accountId === (data.currentUser?.id ?? null);
      const guestSignIn = authHandoff && parsed.accountId === null && Boolean(data.currentUser);
      const sameIntent = authHandoff
        ? (parsed.inspirationId ?? null) === (data.initialSelection.inspiration?.id ?? null) && (!(data.staffLink || parsed.context?.includes('"staffLink":')) || parsed.context === bookingDraftContext(data))
        : parsed.context === bookingDraftContext(data);
      if ((!sameAccount && !guestSignIn) || !sameIntent) continue;
      if (authHandoff) window.sessionStorage.removeItem(key);
      return normalizeStoredBookingDraft(parsed as StoredBookingDraft, data);
    }
    return null;
  } catch {
    return null;
  }
}

function normalizeStoredBookingDraft(draft: StoredBookingDraft, data: PublicBookingPageData): BookingDraftSelection {
  const services = new Map(data.services.map(service => [service.id, service]));
  const linkedStaffId = data.staffLink?.available && draft.staffLinkReleased !== true ? data.staffLink.staffId : null;
  const selectedServiceIds = uniqueStrings(draft.selectedServiceIds.filter(id => typeof id === "string" && services.has(id) && !services.get(id)!.isAddOnOnly && (!linkedStaffId || (data.staffByService[id] ?? []).includes(linkedStaffId))));
  const selectedAddOnSelections = draft.selectedAddOnSelections.filter((selection, index, all) =>
    selection && selectedServiceIds.includes(selection.parentServiceId) &&
    !selectedServiceIds.includes(selection.serviceId) && services.has(selection.serviceId) &&
    services.get(selection.parentServiceId)!.addOnIds.includes(selection.serviceId) &&
    (!linkedStaffId || (data.staffByService[selection.serviceId] ?? []).includes(linkedStaffId)) &&
    all.findIndex(other => other?.parentServiceId === selection.parentServiceId && other?.serviceId === selection.serviceId) === index,
  );
  const lines = selectedServiceIds.map(id => ({ key: `service:${id}`, serviceId: id }));
  const lineStaffByKey: Record<string, string> = {};
  for (const line of lines) {
    const staffId = draft.lineStaffByKey[line.key];
    if (typeof staffId === "string" && serviceStaffNames(data, line.serviceId).some(staff => staff.id === staffId)) lineStaffByKey[line.key] = staffId;
  }
  let staffMode = linkedStaffId ? "specific" as const : draft.staffMode;
  let staffId = linkedStaffId ?? draft.staffId;
  if (staffMode === "split" && lines.length === 1) { staffId = lineStaffByKey[lines[0].key] ?? ""; staffMode = staffId ? "specific" : "any"; }
  const specificValid = Boolean(linkedStaffId && lines.length === 0) || staffEligibleForServices(data, lines.map(line => line.serviceId)).some(staff => staff.id === staffId);
  const splitValid = Boolean(lines.length > 1 && lines.every(line => lineStaffByKey[line.key] || data.settings?.anyProfessionalEnabled));
  const staffValid = staffMode === "any" ? Boolean(data.settings?.anyProfessionalEnabled) : staffMode === "split" ? splitValid : specificValid;
  if (!staffValid) { staffMode = data.settings?.anyProfessionalEnabled ? "any" : "specific"; staffId = ""; }
  const now = Date.now();
  const today = zonedDateKey(new Date(now), data.settings?.timezoneIana ?? "UTC");
  const dateValid = /^\d{4}-\d{2}-\d{2}$/.test(draft.date) && !Number.isNaN(Date.parse(`${draft.date}T12:00:00Z`)) &&
    new Date(`${draft.date}T12:00:00Z`).toISOString().slice(0, 10) === draft.date &&
    draft.date >= today && clampPublicBookingCalendarDate(draft.date, data.settings, now) === draft.date;
  const changedServices = selectedServiceIds.length !== draft.selectedServiceIds.length || selectedAddOnSelections.length !== draft.selectedAddOnSelections.length;
  const start = new Date(draft.selectedSlotStart);
  const timeValid = staffValid && dateValid && !changedServices && !Number.isNaN(start.getTime()) && start.getTime() > now && publicBookingCalendarStartAllowed(draft.selectedSlotStart, data.settings, now) && zonedDateKey(start, data.settings?.timezoneIana ?? "UTC") === draft.date;
  const restoredStep = Math.min(changedServices || selectedServiceIds.length === 0 ? STEP_SERVICES : !staffValid ? STEP_PROFESSIONAL : !timeValid ? STEP_TIME : STEP_REVIEW, Math.max(STEP_SERVICES, draft.step));
  return {
    date: dateValid ? draft.date : clampPublicBookingCalendarDate(data.initialSelection.date, data.settings, now),
    identityMode: draft.identityMode === "guest" ? "guest" : "choice",
    inspirationRemoved: draft.inspirationRemoved === true,
    staffLinkReleased: draft.staffLinkReleased === true,
    lineStaffByKey,
    notes: draft.notes.slice(0, 2000),
    selectedAddOnSelections,
    selectedServiceIds,
    selectedSlotStart: timeValid ? draft.selectedSlotStart : "",
    staffId,
    staffMode,
    step: linkedStaffId && restoredStep === STEP_PROFESSIONAL ? STEP_TIME : restoredStep,
  };
}

function clearStoredBookingDraft(data: PublicBookingPageData) {
  if (typeof window !== "undefined") {
    try {
      for (const authHandoff of [false, true]) {
        const key = draftStorageKey(data, authHandoff);
        if (key) window.sessionStorage.removeItem(key);
      }
    } catch { /* Draft storage is optional. */ }
  }
}

function splitDisplayName(value: string | null | undefined) {
  const parts = (value ?? "").trim().split(/\s+/).filter(Boolean);

  if (parts.length === 0) {
    return { firstName: "", lastName: "" };
  }

  if (parts.length === 1) {
    return { firstName: parts[0], lastName: "" };
  }

  return {
    firstName: parts.slice(0, -1).join(" "),
    lastName: parts.at(-1) ?? "",
  };
}

function nonEmpty(value: string | null | undefined) {
  const trimmed = value?.trim() ?? "";
  return trimmed || null;
}

function newIdempotencyKey() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
}

function maskEmail(value: string | null | undefined) {
  const email = nonEmpty(value);

  if (!email || !email.includes("@")) {
    return null;
  }

  const [local, domain] = email.split("@");
  const safeLocal =
    local.length <= 2 ? `${local[0] ?? "*"}*` : `${local.slice(0, 2)}***`;

  return `${safeLocal}@${domain}`;
}

function maskPhone(value: string | null | undefined) {
  const digits = (value ?? "").replace(/\D+/g, "");

  if (digits.length < 4) {
    return null;
  }

  return `***-***-${digits.slice(-4)}`;
}

function money(value: number) {
  return new Intl.NumberFormat("en-US", {
    currency: "USD",
    maximumFractionDigits: value % 1 === 0 ? 0 : 2,
    style: "currency",
  }).format(value);
}

function minutes(value: number) {
  if (value < 60) {
    return `${value} min`;
  }

  const hours = Math.floor(value / 60);
  const remaining = value % 60;
  return remaining ? `${hours} hr ${remaining} min` : `${hours} hr`;
}

function formatDateTime(value: string, timezone: string) {
  return new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    month: "short",
    timeZone: timezone,
    weekday: "short",
  }).format(new Date(value));
}

function formatTime(value: string, timezone: string) {
  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: timezone,
  }).format(new Date(value));
}

function zonedDateKey(value: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    month: "2-digit",
    timeZone: timezone,
    year: "numeric",
  }).formatToParts(value);
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? "";

  return `${read("year")}-${read("month")}-${read("day")}`;
}

function addDaysKey(dateKey: string, days: number) {
  const date = new Date(`${dateKey}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);

  return date.toISOString().slice(0, 10);
}

function nextAvailabilityText(input: {
  hint: PublicBookingAvailabilityHint | undefined;
  timezone: string;
}) {
  if (!input.hint) {
    return "Check availability";
  }

  if (!input.hint.startAt) {
    return "No openings in the next 30 days";
  }

  const start = new Date(input.hint.startAt);
  const slotDate = zonedDateKey(start, input.timezone);
  const today = zonedDateKey(new Date(), input.timezone);
  const tomorrow = addDaysKey(today, 1);
  const time = formatTime(input.hint.startAt, input.timezone);

  if (slotDate === today) {
    return `Next: Today, ${time}`;
  }

  if (slotDate === tomorrow) {
    return `Next: Tomorrow, ${time}`;
  }

  return `Next: ${new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "short",
    timeZone: input.timezone,
    weekday: "short",
  }).format(start)}, ${time}`;
}

function splitHintKey(lineKey: string, staffId: string | null) {
  return `split:${lineKey}:${staffId || "any"}`;
}

function staffHintKey(staffId: string) {
  return `staff:${staffId}`;
}

function serviceStaffNames(data: PublicBookingPageData, serviceId: string | null) {
  if (!serviceId) {
    return [];
  }

  const ids = data.staffByService[serviceId] ?? [];
  return ids
    .map((id) => data.staff.find((staff) => staff.id === id))
    .filter((staff): staff is PublicBookingPageData["staff"][number] => Boolean(staff));
}

function uniqueStrings(values: string[]) {
  return values.filter((value, index, list) => value && list.indexOf(value) === index);
}

function staffEligibleForServices(data: PublicBookingPageData, serviceIds: string[]) {
  const uniqueServiceIds = uniqueStrings(serviceIds);

  if (uniqueServiceIds.length === 0) {
    return [];
  }

  const staffIds = uniqueServiceIds.reduce<string[] | null>((current, serviceId) => {
    const ids = data.staffByService[serviceId] ?? [];

    return current === null
      ? ids
      : current.filter((staffId) => ids.includes(staffId));
  }, null);

  return (staffIds ?? [])
    .map((id) => data.staff.find((staff) => staff.id === id))
    .filter((staff): staff is PublicBookingPageData["staff"][number] => Boolean(staff));
}

function ReylumiExploreLink() {
  return (
    <a
      aria-label="Go to Reylumi Explore"
      className={styles.brandLink}
      data-testid="public-booking-reylumi-link"
      href="/explore"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        alt="Reylumi"
        className={styles.brandLogo}
        src="/brand/reylumi-logo-horizontal.png"
      />
    </a>
  );
}

function UnavailableState({ data }: { data: PublicBookingPageData }) {
  const salon = data.salon;
  const canOpenSalonProfile = Boolean(salon?.publicProfileEnabled);
  const salonProfileHref =
    salon && canOpenSalonProfile
      ? `/explore/salons/${salon.salonId}`
      : "/explore";
  const salonWebsite = normalizeWebsite(salon?.website);
  const contactHref = salon?.phone
    ? `tel:${salon.phone}`
    : salon?.email
      ? `mailto:${salon.email}`
      : salonWebsite;
  const contactLabel = salon?.phone
    ? salon.phone
    : salon?.email
      ? salon.email
      : salonWebsite
        ? displayWebsite(salon?.website)
        : null;
  const isMissingSalon = data.state === "not_found" || !salon;
  const title = isMissingSalon
    ? data.title
    : `${salon.name} is not ready for online booking yet`;
  const message = isMissingSalon
    ? data.message
    : canOpenSalonProfile
      ? "This booking page is not available yet. Please contact the salon directly, visit their profile, or return to Explore."
      : "This booking page is not available yet. Please contact the salon directly or return to Explore.";

  return (
    <main
      className={classNames(styles.bookingSurface, styles.publicRoot)}
      data-booking-surface="public"
      data-testid="public-booking-root"
    >
      <div className="mx-auto flex min-h-screen w-full max-w-4xl items-center px-5 py-10">
        <div className="w-full">
          <ReylumiExploreLink />
          <section className={classNames(styles.publicCard, "mt-5 w-full p-6 sm:p-8")}>
            <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
              {salon?.logoUrl || salon?.coverUrl ? (
                <div className="h-16 w-16 shrink-0 overflow-hidden rounded-full border border-[#f0e6df] bg-white">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    alt=""
                    className="h-full w-full object-cover"
                    src={salon.logoUrl ?? salon.coverUrl ?? ""}
                  />
                </div>
              ) : salon ? (
                <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-[#fff0e8] text-lg font-extrabold text-[#f26f3d]">
                  {initialsFor(salon.name)}
                </div>
              ) : null}
              <div className="min-w-0">
                <p className={styles.eyebrow}>Reylumi booking</p>
                <h1 className={classNames(styles.pageTitle, "mt-3")}>{title}</h1>
                <p className="mt-3 max-w-2xl text-sm leading-6 text-[#786d78]">
                  {message}
                </p>
                {contactLabel ? (
                  <p className="mt-4 text-sm font-semibold text-[#211c24]">
                    Contact:{" "}
                    <a
                      className="text-[#e85f2b] underline-offset-4 hover:underline"
                      href={contactHref ?? undefined}
                    >
                      {contactLabel}
                    </a>
                  </p>
                ) : null}
              </div>
            </div>
            <div className="mt-7 flex flex-wrap gap-3">
              {canOpenSalonProfile ? (
                <a
                  className={classNames(styles.secondaryButton, "px-5")}
                  href={salonProfileHref}
                >
                  View salon profile
                </a>
              ) : null}
              <a
                className={classNames(styles.secondaryButton, "px-5")}
                href="/explore"
              >
                Back to Explore
              </a>
              {contactHref ? (
                <a
                  className={classNames(styles.primaryButton, "px-5")}
                  href={contactHref}
                >
                  Contact salon
                </a>
              ) : null}
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}

function slotHour(slot: PublicBookingSlot, timezone: string) {
  return Number(
    new Intl.DateTimeFormat("en-US", {
      hour: "2-digit",
      hourCycle: "h23",
      timeZone: timezone,
    }).format(new Date(slot.startAt)),
  );
}

export function PublicBookingClient({ data, embedded = false, onClose, onBusyChange }: PublicBookingClientProps) {
  const router = useRouter();
  const settings = data.settings;
  const [bookingWindowNow, setBookingWindowNow] = useState(() => Date.now());
  const calendarBounds = publicBookingCalendarBounds(settings, bookingWindowNow);
  const initialDate = clampPublicBookingCalendarDate(data.initialSelection.date, settings, bookingWindowNow);
  const initialStart = publicBookingCalendarStartAllowed(data.initialSelection.startAt ?? "", settings, bookingWindowNow) ? data.initialSelection.startAt ?? "" : "";
  useEffect(() => {
    if (!settings?.onlineBookingWindowEnabled) return;
    const refresh = () => setBookingWindowNow(Date.now());
    const timer = window.setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh); };
  }, [settings?.onlineBookingWindowEnabled]);
  const [updatedPolicy, setUpdatedPolicy] = useState<{
    salonId: string; original: typeof data.bookingDeposit; deposit: NonNullable<PublicBookingActionResult["currentDeposit"]> | null;
  } | null>(null);
  const bookingDeposit = updatedPolicy && updatedPolicy.salonId === data.salon?.salonId && updatedPolicy.original === data.bookingDeposit
    ? updatedPolicy.deposit : data.bookingDeposit?.enabled === true ? data.bookingDeposit : null;
  const submittingBooking = useRef(false);
  const [keepInitialStaff, setKeepInitialStaff] = useState(true);
  const personalStaffId = keepInitialStaff && data.staffLink?.available ? data.staffLink.staffId : null;
  const personalStaff = personalStaffId ? data.staff.find(staff => staff.id === personalStaffId) : null;
  const personalStaffUnavailable = keepInitialStaff && data.staffLink?.available === false;
  const [noFutureTimes, setNoFutureTimes] = useState(false);
  const mainServices = useMemo(
    () => groupServiceCatalog(data.services.filter((service) => !service.isAddOnOnly && (!personalStaffId || (data.staffByService[service.id] ?? []).includes(personalStaffId)))).flatMap(group => group.services),
    [data.services, data.staffByService, personalStaffId],
  );
  const initialServiceId =
    data.initialSelection.serviceId &&
    mainServices.some((service) => service.id === data.initialSelection.serviceId)
      ? data.initialSelection.serviceId
      : "";
  const initialServiceIds = useMemo(() =>
    data.initialSelection.serviceIds.length > 0
      ? data.initialSelection.serviceIds.filter((serviceId) =>
          mainServices.some((service) => service.id === serviceId),
        )
      : initialServiceId
        ? [initialServiceId]
        : [],
    [data.initialSelection.serviceIds, initialServiceId, mainServices],
  );
  const categoryNames = useMemo(
    () => groupServiceCatalog(mainServices).map(group => group.key),
    [mainServices],
  );
  const initialCustomerName = splitDisplayName(
    data.currentUser?.displayName ??
      [data.currentUser?.firstName, data.currentUser?.lastName]
        .filter(Boolean)
        .join(" "),
  );

  const [step, setStep] = useState(
    Math.min(data.initialSelection.startAt && !initialStart ? STEP_TIME : STEP_REVIEW, Math.max(STEP_SERVICES, data.initialSelection.initialStep)),
  );
  const [category, setCategory] = useState<string | null>(null);
  const [expandedServiceId, setExpandedServiceId] = useState<string | null>(null);
  const [categoryFilterOpen, setCategoryFilterOpen] = useState(false);
  const categoryFilterId = useId();
  const [search, setSearch] = useState("");
  const [editDetails, setEditDetails] = useState(false);
  const [accountSessionChanged, setAccountSessionChanged] = useState(false);
  const bookingContentRef=useRef<HTMLDivElement>(null);
  const bookingFooterRef = useRef<HTMLElement>(null);
  const previousBookingStep=useRef(step);
  useEffect(()=>{if(previousBookingStep.current===step)return;previousBookingStep.current=step;if(!embedded&&step<STEP_DONE){const title=bookingContentRef.current?.querySelector<HTMLElement>("h1");title?.focus({preventScroll:true});title?.scrollIntoView({block:"start",behavior:"instant"});}},[step,embedded]);
  const [optionsServiceId, setOptionsServiceId] = useState<string | null>(null);
  useTransientOverlay(() => setOptionsServiceId(null), Boolean(optionsServiceId));
  const optionsDialog = useRef<HTMLDialogElement>(null);
  useNativeDialogNavigation(optionsDialog);
  const timesRail = useRef<HTMLDivElement>(null);
  const timeDrag = useRef<{ x: number; left: number; moved: boolean } | null>(null);
  useEffect(() => {
    if (!optionsServiceId) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    optionsDialog.current?.showModal();
    return () => { document.body.style.overflow = previous; };
  }, [optionsServiceId]);
  useEffect(() => {
    if (step === STEP_DONE) {
      document.getElementById("public-booking-confirmation-title")?.focus();
    }
  }, [step]);
  const [selectedServiceIds, setSelectedServiceIds] = useState<string[]>(
    initialServiceIds,
  );
  const [selectedAddOnSelections, setSelectedAddOnSelections] = useState<
    PublicBookingAddOnSelection[]
  >(
    data.initialSelection.addOnSelections.length > 0
      ? data.initialSelection.addOnSelections
      : initialServiceIds.length === 1
        ? data.initialSelection.addOnServiceIds.map((serviceId) => ({
            parentServiceId: initialServiceIds[0],
            serviceId,
          }))
        : [],
  );
  const [staffMode, setStaffMode] = useState<PublicBookingStaffMode>(
    data.initialSelection.staffMode,
  );
  const [staffId, setStaffId] = useState(data.initialSelection.staffId ?? "");
  const [lineStaffByKey, setLineStaffByKey] = useState<Record<string, string>>({});
  const [date, setDate] = useState(initialDate);
  const [slotResult, setSlotResult] = useState<{
    signature: string;
    slots: PublicBookingSlot[];
  }>({
    signature: "",
    slots: data.slots,
  });
  const [selectedSlotStart, setSelectedSlotStart] = useState(initialStart);
  const [availabilityResult, setAvailabilityResult] = useState<{
    hints: AvailabilityHintMap;
    signature: string;
  }>({
    hints: {},
    signature: "",
  });
  const [customer, setCustomer] = useState<CustomerDraft>({
    email: data.currentUser?.email ?? "",
    firstName: data.currentUser?.firstName ?? initialCustomerName.firstName,
    lastName: data.currentUser?.lastName ?? initialCustomerName.lastName,
    notes: "",
    phone: data.currentUser?.phone ?? "",
  });
  const touchedContact = useRef(new Set<keyof CustomerDraft>());
  const contactScope = useRef(`${data.currentUser?.id ?? "guest"}:${data.salon?.salonId ?? ""}`);
  const [identityMode, setIdentityMode] = useState<BookingIdentityMode>("choice");
  const [honeypot, setHoneypot] = useState("");
  const [paymentCheckout, setPaymentCheckout] = useState<"embedded" | "hosted">(bookingDeposit?.checkout === "hosted" ? "hosted" : "embedded");
  const [payment, setPayment] = useState<PublicBookingActionResult["payment"]>();
  const [result, setResult] = useState<{
    accountLinked?: boolean;
    bookingId?: string;
    code?: string;
    confirmationStatus?: string;
    manageToken?: string | null;
    receipt?: PublicBookingActionResult["receipt"];
    savedContact?: { name: string | null; email: string | null; phone: string | null };
    message: string;
    ok: boolean;
    status?: string;
  } | null>(null);
  const [fieldErrors, setFieldErrors] = useState<CustomerFieldErrors>({});
  const [idempotencyKey, setIdempotencyKey] = useState(newIdempotencyKey);
  const attempt = useRef<{ key: string; proof: string } | null>(null);
  const [inspirationRemoved, setInspirationRemoved] = useState(false);
  useEffect(() => {
    const scope = `${data.currentUser?.id ?? "guest"}:${data.salon?.salonId ?? ""}`;
    if (contactScope.current !== scope) {
      contactScope.current = scope;
      touchedContact.current.clear();
      return; // Existing account/salon draft restoration owns scope changes.
    }
    if (!data.currentUser) return;
    const suggestions = { email: data.currentUser.email, phone: data.currentUser.phone,
      firstName: data.currentUser.firstName || initialCustomerName.firstName,
      lastName: data.currentUser.lastName || initialCustomerName.lastName };
    setCustomer(current => {
      const next = { ...current };
      let changed = false;
      for (const field of ["email", "phone", "firstName", "lastName"] as const) {
        const value = suggestions[field]?.trim();
        if (!current[field].trim() && !touchedContact.current.has(field) && value) { next[field] = value; changed = true; }
      }
      return changed ? next : current;
    });
  }, [data.currentUser, data.salon?.salonId, initialCustomerName.firstName, initialCustomerName.lastName]);

  const [error, setError] = useState<string | null>(data.initialSelection.requestedTimeUnavailable ? "That time is no longer available. Choose another time." : null);
  const [isPending, startTransition] = useTransition();
  useEffect(() => { onBusyChange?.(isPending); }, [isPending, onBusyChange]);
  const hintCache = useRef(new Map<string, { expires: number; controller?:AbortController; settled?:boolean; promise: Promise<PublicBookingAvailabilityHint[]> }>());
  const initialSlotsLoaded = useRef(false);
  const slotCache = useRef(new Map<string, { expires: number; controller?:AbortController; settled?:boolean; promise: Promise<PublicBookingSlot[]> }>());
  const manualDate = useRef(Boolean(data.initialSelection.dateExplicit || data.initialSelection.startAt));
  const searchedSelection = useRef("");
  const [availabilityError, setAvailabilityError] = useState(false);
  const [slotError, setSlotError] = useState(false);
  const [availabilityRetry, setAvailabilityRetry] = useState(0);
  const bookingDraftKey = draftStorageKey(data);
  const experienceScope = useExperienceScope();
  const sessionRestoredScope = useRef<string | null>(null);
  const restoredDraftScope = useRef<string | null>(null);
  const [draftReadyScope, setDraftReadyScope] = useState<string | null>(null);
  const restoredSlotStart = useRef<string | null>(null);
  const draftCompleted = useRef(false);
  useEffect(() => {
    if (!settings?.onlineBookingWindowEnabled || step >= STEP_DONE || payment || isPending) return;
    const nextDate = clampPublicBookingCalendarDate(date, settings, bookingWindowNow);
    if (nextDate === date && (!selectedSlotStart || publicBookingCalendarStartAllowed(selectedSlotStart, settings, bookingWindowNow))) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      setDate(nextDate);
      setSelectedSlotStart("");
      restoredSlotStart.current = null;
      setStep(current => Math.min(current, STEP_TIME));
    });
    return () => { active = false; };
  }, [date, selectedSlotStart, settings, bookingWindowNow, step, payment, isPending]);
  useEffect(() => {
    const reset = () => { draftCompleted.current = true; };
    window.addEventListener("reylumi:experience-reset", reset);
    return () => window.removeEventListener("reylumi:experience-reset", reset);
  }, []);
  const activeInspiration =
    data.initialSelection.inspiration && !inspirationRemoved
      ? data.initialSelection.inspiration
      : null;

  const selectedServices = useMemo(
    () =>
      selectedServiceIds
        .map((id) => data.services.find((service) => service.id === id))
        .filter((service): service is PublicBookingPageData["services"][number] =>
          Boolean(service),
        ),
    [data.services, selectedServiceIds],
  );
  const addOnOptions = useMemo(
    () =>
      selectedServices.flatMap((parent) =>
        parent.addOnIds
          .map((id) => data.services.find((service) => service.id === id))
          .filter((service): service is PublicBookingPageData["services"][number] =>
            Boolean(service),
          )
          .filter((service) => !selectedServiceIds.includes(service.id))
          .filter((service) => !personalStaffId || (data.staffByService[service.id] ?? []).includes(personalStaffId))
          .map((service) => ({ parent, service })),
      ),
    [data.services, data.staffByService, personalStaffId, selectedServiceIds, selectedServices],
  );
  const selectedAddOns = useMemo(
    () =>
      selectedAddOnSelections
        .map((selection) => ({
          parent: data.services.find((service) => service.id === selection.parentServiceId),
          service: data.services.find((service) => service.id === selection.serviceId),
        }))
        .filter(
          (item): item is {
            parent: PublicBookingPageData["services"][number];
            service: PublicBookingPageData["services"][number];
          } => Boolean(item.parent && item.service),
        ),
    [selectedAddOnSelections, data.services],
  );
  const summaryLines = useMemo<SummaryLine[]>(
    () =>
      selectedServices.flatMap((service) => [
        {
          key: `service:${service.id}`,
          lineType: "service" as const,
          parentName: null,
          service,
        },
        ...selectedAddOns
          .filter((selection) => selection.parent.id === service.id)
          .map((selection) => ({
            key: `add_on:${selection.parent.id}:${selection.service.id}`,
            lineType: "add_on" as const,
            parentName: selection.parent.name,
            service: selection.service,
          })),
      ]),
    [selectedAddOns, selectedServices],
  );
  const summaryServices = useMemo(
    () => summaryLines.map((line) => line.service),
    [summaryLines],
  );
  const staffLines = useMemo(() => summaryLines.filter(line => line.lineType === "service"), [summaryLines]);
  const lineStaffIds = useMemo(
    () => summaryLines.map((line) => lineStaffByKey[line.lineType === "add_on" ? `service:${line.key.split(":")[1]}` : line.key] ?? ""),
    [lineStaffByKey, summaryLines],
  );
  // Automatic rotation may choose a different eligible professional at the
  // same price and time. Only promise a name when the customer selected it.
  function reviewedStaffName(index: number) {
    if (staffMode === "any" || (staffMode === "split" && !lineStaffIds[index])) return "Any available";
    return selectedSlot?.lines[index]?.staffName ?? "Any available";
  }
  const slotRequestSignature = useMemo(
    () =>
      JSON.stringify({
        addOnSelections: selectedAddOnSelections,
        timezone: settings?.timezoneIana,
        date,
        lineStaffIds,
        serviceIds: selectedServiceIds,
        staffId,
        staffMode,
      }),
    [
      date,
      lineStaffIds,
      selectedAddOnSelections,
      selectedServiceIds,
      staffId,
      staffMode,
      settings?.timezoneIana,
    ],
  );
  const slots =
    data.state === "ready" &&
    draftReadyScope === bookingDraftKey &&
    selectedServiceIds.length > 0 &&
    slotResult.signature === slotRequestSignature
      ? slotResult.slots.filter(slot => step >= STEP_DONE || payment || isPending || publicBookingCalendarStartAllowed(slot.startAt, settings, bookingWindowNow))
      : [];
  const slotsLoading =
    data.state === "ready" &&
    selectedServiceIds.length > 0 &&
    (slotResult.signature !== slotRequestSignature && !slotError);
  const eligibleStaff = useMemo(
    () => staffEligibleForServices(data, selectedServices.map((service) => service.id)),
    [data, selectedServices],
  );
  const selectedSlot = slots.find((slot) => slot.startAt === selectedSlotStart) ?? null;
  const professionalOnlyStaffId =
    activeInspiration?.readinessState === "professional_ready" &&
    selectedServiceIds.length === 0
      ? staffId
      : "";
  const visibleServices = mainServices
    .filter((service) => category === null || serviceCategoryKey(service.category) === category)
    .filter(service => `${service.name} ${service.description ?? ""}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
    .sort((left, right) => {
      if (!professionalOnlyStaffId) {
        return 0;
      }

      const leftMatches = (data.staffByService[left.id] ?? []).includes(
        professionalOnlyStaffId,
      );
      const rightMatches = (data.staffByService[right.id] ?? []).includes(
        professionalOnlyStaffId,
      );

      if (leftMatches === rightMatches) {
        return 0;
      }

      return leftMatches ? -1 : 1;
    });
  const total = selectedSlot
    ? selectedSlot.lines.reduce((sum, line) => sum + line.unitPrice, 0)
    : summaryServices.reduce((sum, service) => sum + service.basePrice, 0);
  const totalMinutes = selectedSlot
    ? selectedSlot.lines.reduce((sum, line) => sum + line.durationMinutes, 0)
    : summaryServices.reduce(
        (sum, service) => sum + service.durationMinutes,
        0,
      );
  const showTotalDuration = summaryServices.every(service => service.showDurationOnBooking !== false)
    && (!selectedSlot || selectedSlot.lines.every(line => line.showDurationOnBooking !== false));
  const splitSelectionValid = Boolean(
    staffLines.length > 1 &&
      staffLines.every((line) => {
        const selectedLineStaffId = lineStaffByKey[line.key];

        return (
          (!selectedLineStaffId && settings?.anyProfessionalEnabled) ||
          serviceStaffNames(data, line.service.id).some(
            (staff) => staff.id === selectedLineStaffId,
          )
        );
      }),
  );
  const availabilityScopes = useMemo<PublicBookingAvailabilityScope[]>(() => {
    if (!settings || summaryLines.length === 0) {
      return [];
    }
    if (personalStaffId) return [{ key: staffHintKey(personalStaffId), staffId: personalStaffId, staffMode: "specific" }];

    const scopes: PublicBookingAvailabilityScope[] = [];

    if (settings.anyProfessionalEnabled) {
      scopes.push({
        key: "any",
        staffMode: "any",
      });
    }

    for (const staff of eligibleStaff) {
      scopes.push({
        key: staffHintKey(staff.id),
        staffId: staff.id,
        staffMode: "specific",
      });
    }

    if (staffLines.length > 1) {
      for (const line of staffLines) {
        const index = summaryLines.indexOf(line);
        const autoLineStaffIds = [...lineStaffIds];
        summaryLines.forEach((item, i) => { if (i === index || item.key.startsWith(`add_on:${line.service.id}:`)) autoLineStaffIds[i] = ""; });
        scopes.push({
          key: splitHintKey(line.key, null),
          lineStaffIds: autoLineStaffIds,
          staffMode: "split",
        });

        for (const staff of serviceStaffNames(data, line.service.id)) {
          const nextLineStaffIds = [...lineStaffIds];
          summaryLines.forEach((item, i) => { if (i === index || item.key.startsWith(`add_on:${line.service.id}:`)) nextLineStaffIds[i] = staff.id; });

          scopes.push({
            key: splitHintKey(line.key, staff.id),
            lineStaffIds: nextLineStaffIds,
            staffMode: "split",
          });
        }
      }
    }

    return scopes;
  }, [data, eligibleStaff, lineStaffIds, personalStaffId, settings, summaryLines, staffLines]);
  const availabilityScopeSignature = useMemo(
    () => JSON.stringify({ scopes: availabilityScopes, serviceIds: selectedServiceIds, addOnSelections: selectedAddOnSelections, timezone: settings?.timezoneIana }),
    [availabilityScopes, selectedServiceIds, selectedAddOnSelections, settings?.timezoneIana],
  );
  const availabilityHints =
    availabilityResult.signature === availabilityScopeSignature
      ? availabilityResult.hints
      : {};
  const availabilityStatus =
    availabilityScopes.length === 0
      ? "idle"
      : availabilityResult.signature !== availabilityScopeSignature
        ? "loading"
        : "ready";
  function chooseService(serviceId: string) {
    const service = mainServices.find((candidate) => candidate.id === serviceId);

    if (!service) {
      return;
    }

    const nextSelectedServiceIds = selectedServiceIds.includes(serviceId)
      ? selectedServiceIds.filter((id) => id !== serviceId)
      : [...selectedServiceIds, serviceId];

    setSelectedServiceIds(nextSelectedServiceIds);
    setSelectedAddOnSelections((current) =>
      current.filter((selection) =>
        nextSelectedServiceIds.includes(selection.parentServiceId) &&
        !nextSelectedServiceIds.includes(selection.serviceId),
      ),
    );
    setSelectedSlotStart("");
    setError(null);

    // Keep the selected professional per service before switching to split staff.
    const preferredStaffId = staffMode === "specific" ? staffId : null;
    if (preferredStaffId) {
      setLineStaffByKey(current => ({ ...current, ...Object.fromEntries(
        nextSelectedServiceIds
          .filter(id => (data.staffByService[id] ?? []).includes(preferredStaffId))
          .map(id => [`service:${id}`, current[`service:${id}`] || preferredStaffId]),
      ) }));
    }

    if (nextSelectedServiceIds.length === 0) {
      if (data.initialSelection.staffId) return;
      setStaffId("");
      setStaffMode(settings?.anyProfessionalEnabled ? "any" : "specific");
      return;
    }

    const originalStaffId = activeInspiration?.originalStaffId ?? null;

    if (
      originalStaffId &&
      nextSelectedServiceIds.every((id) =>
        (data.staffByService[id] ?? []).includes(originalStaffId),
      )
    ) {
      setStaffId(originalStaffId);
      setStaffMode("specific");
      return;
    }

    if (
      staffMode === "specific" &&
      staffId &&
      !nextSelectedServiceIds.every((id) =>
        (data.staffByService[id] ?? []).includes(staffId),
      )
    ) {
      setStaffId("");
      setStaffMode(settings?.anyProfessionalEnabled ? "any" : "specific");
    }
  }

  function storeDraftForAuth() {
    return writeStoredBookingDraft(data, {
      date,
      identityMode,
      inspirationRemoved,
      staffLinkReleased: !keepInitialStaff,
      lineStaffByKey,
      notes: customer.notes,
      selectedAddOnSelections,
      selectedServiceIds,
      selectedSlotStart,
      staffId,
      staffMode,
      step,
    }, true);
  }

  useEffect(() => {
    if (data.state !== "ready" || !data.salon || !bookingDraftKey || restoredDraftScope.current === bookingDraftKey) {
      return;
    }

    let active = true;
    queueMicrotask(() => {
      if (!active) {
        return;
      }

      const previousScope = restoredDraftScope.current;
      restoredDraftScope.current = bookingDraftKey;
      draftCompleted.current = false;
      const draft = readStoredBookingDraft(data);
      if (!draft) {
        // A changed account or booking intent starts from its current server context.
        if (previousScope !== null) {
          setKeepInitialStaff(true);
          setSelectedServiceIds(initialServiceIds);
          setSelectedAddOnSelections(data.initialSelection.addOnSelections);
          setStaffMode(data.initialSelection.staffMode);
          setStaffId(data.initialSelection.staffId ?? "");
          setLineStaffByKey({});
          setDate(clampPublicBookingCalendarDate(data.initialSelection.date, data.settings));
          const startAllowed = publicBookingCalendarStartAllowed(data.initialSelection.startAt ?? "", data.settings);
          setSelectedSlotStart(startAllowed ? data.initialSelection.startAt ?? "" : "");
          setStep(Math.min(data.initialSelection.startAt && !startAllowed ? STEP_TIME : STEP_REVIEW, Math.max(STEP_SERVICES, data.initialSelection.initialStep)));
          setCustomer({ email: data.currentUser?.email ?? "", firstName: data.currentUser?.firstName ?? initialCustomerName.firstName, lastName: data.currentUser?.lastName ?? initialCustomerName.lastName, phone: data.currentUser?.phone ?? "", notes: "" });
          setIdentityMode("choice");
          setInspirationRemoved(false);
          setAccountSessionChanged(false);
          setResult(null);
          setPayment(undefined);
          initialSlotsLoaded.current = false;
          slotCache.current.clear();
          hintCache.current.clear();
          restoredSlotStart.current = null;
          manualDate.current = Boolean(data.initialSelection.dateExplicit || data.initialSelection.startAt);
        }
        setDraftReadyScope(bookingDraftKey);
        return;
      }
      sessionRestoredScope.current = bookingDraftKey;
      const firstService = mainServices.find(
        (service) => service.id === draft.selectedServiceIds[0],
      );

      setSelectedServiceIds(draft.selectedServiceIds);
      setKeepInitialStaff(!draft.staffLinkReleased);
      setSelectedAddOnSelections(draft.selectedAddOnSelections);
      setStaffMode(draft.staffMode);
      setStaffId(draft.staffId);
      setLineStaffByKey(draft.lineStaffByKey);
      manualDate.current = true;
      setDate(draft.date);
      // A saved time is a preference; only a new availability response can select it.
      restoredSlotStart.current = draft.selectedSlotStart;
      initialSlotsLoaded.current = true;
      slotCache.current.clear();
      hintCache.current.clear();
      setSlotResult({ signature: "", slots: [] });
      setSelectedSlotStart("");
      setInspirationRemoved(draft.inspirationRemoved === true);
      setCustomer({
        email: data.currentUser?.email ?? "",
        firstName:
          nonEmpty(data.currentUser?.firstName) ??
          initialCustomerName.firstName,
        lastName:
          nonEmpty(data.currentUser?.lastName) ??
          initialCustomerName.lastName,
        notes: draft.notes,
        phone: data.currentUser?.phone ?? "",
      });
      setIdentityMode(data.currentUser ? "choice" : draft.identityMode ?? "choice");
      setCategory(firstService ? serviceCategoryKey(firstService.category) : null);
      setStep(Math.min(STEP_REVIEW, Math.max(STEP_SERVICES, draft.step)));
      setDraftReadyScope(bookingDraftKey);
    });

    return () => {
      active = false;
    };
  }, [
    categoryNames,
    data,
    bookingDraftKey,
    data.currentUser,
    data.initialSelection.inspiration?.id,
    data.salon,
    data.services,
    data.state,
    initialCustomerName.firstName,
    initialCustomerName.lastName,
    mainServices,
    initialServiceIds,
  ]);

  const durableBookingDraft = useScopedUiDraft<BookingDraftSelection>({
    scope: data.currentUser?.id && experienceScope?.context.viewerId === data.currentUser.id ? experienceScope.context.scope : undefined,
    domain: "public-booking", params: { salonId: data.salon?.salonId, intent: bookingDraftContext(data) },
    enabled: data.state === "ready" && draftReadyScope === bookingDraftKey,
    value: { date, identityMode, inspirationRemoved, staffLinkReleased: !keepInitialStaff, lineStaffByKey, notes: customer.notes.slice(0, 2000), selectedAddOnSelections, selectedServiceIds, selectedSlotStart, staffId, staffMode, step: Math.min(STEP_REVIEW, step) },
    dirty: step < STEP_DONE && !result && (selectedServiceIds.length > 0 || Boolean(customer.notes)),
    validate: (value: unknown): value is BookingDraftSelection => {
      const item = value as Partial<BookingDraftSelection> | null;
      return Boolean(item && typeof item.date === "string" && typeof item.notes === "string" && item.notes.length <= 2000 && typeof item.staffId === "string" && typeof item.selectedSlotStart === "string" && Number.isInteger(item.step) &&
        ["any", "specific", "split"].includes(item.staffMode ?? "") && Array.isArray(item.selectedServiceIds) && item.selectedServiceIds.length <= 100 && item.selectedServiceIds.every(id => typeof id === "string") &&
        Array.isArray(item.selectedAddOnSelections) && item.selectedAddOnSelections.length <= 100 && item.selectedAddOnSelections.every(line => line && typeof line.parentServiceId === "string" && typeof line.serviceId === "string") && item.lineStaffByKey && typeof item.lineStaffByKey === "object");
    },
    onRestore: saved => {
      if (sessionRestoredScope.current === bookingDraftKey || draftCompleted.current || isPending || result || payment || step >= STEP_DONE || !data.salon) return;
      const draft = normalizeStoredBookingDraft({ ...saved, accountId: data.currentUser?.id ?? null, authHandoff: false, context: bookingDraftContext(data), salonId: data.salon.salonId, savedAt: Date.now(), version: 3 }, data);
      setKeepInitialStaff(!draft.staffLinkReleased);
      setSelectedServiceIds(draft.selectedServiceIds); setSelectedAddOnSelections(draft.selectedAddOnSelections); setStaffMode(draft.staffMode); setStaffId(draft.staffId); setLineStaffByKey(draft.lineStaffByKey);
      manualDate.current = true; setDate(draft.date); restoredSlotStart.current = draft.selectedSlotStart;
      initialSlotsLoaded.current = true; slotCache.current.clear(); hintCache.current.clear();
      setSlotResult({ signature: "", slots: [] }); setSelectedSlotStart("");
      setInspirationRemoved(draft.inspirationRemoved === true);
      setCustomer(current => ({ ...current, notes: draft.notes })); setIdentityMode(data.currentUser ? "choice" : draft.identityMode ?? "choice");
      setStep(Math.min(STEP_REVIEW, Math.max(STEP_SERVICES, draft.step)));
    },
  });

  useEffect(() => {
    if (!bookingDraftKey || draftReadyScope !== bookingDraftKey || data.state !== "ready" || draftCompleted.current || step >= STEP_DONE || isPending) return;
    writeStoredBookingDraft(data, {
      date, identityMode, inspirationRemoved, staffLinkReleased: !keepInitialStaff, lineStaffByKey, notes: customer.notes,
      selectedAddOnSelections, selectedServiceIds,
      selectedSlotStart: restoredSlotStart.current ?? selectedSlotStart,
      staffId, staffMode, step,
    });
  }, [bookingDraftKey, draftReadyScope, data, date, identityMode, inspirationRemoved, keepInitialStaff, lineStaffByKey, customer.notes, selectedAddOnSelections, selectedServiceIds, selectedSlotStart, staffId, staffMode, step, isPending]);

  useEffect(() => {
    if (data.state !== "ready" || !data.salon || availabilityScopes.length === 0 || step >= STEP_REVIEW) return;
    const hintRequestCache = hintCache.current;
    let active = true;
    let ownedController:AbortController|undefined;
    const signature = availabilityScopeSignature;
    const timer = setTimeout(async () => {
      setAvailabilityError(false);
      let entry = hintRequestCache.get(signature);
      if (!entry || entry.expires < Date.now()) {
        if (hintRequestCache.size >= 24) hintRequestCache.delete(hintRequestCache.keys().next().value!);
        ownedController=new AbortController();
        entry = { expires: Date.now() + 30000, controller:ownedController, promise: loadPublicBookingAvailabilityHintsAction({ salonId: data.salon!.salonId, scopes: availabilityScopes, selection: { addOnSelections: selectedAddOnSelections, serviceId: selectedServiceIds[0] ?? null, serviceIds: selectedServiceIds } },ownedController.signal) };
        hintRequestCache.set(signature, entry);
      }
      try {
        const hints = await entry.promise;
        entry.settled=true;
        if (active) setAvailabilityResult({ hints: Object.fromEntries(hints.map(hint => [hint.key, hint])), signature });
      } catch { if(hintRequestCache.get(signature)===entry)hintRequestCache.delete(signature); if (active) setAvailabilityError(true); }
    }, hintRequestCache.has(signature) ? 0 : 180);
    return () => {
      active = false; clearTimeout(timer);
      const entry=hintRequestCache.get(signature);
      if(ownedController && entry?.controller===ownedController && !entry.settled){
        ownedController.abort();hintRequestCache.delete(signature);
      }
    };
  }, [availabilityScopeSignature, availabilityScopes, data.salon, data.state, selectedAddOnSelections, selectedServiceIds, availabilityRetry, embedded, step]);

  useEffect(() => {
    if (selectedServiceIds.length === 0 || staffMode !== "specific" || !staffId) {
      return;
    }

    if (eligibleStaff.some((staff) => staff.id === staffId)) {
      return;
    }

    queueMicrotask(() => {
      setStaffId("");
      setStaffMode(settings?.anyProfessionalEnabled ? "any" : "specific");
      setSelectedSlotStart("");
    });
  }, [eligibleStaff, selectedServiceIds.length, settings, staffId, staffMode]);

  const slotReadDelay = step >= STEP_TIME ? 0 : 120;
  useEffect(() => {
    if (data.state !== "ready" || selectedServiceIds.length === 0 || draftReadyScope !== bookingDraftKey) return;
    const slotRequestCache = slotCache.current;
    let active = true;
    let ownedController:AbortController|undefined;
    const signature = slotRequestSignature;
    const selectionSignature = JSON.stringify({ selectedServiceIds, selectedAddOnSelections, lineStaffIds, staffId, staffMode, timezone: settings?.timezoneIana });
    const findEarliest = !manualDate.current && searchedSelection.current !== selectionSignature;
    if (!initialSlotsLoaded.current) {
      initialSlotsLoaded.current = true;
      if ((data.availabilityResolved || data.slots.length > 0) && data.initialSelection.staffMode !== "split" && (!settings?.onlineBookingWindowEnabled || date === data.initialSelection.date)) slotRequestCache.set(signature, { expires: Date.now() + 30000, promise: Promise.resolve(data.slots) });
    }
    const timer = setTimeout(async () => {
      setSlotError(false);
      setNoFutureTimes(false);
      let entry = slotRequestCache.get(signature);
      if (!entry || entry.expires < Date.now()) {
        if (slotRequestCache.size >= 32) slotRequestCache.delete(slotRequestCache.keys().next().value!);
        ownedController=new AbortController();
        entry = { expires: Date.now() + 30000, controller:ownedController, promise: loadPublicBookingSlotsAction({ salonId: data.salon?.salonId ?? "", selection: { findEarliest, addOnSelections: selectedAddOnSelections, date, lineStaffIds, serviceId: selectedServiceIds[0] ?? null, serviceIds: selectedServiceIds, staffId, staffMode } },ownedController.signal) };
        slotRequestCache.set(signature, entry);
      }
      try {
        const responseSlots = await entry.promise;
        const nextSlots = responseSlots.filter(slot => publicBookingCalendarStartAllowed(slot.startAt, settings));
        entry.settled=true;
        if (!active) return;
        setNoFutureTimes(findEarliest && nextSlots.length === 0);
        searchedSelection.current = selectionSignature;
        const nextDate = findEarliest && nextSlots[0] && settings ? zonedDateKey(new Date(nextSlots[0].startAt), settings.timezoneIana) : date;
        const nextSignature = nextDate === date ? signature : JSON.stringify({ ...JSON.parse(signature), date: nextDate });
        if (nextDate !== date) {
          // Earliest search results belong only to the resolved salon date.
          if (slotRequestCache.get(signature) === entry) slotRequestCache.delete(signature);
          slotRequestCache.set(nextSignature, { expires: Date.now() + 30000, promise: Promise.resolve(nextSlots) });
          setDate(nextDate);
        }
        setSlotResult({ signature: nextSignature, slots: nextSlots });
        if (restoredSlotStart.current !== null) {
          const savedStart = restoredSlotStart.current;
          restoredSlotStart.current = null;
          const savedSlot = nextSlots.find(slot => slot.startAt === savedStart);
          setSelectedSlotStart(savedSlot?.startAt ?? "");
          if (!savedSlot) setStep(current => Math.min(current, STEP_TIME));
        } else {
          setSelectedSlotStart(current => nextSlots.some(slot => slot.startAt === current) ? current : "");
        }
      } catch { if(slotRequestCache.get(signature)===entry)slotRequestCache.delete(signature); if (active) setSlotError(true); }
    }, slotRequestCache.has(signature) ? 0 : slotReadDelay);
    return () => {
      active = false; clearTimeout(timer);
      const entry=slotRequestCache.get(signature);
      if(ownedController && entry?.controller===ownedController && !entry.settled){
        ownedController.abort();slotRequestCache.delete(signature);
      }
    };
  }, [bookingDraftKey, draftReadyScope, data.salon?.salonId, data.state, data.slots, data.availabilityResolved, data.initialSelection.staffMode, data.initialSelection.date, date, lineStaffIds, selectedAddOnSelections, selectedServiceIds, slotRequestSignature, staffId, staffMode, availabilityRetry, settings, slotReadDelay]);

  if (personalStaffUnavailable && data.salon && ["ready", "incomplete", "no_slots"].includes(data.state)) {
    return <main className={`${compact.root} ${embedded ? compact.embedded : ""}`}><section className={compact.shell}>
      <header className={compact.header}><strong><SalonName name={data.salon.name} salonId={data.salon.salonId}/></strong>{embedded ? <button type="button" className={compact.icon} aria-label="Close booking" onClick={onClose}>&times;</button> : null}</header>
      <div className={compact.content}><h1>This staff member is not accepting online bookings</h1><p className={compact.muted}>You can still check appointments with the salon.</p><a className={compact.textLink} href={`/book/${data.salon.salonId}`}>Book with salon &rsaquo;</a></div>
    </section></main>;
  }
  if (data.state !== "ready" || !settings || !data.salon) {
    if (embedded) return <div className={compact.unavailable}><button className={compact.icon} onClick={onClose} aria-label="Close booking">&times;</button><h2>{data.title}</h2><p className={compact.muted}>{data.message}</p></div>;
    return <UnavailableState data={data} />;
  }

  const signedIn = Boolean(data.currentUser);
  const accountDisplayName =
    nonEmpty(data.currentUser?.displayName) ??
    nonEmpty([data.currentUser?.firstName, data.currentUser?.lastName].filter(Boolean).join(" ")) ??
    nonEmpty(data.currentUser?.email) ??
    nonEmpty(data.currentUser?.phone) ??
    "Your Reylumi account";
  const accountMaskedEmail = maskEmail(data.currentUser?.email);
  const accountMaskedPhone = maskPhone(data.currentUser?.phone);
  const signedInNeedsName =
    signedIn &&
    !nonEmpty(data.currentUser?.displayName) &&
    !nonEmpty(data.currentUser?.firstName) &&
    !nonEmpty(data.currentUser?.lastName);
  const signedInNeedsPhone = signedIn && !nonEmpty(data.currentUser?.phone);
  const emailRequired = Boolean(bookingDeposit);
  const signedInNeedsEmail = signedIn && emailRequired && !nonEmpty(data.currentUser?.email);
  const signedInDetailsComplete =
    (!signedInNeedsName ||
      Boolean(customer.firstName.trim() || customer.lastName.trim())) &&
    (!signedInNeedsPhone || Boolean(customer.phone.trim())) &&
    (!signedInNeedsEmail || Boolean(customer.email.trim()));
  const contactDetailsGuidance = signedInNeedsPhone && !customer.phone.trim()
    ? "Add your phone number to finish booking."
    : signedInNeedsName && !(customer.firstName.trim() || customer.lastName.trim())
      ? "Add your name to finish booking."
      : signedInNeedsEmail && !customer.email.trim()
        ? "Add your email to finish booking."
        : "Review your contact details.";
  const guestDetailsComplete = Boolean(
    (customer.firstName.trim() || customer.lastName.trim()) &&
      customer.phone.trim() &&
      (!emailRequired || customer.email.trim()),
  );
  const detailsCanContinue = signedIn
    ? signedInDetailsComplete
    : identityMode === "guest" && guestDetailsComplete;
  const staffSelectionValid = (staffMode === "any" && settings?.anyProfessionalEnabled) ||
    (staffMode === "specific" && eligibleStaff.some(staff => staff.id === staffId)) ||
    (staffMode === "split" && splitSelectionValid);
  const isAvailability = step === STEP_PROFESSIONAL || step === STEP_TIME;
  const canContinue =
    step === STEP_SERVICES
      ? selectedServiceIds.length > 0
      : isAvailability ? Boolean(staffSelectionValid && selectedSlot) : true;
  const accountManageHref =
    result?.ok && result.accountLinked && result.bookingId
      ? `/my-bookings?details=${encodeURIComponent(result.bookingId)}`
      : null;
  const guestManageHref =
    result?.manageToken && typeof window !== "undefined"
      ? `${browserPublicOrigin()}/booking/manage/${result.manageToken}`
      : result?.manageToken
        ? `/booking/manage/${result.manageToken}`
        : null;
  const manageHref = accountManageHref ?? guestManageHref ??
    (result?.ok && result.code === "duplicate" && !result.accountLinked ? "/booking/recover" : null);
  const authReturnPath =
    data.salon && activeInspiration
      ? `/book/${data.salon.salonId}?${new URLSearchParams({
          inspiration: activeInspiration.id,
          source: data.initialSelection.source,
        }).toString()}`
      : data.salon
        ? `/book/${data.salon.salonId}${data.staffLink ? `?${new URLSearchParams({
            staffId: data.staffLink.staffId,
            source: data.initialSelection.source,
            ...(data.initialSelection.serviceId ? { serviceId: data.initialSelection.serviceId } : {}),
            ...(data.initialSelection.dateExplicit ? { date: data.initialSelection.date } : {}),
            ...(data.initialSelection.startAt ? { startAt: data.initialSelection.startAt } : {}),
          }).toString()}` : ""}`
        : "/explore";
  const signInHref = `/login?next=${encodeURIComponent(authReturnPath)}`;
  const signupHref = `/signup?next=${encodeURIComponent(authReturnPath)}`;

  function setCustomerField(key: keyof CustomerDraft, value: string) {
    if (key !== "notes") touchedContact.current.add(key);
    setCustomer((current) => ({
      ...current,
      [key]: value,
    }));

    if (key !== "notes" && key !== "fullName") {
      setFieldErrors((current) => {
        const next = { ...current };
        delete next[key];
        return next;
      });
    }
  }

  function validateCustomerDetails() {
    const requiresName =
      !signedIn ||
      (!nonEmpty(data.currentUser?.displayName) &&
        !nonEmpty(data.currentUser?.firstName) &&
        !nonEmpty(data.currentUser?.lastName));
    const requiresPhone = !signedIn || !nonEmpty(data.currentUser?.phone);
    const requiresEmail = emailRequired && (!signedIn || !nonEmpty(data.currentUser?.email));
    const nextErrors = publicBookingContactErrors(customer, { name: requiresName, phone: requiresPhone, email: requiresEmail });

    setFieldErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  }

  function submitBooking() {
    if (submittingBooking.current) return;
    if (!selectedSlot || !settings) {
      setError("Choose an available time.");
      setStep(STEP_TIME);
      return;
    }

    if (selectedSlot.lines.length !== summaryLines.length ||
        summaryLines.some((line, i) => selectedSlot.lines[i]?.serviceId !== line.service.id)) {
      setError("Your service selection has changed. Check the services and add-ons again.");
      setSelectedSlotStart("");
      setStep(STEP_SERVICES);
      return;
    }
    if (selectedServiceIds.length === 0) {
      setError("Choose a service to continue.");
      setStep(STEP_SERVICES);
      return;
    }

    if (!validateCustomerDetails()) {
      setStep(STEP_REVIEW);
      return;
    }

    setError(null);
    submittingBooking.current = true;
    onBusyChange?.(true);
    startTransition(async () => {
      try {
        const previous = attempt.current?.key === idempotencyKey ? attempt.current : null;
        const proof = previous?.proof ?? Array.from(crypto.getRandomValues(new Uint8Array(32)),
          byte => byte.toString(16).padStart(2, "0")).join("");
        attempt.current = { key: idempotencyKey, proof };
        const response = await createPublicBookingAction({
          attemptProof: proof,
          retry: !!previous,
          review: reviewedBooking(selectedSlot, settings.timezoneIana, bookingDeposit),
          expectedAccountId: data.currentUser?.id ?? null,
          addOnSelections: selectedAddOnSelections,
          customerEmail: customer.email,
          customerFirstName: customer.firstName,
          customerLastName: customer.lastName,
          customerPhone: customer.phone,
          honeypot,
          idempotencyKey,
          paymentCheckout,
          lineStaffIds,
          inspirationId:
            activeInspiration?.status === "unavailable"
              ? null
              : activeInspiration?.id ?? null,
          lookId:
            activeInspiration?.sourceType === "salon_profile_look" &&
            activeInspiration.status !== "unavailable"
              ? activeInspiration.id
              : null,
          publicNotes: customer.notes,
          salonId: data.salon?.salonId ?? "",
          serviceId: selectedServiceIds[0] ?? null,
          serviceIds: selectedServiceIds,
          source: data.initialSelection.source,
          sourceReferenceType:
            activeInspiration?.status === "unavailable"
              ? null
              : activeInspiration?.sourceType ?? null,
          staffId,
          staffMode,
          startAt: selectedSlot.startAt,
        });

        if (response.payment) {
          if (response.payment.url) openBookingPayment(response.payment.url);
          setPayment(response.payment);
          return;
        }
        if (response.ok && response.bookingId) {
          window.dispatchEvent(new Event("reylumi:rewards-changed"));
          draftCompleted.current = true;
          clearStoredBookingDraft(data);
          if (response.accountLinked && !embedded) {
            setResult(response);
            setStep(STEP_DONE);
            router.replace(`/my-bookings?created=${encodeURIComponent(response.bookingId)}&message=Booking%20created%20successfully.`);
            return;
          }
          setResult(response);
          setStep(STEP_DONE);
          setIdempotencyKey(newIdempotencyKey());
          return;
        }

        setResult(null);

        if (response.code === "account_session_changed") {
          const draftSaved = storeDraftForAuth();
          setAccountSessionChanged(true);
          setError(draftSaved ? response.message : "Please sign in again to confirm this booking. You may need to choose your services and time again.");
          setStep(STEP_REVIEW);
          return;
        }

        if (response.code === "review_changed" || response.code === "unavailable_slot") {
          if (response.code === "review_changed") {
            setUpdatedPolicy({salonId: data.salon?.salonId ?? "", original: data.bookingDeposit, deposit: response.currentDeposit ?? null});
            setPaymentCheckout(response.currentDeposit?.checkout === "hosted" ? "hosted" : "embedded");
            setIdempotencyKey(newIdempotencyKey());
            slotCache.current.clear();
          }
          slotCache.current.delete(slotRequestSignature);
          hintCache.current.clear();
          setSlotResult({ signature: "", slots: [] });
          setAvailabilityRetry(value => value + 1);
          setSelectedSlotStart("");
          setError(response.code === "review_changed" ? response.message : "That time is no longer available. Choose another time.");
          setStep(STEP_TIME);
          return;
        }

        if (
          response.code === "required_customer_details" ||
          response.code === "invalid_customer_email" ||
          response.code === "invalid_customer_phone"
        ) {
          setEditDetails(true);
          validateCustomerDetails();
          setError(response.message);
          setStep(STEP_REVIEW);
          return;
        }

        setError(response.message || "We couldn't submit this booking. Try again.");
      } catch {
        setResult(null);
        setError("We couldn't submit this booking. Try again.");
      } finally {
        submittingBooking.current = false;
        onBusyChange?.(false);
      }
    });
  }

  const dateStrip = Array.from({ length: 7 }, (_, index) => {
    const base = new Date(`${date}T12:00:00Z`);
    base.setUTCDate(base.getUTCDate() + index);
    const value = base.toISOString().slice(0, 10);

    return {
      label: new Intl.DateTimeFormat("en-US", {
        day: "numeric",
        month: "short",
        timeZone: "UTC",
        weekday: "short",
      }).format(base),
      value,
    };
  }).filter(day => !settings.onlineBookingWindowEnabled || day.value >= calendarBounds.minDate && (!calendarBounds.maxDate || day.value <= calendarBounds.maxDate));
  const salonLocation = [data.salon.addressLine1, data.salon.city, data.salon.state].filter(Boolean).join(", ");
  const bookingConfirmed = result?.confirmationStatus
    ? result.confirmationStatus === "confirmed"
    : result?.status === "confirmed";
  const confirmationTitle =
    result?.ok && bookingConfirmed
      ? "Booking confirmed"
      : result?.ok
        ? "Request received"
        : "Booking not submitted";
  const primaryActionLabel = step === STEP_REVIEW
    ? isPending ? "Submitting..." : bookingDeposit ? "Continue to payment" : settings.confirmationMode === "instant_booking" ? "Confirm booking" : "Request appointment"
    : step === STEP_SERVICES ? "Choose time & staff" : "Review appointment";
  const primaryActionDisabled = Boolean(payment) || isPending || (step === STEP_REVIEW ? accountSessionChanged || !selectedSlot || (!signedIn && !settings.guestBookingEnabled) : !canContinue);

  const bookingFlowState = isPending
    ? "submitting"
    : result?.ok && result.bookingId
      ? "confirmed"
      : error
        ? "recoverable_error"
        : selectedServiceIds.length === 0
          ? "selection_incomplete"
          : !selectedSlot
            ? "ready_for_slot"
            : !detailsCanContinue
              ? "identity_required"
              : "ready_to_submit";

  function activatePrimaryAction() {
    if (step === STEP_REVIEW) { submitBooking(); return; }
    if (isAvailability) { if (canContinue) setStep(STEP_REVIEW); return; }
    if (step === STEP_SERVICES && (personalStaffId || staffLines.length === 1) && staffMode === "specific" && staffId && summaryLines.every(line => serviceStaffNames(data, line.service.id).some(staff => staff.id === staffId))) { setStep(STEP_TIME); return; }
    if (step === STEP_SERVICES && staffLines.length > 1) {
      const preferredStaffId = (staffMode === "specific" ? staffId : null) || (keepInitialStaff ? data.initialSelection.staffId : null);
      setLineStaffByKey(current => Object.fromEntries(staffLines.map(line => {
        const eligible = serviceStaffNames(data, line.service.id);
        const previous = current[line.key];
        return [line.key, previous && eligible.some(staff => staff.id === previous) ? previous : preferredStaffId && eligible.some(staff => staff.id === preferredStaffId) ? preferredStaffId : ""];
      })));
      setStaffMode("split");
    }
    setStep(STEP_TIME);
  }

  function removeInspiration() {
    setInspirationRemoved(true);

    if (selectedServiceIds.length === 0) {
      setStep(STEP_SERVICES);
    }
  }

  const splitStaff = staffLines.length > 1;
  const staffGroups = splitStaff ? staffLines : [{ key: "all", service: { name: selectedServices.map(service => service.name).join(" + "), durationMinutes: totalMinutes, showDurationOnBooking: showTotalDuration } }];
  const optionsParent = selectedServices.find(service => service.id === optionsServiceId);
  const chooseStaff = (lineKey: string, value: string) => {
    setSelectedSlotStart("");
    setError(null);
    if (splitStaff) {
      setStaffMode("split");
      setLineStaffByKey(current => ({ ...current, [lineKey]: value }));
    } else { setStaffMode(value ? "specific" : "any"); setStaffId(value); }
  };
  const goBack = () => { setError(null); setStep(current => current === STEP_REVIEW ? STEP_TIME : STEP_SERVICES); };
  const isReview = step === STEP_REVIEW;
  const selectedServiceNames = summaryLines.map(line => line.service.name).join(" + ");
  const addMoreButton = <button type="button" className={compact.textLink} disabled={isPending} onClick={() => { setCategory(null); setSearch(""); setError(null); setStep(STEP_SERVICES); }}>+ Add more</button>;
  const releasePersonalStaff = () => {
    setKeepInitialStaff(false); setSelectedSlotStart(""); setLineStaffByKey({}); setError(null);
    setStaffId(""); setStaffMode(settings.anyProfessionalEnabled ? "any" : "specific");
    setCategory(null); setSearch(""); setStep(selectedServiceIds.length ? STEP_PROFESSIONAL : STEP_SERVICES);
  };
  const findFirstAvailable = () => {
    manualDate.current = false; searchedSelection.current = "";
    slotCache.current.clear(); setSelectedSlotStart(""); setAvailabilityRetry(value => value + 1);
  };
  const visibleSteps = STEPS;

  if (payment) return <main className={`${compact.root} ${embedded ? compact.embedded : ""}`}><section className={compact.shell}>
    <header className={compact.header}><span className={compact.icon} aria-hidden="true"/><div className={compact.salon}>{data.salon.logoUrl ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img className={compact.logo} src={data.salon.logoUrl} alt="" />
    ) : null}<strong><SalonName name={data.salon.name} salonId={data.salon.salonId}/></strong></div>{embedded ? <button className={compact.icon} type="button" aria-label="Close payment" onClick={onClose}>&times;</button> : <span className={compact.icon} aria-hidden="true"/>}</header>
    {salonLocation ? <BookingAddress address={salonLocation}/> : null}
    <div className={`${compact.content} ${compact.paymentContent}`}><h1>Appointment payment</h1><BookingCardPayment payment={payment} /></div>
  </section></main>;

  return <main className={`${compact.root} ${embedded ? compact.embedded : ""}`} data-booking-surface="public" onInputCapture={durableBookingDraft.markEdited} onClickCapture={durableBookingDraft.markEdited} data-booking-complete={step === STEP_DONE ? "true" : undefined} data-booking-flow-state={bookingFlowState} data-testid="public-booking-root">
    <section className={compact.shell} data-testid="public-booking-shell" data-booking-step={step}>
      <header className={compact.header}>
        {step > STEP_SERVICES && step < STEP_DONE ? <button className={compact.icon} type="button" aria-label="Back to previous step" onClick={goBack}>&larr;</button> : embedded ? <span className={compact.icon} aria-hidden="true" /> : <a className={compact.icon} aria-label="Back to Explore" href="/explore">&larr;</a>}
        <div className={compact.salon}>{data.salon.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className={compact.logo} src={data.salon.logoUrl} alt="" />
        ) : null}<a href={`/explore/salons/${data.salon.salonId}`} className="hover:underline"><SalonName name={data.salon.name} salonId={data.salon.salonId}/></a></div>
        {embedded ? <button className={compact.icon} onClick={onClose} aria-label="Close booking" type="button">&times;</button> : <a className={compact.icon} href="/explore" aria-label="Close booking">&times;</a>}
      </header>
      {salonLocation && step < STEP_DONE ? <BookingAddress address={salonLocation} /> : null}
      {!embedded && step < STEP_DONE ? <nav className={compact.progress} aria-label="Booking progress" data-testid="public-booking-stepper">
        {visibleSteps.map(({label, index}, position) => <span key={label} className="inline-flex items-center gap-3"><button aria-current={step === index || (index === STEP_TIME && isAvailability) ? "step" : undefined} data-complete={index<step && !(index === STEP_TIME && isAvailability)} disabled={(index > step && !(index === STEP_TIME && isAvailability)) || isPending} onClick={() => setStep(index)} type="button"><span className={compact.stepIndex} aria-hidden="true">{position+1}</span>{label}</button>{position < visibleSteps.length - 1 ? <span aria-hidden="true">&rsaquo;</span> : null}</span>)}
      </nav> : null}
      <div ref={bookingContentRef} onFocusCapture={event => {
        const field = event.target;
        if (embedded || !(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) ||
            !field.classList.contains(compact.field)) return;
        const edge = bookingFooterRef.current?.getBoundingClientRect().top ?? window.innerHeight;
        if (field.getBoundingClientRect().bottom >= edge ||
            window.matchMedia("(max-width:767px), (max-height:500px)").matches) {
          field.scrollIntoView({block:"center",behavior:"instant"});
        }
      }} className={`${compact.content} ${step === STEP_DONE ? compact.successContent : ""}`} data-testid="public-booking-content">
        {personalStaff && step < STEP_DONE ? <div className={compact.personalStaff} aria-label="Selected staff">
          {personalStaff.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img className={compact.avatar} src={personalStaff.avatarUrl} alt="" />
          ) : <span className={compact.avatar} aria-hidden="true">{initialsFor(personalStaff.displayName)}</span>}
          <span><strong>Book with {personalStaff.displayName}</strong>{personalStaff.jobTitle ? <small>{personalStaff.jobTitle}</small> : null}</span>
          <button type="button" className={compact.textLink} disabled={isPending} onClick={releasePersonalStaff}>View other staff</button>
        </div> : null}
        {data.bookingPolicy && step < STEP_DONE ? <details className={compact.notes} open={step === STEP_REVIEW}><summary>Salon booking rules</summary><p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", padding: "12px 0" }}>{data.bookingPolicy}</p></details> : null}
        {error ? <div className={compact.error} role="alert"><p>{error}</p>{accountSessionChanged ? <a className={`${compact.textLink} mt-1 inline-block text-sm font-medium underline underline-offset-2`} href={signInHref} onClick={storeDraftForAuth}>sign in</a> : null}</div> : null}
        {!error && activeInspiration?.message && (activeInspiration.status === "service_unavailable" || activeInspiration.status === "staff_unavailable") ? <p className={compact.error} role="status">{activeInspiration.message}</p> : null}
        {step === STEP_SERVICES ? <section>
          <h1 className={compact.srOnly} tabIndex={-1}>Choose services</h1>
          {embedded && keepInitialStaff && data.initialSelection.staffId ? <p className={compact.muted}>With {data.staff.find(staff => staff.id === data.initialSelection.staffId)?.displayName ?? "your selected staff"}</p> : null}
          <div className={compact.searchRow}>
            <input className={compact.field} value={search} onChange={event => setSearch(event.target.value)} placeholder="Search services" aria-label="Search services" type="search" />
            <button className={compact.filterButton} type="button" aria-label={category === null ? "Filter service categories" : `Filter service categories: ${category || "Uncategorized"}`} aria-expanded={categoryFilterOpen} aria-controls={categoryFilterId} data-active={category !== null} onClick={() => setCategoryFilterOpen(value => !value)}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18"/><circle cx="8" cy="6" r="2" fill="white"/><circle cx="16" cy="12" r="2" fill="white"/><circle cx="10" cy="18" r="2" fill="white"/></svg>
            </button>
          </div>
          {categoryFilterOpen ? <div id={categoryFilterId} className={compact.categoryFilter} role="group" aria-label="Service categories">{[null, ...categoryNames].map(key => <button key={key === null ? "all-categories" : `category-${key}`} type="button" aria-pressed={category === key} onClick={() => { setCategory(key); setCategoryFilterOpen(false); }}>{key === null ? "All services" : key || "Uncategorized"}</button>)}</div> : null}
          <div className={compact.list}>{groupServiceCatalog(visibleServices, visibleServices.map(service => service.id), groupServiceCatalog(mainServices).map(group => group.key)).map(group => <section key={group.key} aria-label={group.label} className={compact.serviceGroup}>
            <h2>{group.label}</h2>{group.services.map(service => {
            const selected = selectedServiceIds.includes(service.id);
            const options = service.addOnIds.filter(id => data.services.some(item => item.id === id && !selectedServiceIds.includes(id)) && (!personalStaffId || (data.staffByService[id] ?? []).includes(personalStaffId)));
            const extras = selectedAddOnSelections.filter(item => item.parentServiceId === service.id).length;
            return <BookingServiceRow key={service.id} service={service} imageUrl={service.imageUrl ?? data.looks?.find(look => look.serviceId === service.id && look.imageUrl)?.imageUrl}
              selected={selected} expanded={expandedServiceId === service.id} disabled={isPending} price={`${money(service.basePrice)}${service.priceIsStarting ? "+" : ""}`} duration={minutes(service.durationMinutes)}
              onToggle={() => setExpandedServiceId(current => current === service.id ? null : service.id)}
              onSelect={() => { chooseService(service.id); if (!selected && options.length > 0) setOptionsServiceId(service.id); }}>
              {selected && options.length > 0 ? <button className={compact.textLink} type="button" onClick={() => setOptionsServiceId(service.id)}>Options{extras ? ` \u00b7 ${extras} selected` : ""} &rsaquo;</button> : null}
            </BookingServiceRow>;
          })}</section>)}</div>
                    {visibleServices.length === 0 ? <div className={compact.emptyState}><p>No services match your search.</p><button type="button" className={compact.textLink} onClick={()=>{setSearch("");setCategory(null);}}>Clear filters</button></div> : null}
        </section> : null}
        {isAvailability ? <section><h1 tabIndex={-1}>Choose time &amp; staff</h1><p className={compact.stepHint}>Times are local to the salon. Choose your preferred staff and a start time.</p><div className={compact.availabilityGrid}>
          {!personalStaffId ? <div><h2>Staff preference</h2>
          {staffGroups.map(line => {
            const options = splitStaff ? serviceStaffNames(data, (line as SummaryLine).service.id) : eligibleStaff;
            const value = splitStaff ? staffMode === "specific" ? staffId : lineStaffByKey[line.key] ?? "" : staffMode === "specific" ? staffId : "";
            const hintKey = (id: string) => splitStaff ? splitHintKey(line.key, id || null) : id ? staffHintKey(id) : "any";
            return <fieldset className={compact.staffGroup} key={line.key}><legend>{line.service.name}{line.service.showDurationOnBooking !== false && <span className={compact.muted}> &middot; {minutes(line.service.durationMinutes)}</span>}</legend>
              {[...(settings.anyProfessionalEnabled ? [{ id: "", displayName: "Any available", avatarUrl: null }] : []), ...options].map(staff => <label className={compact.staff} data-selected={value===staff.id && (staffMode!=="specific"||Boolean(staffId))} key={staff.id || "any"}>
                {staff.avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img className={compact.avatar} src={staff.avatarUrl} alt="" />
                ) : <span className={compact.avatar}>{staff.id ? initialsFor(staff.displayName) : "AA"}</span>}
                <span className={compact.staffMeta}><strong>{staff.displayName}</strong><small>{availabilityStatus === "loading" ? "Checking times..." : availabilityError ? "Choose a time below" : nextAvailabilityText({ hint: availabilityHints[hintKey(staff.id)], timezone: settings.timezoneIana })}</small></span>
                <input className={compact.check} type="radio" name={`staff-${line.key}`} aria-label={`${line.service.name}: ${staff.displayName}`} checked={value === staff.id && (staffMode !== "specific" || Boolean(staffId))} onChange={() => chooseStaff(line.key, staff.id)} />
              </label>)}
              {options.length === 0 ? <p className={compact.muted}>No eligible staff for this selection.</p> : null}
            </fieldset>;
          })}
          <p className={compact.muted}>Availability is checked again when you submit.</p>
          </div> : null}
          <div><h2>Available times</h2>{embedded ? <div className={compact.quickSelection}>{activeInspiration?.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={activeInspiration.imageUrl} alt="" />) : null}<div><div className={compact.selectionTitle}><strong>{selectedServiceNames}</strong>{addMoreButton}</div><p className={compact.muted}>{data.staff.find(staff => staff.id === staffId)?.displayName ?? "Any available"} &middot; <SalonName name={data.salon.name} salonId={data.salon.salonId}/></p><p className={compact.muted}>{showTotalDuration ? <>{minutes(totalMinutes)} &middot; </> : null}Est. {money(total)}</p></div></div> : null}
          <div className={compact.dates} aria-label="Choose a date">{dateStrip.map(day => <button key={day.value} type="button" aria-label={day.label} aria-pressed={day.value === date} onClick={() => { manualDate.current = true; setSelectedSlotStart(""); setDate(day.value); }}><span>{embedded && day.value === zonedDateKey(new Date(), settings.timezoneIana) ? "Today" : embedded && day.value === addDaysKey(zonedDateKey(new Date(), settings.timezoneIana), 1) ? "Tomorrow" : day.label.split(",")[0].split(" ")[0]}</span><strong>{embedded ? new Intl.DateTimeFormat("en-US", {month:"short",day:"numeric",timeZone:"UTC"}).format(new Date(`${day.value}T12:00:00Z`)) : Number(day.value.slice(-2))}</strong></button>)}</div>
          <div className={compact.dateControl}><label className={compact.textLink}>Choose date<input className="max-w-[9rem] text-xs text-text-secondary" type="date" aria-label="Choose another date" value={date} min={settings.onlineBookingWindowEnabled ? calendarBounds.minDate : zonedDateKey(new Date(), settings.timezoneIana)} max={calendarBounds.maxDate} onChange={event => { if (event.target.value) { manualDate.current = true; setSelectedSlotStart(""); setDate(clampPublicBookingCalendarDate(event.target.value, settings)); } }} /></label></div>
          <div className={compact.timePicker}>
            <button className={compact.icon} aria-label="Earlier times" type="button" onClick={() => timesRail.current?.scrollBy({ left: -240, behavior: "smooth" })}>&lsaquo;</button>
            <div className={compact.times} ref={timesRail}
              onPointerDown={event => { if (event.pointerType === "mouse") timeDrag.current = { x: event.clientX, left: event.currentTarget.scrollLeft, moved: false }; }}
              onPointerMove={event => { const drag = timeDrag.current; if (!drag || event.buttons !== 1) return; const delta = event.clientX - drag.x; if (Math.abs(delta) > 8) { drag.moved = true; event.currentTarget.setPointerCapture(event.pointerId); event.currentTarget.scrollLeft = drag.left - delta; } }}
              onPointerUp={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); if (!timeDrag.current?.moved) timeDrag.current = null; }}
              onPointerCancel={() => { timeDrag.current = null; }}
              onClickCapture={event => { if (timeDrag.current?.moved) { event.preventDefault(); event.stopPropagation(); } timeDrag.current = null; }} role="group" aria-label="Available start times">{slots.map(slot => <button key={slot.startAt} data-testid="public-booking-slot" type="button" aria-pressed={slot.startAt === selectedSlotStart} onClick={() => setSelectedSlotStart(slot.startAt)}>{slot.label}</button>)}</div>
            <button className={compact.icon} aria-label="Later times" type="button" onClick={() => timesRail.current?.scrollBy({ left: 240, behavior: "smooth" })}>&rsaquo;</button>
          </div>
          {slotsLoading ? <p role="status" className={compact.muted}>Checking available times...</p> : slotError ? <p role="alert" className={compact.error}>Times could not be loaded. <button className={compact.textLink} type="button" onClick={() => setAvailabilityRetry(value => value + 1)}>Try again</button></p> : slots.length === 0 ? <div className={compact.emptyState}><p>{noFutureTimes ? "No available times in the current booking window." : "No available times on this date."}</p>{!noFutureTimes ? <button type="button" className={compact.textLink} onClick={findFirstAvailable}>Find first available</button> : null}</div> : <p className={compact.muted}>Available slots follow salon hours.</p>}
          {selectedSlot ? <div className={compact.selectedTime}><div><strong>{formatTime(selectedSlot.startAt, settings.timezoneIana)}&ndash;{formatTime(selectedSlot.endAt, settings.timezoneIana)}</strong><p className={compact.muted}>{[...new Set(selectedSlot.lines.map((_, i) => reviewedStaffName(i)))].join(" + ")}</p></div><span className={compact.muted}>{showTotalDuration ? <>{minutes(totalMinutes)} &middot; </> : null}{slotHour(selectedSlot, settings.timezoneIana) < 12 ? "Morning" : "Afternoon"}</span></div> : null}
          </div></div>
        </section> : null}
        {isReview ? <section><h1 tabIndex={-1}>Review &amp; confirm</h1>
          <div className={compact.receipt}>
            <div className={compact.receiptHeader}>{embedded ? <ReylumiIcon className="h-5 w-5 shrink-0" name="calendar" /> : null}<div><strong>{selectedSlot ? formatDateTime(selectedSlot.startAt, settings.timezoneIana) : "Choose a time"}{selectedSlot ? `\u2013${formatTime(selectedSlot.endAt, settings.timezoneIana)}` : ""}</strong><p className={compact.muted}><SalonName name={data.salon.name} salonId={data.salon.salonId}/> &middot; <SalonAddressLink address={salonLocation} /></p></div></div>
            {embedded ? <div className={compact.selectionTitle}><strong>Services</strong>{addMoreButton}</div> : null}
            {summaryLines.map((line,index) => <div className={compact.receiptRow} key={line.key}><div><strong>{line.service.name}</strong><p className={compact.muted}>{[reviewedStaffName(index), line.service.showDurationOnBooking !== false && selectedSlot?.lines[index]?.showDurationOnBooking !== false ? minutes(selectedSlot?.lines[index]?.durationMinutes ?? line.service.durationMinutes) : null, line.parentName ? `Add-on for ${line.parentName}` : null].filter(Boolean).join(" · ")}</p></div><strong>{money(selectedSlot?.lines[index]?.unitPrice ?? line.service.basePrice)}</strong></div>)}
          {activeInspiration ? <details className={compact.notes}><summary>{embedded ? "Inspiration (optional)" : "Booked look & notes"}</summary><div className="flex gap-3">{activeInspiration.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="h-20 w-20 rounded-lg object-cover" src={activeInspiration.imageUrl} alt="Booked look" />
          ) : null}<div><strong>{activeInspiration.title}</strong><p className={compact.muted}>{activeInspiration.caption ?? activeInspiration.message}</p><button type="button" className={compact.textLink} onClick={removeInspiration}>Remove look</button></div></div></details> : null}
            <div className={compact.total}><div>Estimated total{showTotalDuration && <p className={compact.muted}>{minutes(totalMinutes)}</p>}</div><span>{money(total)}</span></div>
          </div>
          {signedIn && embedded ? <div className={compact.auth}>{data.currentUser?.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img className={compact.avatar} src={data.currentUser.avatarUrl} alt="" />) : <span className={compact.avatar}>{initialsFor(accountDisplayName)}</span>}<span className="flex-1"><strong>{accountDisplayName}</strong><small>{contactDetailsGuidance}</small></span><button type="button" className={compact.textLink} onClick={() => setEditDetails(value => !value)}>{editDetails ? "Done" : "Edit"}</button></div> : signedIn ? <div className={compact.auth}><span><strong>{accountDisplayName}</strong><span className="block text-xs">{[accountMaskedEmail, accountMaskedPhone].filter(Boolean).join(" \u00b7 ")}</span></span><span>Saved to your account</span></div> : <a className={compact.auth} href={signInHref} onClick={storeDraftForAuth}><strong>Sign in to autofill</strong><span>&rsaquo;</span></a>}
          {!signedIn && !settings.guestBookingEnabled ? <p className={compact.muted}>Sign in to book this salon. <a className={compact.textLink} href={signupHref} onClick={storeDraftForAuth}>Create an account</a></p> : <>
            {(editDetails || !signedIn || signedInNeedsName || signedInNeedsPhone || signedInNeedsEmail) ? <div className="mt-3 flex justify-between text-xs"><strong>Your details</strong><span className={compact.muted}>Required *</span></div> : null}
            <div className={compact.fields}>
              {editDetails || !signedIn || signedInNeedsName ? <label><span>Full name <span className="text-red-600">*</span></span><input id="public-booking-fullName" className={compact.field} autoComplete="name" value={customer.fullName ?? [customer.firstName, customer.lastName].filter(Boolean).join(" ")} required aria-invalid={Boolean(fieldErrors.firstName)} aria-describedby={fieldErrors.firstName ? "error-firstName" : undefined} onChange={event => { const value = event.target.value; setCustomer(current => ({ ...current, fullName: value, ...splitPublicBookingName(value) })); setFieldErrors(current => ({ ...current, firstName: undefined, lastName: undefined })); if (!signedIn) setIdentityMode("guest"); }} />{fieldErrors.firstName ? <span id="error-firstName" className={compact.error}>{fieldErrors.firstName}</span> : null}</label> : null}
              {(["phone", "email"] as const).filter(key => editDetails || !signedIn || (key === "phone" ? signedInNeedsPhone : signedInNeedsEmail)).map(key => <label key={key}><span>{key === "phone" ? "Phone" : "Email"} {key === "phone" || emailRequired ? <span className="text-red-600">*</span> : <span className={compact.muted}>(optional)</span>}</span><input id={`public-booking-${key}`} className={compact.field} autoComplete={key === "phone" ? "tel" : "email"} type={key === "phone" ? "tel" : "email"} value={customer[key]} required={key === "phone" || emailRequired} aria-invalid={Boolean(fieldErrors[key])} aria-describedby={fieldErrors[key] ? `error-${key}` : undefined} onChange={event => { setCustomerField(key,event.target.value); if (!signedIn) setIdentityMode("guest"); }} />{fieldErrors[key] ? <span id={`error-${key}`} className={compact.error}>{fieldErrors[key]}</span> : null}</label>)}
            </div>
            {!signedIn && !emailRequired ? <p className={compact.muted}>Save the secure manage link after booking to view, change or cancel your appointment.</p> : null}
            <details className={compact.notes}><summary>Add a note (optional)</summary><textarea className={compact.field} aria-label="Appointment note" value={customer.notes} onChange={event => setCustomerField("notes", event.target.value)} /></details>
          </>}
          <input aria-hidden="true" tabIndex={-1} className="hidden" autoComplete="off" value={honeypot} onChange={event => setHoneypot(event.target.value)} />
          <p className={`${compact.muted} mt-3`}>{settings.confirmationMode === "instant_booking" ? "Your appointment will be confirmed when submitted." : "The salon must confirm your appointment request."}</p>
          {bookingDeposit ? <div className="mt-4 grid gap-3 rounded-xl border border-zinc-200 p-4"><h2 className="font-semibold">{bookingDeposit.mode === "full" ? "Pay before booking" : "Appointment deposit"}</h2><p>Due now: {money(bookingDepositCents(Math.round(total * 100), bookingDeposit) / 100)} · Remaining at salon: {money(Math.max(0, total - bookingDepositCents(Math.round(total * 100), bookingDeposit) / 100))}</p><p className={compact.muted}>{bookingDeposit.testMode ? "Test mode — no money will be charged. Completing checkout creates a test-marked appointment." : "Your appointment is submitted after payment succeeds. The salon pays processing fees."}</p>{bookingDeposit.checkout === "both" ? <fieldset disabled={Boolean(payment)} className="flex flex-wrap gap-4"><legend className="mb-2 text-sm">How would you like to pay?</legend><label><input type="radio" name="booking-payment-method" checked={paymentCheckout === "embedded"} onChange={() => setPaymentCheckout("embedded")} /> Enter card here</label><label><input type="radio" name="booking-payment-method" checked={paymentCheckout === "hosted"} onChange={() => setPaymentCheckout("hosted")} /> Stripe checkout</label></fieldset> : null}{payment ? <BookingCardPayment payment={payment} /> : null}</div> : <p className={`${compact.muted} mt-3`}>No online payment required. The salon records the final amount.</p>}
        </section> : null}
        {step === STEP_DONE && result?.ok ? <BookingSuccess
          title={confirmationTitle} confirmed={bookingConfirmed}
          time={selectedSlot ? `${formatDateTime(selectedSlot.startAt, settings.timezoneIana)}–${formatTime(selectedSlot.endAt, settings.timezoneIana)}` : ""}
          salon={<SalonName name={data.salon.name} salonId={data.salon.salonId} />}
          services={summaryLines.map((line, index) => ({ key: line.key, name: line.service.name, detail: [reviewedStaffName(index), line.service.showDurationOnBooking !== false && selectedSlot?.lines[index]?.showDurationOnBooking !== false ? minutes(selectedSlot?.lines[index]?.durationMinutes ?? line.service.durationMinutes) : null].filter(Boolean).join(" · ") }))}
          estimate={money(total)} address={salonLocation} policy={data.bookingPolicy}
          manageHref={manageHref} accountState={result.accountLinked ? "linked" : signedIn ? "unlinked" : "guest"}
          token={result.manageToken} contact={result.savedContact} salonPhone={data.salon.phone} receipt={result.receipt}
        /> : null}
        {step < STEP_DONE ? <footer className="mt-4"><a className={compact.textLink} href="/booking/recover">Find my booking</a></footer> : null}
      </div>
      {step === STEP_DONE && result?.ok && result.accountLinked && result.bookingId ? <BookingRewardPending key={result.bookingId} bookingId={result.bookingId}/> : null}
      {step < STEP_DONE ? <footer ref={bookingFooterRef} data-overlay-sticky-edge="bottom" className={compact.footer}>
        {step === STEP_SERVICES ? <><h2 className={compact.summaryTitle}>Appointment summary</h2><ul className={compact.summaryServices} aria-label="Selected services">{summaryLines.map(line => <li key={line.key}>{line.service.name}</li>)}</ul></> : null}
        <div className={compact.footerMeta} hidden={embedded && (step === STEP_TIME || step === STEP_REVIEW)}><div className={compact.footerSelection}><div className={compact.selectionTitle}><strong>{summaryLines.length ? `${summaryLines.length} ${summaryLines.length === 1 ? "service" : "services"}` : "Choose services"}</strong>{step > STEP_SERVICES ? addMoreButton : null}</div>{showTotalDuration && <small>{minutes(totalMinutes)}</small>}</div><strong>{money(total)} est.</strong></div><button className={compact.primary} data-testid="public-booking-next" type="button" disabled={primaryActionDisabled} onClick={activatePrimaryAction}>{primaryActionLabel}</button></footer> : null}
      {optionsServiceId && optionsParent ? <dialog className={compact.dialog} ref={optionsDialog} aria-labelledby="service-options-title" onClose={() => setOptionsServiceId(null)} onClick={event => { if (event.target === event.currentTarget) optionsDialog.current?.close(); }}><div className={compact.dialogTitle}><h2 id="service-options-title">{optionsParent.name} options</h2><button type="button" className={compact.icon} aria-label="Close service options" onClick={() => optionsDialog.current?.close()}>&times;</button></div>
        <BookingAddOnGroups parentServiceId={optionsServiceId}
          options={addOnOptions.filter(option => option.parent.id === optionsServiceId).map(option => option.service)}
          selected={selectedAddOnSelections} onChange={next => {setSelectedSlotStart("");setSelectedAddOnSelections(next);}}/>
        <button type="button" className={compact.primary} onClick={() => optionsDialog.current?.close()}>Done</button>
      </dialog> : null}
    </section>
  </main>;
}

