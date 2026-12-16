"use client";

import { Suspense, useEffect, useId, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Image from "next/image";
import { getAppLocalHost } from "@/lib/app-local-host";
import { setupPartIndex, setupParts, type SetupPart } from "@/lib/salon-setup-readiness";
import { loadSalonSetupStatus } from "./actions";
import { InfoStep } from "./info-step";
import { StaffStep } from "./staff-step";
import { ServicesStep } from "./services-step";
import { HoursStep } from "./hours-step";
import { ProfileStep } from "./profile-step";
import { nextInstruction, SetupLinks, setupUrl, statusUrl, stepNames, type SetupStatusData } from "./setup-status";
import { useSetupCopy } from "./copy";
import "./salon-setup.css";

type Props = { accountId?: string };
type Page = { id: string; part: SetupPart };
const firstParts: SetupPart[] = ["info", "staff", "services", "opening", "profile"];
const hourParts = ["opening", "shifts", "booking"] as const;

function allowedPage(status: SetupStatusData, requested: SetupPart) {
  return setupParts.indexOf(requested) <= setupParts.indexOf(status.next) ? requested : status.next;
}

export function SalonSetup(props: Props = {}) {
  return <Suspense><SetupRoute {...props} /></Suspense>;
}

function SetupRoute(props: Props) {
  const query = useSearchParams();
  // A retained /salons/new page can be opened for a different salon.
  // Never carry staff, drafts or publication consent across targets.
  return <SetupFlow key={query.get("salonId") || "create"} {...props} />;
}

function SetupFlow({ accountId }: Props) {
  const router = useRouter();
  const query = useSearchParams();
  const t = useSetupCopy();
  const formId = useId();
  const root = useRef<HTMLElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const alert = useRef<HTMLDivElement>(null);
  const requested = query.get("setupStep");
  const initialId = query.get("salonId") || "";
  const badAddress = !initialId && (query.has("salonId") || Boolean(requested && requested !== "info"));
  const [page, setPage] = useState<Page>(() => ({ id: initialId,
    part: setupParts.find(p => p === requested) || "info" }));
  const { id, part } = page;
  const [snapshot, setSnapshot] = useState<SetupStatusData | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [attempt, retry] = useState(0);
  const [claim, setClaim] = useState(false);
  const [label, setLabel] = useState("");
  const [publish, setPublish] = useState(false);
  const data = snapshot?.salonId === id ? snapshot : null;
  const loading = !!id && !data;
  const index = setupPartIndex(part);
  const position = setupParts.indexOf(part);
  const names = stepNames(t);
  const notes = [t("Contact and address", "Liên hệ và địa chỉ"), t("Who accepts bookings", "Người nhận lịch hẹn"),
    t("Duration and team", "Thời lượng và người làm"), t("Opening, shifts, appointments", "Giờ mở cửa, ca làm, đặt lịch"),
    t("Visible to customers", "Hiển thị với khách hàng")];
  const copy = {
    info: claim ? [t("Is this your salon?", "Đây có phải salon của bạn?"), t("Verify ownership using the salon’s saved phone number.", "Xác nhận quyền quản lý qua số điện thoại đã lưu của salon.")]
      : [names[0], t("Used for your profile and booking page.", "Dùng chung cho hồ sơ và đặt lịch.")],
    staff: [t("Who takes appointments?", "Ai nhận lịch?"), t("Working solo? Choose your own name.", "Nếu làm một mình, bạn chỉ cần chọn tên mình.")],
    services: [names[2], t("Start with one main service.", "Bắt đầu với một dịch vụ chính.")],
    opening: [t("Salon opening hours", "Giờ mở cửa của salon"), t("These hours are shown on your public profile.", "Khách sẽ thấy giờ này trên hồ sơ salon.")],
    shifts: [t("Staff booking hours", "Ca nhận hẹn của nhân viên"), t("Choose shifts and breaks for each person.", "Chọn ca làm và giờ nghỉ cho từng người.")],
    booking: [t("Online booking", "Đặt lịch online"), t("Choose how customers book and how appointments are confirmed.", "Chọn cách khách đặt lịch và cách xác nhận lịch hẹn.")],
    profile: [t("Public profile on Explore", "Hồ sơ công khai trên Explore"), t("Your saved details will appear on your salon page.", "Thông tin đã nhập sẽ hiển thị trên trang của salon.")],
    finish: [name, ""],
  }[part];
  const hint = [t("Edit these details later in ", "Sửa thông tin sau tại "), t("Add or edit staff later in ", "Thêm hoặc sửa nhân viên sau tại "),
    t("Add or edit services later in ", "Thêm hoặc chỉnh dịch vụ sau tại "), t("Edit hours and booking later in ", "Chỉnh giờ và lịch hẹn sau tại "),
    t("Add a logo and cover photo later in ", "Logo và ảnh bìa có thể thêm sau tại ")][index];
  const section = ["Salon information", "Staff", "Services & prices", "Hours & booking", "Go online"][index];

  function go(next: SetupPart, salonId = id) {
    setMessage(""); setPage({ id: salonId, part: next });
    if (salonId) {
      const href = setupUrl(salonId, next);
      if (getAppLocalHost().isNative) router.replace(href);
      else window.history.replaceState(null, "", href);
    }
  }
  function dirty() {
    return !!root.current?.querySelector('[data-setup-dirty="true"],[data-settings-dirty="true"]');
  }
  function leave(next?: SetupPart) {
    if (busy || (dirty() && !window.confirm(t("Leave this step without saving your changes?", "Rời bước này và bỏ các thay đổi chưa lưu?")))) return;
    if (next) go(next);
    else if (id) router.push(statusUrl(id));
    else if (window.history.length > 1) router.back();
    else router.replace("/settings");
  }
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirty()) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);
  useEffect(() => {
    if (!id || !loading) return;
    let active = true;
    void loadSalonSetupStatus(id).then(state => {
      if (!active || state.salonId !== id) return;
      setSnapshot(state); setName(state.name); setPublish(state.published);
      const target = allowedPage(state, part);
      if (target !== part) {
        setPage({ id, part: target });
        if (getAppLocalHost().isNative) router.replace(setupUrl(id, target));
        else window.history.replaceState(null, "", setupUrl(id, target));
        setMessage(nextInstruction(target, t));
      }
    }).catch(() => { if (active) setMessage(t("Could not load this salon. Check your connection and owner access.",
      "Chưa tải được salon. Kiểm tra kết nối và quyền chủ salon.")); });
    return () => { active = false; };
  }, [id, loading, attempt, part, router, t]);
  useEffect(() => {
    if (loading) return;
    title.current?.focus({ preventScroll: true });
    root.current?.scrollIntoView({ block: "start" });
  }, [part, loading, claim]);
  useEffect(() => {
    if (message) alert.current?.scrollIntoView({ block: "nearest" });
  }, [message]);

  async function saved(salonId = id) {
    if (!salonId) throw new Error(t("Salon could not be identified.", "Chưa xác định được salon."));
    if (part === "info" && id !== salonId) {
      // The ID is durable before the next read. Retrying a read never repeats creation or a claim.
      setSnapshot(null); go("staff", salonId); return;
    }
    if (part === "booking" || part === "info") {
      const state = await loadSalonSetupStatus(salonId);
      setSnapshot(state); setName(state.name); setPublish(state.published);
      const target = allowedPage(state, part === "booking" ? "profile" : "staff");
      go(target);
      if (target !== (part === "booking" ? "profile" : "staff")) setMessage(nextInstruction(target, t));
      return;
    }
    go(setupParts[position + 1]);
  }
  const common = { salonId: id, formId, busy, setBusy, onSaved: saved, onError: setMessage };
  const nextLabel = part === "info" && label ? label : part === "profile" ? t("Save & finish", "Lưu & hoàn tất") : t("Save & continue", "Lưu & tiếp tục");
  const finish = part === "finish" && data?.complete;
  return <main ref={root} className="su-wizard su-surface" data-step={part}>
    <header className="su-banner"><div><Image unoptimized src="/brand/reylumi-logo-horizontal.png" alt="ReyLUMI" width={130} height={36} />
      <b>{finish ? name : t("Create salon", "Tạo salon")}</b>
      {!finish && <button className="su-link" type="button" disabled={busy} onClick={() => leave()}>{id ? "Setup status" : t("Exit", "Thoát")}</button>}</div></header>
    {finish ? <SetupLinks data={data} /> : badAddress || loading || part === "finish" ? <div className="su-loading">
      <p role={badAddress || message ? "alert" : "status"}>{badAddress ? t("Open setup from your salon settings.", "Mở thiết lập từ cài đặt salon.") : message || t("Loading salon…", "Đang tải salon…")}</p>
      {message && <button className="su-link" type="button" onClick={() => { setMessage(""); retry(n => n + 1); }}>{t("Try again", "Thử lại")}</button>}
      <button className="su-link" type="button" onClick={() => router.push("/settings")}>Settings</button>
    </div> : <div className="su-layout">
      <aside className="su-rail">
        <b className="su-kicker">{t("Salon setup", "Thiết lập salon")}</b><h2>{name || t("New salon", "Salon mới")}</h2>
        <ol>{names.map((text, i) => <li key={i} data-done={i < index} aria-current={i === index ? "step" : undefined}>
          <button type="button" disabled={i >= index || busy} onClick={() => leave(firstParts[i])}>
            <span className="su-round">{i < index ? "✓" : i + 1}</span><span><b>{text}</b><small>{notes[i]}</small></span>
          </button></li>)}</ol>
        <div className="su-return"><b>{t("Resume setup", "Mở lại tiến độ")}</b>
          <small>Settings → {name || t("Salon name", "Tên salon")}<br />→ Setup status</small></div>
      </aside>
      <div className="su-panel">
        <div className="su-body">
          <div className="su-step-count"><b>ReyLUMI</b><span>{t("Step", "Bước")} {index + 1} / 5</span></div>
          <div className="su-progress"><span style={{width: (index + 1) * 20 + "%"}} /></div>
          <h1 tabIndex={-1} ref={title}>{copy[0]}</h1><p className="su-sub">{copy[1]}</p>
          {index === 3 && <div className="su-tabs">
            {hourParts.map((p, i) => <button type="button" key={p} aria-current={p === part ? "step" : undefined}
              disabled={busy || setupParts.indexOf(p) >= position} onClick={() => leave(p)}>
              <b>{"ABC"[i]}</b> {[t("Opening hours", "Giờ mở cửa"), t("Staff shifts", "Ca làm"), t("Booking", "Đặt lịch")][i]}</button>)}
          </div>}
          <div className="su-content" key={id + part}>
            {part === "info" ? <InfoStep {...common} accountId={accountId || query.get("accountId") || undefined} onName={setName} onClaimChange={setClaim} onActionLabel={setLabel} />
              : part === "staff" ? <StaffStep {...common} />
              : part === "services" ? <ServicesStep {...common} />
              : part === "profile" ? data && <ProfileStep {...common} data={data} publish={publish} onPublish={setPublish}
                onComplete={state => {
                  setSnapshot(state); setPublish(state.published); go(state.next);
                  if (!state.complete) setMessage(state.next === "profile" && state.published && !state.profileLive ?
                    t("Your settings are saved. Explore visibility isn’t confirmed yet. Retry or return to Setup status.",
                      "Đã lưu cài đặt. Chưa xác nhận được hồ sơ trên Explore. Bạn có thể thử lại hoặc quay về Setup status.") : nextInstruction(state.next, t));
                }} />
              : <HoursStep {...common} part={part} />}
          </div>
          {message && <div ref={alert} role="alert" className="su-error">{message}</div>}
          {(part === "profile" && (!publish || message) || part === "booking" && message) && <button type="button" className="su-link su-pause" disabled={busy} onClick={() => leave()}>{t("Finish later in Setup status", "Làm tiếp sau tại Setup status")}</button>}
          <div className="su-note su-hint"><span aria-hidden="true">ⓘ</span><span>{hint}<b>Settings → {section}{part === "opening" ? " → Opening hours" : part === "shifts" ? " → Working hours & time off" : part === "booking" ? " → Online booking" : ""}</b></span></div>
        </div>
        <footer className="su-actions">
          <button type="button" className="su-back" disabled={busy} onClick={() => leave(setupParts[position - 1])}><span>←　</span>{t("Back", "Quay lại")}</button>
          <button type="submit" className="su-primary" form={formId} disabled={busy}>{busy ? t("Saving…", "Đang lưu…") : nextLabel}<span>{part === "profile" ? "✓" : "→"}</span></button>
        </footer>
      </div>
    </div>}
  </main>;
}
