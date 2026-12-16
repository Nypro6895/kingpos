"use client";

import { useState } from "react";
import { initialBookingWindow, type BookingWindowSettings } from "@/lib/online-booking-window-form";

export function OnlineBookingWindowFields({ settings, t, wizard = false, disabled, onEdit }: {
  settings: BookingWindowSettings;
  t: (en: string, vi: string) => string;
  wizard?: boolean;
  disabled?: boolean;
  onEdit?: () => void;
}) {
  const [value, setValue] = useState(() => initialBookingWindow(settings));
  const { notice, unit, days, enabled } = value;
  const update = (patch: Partial<typeof value>) => {
    setValue(previous => ({ ...previous, ...patch }));
    onEdit?.();
  };
  const field = wizard ? "su-field" : "grid min-w-0 gap-1 text-sm";
  const control = wizard ? undefined : "settings-input w-full";
  const title = t("Limit how far ahead customers can book", "Giới hạn thời gian đặt trước");
  const minimumDays = Math.floor(Number(notice) * unit / 1440) + 1;
  const switchInput = <input name="online_booking_window_enabled" type="checkbox" role="switch" aria-label={title}
    className={wizard ? "su-toggle" : "mt-1 size-4 shrink-0"} checked={enabled}
    onChange={event => update({ enabled: event.target.checked })} />;
  return <fieldset disabled={disabled} className={wizard ? "su-booking-window" : "booking-advance-fields col-span-full grid min-w-0 gap-3"}>
    {wizard ? <label className="su-between"><strong>{title}</strong>{switchInput}</label> :
      <label className="settings-check settings-toggle-field">{switchInput}<span className="settings-toggle-label">{title}</span>
        <span className="settings-toggle-track" aria-hidden="true"><span /></span></label>}
    {enabled ? <>
      <div className={wizard ? "su-booking-notice" : "grid min-w-0 grid-cols-2 items-end gap-2"}>
        <label className={field}><span>{t("Minimum notice", "Đặt trước ít nhất")}</span>
          <input name="booking_notice" type="number" inputMode="numeric" className={control} min="0" max={10080 / unit} step="1" required
            value={notice} onChange={event => update({ notice: event.target.value })} /></label>
        <div className={field}>
          <select aria-label={t("Notice unit", "Đơn vị thời gian")} name="booking_notice_unit" className={control} value={unit} onChange={event => update({ unit: Number(event.target.value) as typeof unit })}>
            <option value="1">{t("Minutes", "Phút")}</option>
            <option value="60">{t("Hours", "Giờ")}</option>
            <option value="1440">{t("Days", "Ngày")}</option>
          </select></div>
      </div>
      <label className={field}><span>{t("Book up to (days ahead)", "Đặt xa nhất (ngày)")}</span>
        <input name="booking_window_days" type="number" inputMode="numeric" className={control} min={Math.max(1, minimumDays)} max="730"
          step="1" required value={days} onChange={event => update({ days: event.target.value })} /></label>
      <small className={wizard ? "su-muted" : "text-xs text-zinc-500"} aria-live="polite">
        {Number(notice) * unit > 10080 ? t("Minimum notice cannot exceed 7 days.", "Thời gian đặt trước tối thiểu không được quá 7 ngày.") :
          days && Number(days) < minimumDays ? t("The booking window must be longer than the minimum notice.", "Giới hạn đặt xa nhất phải dài hơn thời gian đặt trước tối thiểu.") :
          t("One day means 24 hours. Set notice to 0 to allow immediate booking.", "Một ngày tính bằng 24 giờ. Nhập 0 ở ô đầu nếu khách có thể đặt ngay.")}
      </small>
    </> : <small className={wizard ? "su-muted" : "text-xs text-zinc-500"}>
      {t("Customers can choose any available future time.", "Khách có thể chọn mọi giờ trống trong tương lai.")}</small>}
  </fieldset>;
}
