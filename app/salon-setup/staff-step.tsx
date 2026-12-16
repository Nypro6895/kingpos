"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { loadDirectSettings, saveDirectStaff } from "@/app/settings/direct-settings-actions";
import { saveStaffHoursBooking } from "@/app/settings/staff-hours-booking-actions";
import { salonSetupHref } from "@/lib/salon-setup-navigation";
import type { SetupStepProps } from "./types";
import { useSetupCopy } from "./copy";
import "./team-services.css";

type TeamData = Extract<Awaited<ReturnType<typeof loadDirectSettings>>, { kind: "staff-team" }>;
type StaffDraft = {
  key: string;
  id?: string;
  name: string;
  position: string;
  connected: boolean;
  active: boolean;
  online: boolean;
  savedOnline?: boolean;
};

export function StaffStep({ salonId, formId, busy, setBusy, onSaved, onError }: SetupStepProps) {
  const t = useSetupCopy();
  const [data, setData] = useState<TeamData | null>(null);
  const [rows, setRows] = useState<StaffDraft[]>([]);
  const [loadError, setLoadError] = useState("");
  const lock = useRef(false);
  const dirty = rows.some(row => !row.id || row.online !== row.savedOnline);
  const selected = rows.filter(row => row.active && row.online);
  const canToggle = Boolean(data?.canManage || data?.canManageStaffOnlineBooking);

  const accept = useCallback((result: Awaited<ReturnType<typeof loadDirectSettings>>) => {
      if (result.kind !== "staff-team") throw new Error("Staff settings are unavailable.");
      setData(result);
      setRows(result.staff.map(member => ({
        key: member.id,
        id: member.id,
        name: member.staff_profile_display_name || member.display_name,
        position: member.job_title || "",
        connected: Boolean(member.connected_user),
        active: member.is_active,
        online: member.online_booking_enabled,
        savedOnline: member.online_booking_enabled,
      })));
  }, []);
  useEffect(() => {
    let active = true;
    loadDirectSettings("staff-team", salonId).then(result => { if (active) accept(result); })
      .catch(error => { if (active) setLoadError(error instanceof Error ? error.message : "Could not load staff."); });
    return () => { active = false; };
  }, [salonId, accept]);
  async function retry() {
    setLoadError(""); setBusy(true);
    try { accept(await loadDirectSettings("staff-team", salonId)); }
    catch (error) { setLoadError(error instanceof Error ? error.message : "Could not load staff."); }
    finally { setBusy(false); }
  }
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function update(key: string, change: Partial<StaffDraft>) {
    setRows(previous => previous.map(row => row.key === key ? { ...row, ...change } : row));
  }
  function add() {
    setRows(previous => [...previous, { key: crypto.randomUUID(), name: "", position: "", connected: false, active: true, online: true }]);
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || busy) return;
    if (!data) { onError(t("Load staff before continuing.", "Tải danh sách nhân viên trước khi tiếp tục.")); return; }
    if (rows.some(row => !row.id && (!row.name.trim() || row.name.trim().length > 120))) {
      onError(t("Enter a name of 1–120 characters for each new staff member.", "Nhập tên từ 1–120 ký tự cho mỗi nhân viên mới.")); return;
    }
    if (!selected.length) {
      onError(t("Choose at least one active staff member to accept online appointments.", "Chọn ít nhất một nhân viên đang hoạt động để nhận lịch online.")); return;
    }
    lock.current = true;
    setBusy(true);
    let saved = false;
    try {
      for (const row of rows) {
        if (!row.id) {
          const result = await saveDirectStaff(salonId, {
            creation_request_id: row.key,
            display_name: row.name.trim(),
            is_active: true,
            online_booking_enabled: row.online,
            pos_enabled: false,
            salon_profile_content_posting_enabled: false,
          });
          if (!result.ok) throw new Error(result.error);
          // Keep successful creations if a later row fails; retry updates the same profile.
          update(row.key, { id: result.staffId, savedOnline: row.online });
        } else if (row.online !== row.savedOnline) {
          const result = await saveStaffHoursBooking({ salonId, staffId: row.id, enabled: row.online });
          if (!result.ok) throw new Error(result.error);
          update(row.key, { savedOnline: row.online });
        }
      }
      saved = true;
      await onSaved();
    } catch (error) {
      onError(saved
        ? t("Staff saved. Could not update setup progress; try continuing again.", "Đã lưu nhân viên. Chưa cập nhật được tiến độ; hãy thử tiếp tục lại.")
        : error instanceof Error ? error.message : t("Could not save staff. Your entries are still here.", "Chưa lưu được nhân viên. Nội dung bạn nhập vẫn được giữ lại."));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return <form id={formId} className="su-team" onSubmit={submit} data-settings-dirty={dirty} aria-busy={busy || !data}>
    {!data ? <div className="su-note" role={loadError ? "alert" : "status"}>
      <p>{loadError || t("Loading staff…", "Đang tải nhân viên…")}</p>
      {loadError && <button className="su-link" type="button" disabled={busy} onClick={() => void retry()}>{t("Try again", "Thử lại")}</button>}
    </div> : <>
      <div className="su-row su-between su-team-heading"><h2>{t("Your salon team", "Nhân viên của salon")}</h2>
        {data.canManage && <button type="button" className="su-link" disabled={busy || rows.length >= 100} onClick={add}>＋ {t("Add staff", "Thêm nhân viên")}</button>}
      </div>
      {!data.canManage && <p className="su-muted">{t("Your role can view staff. Access and invitations stay in Staff settings.", "Vai trò của bạn có thể xem nhân viên. Quyền và lời mời được quản lý trong cài đặt Staff.")}</p>}
      {!rows.length ? <div className="su-note"><p>{t("Add the person who will receive appointments. If you work alone, add your own display name.", "Thêm người sẽ nhận lịch hẹn. Nếu làm một mình, hãy thêm tên hiển thị của bạn.")}</p></div> : <div className="su-box su-team-list">
        <div className="su-team-table-head" aria-hidden="true"><span>{t("Name", "Họ tên")}</span><span>{t("Position", "Vị trí")}</span><span>{t("Online appointments", "Nhận lịch online")}</span></div>
        {rows.map((row, index) => <div className="su-team-person" key={row.key}>
          <div className="su-team-identity"><span className="su-team-avatar" aria-hidden="true">{row.name.trim().slice(0, 1).toUpperCase() || "+"}</span>
            {!row.id ? <label className="su-field"><span>{t("Staff display name", "Tên hiển thị nhân viên")} {index + 1}</span><input value={row.name} required maxLength={120} autoComplete="off" disabled={busy} onChange={event => update(row.key, { name: event.target.value })} /></label>
              : <div><strong>{row.name}</strong><small>{row.connected ? t("Connected account", "Đã kết nối tài khoản") : t("Staff profile", "Hồ sơ nhân viên")}</small></div>}
          </div>
          <span className="su-team-position">{row.active ? row.position || t("Staff", "Nhân viên") : t("Inactive", "Ngừng hoạt động")}</span>
          <div className="su-row su-team-controls"><label className="su-row"><input className="su-toggle" type="checkbox" role="switch" aria-label={`${t("Allow online booking for", "Cho phép nhận lịch online cho")} ${row.name || index + 1}`} checked={row.online} disabled={busy || !row.active || (Boolean(row.id) && !canToggle)} onChange={event => update(row.key, { online: event.target.checked })} /><span>{row.online ? t("On", "Đang bật") : t("Off", "Đang tắt")}</span></label>
            {!row.id && <button type="button" className="su-link" disabled={busy} onClick={() => setRows(previous => previous.filter(item => item.key !== row.key))} aria-label={`${t("Remove new staff", "Bỏ nhân viên mới")} ${row.name || index + 1}`}>{t("Remove", "Bỏ")}</button>}
          </div>
        </div>)}
      </div>}
      <div className="su-note su-team-summary" role="status"><strong>{selected.length ? t(`${selected.length} selected to receive appointments`, `Đã chọn ${selected.length} người nhận lịch`) : t("Choose who receives appointments", "Chọn người nhận lịch hẹn")}</strong><p>{t("Next, choose their services. Working hours and breaks are set in Hours & booking.", "Tiếp theo, chọn dịch vụ họ thực hiện. Bạn sẽ đặt ca làm và giờ nghỉ ở bước Giờ & Booking.")}</p></div>
      <p className="su-muted su-team-access-note">{t("New profiles start without POS or posting access. Manage staff details, account connections and permissions in", "Hồ sơ mới chưa có quyền POS hoặc đăng bài. Quản lý thông tin, kết nối tài khoản và quyền tại")} <a href={salonSetupHref(salonId, "staff-team")}>{t("Staff settings", "cài đặt Staff")}</a>.</p>
    </>}
  </form>;
}
