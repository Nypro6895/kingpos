"use client";
import { useEffectEvent } from "react";
import { useOverlayViewport } from "@/components/use-overlay-viewport";
import customer from "@/components/booking-ui/customer-booking.module.css";
import { useTransientOverlay } from "@/components/overlay-dismissal";
import { BookingDepositReceipt } from "@/components/booking-deposit-receipt";

import {
  cancelCustomerBookingAction,
  loadCustomerRescheduleSlotsAction,
  rescheduleCustomerBookingAction,
} from "@/app/my-bookings/actions";
import styles from "@/components/booking-ui/booking-theme.module.css";
import type { CustomerBookingDetail } from "@/lib/customer-bookings";
import type { PublicBookingSlot } from "@/lib/public-booking";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";

type BookingDetailActionsProps = {
  embedded?: boolean;
  onChanged?: (bookingId?: string) => void;
  booking: CustomerBookingDetail;
  canBookAgain: boolean;
  canChange: boolean;
  canViewSalon: boolean;
};

type ModalShellProps = {
  children: ReactNode;
  descriptionId?: string;
  onClose: () => void;
  open: boolean;
  titleId: string;
};

type SlotState =
  | {
      message: string;
      ok: false;
    }
  | {
      slots: PublicBookingSlot[];
      ok: true;
    };

function classNames(...classes: Array<false | null | string | undefined>) {
  return classes.filter(Boolean).join(" ");
}

function statusText(value: string) {
  return value.replaceAll("_", " ");
}

function formatDate(value: string, timezone: string) {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "Time not available";
  }

  return new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "long",
    timeZone: timezone,
    weekday: "long",
  }).format(date);
}

function formatTime(value: string, timezone: string) {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "Time not available";
  }

  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: timezone,
  }).format(date);
}

function formatTimeRange(startAt: string, endAt: string, timezone: string) {
  return `${formatTime(startAt, timezone)} - ${formatTime(endAt, timezone)}`;
}

function formatDateInputValue(value: string, timezone: string) {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  const parts = new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    month: "2-digit",
    timeZone: timezone,
    year: "numeric",
  })
    .formatToParts(date)
    .reduce<Record<string, string>>((result, part) => {
      result[part.type] = part.value;
      return result;
    }, {});

  return `${parts.year}-${parts.month}-${parts.day}`;
}

function directionsHref(booking: CustomerBookingDetail) {
  const salon = booking.salon;
  const query = [
    salon?.address_line1,
    salon?.address_line2,
    salon?.city,
    salon?.state,
    salon?.postal_code,
  ]
    .filter(Boolean)
    .join(", ");

  if (!query) {
    return null;
  }

  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(query)}`;
}

function contactLinks(booking: CustomerBookingDetail) {
  const links: Array<{
    href: string;
    label: string;
    target?: "_blank";
  }> = [];
  const phone = booking.salon?.phone?.replace(/[^\d+]/g, "");
  const email = booking.salon?.email?.trim();
  const directions = directionsHref(booking);

  if (phone) {
    links.push({ href: `tel:${phone}`, label: "Call salon" });
  }

  if (email) {
    links.push({ href: `mailto:${email}`, label: "Email salon" });
  }

  if (directions) {
    links.push({ href: directions, label: "Directions", target: "_blank" });
  }

  return links;
}

function ModalShell({
  children,
  descriptionId,
  onClose,
  open,
  titleId,
}: ModalShellProps) {
  const modalRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  useOverlayViewport(frameRef, open, "frame", 0);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const closeFromEffect = useEffectEvent(() => onClose());

  useEffect(() => {
    if (!open) {
      return;
    }

    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const focusableSelector = [
      "a[href]",
      "button:not([disabled])",
      "textarea:not([disabled])",
      "input:not([disabled])",
      "select:not([disabled])",
      "[tabindex]:not([tabindex='-1'])",
    ].join(",");
    const getFocusable = () => Array.from(
      modalRef.current?.querySelectorAll<HTMLElement>(focusableSelector) ?? [],
    ).filter(element => element.getClientRects().length > 0);
    getFocusable()[0]?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeFromEffect();
        return;
      }

      // Availability and submit buttons can arrive or become enabled after opening.
      const focusable = getFocusable();
      if (event.key !== "Tab" || focusable.length === 0) {
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [open]);

  if (!open) {
    return null;
  }

  return (
    <div
      ref={frameRef}
      className={classNames(customer.surface, "fixed inset-0 z-50 flex items-end justify-center bg-[#211c24]/45 px-3 py-4 sm:items-center")}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        aria-describedby={descriptionId}
        aria-labelledby={titleId}
        aria-modal="true"
        className={classNames(customer.modalPanel, "max-h-full w-full max-w-2xl overflow-y-auto rounded-xl bg-white shadow-lg outline-none")}
        ref={modalRef}
        role="dialog"
      >
        {children}
      </div>
    </div>
  );
}

function EmptySlotState({
  booking,
  message,
}: {
  booking: CustomerBookingDetail;
  message: string;
}) {
  const links = contactLinks(booking);

  return (
    <div className="rounded-xl bg-[#eef7f5] p-4 text-sm text-[#087f7c]">
      <p className="font-extrabold">{message}</p>
      {links.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {links.map((link) => (
            <a
              className={classNames(styles.secondaryButton, "px-3")}
              href={link.href}
              key={link.label}
              rel={link.target ? "noreferrer" : undefined}
              target={link.target}
            >
              {link.label}
            </a>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function RescheduleModal({
  booking,
  onClose,
  open,
  onSaved,
}: {
  booking: CustomerBookingDetail;
  onClose: () => void;
  open: boolean;
  onSaved?: (bookingId?: string) => void;
}) {
  const router = useRouter();
  const timezone = booking.salon_timezone_snapshot || "America/Chicago";
  const [date, setDate] = useState(() => formatDateInputValue(booking.start_at, timezone));
  const initialSearch = useRef(true);
  const resolvedDate = useRef<string | null>(null);
  const [slotState, setSlotState] = useState<SlotState | null>(null);
  const [selectedStartAt, setSelectedStartAt] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isLoading, startLoading] = useTransition();
  const [isSubmitting, startSubmitting] = useTransition();
  const selectedSlot =
    slotState?.ok === true
      ? slotState.slots.find((slot) => slot.startAt === selectedStartAt) ?? null
      : null;

  useEffect(() => {
    if (!open || !date) {
      return;
    }
    if (resolvedDate.current === date) { resolvedDate.current = null; return; }

    let active = true;
    startLoading(async () => {
      const result = await loadCustomerRescheduleSlotsAction({
        findEarliest: initialSearch.current,
        bookingId: booking.id,
        date,
      });

      if (!active) {
        return;
      }

      if (result.ok) {
        initialSearch.current = false;
        if (result.data.date && result.data.date !== date) {
          resolvedDate.current = result.data.date;
          setDate(result.data.date);
        }
        setSlotState({ ok: true, slots: result.data.slots });
        setSelectedStartAt(result.data.slots[0]?.startAt ?? null);
      } else {
        setSlotState({ ok: false, message: result.message });
      }
    });

    return () => {
      active = false;
    };
  }, [booking.id, date, open]);

  function confirmReschedule() {
    if (!selectedStartAt) {
      setNotice("Choose an available time.");
      return;
    }

    setNotice(null);
    startSubmitting(async () => {
      const result = await rescheduleCustomerBookingAction({
        bookingId: booking.id,
        startAt: selectedStartAt,
      });

      if (!result.ok) {
        setNotice(result.message);
        return;
      }

      const params = new URLSearchParams({ message: result.message });
      onClose();
      if (onSaved) onSaved(result.bookingId);
      else router.replace(`/my-bookings/${booking.id}?${params.toString()}`);
      router.refresh();
    });
  }

  return (
    <ModalShell
      descriptionId="reschedule-description"
      onClose={onClose}
      open={open}
      titleId="reschedule-title"
    >
      <div className="grid gap-5 p-5 sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-extrabold text-[#211c24]" id="reschedule-title">
              Reschedule appointment
            </h2>
            <p className="mt-1 text-sm leading-6 text-[#786d78]" id="reschedule-description">
              Pick from times the salon can currently support for the same services and professionals.
            </p>
          </div>
          <button
            aria-label="Close reschedule"
            className={classNames(styles.iconButton, "shrink-0")}
            onClick={onClose}
            type="button"
          >
            x
          </button>
        </div>

        <div className="rounded-xl border border-[#e3e9e5] p-4">
          <p className="text-xs font-extrabold uppercase tracking-[0.12em] text-[#08736c]">
            Current appointment
          </p>
          <p className="mt-2 font-extrabold text-[#211c24]">
            {formatDate(booking.start_at, timezone)}
          </p>
          <p className="mt-1 text-sm text-[#786d78]">
            {formatTimeRange(booking.start_at, booking.end_at, timezone)}
          </p>
        </div>

        <label className="grid gap-2">
          <span className="text-sm font-extrabold text-[#211c24]">New date</span>
          <input
            className={classNames(styles.field, "h-11")}
            onChange={(event) => {
              initialSearch.current = false; setDate(event.target.value);
              setSlotState(null);
              setSelectedStartAt(null);
              setNotice(null);
            }}
            type="date"
            value={date}
          />
        </label>

        <div aria-live="polite" className="min-h-10">
          {isLoading ? (
            <p className="text-sm font-semibold text-[#786d78]">Checking available times...</p>
          ) : slotState?.ok === false ? (
            <EmptySlotState booking={booking} message={slotState.message} />
          ) : slotState?.ok === true && slotState.slots.length === 0 ? (
            <EmptySlotState
              booking={booking}
              message="No matching online times are available on this date."
            />
          ) : null}
        </div>

        {slotState?.ok === true && slotState.slots.length > 0 ? (
          <div className="grid gap-3">
            <p className="text-sm font-extrabold text-[#211c24]">Available times</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {slotState.slots.map((slot) => (
                <button
                  aria-pressed={selectedStartAt === slot.startAt}
                  className={classNames(
                    "min-h-11 rounded-xl border px-3 text-sm font-extrabold transition",
                    selectedStartAt === slot.startAt
                      ? "border-[#087f7c] bg-[#087f7c] text-white"
                      : "border-[#d7e3de] bg-white text-[#211c24] hover:border-[#08736c]",
                  )}
                  data-slot-start={slot.startAt}
                  key={slot.startAt}
                  onClick={() => setSelectedStartAt(slot.startAt)}
                  type="button"
                >
                  {slot.label}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {selectedSlot ? (
          <div className="rounded-xl bg-[#eef7f5] p-4 text-sm">
            <p className="font-extrabold text-[#087f7c]">New appointment</p>
            <p className="mt-1 text-[#211c24]">
              {formatDate(selectedSlot.startAt, timezone)},{" "}
              {formatTimeRange(selectedSlot.startAt, selectedSlot.endAt, timezone)}
            </p>
          </div>
        ) : null}

        {notice ? (
          <p aria-live="assertive" className="rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-800">
            {notice}
          </p>
        ) : null}

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <button
            className={classNames(styles.secondaryButton, "px-4")}
            onClick={onClose}
            type="button"
          >
            Keep current time
          </button>
          <button
            className={classNames(styles.primaryButton, "px-5")}
            disabled={!selectedStartAt || isSubmitting}
            onClick={confirmReschedule}
            type="button"
          >
            {isSubmitting ? "Confirming..." : "Confirm reschedule"}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

function CancelModal({
  booking,
  onClose,
  open,
  onSaved,
}: {
  booking: CustomerBookingDetail;
  onClose: () => void;
  open: boolean;
  onSaved?: (bookingId?: string) => void;
}) {
  const router = useRouter();
  const timezone = booking.salon_timezone_snapshot || "America/Chicago";
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function confirmCancel() {
    setNotice(null);
    startTransition(async () => {
      const result = await cancelCustomerBookingAction({
        bookingId: booking.id,
        reason,
      });

      if (!result.ok) {
        setNotice(result.message);
        return;
      }

      const params = new URLSearchParams({ message: result.message });
      onClose();
      if (onSaved) onSaved(result.bookingId);
      else router.replace(`/my-bookings/${booking.id}?${params.toString()}`);
      router.refresh();
    });
  }

  return (
    <ModalShell
      descriptionId="cancel-description"
      onClose={onClose}
      open={open}
      titleId="cancel-title"
    >
      <div className="grid gap-5 p-5 sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-extrabold text-[#211c24]" id="cancel-title">
              Cancel this appointment?
            </h2>
            <p className="mt-1 text-sm leading-6 text-[#786d78]" id="cancel-description">
              This will cancel the appointment with {booking.salon?.displayName ?? "the salon"}.
            </p>
          </div>
          <button
            aria-label="Close cancellation"
            className={classNames(styles.iconButton, "shrink-0")}
            onClick={onClose}
            type="button"
          >
            x
          </button>
        </div>

        <div className="rounded-xl border border-[#e3e9e5] p-4">
          <p className="font-extrabold text-[#211c24]">
            {formatDate(booking.start_at, timezone)}
          </p>
          <p className="mt-1 text-sm text-[#786d78]">
            {formatTimeRange(booking.start_at, booking.end_at, timezone)}
          </p>
        </div>

        <label className="grid gap-2">
          <span className="text-sm font-extrabold text-[#211c24]">Reason optional</span>
          <textarea
            className="min-h-24 rounded-xl border border-[#e3e9e5] px-3 py-2 text-sm text-[#211c24] outline-none focus:border-[#08736c] focus:ring-4 focus:ring-[#087f7c]/10"
            onChange={(event) => setReason(event.target.value)}
            value={reason}
          />
        </label>

        {notice ? (
          <p aria-live="assertive" className="rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-800">
            {notice}
          </p>
        ) : null}

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <button
            className={classNames(styles.secondaryButton, "px-4")}
            onClick={onClose}
            type="button"
          >
            Keep appointment
          </button>
          <button
            className="inline-flex min-h-10 items-center justify-center rounded-xl border border-red-200 bg-red-50 px-5 text-sm font-extrabold text-red-700 transition hover:border-red-300 hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-60"
            disabled={isPending}
            onClick={confirmCancel}
            type="button"
          >
            {isPending ? "Cancelling..." : "Confirm cancellation"}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

export function BookingDetailActions({
  embedded = false,
  onChanged,
  booking,
  canBookAgain,
  canChange,
  canViewSalon,
}: BookingDetailActionsProps) {
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  useTransientOverlay(() => setRescheduleOpen(false), rescheduleOpen);
  const [cancelOpen, setCancelOpen] = useState(false);
  useTransientOverlay(() => setCancelOpen(false), cancelOpen);
  const [contactOpen, setContactOpen] = useState(false);
  useTransientOverlay(() => setContactOpen(false), contactOpen);
  const contactOptions = useMemo(() => contactLinks(booking), [booking]);
  const upcoming = canChange;
  const staffRequestedNewTime = booking.status === "cancelled" && booking.cancellation_reason === "Staff requested another date or time.";

  return (
    <>
      <aside className={classNames(customer.surface, embedded ? "" : "lg:sticky lg:top-6")}>
        {!embedded ? <BookingDepositReceipt booking={booking} /> : null}
        <div className={embedded ? "" : "rounded-2xl border border-[#e3e9e5] bg-white p-4 shadow-[0_1px_0_rgba(33,28,36,0.03)]"}>
          {!embedded ? <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-extrabold text-[#211c24]">
                Manage appointment
              </h2>
              <p className="mt-1 text-xs font-semibold capitalize text-[#786d78]">
                {statusText(booking.status)}
              </p>
            </div>
          </div> : null}

          <div className={embedded ? "grid grid-cols-2 gap-2" : "mt-4 grid gap-2"}>
            {upcoming ? (
              <button
                className={embedded ? "inline-flex min-h-10 w-full items-center justify-center rounded-lg bg-[#087f7c] px-3 text-sm font-semibold text-white hover:bg-[#066c69]" : classNames(styles.primaryButton, "w-full px-4")}
                onClick={() => setRescheduleOpen(true)}
                type="button"
              >
                Reschedule
              </button>
            ) : null}

            {canBookAgain ? (
              <Link prefetch={false}
                className={embedded ? `inline-flex min-h-10 w-full items-center justify-center rounded-lg bg-[#087f7c] px-3 text-sm font-semibold text-white hover:bg-[#066c69] ${staffRequestedNewTime ? "col-span-2 py-2 text-center" : ""}` : classNames(styles.primaryButton, "w-full px-4")}
                href={`/book/${booking.salon_id}`}
              >
                {staffRequestedNewTime ? "Choose another date or time" : embedded ? "Rebook" : "Book again"}
              </Link>
            ) : null}

            {!embedded && contactOptions.length > 0 ? (
              <button
                aria-expanded={contactOpen}
                className={classNames(styles.secondaryButton, "w-full px-4")}
                onClick={() => setContactOpen((current) => !current)}
                type="button"
              >
                Contact salon
              </button>
            ) : null}

            {contactOpen ? (
              <div className="grid gap-2 rounded-xl bg-[#eef7f5] p-2">
                {contactOptions.map((link) => (
                  <a
                    className="rounded-lg px-3 py-2 text-sm font-extrabold text-[#087f7c] hover:bg-white"
                    href={link.href}
                    key={link.label}
                    rel={link.target ? "noreferrer" : undefined}
                    target={link.target}
                  >
                    {link.label}
                  </a>
                ))}
              </div>
            ) : null}

            {!embedded && canViewSalon ? (
              <Link prefetch={false}
                className={classNames(styles.secondaryButton, "w-full px-4")}
                href={`/explore/salons/${booking.salon_id}`}
              >
                View salon
              </Link>
            ) : null}

            {upcoming ? (
              <button
                aria-label="Cancel appointment"
                className={embedded ? "min-h-10 rounded-lg border border-[#cddfd9] px-3 text-sm font-semibold text-[#087f7c] hover:bg-[#eef7f5]" : "mt-1 min-h-10 rounded-xl px-4 text-sm font-extrabold text-red-700 transition hover:bg-red-50"}
                onClick={() => setCancelOpen(true)}
                type="button"
              >
                {embedded ? "Cancel" : "Cancel appointment"}
              </button>
            ) : null}
          </div>

          {upcoming ? (
            <p className={embedded ? "mt-2 text-center text-[11px] text-text-secondary" : "mt-4 text-xs leading-5 text-[#786d78]"}>
              {embedded ? "Subject to salon availability." : "Changes are confirmed only after salon live availability is checked."}
            </p>
          ) : null}
        </div>
      </aside>

      <RescheduleModal
        booking={booking}
        onClose={() => setRescheduleOpen(false)}
        onSaved={embedded ? onChanged : undefined}
        open={rescheduleOpen}
      />
      <CancelModal
        booking={booking}
        onClose={() => setCancelOpen(false)}
        onSaved={embedded ? onChanged : undefined}
        open={cancelOpen}
      />
    </>
  );
}
