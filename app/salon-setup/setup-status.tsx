"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { SettingsIcon } from "@/app/settings/settings-icon";
import { getPublicAppOrigin } from "@/lib/public-app-url";
import { salonSettingsEntry } from "@/lib/settings-entry";
import { setupPartIndex, type SetupPart } from "@/lib/salon-setup-readiness";
import { loadSalonSetupStatus } from "./actions";
import { useSetupCopy } from "./copy";
import "./salon-setup.css";

export type SetupStatusData = Awaited<ReturnType<typeof loadSalonSetupStatus>>;
type Copy = ReturnType<typeof useSetupCopy>;
export const setupUrl = (salonId: string, setupStep: SetupPart) =>
  "/salons/new?" + new URLSearchParams({ salonId, setupStep });
export const statusUrl = (id: string) => salonSettingsEntry(id, "setup-status");

export function stepNames(t: Copy) {
  return [t("Salon information", "Thông tin salon"), t("Staff", "Nhân viên"), t("Services & prices", "Dịch vụ và giá"),
    t("Hours & booking", "Giờ và Booking"), t("Profile & Explore", "Hồ sơ và Explore")];
}

export function nextInstruction(next: SetupPart, t: Copy) {
  return ({
    info: t("Enter the salon’s contact details and short description.", "Điền thông tin liên hệ và giới thiệu ngắn về salon."),
    staff: t("Choose who takes online appointments.", "Chọn người nhận lịch online."),
    services: t("Assign a bookable service to a staff member.", "Chọn dịch vụ cho đặt online và người thực hiện."),
    opening: t("Set the days and hours your salon opens.", "Chọn ngày và giờ mở cửa của salon."),
    shifts: t("Choose a shift long enough for a service during opening hours.", "Chọn ca trong giờ mở cửa, đủ thời gian làm dịch vụ và dọn dẹp."),
    booking: t("Review online booking access and the salon time zone.", "Kiểm tra chế độ nhận lịch online và múi giờ của salon."),
    profile: t("Review your profile and its visibility on Explore.", "Xem lại hồ sơ và chọn công khai trên Explore."),
    finish: t("Your profile is public on Explore. Online booking is open.", "Hồ sơ đã công khai trên Explore. Salon đang nhận lịch online."),
  })[next];
}

function Meter({ data }: { data: SetupStatusData }) {
  const t = useSetupCopy();
  return <span className="su-meter"><span aria-hidden="true">{data.checks.map((done, index) => <i key={index} data-done={done} />)}</span>
    {data.count}/5 {t("steps complete", "bước đã xong")}</span>;
}

export function SetupStatus({ salonId, open }: { salonId: string; open?: () => void }) {
  const t = useSetupCopy();
  const [snapshot, setSnapshot] = useState<SetupStatusData | null>(null);
  const [error, setError] = useState(false);
  const [attempt, retry] = useState(0);
  const data = snapshot?.salonId === salonId ? snapshot : null;
  useEffect(() => {
    let alive = true, loading = false;
    async function refresh() {
      if (loading || document.hidden) return;
      loading = true;
      try {
        const state = await loadSalonSetupStatus(salonId);
        if (alive) { setSnapshot(state); setError(false); }
      } catch {
        if (alive) { setError(true); setSnapshot(null); }
      } finally { loading = false; }
    }
    void refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => { alive = false; document.removeEventListener("visibilitychange", refresh); window.removeEventListener("focus", refresh); };
  }, [salonId, attempt]);
  const message = error ? t("Could not load setup. Try again.", "Chưa tải được tiến độ. Vui lòng thử lại.")
    : data ? nextInstruction(data.next, t) : t("Loading setup…", "Đang tải tiến độ…");
  if (open) return <div className="su-surface">
    <button className="su-status-row" type="button" onClick={open}>
      <span className="su-round">{data?.complete ? "✓" : <SettingsIcon name="calendar" />}</span>
      <span className="su-grow"><strong>Setup status</strong><small>{message}</small></span>
      {data && <Meter data={data} />}
      <span className="su-more">{t("View details", "Xem chi tiết")}　›</span>
    </button>
  </div>;
  if (!data) return <div className="su-surface"><p role={error ? "alert" : "status"}>{message}</p>
    {error && <button type="button" className="su-link" onClick={() => { setError(false); retry(n => n + 1); }}>{t("Try again", "Thử lại")}</button>}</div>;
  if (data.complete) return <SetupLinks data={data} inSettings />;
  const next = setupPartIndex(data.next);
  const parts: SetupPart[] = ["info", "staff", "services", "opening", "profile"];
  const details = [data.address, data.staffCount + " " + t("online staff", "người nhận lịch"),
    data.service ? data.service.name + (data.service.duration == null ? "" : " · " + data.service.duration + t(" min", " phút")) + " · $" + data.service.price : "",
    t("Opening hours, shifts & booking", "Giờ mở cửa, ca làm và đặt lịch"), t("Public profile on Explore", "Hồ sơ công khai trên Explore")];
  return <div className="su-surface su-status-page">
    <div className="su-between"><div><b className="su-kicker">Setup status</b><h2>{data.name}</h2></div><Meter data={data} /></div>
    <div className="su-status-row"><div className="su-grow"><strong>{t("Continue from step ", "Tiếp tục từ bước ")}{next + 1}</strong><small>{message}</small></div>
      <Link className="su-primary su-teal" href={setupUrl(salonId, data.next)}>{t("Continue setup", "Tiếp tục thiết lập")}　→</Link></div>
    {stepNames(t).map((name, i) => {
      const done = data.checks[i], current = next === i;
      const row = <><span className="su-round" data-done={done}>{done ? "✓" : i + 1}</span>
        <span className="su-grow"><b>{name}</b><small>{current ? message : done ? details[i] : nextInstruction(parts[i], t)}</small></span>
        <small>{done ? t("Saved", "Đã lưu") : current ? t("In progress", "Đang làm") : t("Pending", "Chưa xong")}</small></>;
      return i <= next ? <Link key={name} href={setupUrl(salonId, current ? data.next : parts[i])} className="su-line">{row} ›</Link>
        : <div className="su-line" key={name}>{row}</div>;
    })}
  </div>;
}

export function SetupLinks({ data, inSettings = false }: { data: SetupStatusData; inSettings?: boolean }) {
  const t = useSetupCopy();
  const [copied, setCopied] = useState<"idle" | "copied" | "manual">("idle");
  const { salonId: id } = data;
  const book = "/book/" + encodeURIComponent(id);
  const url = new URL(book, getPublicAppOrigin()).href;
  const settings = (kind: string, child?: string) => salonSettingsEntry(id, kind, child);
  const market = "?salon=" + encodeURIComponent(id);
  const manage = "/workspace/open?" + new URLSearchParams({ workspace_id: "manage:" + id, destination: "/salon-profile" });
  const item = (icon: string, label: string, description: string, href?: string, outside = false) => {
    const inner = <><SettingsIcon name={icon} /><span className="su-grow"><b>{label}</b><small>{description}</small></span>
      <span aria-hidden="true">{outside ? "↗" : href ? "›" : "⧉"}</span></>;
    if (!href) return <><button type="button" className="su-line" onClick={async () => {
      try { await navigator.clipboard.writeText(url); setCopied("copied"); } catch { setCopied("manual"); }
    }}>{inner}</button>
      <span role="status">{copied === "copied" && t("Booking link copied.", "Đã sao chép link đặt lịch.")}</span>
      {copied === "manual" && <label className="su-field">{t("Select and copy this link", "Chọn và sao chép đường dẫn này")}
        <input value={url} readOnly onFocus={e => e.target.select()} /></label>}</>;
    const style = "su-line" + (icon === "device" ? " su-priority" : "");
    return outside ? <a className={style} href={new URL(href, getPublicAppOrigin()).href} target="_blank" rel="noopener noreferrer">{inner}</a>
      : <Link className={style} href={href} prefetch={false}>{inner}</Link>;
  };
  return <div className="su-surface su-success">
    <div className="su-success-head">
      {data.coverUrl || data.logoUrl ? <Image unoptimized width={490} height={272} alt="" className="su-finish-photo" src={(data.coverUrl || data.logoUrl)!} /> : <span className="su-round">✓</span>}
      <div className="su-grow"><b className="su-kicker">{inSettings ? "Setup status" : t("Setup complete", "Hoàn tất thiết lập")}</b>
        <h2>{inSettings ? data.name : t("Your salon is ready for bookings", "Salon đã sẵn sàng nhận lịch")}</h2>
        <div className="su-confirm"><span>✓　{t("Public on Explore", "Hồ sơ công khai trên Explore")}</span><span>✓　{t("Online booking open", "Đang nhận lịch online")}</span></div>
      </div>
      {inSettings ? <Meter data={data} /> : <a className="su-primary su-teal" href={manage}>{t("Manage salon", "Vào quản lý salon")}　→</a>}
    </div>
    <div className="su-shortcuts">
      <section><h3>{t("Customer pages", "Trang dành cho khách")}</h3>
        {item("globe", t("View profile on Explore", "Xem hồ sơ trên Explore"), "Settings → Go online", "/explore/salons/" + id, true)}
        {item("calendar", t("View customer booking page", "Xem trang đặt lịch của khách"), "Bookings → Settings → Booking page", book, true)}
        {item("link", t("Copy booking link", "Sao chép link đặt lịch"), t("Add to your website or Google profile.", "Gắn vào nút Đặt lịch trên website hoặc hồ sơ Google."))}
      </section>
      <section><h3>{t("Manage salon", "Quản lý salon")}</h3>
        {item("team", t("Add or edit staff", "Thêm hoặc sửa nhân viên"), "Settings → Staff", settings("staff-team"))}
        {item("scissors", t("Add or edit services", "Thêm hoặc sửa dịch vụ"), "Settings → Services & prices", settings("services"))}
        {item("clock", t("Hours & appointments", "Giờ mở cửa và lịch hẹn"), "Settings → Hours & booking", settings("booking"))}
      </section>
      <section><h3>{t("Devices & payroll", "Thiết bị và bảng lương")}</h3>
        {item("device", t("Configure POS Portable", "Cấu hình POS Portable"), "Settings → POS & devices → Device pairs → Portable IDs", settings("pos-display", "device-pairs"))}
        {item("wallet", t("Set up payroll", "Thiết lập bảng lương"), "Settings → Payroll", settings("payroll"))}
      </section>
      <section><h3>{t("Optional plugins", "Tiện ích tùy chọn")}</h3>
        {item("wallet", t("Booking deposits", "Nhận tiền cọc khi đặt lịch"), "Market → Booking Deposit", "/market/booking-deposit" + market)}
        {item("bell", t("Appointment reminders", "Nhắn tin nhắc hẹn"), "Market → BookSMS", "/market" + market + "&q=BookSMS")}
        {item("grid", t("More plugins", "Xem thêm plugin"), "Market", "/market" + market)}
      </section>
    </div>
    {!inSettings && <Link className="su-note su-reopen" href={statusUrl(id)}>ⓘ　{t("Find these shortcuts in ", "Bạn có thể mở lại các lối tắt tại ")}<b>Settings → {data.name} → Setup status</b></Link>}
  </div>;
}
