"use client";

import type { ReactNode, Ref } from "react";
import { ContextualSupport } from "@/components/contextual-support";
import { SettingsIcon } from "@/components/settings-icon";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import type { BookingWorkspaceFilters } from "@/lib/bookings";
import { addDays, formatToolbarRange, todayInTimeZone } from "./owner-agenda-date";

function ChevronIcon({ direction }: { direction: "left" | "right" }) {
  return (
    <svg aria-hidden="true" className="size-4" fill="none" viewBox="0 0 24 24">
      <path
        d={direction === "left" ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"}
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
      />
    </svg>
  );
}

function CalendarIcon() {
  return (
    <svg aria-hidden="true" className="size-4" fill="none" viewBox="0 0 24 24">
      <path
        d="M8 2v4M16 2v4M3 10h18"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="2"
      />
      <rect
        height="18"
        rx="3"
        stroke="currentColor"
        strokeWidth="2"
        width="18"
        x="3"
        y="4"
      />
    </svg>
  );
}

function dateTitle(date: string, today: string, tomorrow: string) {
  const prefix = date === today ? "Today, " : date === tomorrow ? "Tomorrow, " : "";
  return prefix + new Intl.DateTimeFormat("en-US", {
    weekday: "short", month: "short", day: "numeric", timeZone: "UTC",
  }).format(new Date(`${date}T12:00:00Z`));
}

type Props = {
  filters?: BookingWorkspaceFilters;
  timezone?: string;
  count?: string;
  navigation?: Ref<HTMLElement>;
  editing?: boolean;
  onDay?: (date: string) => void;
  onCalendarToggle?: (open: boolean) => void;
  calendarPicker?: ReactNode;
  settingsMenu?: ReactNode;
  newAppointment?: ReactNode;
  children?: ReactNode;
};

/** Keep the calendar geometry while its permissions and editor options load. */
export function OwnerScheduleHeader({ filters, timezone, count, navigation, editing, onDay, onCalendarToggle, calendarPicker, settingsMenu, newAppointment, children }: Props) {
  const translate = useWorkspaceTranslation();
  const today = timezone ? todayInTimeZone(timezone) : "";
  const tomorrow = today ? addDays(today, 1) : "";
  const day = filters?.tab === "calendar" && filters.dateRange === "day" && filters.view !== "week";
  const title = !filters || !timezone ? <span className="sr-only"><WorkspaceText text="Bookings" /></span>
    : filters.tab === "calendar" ? day ? dateTitle(filters.date, today, tomorrow) : formatToolbarRange(filters, timezone)
    : filters.tab === "booking-page" ? "Booking page" : filters.tab === "availability" ? "Availability" : <WorkspaceText text="Booking settings" />;

  return <section className="booking-owner-header owner-schedule-header" ref={navigation} inert={editing || !onDay || undefined}>
    <div className="owner-schedule-controls flex min-w-0 items-center gap-3">
      <nav style={{ flex: "1 1 auto", minWidth: 0 }} className="owner-schedule-tabs" aria-label={translate("Booking schedule")}>
        <button type="button" aria-current={day && filters.date === today ? "page" : undefined} onClick={() => onDay?.(today)}><CalendarIcon /><span><WorkspaceText text="Today" /></span></button>
        <button type="button" aria-current={day && filters.date === tomorrow ? "page" : undefined} onClick={() => onDay?.(tomorrow)}><ChevronIcon direction="right" /><span><WorkspaceText text="Next day" /></span></button>
        <details data-dismissible-popover className="owner-schedule-menu" onToggle={event => onCalendarToggle?.(event.currentTarget.open)}>
          <summary><CalendarIcon /><span><WorkspaceText text="Calendar" /></span></summary>
          <div className="owner-schedule-popover">{calendarPicker}</div>
        </details>
        <details data-dismissible-popover className="owner-schedule-menu">
          <summary aria-current={filters && filters.tab !== "calendar" ? "page" : undefined}><SettingsIcon /><span><WorkspaceText text="Settings" /></span></summary>
          <div className="owner-schedule-popover owner-settings-menu">{settingsMenu}</div>
        </details>
      </nav>
      <ContextualSupport />
    </div>
    <div className="owner-schedule-date">
      <div className="owner-schedule-date-label"><h1 data-pos-context-title>{title}</h1></div>
      <div>{count ? <span><WorkspaceText text={count} /></span> : null}{onDay ? newAppointment :
        <span className="owner-schedule-new invisible" aria-hidden="true"><WorkspaceText text="＋ New" /></span>}
      </div>
    </div>
    {children}
  </section>;
}
