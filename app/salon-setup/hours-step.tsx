"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { OnlineBookingWindowFields } from "@/components/online-booking-window-fields";
import { readBookingWindow } from "@/lib/online-booking-window-form";
import { TimeZoneSelect } from "@/components/time-zone-select";
import { loadDirectSettings, saveDirectBooking, saveDirectHours } from "@/app/settings/direct-settings-actions";
import { saveStaffWeeklyAvailabilityAction } from "@/app/booking-setup/actions";
import { getSalonOnlineBookingStatus } from "@/lib/booking-status";
import { salonSettingsEntry } from "@/lib/settings-entry";
import {
  emptySetupWeek, openingSetupWeek, SETUP_DAYS, setupBookingPayload, setupHasAdvancedSchedule,
  setupHoursFingerprint, setupLastStartExample, setupOpeningPayload, setupWeekError,
  setupWeeklyRules, staffSetupWeek, type SetupBookingEdits, type SetupTimeRange, type SetupWeek,
} from "@/lib/salon-setup-hours";
import type { HoursStepProps } from "./types";
import { useSetupCopy } from "./copy";
import "./hours-step.css";

type DirectData = Awaited<ReturnType<typeof loadDirectSettings>>;
type Profile = Extract<DirectData, { kind: "salon-profile" }>;
type Booking = Extract<DirectData, { kind: "booking" }>;
type Draft = { week: SetupWeek; dirty: boolean; suggested: boolean; advanced: boolean };
type HoursData = { profile: Profile; booking: Booking };
const dayEn = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const dayVi = ["Chủ nhật", "Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7"];
const mobileShiftQuery = "(max-width: 759px), (max-width: 999px) and (max-height: 480px)";
function subscribeMobileShifts(changed: () => void) {
  const media = window.matchMedia(mobileShiftQuery);
  media.addEventListener("change", changed);
  return () => media.removeEventListener("change", changed);
}
const mobileShiftSnapshot = () => window.matchMedia(mobileShiftQuery).matches;
const desktopShiftSnapshot = () => false;

function initialOpening(data: Profile) {
  const week = openingSetupWeek(data.hours.weeklyHours);
  if (!data.hours.weeklyHours.length) for (const day of SETUP_DAYS) if (day !== 0) week[day].working = [{ start: "09:00", end: "19:00" }];
  return week;
}

function staffDrafts(data: HoursData, opening: SetupWeek): Record<string, Draft> {
  return Object.fromEntries(data.booking.setup.staff.filter(member => member.is_active && member.online_booking_enabled).map(member => {
    const rules = data.booking.setup.availabilityRules;
    const advanced = setupHasAdvancedSchedule(rules, member.id);
    return [member.id, {
      week: staffSetupWeek(rules, member.id, opening), dirty: false, advanced,
      suggested: !advanced && !rules.some(rule => rule.is_active && (!rule.staff_id || rule.staff_id === member.id) && rule.rule_type === "working"),
    }];
  }));
}

function HoursRanges({ ranges, label, disabled, onChange, allowOvernight = false, nextRange, compact = false, removeSingle = true }: {
  ranges: SetupTimeRange[]; label: string; disabled: boolean; allowOvernight?: boolean;
  nextRange?: SetupTimeRange;
  compact?: boolean;
  removeSingle?: boolean;
  onChange: (value: SetupTimeRange[]) => void;
}) {
  const t = useSetupCopy();
  return <div className={`su-hours-ranges${compact ? " su-hours-ranges-compact" : ""}`}>
    {ranges.map((range, index) => <div className="su-hours-range" key={index}>
      <label className="su-field"><span className="su-sr-only">{label} · {t("Start", "Bắt đầu")} {index + 1}</span><input type="time" required disabled={disabled} value={range.start} aria-label={`${label} · ${t("Start", "Bắt đầu")} ${index + 1}`} onChange={event => onChange(ranges.map((row, position) => position === index ? { ...row, start: event.target.value } : row))} /></label>
      <span aria-hidden="true">–</span>
      <label className="su-field"><span className="su-sr-only">{label} · {t("End", "Kết thúc")} {index + 1}</span><input type="time" required disabled={disabled} value={range.end} aria-label={`${label} · ${t("End", "Kết thúc")} ${index + 1}`} onChange={event => onChange(ranges.map((row, position) => position === index ? { ...row, end: event.target.value } : row))} /></label>
      {ranges.length > 1 || !allowOvernight && removeSingle ? <button type="button" className="su-link su-hours-remove" disabled={disabled} aria-label={`${t("Remove", "Xóa")} ${label} ${index + 1}`} onClick={() => onChange(ranges.filter((_, position) => position !== index))}>×</button> : null}
      {allowOvernight && range.end < range.start ? <small className="su-muted su-hours-overnight">{t("Closes the next day", "Đóng cửa vào ngày hôm sau")}</small> : null}
    </div>)}
    <button className="su-link su-hours-add" type="button" disabled={disabled} aria-label={t("+ Add time range", "+ Thêm khoảng giờ")} onClick={() => onChange([...ranges, nextRange ?? { start: ranges.at(-1)?.end ?? "09:00", end: "19:00" }])}>{compact ? <><span aria-hidden="true">+</span><span className="su-hours-add-label">{t("Add time range", "Thêm khoảng giờ")}</span></> : t("+ Add time range", "+ Thêm khoảng giờ")}</button>
  </div>;
}

function MobileShiftWeek({ week, opening, rules, readOnly, hoursLink, onDayChange }: {
  week: SetupWeek; opening: SetupWeek; rules: Booking["setup"]["availabilityRules"];
  readOnly: boolean; hoursLink: string;
  onDayChange: (day: number, type: "working" | "breaks", ranges: SetupTimeRange[]) => void;
}) {
  const t = useSetupCopy();
  return <div className="su-hours-week su-hours-mobile-shifts" role="group" aria-label={t("Weekly staff booking hours", "Ca nhận hẹn hàng tuần")}>
    {SETUP_DAYS.map(day => {
      const value = week[day], name = t(dayEn[day], dayVi[day]);
      const pauses = rules.filter(rule => !rule.staff_id && rule.is_active && rule.rule_type === "break" && rule.day_of_week === day);
      return <section className="su-hours-day" data-count={value.working.length} data-day={day} key={day} aria-label={`${name} · ${t("Booking hours", "Ca nhận hẹn")}`}>
        <div className="su-between"><strong><span className="su-full-day">{name}</span><span className="su-short-day">{t(dayEn[day].slice(0, 3), day ? "T" + (day + 1) : "CN")}</span></strong>
          <label className="su-row su-hours-switch"><span>{value.working.length ? t("Working", "Làm") : t("Off", "Nghỉ")}</span><input className="su-toggle" type="checkbox" role="switch" disabled={readOnly} aria-label={`${t("Works on", "Làm việc")} ${name}`} checked={value.working.length > 0} onChange={event => onDayChange(day, "working", event.target.checked ? opening[day].working.length ? structuredClone(opening[day].working) : [{ start: "09:00", end: "19:00" }] : [])} /></label>
        </div>
        {value.working.length ? <HoursRanges ranges={value.working} label={`${name} · ${t("Booking shift", "Ca nhận hẹn")}`} compact removeSingle={false} disabled={readOnly} onChange={ranges => onDayChange(day, "working", ranges)} /> : <span className="su-muted">{t("Off", "Nghỉ")}</span>}
        {value.working.length ? <details className="su-hours-mobile-breaks"><summary>{t("Breaks", "Giờ nghỉ")}{value.breaks.length || pauses.length ? <span>{[...value.breaks.map(range => `${range.start}–${range.end}`), ...pauses.map(rule => `${rule.starts_at_local.slice(0, 5)}–${rule.ends_at_local.slice(0, 5)}`)].join(", ")}</span> : null}</summary>
          <HoursRanges ranges={value.breaks} label={`${name} · ${t("Break", "Giờ nghỉ")}`} compact nextRange={{ start: "12:00", end: "13:00" }} disabled={readOnly} onChange={ranges => onDayChange(day, "breaks", ranges)} />
          {pauses.map(rule => <p className="su-muted" key={rule.id}>{t("Shared break", "Giờ nghỉ chung")}: {rule.starts_at_local.slice(0, 5)}–{rule.ends_at_local.slice(0, 5)} · <a className="su-link" href={hoursLink}>{t("Settings", "Cài đặt")}</a></p>)}
        </details> : null}
      </section>;
    })}
  </div>;
}

export function HoursStep({ salonId, part, formId, busy, setBusy, onSaved, onError }: HoursStepProps) {
  const t = useSetupCopy();
  const mobileShifts = useSyncExternalStore(subscribeMobileShifts, mobileShiftSnapshot, desktopShiftSnapshot);
  const [data, setData] = useState<HoursData | null>(null);
  const [loadError, setLoadError] = useState("");
  const [retry, setRetry] = useState(0);
  const [opening, setOpening] = useState<SetupWeek>(emptySetupWeek);
  const [timezone, setTimezone] = useState("");
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [selectedStaff, setSelectedStaff] = useState("");
  const [selectedDay, setSelectedDay] = useState<number>(1);
  const [edits, setEdits] = useState<SetupBookingEdits | null>(null);
  const [dirty, setDirty] = useState(false);
  const lock = useRef(false);
  const savedStaff = useRef(new Set<string>());

  useEffect(() => {
    let active = true;
    Promise.all([loadDirectSettings("salon-profile", salonId), loadDirectSettings("booking", salonId)]).then(([profile, booking]) => {
      if (!active) return;
      if (profile.kind !== "salon-profile" || booking.kind !== "booking" || profile.salonId !== salonId || booking.salonId !== salonId) throw new Error("The selected salon changed. Open setup again.");
      const value = { profile, booking }, week = initialOpening(profile);
      setData(value); setOpening(week); setTimezone(profile.hours.timeZone);
      setDrafts(staffDrafts(value, openingSetupWeek(profile.hours.weeklyHours)));
      setSelectedStaff(booking.setup.staff.find(member => member.is_active && member.online_booking_enabled)?.id ?? "");
      setEdits({ online: getSalonOnlineBookingStatus(booking.settings).onlineBookingOpen, confirmationMode: booking.settings.confirmation_mode,
        slotIntervalMinutes: booking.settings.slot_interval_minutes, defaultCleanupBufferMinutes: booking.settings.default_cleanup_buffer_minutes,
        timezoneIana: profile.hours.timeZone });
      setLoadError(""); setDirty(false); savedStaff.current.clear();
    }).catch(error => { if (active) setLoadError(error instanceof Error ? error.message : t("Could not load salon hours.", "Không tải được giờ của salon.")); });
    return () => { active = false; };
  }, [salonId, part, retry, t]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const staff = data?.booking.setup.staff.filter(member => member.is_active && member.online_booking_enabled) ?? [];
  const draft = drafts[selectedStaff];
  const member = staff.find(row => row.id === selectedStaff);
  const currentDay = draft?.week[selectedDay];
  const baselineOpening = data ? openingSetupWeek(data.profile.hours.weeklyHours) : emptySetupWeek();
  const example = data && edits ? setupLastStartExample(data.booking.setup, baselineOpening, edits.defaultCleanupBufferMinutes, edits.slotIntervalMinutes) : null;
  const disabled = busy || !data;
  const hoursLink = salonSettingsEntry(salonId, "booking", "booking-hours");
  const summaryDay = (day: number) => draft ? <div className="su-hours-summary-day" key={day}>
    <strong>{t(dayEn[day].slice(0, 3), dayVi[day])}</strong><span>{draft.week[day].working.length
      ? draft.week[day].working.map(range => `${range.start}–${range.end}`).join(", ") : t("Off", "Nghỉ")}
      {draft.week[day].breaks.length ? <small>{t("Break", "Nghỉ")}: {draft.week[day].breaks.map(range => `${range.start}–${range.end}`).join(", ")}</small> : null}</span>
  </div> : null;

  function updateDay(day: number, type: "working" | "breaks", ranges: SetupTimeRange[]) {
    setDirty(true);
    if (part === "opening") setOpening(previous => ({ ...previous, [day]: { ...previous[day], [type]: ranges } }));
    else {
      savedStaff.current.delete(selectedStaff);
      setDrafts(previous => ({ ...previous, [selectedStaff]: { ...previous[selectedStaff], dirty: true,
        week: { ...previous[selectedStaff].week, [day]: { ...previous[selectedStaff].week[day], [type]: ranges, ...(type === "working" && !ranges.length ? { breaks: [] } : {}) } } } }));
    }
  }

  function editBooking(patch: Partial<SetupBookingEdits>) { setDirty(true); setEdits(value => value ? { ...value, ...patch } : value); }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || busy) return;
    if (!data || !edits) { onError(t("Wait for the salon settings to load, then try again.", "Chờ tải xong cài đặt salon rồi thử lại.")); return; }
    const bookingForm = part === "booking" ? new FormData(event.currentTarget) : null;
    lock.current = true; setBusy(true);
    let saved = false;
    try {
      if (part === "opening") {
        if (!data.profile.canManage) throw new Error(t("You do not have permission to change opening hours.", "Bạn không có quyền đổi giờ mở cửa."));
        const error = setupWeekError(opening, true);
        if (error) throw new Error(t(error, "Kiểm tra giờ mở cửa và đóng cửa. Các khoảng giờ trong ngày không được trùng nhau."));
        if (!SETUP_DAYS.some(day => opening[day].working.length)) throw new Error(t("Choose at least one open day.", "Chọn ít nhất một ngày mở cửa."));
        const fresh = await loadDirectSettings("salon-profile", salonId);
        if (fresh.kind !== "salon-profile") throw new Error(t("Salon settings are unavailable.", "Không tải được cài đặt salon."));
        if (setupHoursFingerprint(fresh.hours.weeklyHours) !== setupHoursFingerprint(data.profile.hours.weeklyHours) || fresh.hours.timeZone !== data.profile.hours.timeZone) throw new Error(t("Opening hours changed elsewhere. Reload this step before saving.", "Giờ mở cửa đã được đổi ở nơi khác. Tải lại bước này trước khi lưu."));
        if (dirty || !data.profile.hours.weeklyHours.length) {
          const result = await saveDirectHours(salonId, { timeZone: timezone, weeklyHours: setupOpeningPayload(opening) });
          if (!result.ok) throw new Error(result.error);
        }
      } else if (part === "shifts") {
        if (!data.booking.setup.permissions.canManageAvailability) throw new Error(t("You do not have permission to change staff hours.", "Bạn không có quyền đổi ca làm của nhân viên."));
        if (!staff.length) throw new Error(t("Add an active professional before choosing their booking hours.", "Thêm người làm đang hoạt động trước khi chọn ca nhận hẹn."));
        for (const person of staff) {
          const next = drafts[person.id];
          if (!next || next.advanced || savedStaff.current.has(person.id) || (!next.dirty && !next.suggested)) continue;
          const error = setupWeekError(next.week);
          if (error) throw new Error(`${person.staff_profile_display_name || person.display_name}: ${t(error, "Kiểm tra ca làm và giờ nghỉ. Giờ nghỉ phải nằm trong ca; các khoảng giờ không được trùng nhau.")}`);
          const fresh = await loadDirectSettings("booking", salonId);
          if (fresh.kind !== "booking") throw new Error(t("Booking setup is unavailable.", "Không tải được thiết lập đặt lịch."));
          if (!fresh.setup.staff.some(row => row.id === person.id && row.is_active && row.online_booking_enabled))
            throw new Error(t("This staff member’s booking access changed. Reload their shifts.", "Quyền nhận lịch của nhân viên đã thay đổi. Hãy tải lại ca làm."));
          const scoped = (rules: Booking["setup"]["availabilityRules"]) => rules.filter(row => !row.staff_id || row.staff_id === person.id);
          if (setupHoursFingerprint(scoped(fresh.setup.availabilityRules)) !== setupHoursFingerprint(scoped(data.booking.setup.availabilityRules))) throw new Error(t("This schedule changed elsewhere. Reload this step before saving.", "Ca làm đã được đổi ở nơi khác. Tải lại bước này trước khi lưu."));
          const result = await saveStaffWeeklyAvailabilityAction({ expectedSalonId: salonId, staffId: person.id,
            rules: setupWeeklyRules(next.week, timezone, fresh.setup.availabilityRules) });
          if (!result.ok) throw new Error(result.error || t("Could not save this schedule.", "Không lưu được ca làm này."));
          savedStaff.current.add(person.id);
          setDrafts(previous => ({ ...previous, [person.id]: { ...previous[person.id], dirty: false, suggested: false } }));
        }
      } else {
        if (!data.booking.canManage) throw new Error(t("You do not have permission to change online booking.", "Bạn không có quyền đổi đặt lịch online."));
        const fresh = await loadDirectSettings("booking", salonId);
        if (fresh.kind !== "booking") throw new Error(t("Booking settings are unavailable.", "Không tải được cài đặt đặt lịch."));
        const fields = ["booking_enabled", "online_booking_visible", "guest_booking_enabled", "confirmation_mode",
          "slot_interval_minutes", "default_cleanup_buffer_minutes", "timezone_iana", "online_booking_window_enabled",
          "minimum_lead_time_minutes", "maximum_advance_window_days"] as const;
        if (fields.some(key => fresh.settings[key] !== data.booking.settings[key])) {
          throw new Error(t("Booking settings changed in another window. Reload this step to review the latest settings.",
            "Cài đặt đặt lịch đã thay đổi ở nơi khác. Tải lại bước này để xem thông tin mới nhất."));
        }
        const access = { ...setupBookingPayload(fresh.settings, edits),
          ...(bookingForm && readBookingWindow(bookingForm, fresh.settings)) };
        const result = await saveDirectBooking(salonId, access);
        if (!result.ok) throw new Error(result.error);
        setData({ ...data, booking: { ...fresh, settings: { ...fresh.settings,
          booking_enabled: access.bookingEnabled, online_booking_visible: access.onlineBookingVisible, guest_booking_enabled: access.guestBookingEnabled,
          confirmation_mode: edits.confirmationMode, slot_interval_minutes: edits.slotIntervalMinutes,
          online_booking_window_enabled: access.onlineBookingWindowEnabled ?? fresh.settings.online_booking_window_enabled,
          minimum_lead_time_minutes: access.minimumLeadTimeMinutes, maximum_advance_window_days: access.maximumAdvanceWindowDays,
          default_cleanup_buffer_minutes: edits.defaultCleanupBufferMinutes, timezone_iana: edits.timezoneIana } } });
      }
      saved = true; setDirty(false);
      await onSaved();
    } catch (error) {
      onError(saved ? t("Saved. Reopen setup to continue with the next step.", "Đã lưu. Mở lại thiết lập để tiếp tục bước kế tiếp.")
        : error instanceof Error ? error.message : t("Could not save. Your changes are still here; try again.", "Chưa lưu được. Thay đổi vẫn còn ở đây, hãy thử lại."));
    } finally { lock.current = false; setBusy(false); }
  }

  return <form id={formId} onSubmit={submit} data-setup-dirty={dirty ? "true" : "false"} className="su-hours-step" aria-busy={!data && !loadError}>
    {!data ? <div className="su-note" role={loadError ? "alert" : "status"}>{loadError || t("Loading opening hours and booking settings…", "Đang tải giờ mở cửa và cài đặt đặt lịch…")}{loadError ? <button type="button" className="su-link" onClick={() => { setLoadError(""); setRetry(value => value + 1); }}>{t("Try again", "Thử lại")}</button> : null}</div> :
      <fieldset disabled={disabled} className="su-hours-fieldset">
        {part === "opening" ? <div className="su-columns">
          <div className="su-hours-week" aria-label={t("Weekly opening hours", "Giờ mở cửa hàng tuần")}>
            {!data.profile.hours.weeklyHours.length ? <p className="su-muted">{t("Suggested hours. Review every day before saving.", "Giờ gợi ý. Kiểm tra từng ngày trước khi lưu.")}</p> : null}
            {SETUP_DAYS.map(day => <div className="su-hours-day" data-count={opening[day].working.length} key={day}>
              <div className="su-between"><strong><span className="su-full-day">{t(dayEn[day], dayVi[day])}</span><span className="su-short-day">{t(dayEn[day].slice(0, 3), day ? "T" + (day + 1) : "CN")}</span></strong><label className="su-row su-hours-switch"><span>{opening[day].working.length ? t("Open", "Mở") : t("Closed", "Nghỉ")}</span><input className="su-toggle" type="checkbox" role="switch" aria-label={`${t("Open on", "Mở cửa")} ${t(dayEn[day], dayVi[day])}`} checked={opening[day].working.length > 0} onChange={event => updateDay(day, "working", event.target.checked ? [{ start: "09:00", end: "19:00" }] : [])} /></label></div>
              {opening[day].working.length ? <HoursRanges ranges={opening[day].working} label={t(dayEn[day], dayVi[day])} disabled={disabled || !data.profile.canManage} allowOvernight compact onChange={ranges => updateDay(day, "working", ranges)} /> : <span className="su-muted">{t("Closed", "Đóng cửa")}</span>}
            </div>)}
          </div>
          <aside className="su-hours-side"><label className="su-field"><span>{t("Time zone", "Múi giờ")}</span><TimeZoneSelect compactLabel value={timezone} required disabled={!data.profile.canManage} onChange={event => { setTimezone(event.target.value); setDirty(true); }} /></label>
            <div className="su-note"><strong>{t("The salon's opening hours", "Giờ mở cửa của tiệm")}</strong><p>{t("These hours appear on the salon profile. Each professional can work shorter hours.", "Giờ này hiển thị trên hồ sơ salon. Ca nhận hẹn của mỗi người có thể ngắn hơn.")}</p><p>{t("Next, choose each professional's shifts and breaks.", "Ở phần tiếp theo, chọn ca làm và giờ nghỉ của từng người.")}</p></div>
            {data.profile.hours.specialHours.length || data.profile.hours.override ? <p className="su-muted">{t("Existing special hours and temporary closures remain in effect.", "Giờ đặc biệt và các đợt tạm nghỉ hiện có vẫn được áp dụng.")}</p> : null}
          </aside>
        </div> : part === "shifts" ? <div className="su-columns su-hours-shifts-layout" data-schedule-view={mobileShifts ? "week" : "day"}>
          <div className="su-hours-shift-editor"><label className="su-field"><span>{t("Professional", "Nhân viên")}</span><select value={selectedStaff} onChange={event => setSelectedStaff(event.target.value)} required>{!staff.length ? <option value="">{t("No active professionals", "Chưa có người làm đang hoạt động")}</option> : staff.map(person => <option key={person.id} value={person.id}>{person.staff_profile_display_name || person.display_name}</option>)}</select></label>
            {draft?.advanced ? <div className="su-note"><p>{t("This professional already has date-specific or overnight hours. Those hours are preserved. Review them in Settings.", "Người làm này đã có lịch theo ngày cụ thể hoặc qua đêm. Lịch hiện tại được giữ nguyên. Kiểm tra và chỉnh sửa trong Settings.")}</p><a className="su-link" href={salonSettingsEntry(salonId, "booking", "booking-hours", { staffId: selectedStaff })}>{t("Review working hours", "Kiểm tra ca làm")}</a></div> : mobileShifts ? draft && <MobileShiftWeek week={draft.week} opening={baselineOpening} rules={data.booking.setup.availabilityRules} readOnly={disabled || !data.booking.setup.permissions.canManageAvailability} hoursLink={hoursLink} onDayChange={updateDay} /> : currentDay ? <>
              <fieldset className="su-hours-days"><legend>{t("Choose a day to edit", "Chọn ngày để chỉnh sửa")}</legend><div role="group" aria-label={t("Working days", "Ngày làm việc")}>{SETUP_DAYS.map(day => <button type="button" key={day} aria-pressed={selectedDay === day} className="su-hours-chip" data-working={Boolean(draft.week[day].working.length)} onClick={() => setSelectedDay(day)}>{t(dayEn[day].slice(0, 3), day === 0 ? "CN" : `T${day + 1}`)}</button>)}</div></fieldset>
              <div className="su-between"><strong>{t(dayEn[selectedDay], dayVi[selectedDay])}</strong><label className="su-row su-hours-switch"><span>{t("Working day", "Ngày làm việc")}</span><input className="su-toggle" type="checkbox" role="switch" aria-label={t("Works on this day", "Làm việc trong ngày này")} checked={currentDay.working.length > 0} onChange={event => updateDay(selectedDay, "working", event.target.checked ? baselineOpening[selectedDay].working.length ? structuredClone(baselineOpening[selectedDay].working) : [{ start: "09:00", end: "19:00" }] : [])} /></label></div>
              {currentDay.working.length ? <><div><h3>{t("Booking shift", "Ca nhận hẹn")}</h3><HoursRanges ranges={currentDay.working} label={t("Booking shift", "Ca nhận hẹn")} compact disabled={disabled || !data.booking.setup.permissions.canManageAvailability} onChange={ranges => updateDay(selectedDay, "working", ranges)} /></div><div><h3>{t("Breaks", "Giờ nghỉ")}</h3>{!currentDay.breaks.length ? <p className="su-muted">{t("No breaks on this day.", "Chưa có giờ nghỉ trong ngày này.")}</p> : null}<HoursRanges ranges={currentDay.breaks} label={t("Break", "Giờ nghỉ")} compact nextRange={{ start: "12:00", end: "13:00" }} disabled={disabled || !data.booking.setup.permissions.canManageAvailability} onChange={ranges => updateDay(selectedDay, "breaks", ranges)} />{data.booking.setup.availabilityRules.filter(rule => !rule.staff_id && rule.is_active && rule.rule_type === "break" && rule.day_of_week === selectedDay).map(rule => <p className="su-muted" key={rule.id}>{t("Shared break", "Giờ nghỉ chung")}: {rule.starts_at_local.slice(0, 5)}–{rule.ends_at_local.slice(0, 5)} · <a className="su-link" href={hoursLink}>{t("Settings", "Cài đặt")}</a></p>)}</div></> : <p className="su-muted">{t("No appointments for this professional on this day.", "Người làm này không nhận hẹn trong ngày này.")}</p>}
              {draft.suggested ? <p className="su-muted">{t("Suggested from the salon's opening hours. Review before saving.", "Ca gợi ý theo giờ mở cửa của salon. Kiểm tra trước khi lưu.")}</p> : null}
            </> : null}
          </div>
          {!mobileShifts && <aside className="su-note su-hours-summary"><strong>{t("Hours available for appointments", "Giờ có thể nhận hẹn")}</strong><p>{t("Times use the salon's time zone:", "Giờ được tính theo múi giờ salon:")} {timezone}</p>
            {draft && !draft.advanced ? <>{summaryDay(selectedDay)}<details className="su-hours-week-details"><summary>{t("Review the whole week", "Xem lịch cả tuần")}</summary>{SETUP_DAYS.filter(day => day !== selectedDay).map(summaryDay)}</details></> : null}
            <p>{t("A service and its cleanup must fit inside both the salon's hours and this professional's shift. Existing time off and special hours still apply.", "Dịch vụ và thời gian dọn dẹp phải nằm trọn trong giờ mở cửa và ca của người làm. Ngày nghỉ và giờ đặc biệt hiện có vẫn được áp dụng.")}</p>
            {member && data.booking.setup.timeBlocks.some(block => !block.staff_id || block.staff_id === member.id) ? <a className="su-link" href={hoursLink}>{t("Review existing time off", "Kiểm tra ngày nghỉ hiện có")}</a> : null}
          </aside>}
        </div> : edits ? <div className="su-columns"><div className="su-hours-booking-editor">
          <label className="su-between su-hours-online"><span><strong>{t("Accept online appointments", "Nhận lịch online")}</strong><small className="su-muted">{t("Customers can book on the salon's booking page.", "Khách có thể đặt trên trang đặt lịch của salon.")}</small></span><input className="su-toggle" type="checkbox" role="switch" checked={edits.online} onChange={event => editBooking({ online: event.target.checked })} disabled={!data.booking.canManage} /></label>
          <label className="su-field"><span>{t("Appointment confirmation", "Xác nhận lịch hẹn")}</span><select value={edits.confirmationMode} onChange={event => editBooking({ confirmationMode: event.target.value === "instant_booking" ? "instant_booking" : "request_confirmation" })}><option value="request_confirmation">{t("Salon approval required", "Salon xác nhận")}</option><option value="instant_booking">{t("Automatic confirmation", "Tự động xác nhận")}</option></select></label>
          <OnlineBookingWindowFields key={salonId} settings={data.booking.settings} t={t} wizard
            disabled={!data.booking.canManage} onEdit={() => setDirty(true)} />
          <label className="su-field"><span>{t("Time between appointment start choices", "Khoảng cách giữa các giờ hẹn")}</span><select value={edits.slotIntervalMinutes} onChange={event => editBooking({ slotIntervalMinutes: Number(event.target.value) })}>{[5, 10, 15, 20, 30, 60].map(value => <option key={value} value={value}>{value} {t("minutes", "phút")}</option>)}</select></label>
          <label className="su-field"><span>{t("Cleanup after each service (minutes)", "Dọn dẹp sau dịch vụ (phút)")}</span><input type="number" min={0} max={240} step={1} required value={edits.defaultCleanupBufferMinutes} onChange={event => editBooking({ defaultCleanupBufferMinutes: Number(event.target.value) })} /></label>
          {edits.timezoneIana !== data.booking.settings.timezone_iana && <p className="su-muted">{t("Booking will use the salon time zone", "Lịch hẹn sẽ dùng múi giờ của salon")} · {edits.timezoneIana}</p>}
          {!edits.online && <p className="su-muted">{t("Turn on online booking to let customers choose a time and finish setup.", "Bật nhận lịch online để khách có thể chọn giờ và hoàn tất thiết lập.")}</p>}
        </div><aside className="su-note su-hours-summary"><p className="su-hours-caption">{t("EXAMPLE OF THE LAST START", "VÍ DỤ GIỜ HẸN CUỐI")}</p>{example ? <><h3>{example.serviceName} · {example.duration} {t("minutes", "phút")}</h3><p>{example.staffName} · {t(dayEn[example.day], dayVi[example.day])}</p><strong className="su-hours-example-time">{example.start}–{example.end}</strong><p>{t("Shift and salon closing boundary:", "Giới hạn giờ làm và đóng cửa:")} {example.close}</p>{example.cleanup > 0 ? <p>{t("Includes", "Gồm")} {example.cleanup} {t("minutes of cleanup.", "phút dọn dẹp.")}</p> : null}<p>{t("Weekly example only. Actual choices also depend on special hours, time off and existing appointments.", "Đây là ví dụ theo lịch tuần. Giờ thực tế còn phụ thuộc giờ đặc biệt, ngày nghỉ và lịch đã có.")}</p></> : <p>{t("After an online service is assigned to a professional with working hours, its last possible start can be calculated.", "Khi dịch vụ online đã có người làm và ca nhận hẹn, hệ thống mới tính được giờ bắt đầu cuối.")}</p>}<p>{t("Every service and cleanup must finish before the shift and salon close.", "Giờ hẹn phải đủ cho cả dịch vụ và thời gian dọn dẹp trước khi hết ca và đóng cửa.")}</p></aside></div> : null}
      </fieldset>}
  </form>;
}
