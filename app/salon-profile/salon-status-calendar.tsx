"use client";
import { useId, useRef, useState, type KeyboardEvent } from "react";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { isSalonStatusDate } from "@/lib/salon-status-override";
import { shiftStatusMonth, statusCalendarDays, statusCalendarKey } from "@/lib/salon-status-calendar";

type Props = {
  month: string; today: string; startsOn: string; reopensOn: string; phase: "start" | "end";
  onMonth: (value: string) => void; onSelect: (date: string) => void;
};
export function SalonStatusCalendar({ month, today, startsOn, reopensOn, phase, onMonth, onSelect }: Props) {
  const t = useWorkspaceTranslation(), titleId = useId();
  const gridRef = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState(startsOn);
  const days = statusCalendarDays(month);
  const target = days.includes(focused) && focused >= today ? focused : days.find(date => date >= today && date.startsWith(month)) ?? days[0];
  function onKey(event: KeyboardEvent<HTMLButtonElement>, date: string) {
    const next = statusCalendarKey(date, event.key);
    if (!next) return;
    event.preventDefault();
    if (next < today) return;
    setFocused(next); onMonth(next.slice(0, 7));
    // Keep keyboard navigation inside the same calendar even when a month changes.
    requestAnimationFrame(() => gridRef.current?.querySelector<HTMLButtonElement>(`[data-date="${next}"]`)?.focus());
  }
  const monthDate = new Date(`${month}-01T12:00:00Z`);
  const monthTitle = `${t(monthDate.toLocaleDateString("en-US", { month: "long", timeZone: "UTC" }))} ${monthDate.getUTCFullYear()}`;
  return <div className="salon-status-calendar">
    <div className="salon-status-calendar-heading">
      <button type="button" aria-label={t("Previous month")} disabled={month <= today.slice(0, 7)} onClick={() => onMonth(shiftStatusMonth(month, -1))}><span aria-hidden="true">‹</span></button>
      <strong id={titleId} aria-live="polite">{monthTitle}</strong>
      <button type="button" aria-label={t("Next month")} disabled={month >= "9999-12"} onClick={() => onMonth(shiftStatusMonth(month, 1))}><span aria-hidden="true">›</span></button>
    </div>
    <div className="salon-status-weekdays" aria-hidden="true">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(day => <span key={day}>{t(day)}</span>)}</div>
    <div className="salon-status-day-grid" role="group" aria-labelledby={titleId} ref={gridRef}>
      {days.map(date => {
        if (!isSalonStatusDate(date)) return <span key={date} aria-hidden="true"/>;
        const selected = date === startsOn || date === reopensOn;
        const inRange = Boolean(reopensOn && date >= startsOn && date < reopensOn);
        const localDate = new Date(`${date}T12:00:00Z`);
        const dateLabel = `${t(localDate.toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" }))}, ${t(localDate.toLocaleDateString("en-US", { month: "long", timeZone: "UTC" }))} ${localDate.getUTCDate()}, ${localDate.getUTCFullYear()}`;
        return <button key={date} data-date={date} data-outside={!date.startsWith(month)} data-range={inRange} data-start={date === startsOn} data-end={date === reopensOn}
          type="button" disabled={date < today} tabIndex={date === target ? 0 : -1} aria-label={dateLabel} aria-pressed={selected} aria-current={date === today ? "date" : undefined}
          onFocus={() => setFocused(date)} onKeyDown={event => onKey(event, date)} onClick={() => { setFocused(date); onSelect(date); }}><span>{Number(date.slice(-2))}</span></button>;
      })}
    </div>
    <p className="salon-status-calendar-instruction" aria-live="polite"><WorkspaceText text={phase === "start" ? "Choose the start date" : "Choose when regular hours resume"}/></p>
  </div>;
}
