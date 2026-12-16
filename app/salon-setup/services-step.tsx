"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { loadDirectSettings } from "@/app/settings/direct-settings-actions";
import { saveServiceConfigsAction } from "@/app/services/actions";
import { validateServiceConfig } from "@/lib/service-contract";
import { isCatalogAddOn } from "@/lib/service-addons";
import { salonSetupHref } from "@/lib/salon-setup-navigation";
import type { ServiceConfigInput, ServicesWorkspaceData, ServiceWorkspaceService } from "@/types/service";
import type { SetupStepProps } from "./types";
import { useSetupCopy } from "./copy";
import "./team-services.css";

type ServiceDraft = { key: string; config: ServiceConfigInput; baseline: string; price: string; minutes: string };
function configFor(service: ServiceWorkspaceService): ServiceConfigInput {
  return {
    serviceId: service.id, name: service.name, basePrice: Number(service.base_price), durationMinutes: service.duration_minutes,
    showDurationOnBooking: service.show_duration_on_booking !== false,
    category: service.category, description: service.description, isActive: service.is_active, onlineBookingEnabled: service.online_booking_enabled,
    bookingStaffIds: [...service.bookingStaffIds], addOnServiceIds: [...service.addOnServiceIds],
    imageEnabled: service.image_enabled === true, imagePath: service.image_path ?? null, priceIsStarting: service.price_is_starting === true,
  };
}
function configKey(config: ServiceConfigInput) {
  return JSON.stringify({ ...config, name: config.name.trim(), bookingStaffIds: [...config.bookingStaffIds].sort(), addOnServiceIds: [...config.addOnServiceIds].sort() });
}
function draftFor(config: ServiceConfigInput, key: string, saved = true): ServiceDraft {
  return { key, config, baseline: saved ? configKey(config) : "", price: String(config.basePrice), minutes: String(config.durationMinutes) };
}
function newDraft(data: ServicesWorkspaceData) {
  const eligible = data.staff.filter(member => member.isActive && member.onlineBookingEnabled);
  return { ...draftFor({ name: "", basePrice: 0, durationMinutes: 30, category: null, description: null, isActive: true,
    onlineBookingEnabled: true, showDurationOnBooking: true, bookingStaffIds: eligible.length === 1 ? [eligible[0].id] : [], addOnServiceIds: [],
    imageEnabled: false, imagePath: null, priceIsStarting: false }, crypto.randomUUID(), false), price: "" };
}

export function ServicesStep({ salonId, formId, busy, setBusy, onSaved, onError }: SetupStepProps) {
  const t = useSetupCopy();
  const [data, setData] = useState<ServicesWorkspaceData | null>(null);
  const [rows, setRows] = useState<ServiceDraft[]>([]);
  const [loadError, setLoadError] = useState("");
  const [focused, setFocused] = useState("");
  const lock = useRef(false);
  const dirty = rows.some(row => row.baseline !== configKey(row.config) || !row.price.trim() || !row.minutes.trim());
  const preview = rows.find(row => row.key === focused) ?? rows[0];
  const accept = useCallback((result: Awaited<ReturnType<typeof loadDirectSettings>>) => {
      if (result.kind !== "services") throw new Error("Services are unavailable.");
      const workspace = result.workspace;
      const loaded = workspace.services.filter(service => !isCatalogAddOn(service)).map(service => draftFor(configFor(service), service.id));
      if (!loaded.length && workspace.canManage) loaded.push(newDraft(workspace));
      setData(workspace); setRows(loaded); setFocused(loaded[0]?.key ?? "");
  }, []);
  useEffect(() => {
    let active = true;
    loadDirectSettings("services", salonId).then(result => { if (active) accept(result); })
      .catch(error => { if (active) setLoadError(error instanceof Error ? error.message : "Could not load services."); });
    return () => { active = false; };
  }, [salonId, accept]);
  async function retry() {
    setLoadError(""); setBusy(true);
    try { accept(await loadDirectSettings("services", salonId)); }
    catch (error) { setLoadError(error instanceof Error ? error.message : "Could not load services."); }
    finally { setBusy(false); }
  }
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  function update(key: string, change: Partial<ServiceConfigInput>, fields: Partial<Pick<ServiceDraft, "price" | "minutes">> = {}) {
    setFocused(key);
    setRows(previous => previous.map(row => row.key === key ? { ...row, ...fields, config: { ...row.config, ...change } } : row));
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || busy) return;
    if (!data) { onError(t("Load services before continuing.", "Tải dịch vụ trước khi tiếp tục.")); return; }
    const eligible = new Set(data.staff.filter(member => member.isActive && member.onlineBookingEnabled).map(member => member.id));
    for (const row of rows) {
      const validation = validateServiceConfig(row.config);
      if (isCatalogAddOn({ category: row.config.category })) {
        onError(t("Use a primary service here. Manage add-ons in Services & prices.", "Thêm dịch vụ chính tại đây. Quản lý dịch vụ thêm tại Services & prices.")); return;
      }
      if (!validation.valid || !row.price.trim() || !row.minutes.trim()) {
        setFocused(row.key);
        onError(Object.values(validation.fieldErrors)[0] ?? t("Enter a price and duration for each service.", "Nhập giá và thời lượng cho từng dịch vụ.")); return;
      }
      if (row.config.isActive && row.config.onlineBookingEnabled && !row.config.bookingStaffIds.some(id => eligible.has(id))) {
        setFocused(row.key);
        onError(t(`Choose someone who accepts online bookings for ${row.config.name}.`, `Chọn người nhận lịch online cho dịch vụ ${row.config.name}.`)); return;
      }
    }
    if (!rows.some(row => row.config.isActive && row.config.onlineBookingEnabled && row.config.bookingStaffIds.some(id => eligible.has(id)))) {
      onError(t("Add at least one active online service and choose who performs it.", "Thêm ít nhất một dịch vụ đang hoạt động, cho đặt online và chọn người thực hiện.")); return;
    }
    const changed = rows.filter(row => row.baseline !== configKey(row.config));
    if (changed.length && !data.canManage) { onError(t("Your role cannot change services.", "Vai trò của bạn không thể sửa dịch vụ.")); return; }
    lock.current = true; setBusy(true);
    let saved = false;
    try {
      if (changed.length) {
        const current = await loadDirectSettings("services", salonId);
        if (current.kind !== "services" || !current.workspace.canManage) throw new Error(t("Your role cannot change services.", "Vai trò của bạn không thể sửa dịch vụ."));
        for (const row of changed.filter(item => item.config.serviceId)) {
          const latest = current.workspace.services.find(service => service.id === row.config.serviceId);
          if (!latest || configKey(configFor(latest)) !== row.baseline) throw new Error(t("A service changed while you were editing. Your draft is still here; review Services & prices before saving.", "Một dịch vụ đã thay đổi trong lúc bạn chỉnh sửa. Bản nháp vẫn được giữ; hãy kiểm tra Services & prices trước khi lưu."));
        }
        const result = await saveServiceConfigsAction(changed.map(row => row.config), salonId);
        if (!result.ok) throw new Error(result.message);
        if (result.serviceIds.length !== changed.length) throw new Error("Could not verify the saved services. Reopen Services & prices before trying again.");
        const savedByKey = new Map(changed.map((row, index) => {
          const config = { ...row.config, serviceId: result.serviceIds[index] };
          return [row.key, { config, baseline: configKey(config) }] as const;
        }));
        // Commit IDs before advancing; a navigation/refresh failure must not create the services again.
        setRows(previous => previous.map(row => savedByKey.has(row.key) ? { ...row, ...savedByKey.get(row.key)! } : row));
      }
      saved = true;
      await onSaved();
    } catch (error) {
      onError(saved ? t("Services saved. Could not update setup progress; try continuing again.", "Đã lưu dịch vụ. Chưa cập nhật được tiến độ; hãy thử tiếp tục lại.")
        : error instanceof Error ? error.message : t("Could not save services. Your entries are still here.", "Chưa lưu được dịch vụ. Nội dung bạn nhập vẫn được giữ lại."));
    } finally { lock.current = false; setBusy(false); }
  }

  return <form id={formId} className="su-services" onSubmit={submit} data-settings-dirty={dirty} aria-busy={busy || !data}>
    {!data ? <div className="su-note" role={loadError ? "alert" : "status"}><p>{loadError || t("Loading services…", "Đang tải dịch vụ…")}</p>{loadError && <button className="su-link" type="button" disabled={busy} onClick={() => void retry()}>{t("Try again", "Thử lại")}</button>}</div>
      : <div className="su-columns"><div className="su-services-list">
        {!data.canManage && <p className="su-muted">{t("Services are read-only for your role.", "Vai trò của bạn chỉ có thể xem dịch vụ.")}</p>}
        {rows.map((row, index) => <section className="su-service-card" key={row.key} aria-label={`${t("Service", "Dịch vụ")} ${index + 1}`} onFocusCapture={() => setFocused(row.key)}>
          {rows.length > 1 && <div className="su-row su-between su-service-heading"><h2>{t("Service", "Dịch vụ")} {index + 1}</h2>{!row.config.serviceId && <button type="button" className="su-link" disabled={busy} onClick={() => setRows(previous => previous.filter(item => item.key !== row.key))}>{t("Remove", "Bỏ")}</button>}</div>}
          <fieldset disabled={busy || !data.canManage}>
            <label className="su-field"><span>{t("Service name", "Tên dịch vụ")}</span><input value={row.config.name} required maxLength={120} onChange={event => update(row.key, { name: event.target.value })} /></label>
            <div className="su-grid su-service-price"><label className="su-field"><span>{t("Price ($)", "Giá dịch vụ ($)")}</span><input type="number" inputMode="decimal" min="0" step="0.01" value={row.price} required onChange={event => update(row.key, { basePrice: Number(event.target.value) }, { price: event.target.value })} /></label>
              <label className="su-field"><span>{t("Duration (minutes)", "Thời lượng (phút)")}</span><input type="number" inputMode="numeric" min="1" max="1440" step="1" value={row.minutes} required onChange={event => update(row.key, { durationMinutes: Number(event.target.value) }, { minutes: event.target.value })} /></label></div>
            <div className="su-service-options"><label className="su-row su-between su-service-online"><span><strong>{t("Allow online booking", "Cho phép đặt online")}</strong><small>{t("Show this service on the booking page.", "Hiển thị dịch vụ này trên trang đặt lịch.")}</small></span><input className="su-toggle" type="checkbox" role="switch" checked={row.config.onlineBookingEnabled} disabled={!row.config.isActive} onChange={event => update(row.key, { onlineBookingEnabled: event.target.checked })} /></label>
              <label className="su-row su-between su-service-online">
                <span><strong>{t("Show duration to customers", "Hiển thị thời lượng cho khách")}</strong>
                  <small>{t("Turning this off still reserves the full service time.", "Khi tắt, lịch vẫn giữ đủ thời gian làm dịch vụ.")}</small></span>
                <input className="su-toggle" type="checkbox" role="switch" checked={row.config.showDurationOnBooking !== false}
                  onChange={event => update(row.key, { showDurationOnBooking: event.target.checked })} />
              </label>
            </div>
            <fieldset className="su-service-staff"><legend>{t("Who performs this service?", "Người thực hiện")}</legend>
              {data.staff.map(member => {
                const checked = row.config.bookingStaffIds.includes(member.id);
                return <label className="su-row su-service-person" key={member.id}><span className="su-team-avatar" aria-hidden="true">{member.displayName.slice(0, 1).toUpperCase()}</span><span className="su-service-person-name">{member.displayName}</span><small className="su-muted">{member.isActive && member.onlineBookingEnabled ? t("Online booking on", "Nhận lịch online") : t("Online booking off", "Chưa nhận lịch online")}</small><input className="su-check" type="checkbox" checked={checked} disabled={(!member.isActive || !member.onlineBookingEnabled) && !checked} onChange={event => update(row.key, { bookingStaffIds: event.target.checked ? [...row.config.bookingStaffIds, member.id] : row.config.bookingStaffIds.filter(id => id !== member.id) })} /></label>;
              })}
              {!data.staff.length && <p className="su-muted">{t("Add someone in the Staff step before choosing who performs this service.", "Thêm người ở bước Nhân viên trước khi chọn người thực hiện dịch vụ này.")}</p>}
            </fieldset>
            <details className="su-service-details"><summary>{t("More service details", "Thông tin dịch vụ khác")}</summary><label className="su-field"><span>{t("Category", "Danh mục")}</span><input value={row.config.category ?? ""} maxLength={80} onChange={event => update(row.key, { category: event.target.value || null })} /></label><label className="su-field"><span>{t("Description", "Mô tả")}</span><textarea rows={3} maxLength={2000} value={row.config.description ?? ""} onChange={event => update(row.key, { description: event.target.value || null })} /></label>
              <label className="su-row"><input className="su-check" type="checkbox" checked={row.config.priceIsStarting === true} onChange={event => update(row.key, { priceIsStarting: event.target.checked })} /><span>{t("Starting price", "Giá từ")}</span></label>
              <label className="su-row"><input className="su-check" type="checkbox" checked={row.config.isActive} onChange={event => update(row.key, { isActive: event.target.checked, ...(!event.target.checked ? { onlineBookingEnabled: false } : {}) })} /><span>{t("Service active", "Dịch vụ đang hoạt động")}</span></label>
              <p className="su-muted">{t(`${row.config.addOnServiceIds.length} existing add-ons. Photos and add-ons stay in Services & prices.`, `${row.config.addOnServiceIds.length} dịch vụ thêm đã liên kết. Ảnh và dịch vụ thêm được quản lý tại Services & prices.`)}</p>
            </details>
          </fieldset>
        </section>)}
        {data.canManage && <button className="su-link" type="button" disabled={busy || rows.length >= 100} onClick={() => { const row = newDraft(data); setRows(previous => [...previous, row]); setFocused(row.key); }}>＋ {t("Add another service", "Thêm dịch vụ khác")}</button>}
        {!rows.length && <p className="su-note">{t("No primary services yet.", "Chưa có dịch vụ chính.")}</p>}
      </div>
      <aside className="su-note su-service-preview" aria-label={t("Customer preview", "Khách sẽ thấy")}><h2>{t("Customers will see", "Khách sẽ thấy")}</h2><strong>{preview?.config.name.trim() || t("Service name", "Tên dịch vụ")}</strong><p className="su-service-preview-price">{preview?.config.priceIsStarting ? t("From ", "Từ ") : ""}${Number(preview?.config.basePrice ?? 0).toFixed(2)}{preview?.config.showDurationOnBooking !== false && <> · {preview?.config.durationMinutes ?? 30} {t("min", "phút")}</>}</p><div>{t("Provided by", "Người thực hiện")}: {data.staff.filter(member => preview?.config.bookingStaffIds.includes(member.id)).map(member => member.displayName).join(", ") || t("Choose staff", "Chọn nhân viên")}</div><p>{preview?.config.onlineBookingEnabled ? t("Online booking enabled", "Cho phép đặt online") : t("Online booking off", "Chưa cho đặt online")}</p><small className="su-muted">{t("Available times depend on each person’s working hours.", "Giờ trống phụ thuộc vào ca làm của từng người.")}</small></aside>
      </div>}
      {data && <p className="su-muted su-services-existing-link">{t("Manage the full catalog, photos and add-ons in", "Quản lý toàn bộ danh mục, ảnh và dịch vụ thêm tại")} <a href={salonSetupHref(salonId, "services")}>{t("Services & prices", "Services & prices")}</a>.</p>}
  </form>;
}
