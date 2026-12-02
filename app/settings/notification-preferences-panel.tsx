"use client";
import { useEffect, useRef, useState } from "react";
import { WorkspaceText, useWorkspaceLocale } from "@/components/workspace-language";
import { getNativeNotificationStatus, requestNativeNotificationPermission } from "@/lib/native-notifications";
import {
  DEFAULT_NOTIFICATION_SETTINGS, NOTIFICATION_CATALOG, NOTIFICATION_GROUPS, effectiveNotificationPreference,
  type NotificationChannel, type NotificationDeliverySettings, type NotificationGroup, type NotificationTypePreference,
} from "@/lib/notification-catalog";
import styles from "./notification-preferences-panel.module.css";

type NativeStatus = Awaited<ReturnType<typeof getNativeNotificationStatus>>;
function shortTime(value: string) {
  const [hour, minute] = value.split(":").map(Number);
  return String(hour % 12 || 12) + (minute ? ":" + String(minute).padStart(2, "0") : "") + (hour >= 12 ? "pm" : "am");
}
export function NotificationPreferencesPanel() {
  const vi = useWorkspaceLocale() === "vi-VN";
  const text = (en: string, vn: string) => vi ? vn : en;
  const [group, setGroup] = useState<NotificationGroup>("booking");
  const [preferences, setPreferences] = useState<Record<string, boolean>>({});
  const [rows, setRows] = useState<NotificationTypePreference[]>([]);
  const [settings, setSettings] = useState<NotificationDeliverySettings>(DEFAULT_NOTIFICATION_SETTINGS);
  const [native, setNative] = useState<NativeStatus | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [editingTime, setEditingTime] = useState(false);
  const [timeDraft, setTimeDraft] = useState({ start: "22:00", end: "07:00" });
  const version = useRef(0);
  const saving = useRef(false);
  const requests = useRef(new Set<AbortController>());
  useEffect(() => {
    const generation = ++version.current;
    const controller = new AbortController();
    void fetch("/api/notifications/preferences", { cache: "no-store", signal: controller.signal }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      if (controller.signal.aborted || generation !== version.current) return;
      if (!data.hasSettings) {
        const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        const saved = await fetch("/api/notifications/preferences", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "settings", settings: { timeZone } }), signal: controller.signal });
        const result = await saved.json();
        if (!saved.ok) throw new Error(result.error);
        if (controller.signal.aborted || generation !== version.current) return;
        data.settings = result.settings;
      }
      setPreferences(data.preferences); setRows(data.typePreferences); setSettings(data.settings);
      setTimeDraft({ start: data.settings.quietStart, end: data.settings.quietEnd });
      setLoaded(true); setError("");
    }).catch(cause => { if (!controller.signal.aborted && generation === version.current) setError(cause.message); });
    void getNativeNotificationStatus().then(status => { if (generation === version.current) setNative(status); }).catch(() => {});
    const reset = () => {
      ++version.current; controller.abort(); requests.current.forEach(request => request.abort());
      saving.current = false; setBusy(false); setLoaded(false); setRows([]); setPreferences({}); setError(""); setRetry(value => value + 1);
    };
    window.addEventListener("reylumi:experience-reset", reset);
    const cleanup = () => {
      ++version.current; controller.abort(); requests.current.forEach(request => request.abort());
      window.removeEventListener("reylumi:experience-reset", reset);
    };
    return cleanup;
  }, [retry]);
  async function save(input: object, apply?: () => void) {
    if (!loaded || saving.current) return;
    saving.current = true; setBusy(true); setError("");
    const generation = version.current, controller = new AbortController();
    requests.current.add(controller);
    try {
      const response = await fetch("/api/notifications/preferences", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input), signal: controller.signal,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      if (controller.signal.aborted || generation !== version.current) return;
      if (data.settings) setSettings(data.settings);
      apply?.();
    } catch (cause) {
      if (!controller.signal.aborted && generation === version.current) setError(cause instanceof Error ? cause.message : "Could not save settings.");
    } finally {
      requests.current.delete(controller);
      if (generation === version.current) { saving.current = false; setBusy(false); }
    }
  }
  function setting(patch: Partial<NotificationDeliverySettings>) { void save({ kind: "settings", settings: patch }); }
  function toggle(type: string, channel: NotificationChannel) {
    const enabled = !effectiveNotificationPreference(type, channel, rows, preferences);
    void save({ kind: "type", type, channel, enabled }, () => setRows(old => [
      ...old.filter(row => !(row.notification_type === type && row.channel === channel && row.salon_id === null)),
      { notification_type: type, channel, enabled, salon_id: null },
    ]));
  }
  async function permit() {
    if (saving.current) return;
    saving.current = true;
    const generation = version.current;
    setBusy(true);
    try {
      const result = await requestNativeNotificationPermission();
      if (generation === version.current) setNative(result);
    } catch { if (generation === version.current) setError(text("Could not open notification permission.", "Không thể mở quyền thông báo.")); }
    finally { if (generation === version.current) { saving.current = false; setBusy(false); } }
  }
  const disabled = !loaded || busy;
  return <div className={styles.panel}>
    {error && <p className={styles.error} role="alert"><WorkspaceText text={error} />{" "}
      <button type="button" onClick={() => { setLoaded(false); setError(""); setRetry(value => value + 1); }}>{text("Retry", "Thử lại")}</button>
    </p>}
    {!loaded && !error && <p role="status"><WorkspaceText text="Loading preferences…" /></p>}
    <div className={styles.masters}>
      <label>{text("In the app", "Trong ứng dụng")}<input type="checkbox" disabled={disabled} checked={settings.inAppEnabled} onChange={() => setting({ inAppEnabled: !settings.inAppEnabled })} /></label>
      <label>{text("Push notifications", "Thông báo đẩy")}<input type="checkbox" disabled={disabled} checked={settings.deviceEnabled} onChange={() => setting({ deviceEnabled: !settings.deviceEnabled })} /></label>
      {native?.supported && native.authorization === "notDetermined" && <button type="button" disabled={disabled} onClick={() => void permit()}>{text("Allow", "Cho phép")}</button>}
      {native?.supported && native.authorization === "denied" && <span>{text("Blocked in device settings", "Đang tắt trong cài đặt thiết bị")}</span>}
    </div>
    <div className={styles.quiet}>
      <span>{text("Do not disturb", "Không làm phiền")} :</span>
      {editingTime ? <span className={styles.times}>
        <input type="time" aria-label={text("Quiet hours start", "Bắt đầu không làm phiền")} value={timeDraft.start} disabled={disabled} onChange={event => setTimeDraft(old => ({ ...old, start: event.target.value }))} />
        <span>–</span>
        <input type="time" aria-label={text("Quiet hours end", "Kết thúc không làm phiền")} value={timeDraft.end} disabled={disabled} onChange={event => setTimeDraft(old => ({ ...old, end: event.target.value }))} />
        <button type="button" disabled={disabled || !timeDraft.start || !timeDraft.end || timeDraft.start === timeDraft.end} onClick={() => void save({ kind: "settings", settings: { quietStart: timeDraft.start, quietEnd: timeDraft.end } }, () => setEditingTime(false))}>{text("Save", "Lưu")}</button>
      </span> : <button type="button" className={styles.timeButton} disabled={disabled} onClick={() => { setTimeDraft({ start: settings.quietStart, end: settings.quietEnd }); setEditingTime(true); }}>{shortTime(settings.quietStart)}–{shortTime(settings.quietEnd)}</button>}
      <input type="checkbox" aria-label={text("Do not disturb", "Không làm phiền")} checked={settings.quietEnabled} disabled={disabled} onChange={() => setting({ quietEnabled: !settings.quietEnabled })} />
    </div>
    <div className={styles.tabs} role="tablist" aria-label={text("Notification groups", "Nhóm thông báo")}>
      {NOTIFICATION_GROUPS.map(item => <button type="button" role="tab" id={"notification-tab-" + item.id} aria-controls={"notification-panel-" + item.id}
        aria-selected={group === item.id} key={item.id} onClick={() => setGroup(item.id)}
        onKeyDown={event => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
          event.preventDefault();
          const index = NOTIFICATION_GROUPS.findIndex(tab => tab.id === group);
          const next = event.key === "Home" ? 0 : event.key === "End" ? NOTIFICATION_GROUPS.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + NOTIFICATION_GROUPS.length) % NOTIFICATION_GROUPS.length;
          setGroup(NOTIFICATION_GROUPS[next].id);
          document.getElementById("notification-tab-" + NOTIFICATION_GROUPS[next].id)?.focus();
        }}>{vi ? item.vi : item.label}</button>)}
    </div>
    <section role="tabpanel" id={"notification-panel-" + group} aria-labelledby={"notification-tab-" + group}>
      <div className={styles.columns}><span /><span>{text("In the app", "Trong ứng dụng")}</span><span>{text("Push notifications", "Thông báo đẩy")}</span></div>
      {NOTIFICATION_CATALOG.filter(item => item.group === group).map(item => <div key={item.type} className={styles.row}>
        <span>{vi ? item.vi : item.label}</span>
        {(["in_app", "device"] as const).map(channel => <label key={channel} className={styles.check}>
          <input type="checkbox" aria-label={(vi ? item.vi : item.label) + " — " + (channel === "in_app" ? text("In the app", "Trong ứng dụng") : text("Push notifications", "Thông báo đẩy"))}
            checked={effectiveNotificationPreference(item.type, channel, rows, preferences)} disabled={disabled}
            onChange={() => toggle(item.type, channel)} />
        </label>)}
      </div>)}
      {group === "income" && <div className={styles.row}>
        <span>{text("Show amounts on lock screen", "Hiện số tiền trên màn hình khóa")}</span><span aria-hidden="true" />
        <label className={styles.check}><input type="checkbox" aria-label={text("Show amounts on lock screen", "Hiện số tiền trên màn hình khóa")}
          checked={settings.sensitivePreview} disabled={disabled} onChange={() => setting({ sensitivePreview: !settings.sensitivePreview })} /></label>
      </div>}
      {group === "security" && settings.quietEnabled && <div className={styles.row}>
        <span>{text("Morning summary", "Tóm tắt buổi sáng")}</span><span aria-hidden="true" />
        <label className={styles.check}><input type="checkbox" aria-label={text("Morning summary", "Tóm tắt buổi sáng")}
          checked={settings.morningSummary} disabled={disabled} onChange={() => setting({ morningSummary: !settings.morningSummary })} /></label>
      </div>}
    </section>
  </div>;
}
