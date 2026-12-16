"use client";

import { useCallback, useRef, useState, type FormEvent } from "react";
import Image from "next/image";
import { SalonMediaUploader } from "@/app/salon-profile/salon-profile-studio";
import { SettingsIcon } from "@/app/settings/settings-icon";
import { finishSalonSetup, loadSalonSetupStatus } from "./actions";
import { useSetupCopy } from "./copy";
import type { SetupStatusData } from "./setup-status";
import type { SetupStepProps } from "./types";

type Media = Parameters<typeof finishSalonSetup>[1]["media"];
export function ProfileStep({ data, formId, busy, setBusy, onComplete, onError, publish, onPublish }:
  Pick<SetupStepProps, "formId" | "busy" | "setBusy" | "onError"> & {
    data: SetupStatusData; onComplete: (status: SetupStatusData) => void; publish: boolean; onPublish: (next: boolean) => void;
  }) {
  const t = useSetupCopy();
  const lock = useRef(false);
  const [media, setMedia] = useState<Media>({});
  const [picker, setPicker] = useState<"logo" | "cover" | null>(null);
  const [cover, setCover] = useState<{ pending: boolean; url: string | null }>({ pending: false, url: null });
  const [logo, setLogo] = useState<{ pending: boolean; url: string | null }>({ pending: false, url: null });
  const changeCover = useCallback((pending: boolean, url: string | null) => setCover({ pending, url }), []);
  const changeLogo = useCallback((pending: boolean, url: string | null) => setLogo({ pending, url }), []);
  const uploading = cover.pending || logo.pending;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || lock.current) return;
    if (uploading) {
      onError(t("Finish uploading the selected photo or remove it to continue.", "Tải ảnh đã chọn lên hoặc bỏ ảnh đó để tiếp tục."));
      return;
    }
    if (!publish) {
      onError(t("Turn on Explore to publish and accept bookings. You can also leave and resume from Setup status.",
        "Bật Explore để công khai và nhận lịch. Bạn cũng có thể thoát và làm tiếp tại Setup status."));
      return;
    }
    lock.current = true;
    setBusy(true);
    try {
      const result = await finishSalonSetup(data.salonId, { publish, originalPublished: data.published, media });
      onComplete(result);
    } catch {
      // A lost final response may follow a successful publish. Recover by reading
      // the authenticated target, never by replaying writes or guessing success.
      const saved = await loadSalonSetupStatus(data.salonId).catch(() => null);
      if (saved?.salonId === data.salonId && saved.complete &&
        (!media.cover || saved.coverPath === media.cover.path) && (!media.logo || saved.logoPath === media.logo.path)) {
        onComplete(saved);
        return;
      }
      onError(t("Could not confirm publication. Open Setup status to check what was saved before you retry.",
        "Chưa xác nhận được kết quả công khai. Mở Setup status để xem phần đã lưu trước khi thử lại."));
    } finally { setBusy(false); lock.current = false; }
  }
  const days = t("Sun,Mon,Tue,Wed,Thu,Fri,Sat", "CN,Thứ 2,Thứ 3,Thứ 4,Thứ 5,Thứ 6,Thứ 7").split(",");
  const week: Array<{ start: number; end: number; hours: string }> = [];
  for (let day = 1; day <= 7; day++) {
    const hours = data.weeklyHours.filter(row => row.dayOfWeek === day % 7)
      .sort((a,b) => a.opensAtLocal.localeCompare(b.opensAtLocal))
      .map(row => row.opensAtLocal.slice(0, 5) + " – " + row.closesAtLocal.slice(0, 5)).join(", ");
    if (!hours) continue;
    const last = week.at(-1);
    if (last && last.hours === hours && last.end + 1 === day) last.end = day;
    else week.push({ start: day, end: day, hours });
  }
  const sample = data.service;
  const details = <>
    <p><SettingsIcon name="pin" />{data.address}</p>
    <p><SettingsIcon name="phone" />{data.phone}</p>
  </>;
  return <form id={formId} onSubmit={submit} className="su-profile su-columns"
    data-setup-dirty={!!(media.cover || media.logo || uploading || publish !== data.published)}>
    <div>
      <h3>{t("Public details", "Thông tin hiển thị")}</h3>
      <p><SettingsIcon name="store" />{data.name}</p>{details}
      <hr /><b>{t("About", "Giới thiệu")}</b><p>{data.description}</p>
      <div className="su-row">
        {(["cover", "logo"] as const).map(kind => <button key={kind} type="button" className="su-link" disabled={busy || uploading}
          aria-expanded={picker === kind} onClick={() => setPicker(picker === kind ? null : kind)}>
          {kind === "cover" ? t("Cover photo", "Ảnh bìa") : t("Salon logo", "Logo salon")}{media[kind] ? " ✓" : ""}</button>)}
      </div>
      {(["cover", "logo"] as const).map(kind => (picker === kind || media[kind]) &&
        <div key={kind} hidden={picker !== kind}>
          <SalonMediaUploader expectedSalonId={data.salonId} intent="identity" kind={kind} disabled={busy}
            currentPath={null} currentUrl={null} onDraftStateChange={kind === "cover" ? changeCover : changeLogo}
            label={kind === "cover" ? t("Cover photo", "Ảnh bìa") : "Logo"}
            onUploaded={path => {
              onError("");
              setMedia(old => ({ ...old, [kind]: path ? { path, previous: kind === "cover" ? data.coverPath : data.logoPath } : undefined }));
            }} />
        </div>)}
      <hr />
      <label className="su-between"><span><b>{t("Publish on Explore", "Công khai trên Explore")}</b>
        <small>{data.published ? t("Manage visibility in Settings → Go online.", "Quản lý hiển thị tại Settings → Go online.")
          : t("Customers can find your salon and book online.", "Khách có thể tìm thấy salon và mở trang đặt lịch.")}</small></span>
        <input className="su-toggle" type="checkbox" role="switch" checked={publish} disabled={busy || data.published} onChange={event => { onPublish(event.target.checked); onError(""); }} /></label>
    </div>
    <div>
      <b className="su-kicker">{t("Customer preview", "Góc nhìn của khách")}</b>
      <div className="su-preview">
        {cover.url ? <span className="su-cover su-local-image" style={{ backgroundImage: "url(" + cover.url + ")" }} />
          : data.coverUrl && <Image unoptimized src={data.coverUrl} width={850} height={288} alt="" className="su-cover" />}
        <div><div className="su-row">{logo.url ? <span className="su-logo su-local-image" style={{ backgroundImage: "url(" + logo.url + ")" }} />
          : data.logoUrl && <Image unoptimized src={data.logoUrl} width={46} height={46} alt="" className="su-logo" />}<h2>{data.name}</h2></div>{details}
          {week.map(({ start, end, hours }) => <p key={start}><SettingsIcon name="clock" />
            {days[start % 7]}{start !== end ? " – " + days[end % 7] : ""} · {hours}</p>)}
          {sample && <><hr /><div className="su-between"><span><b>{sample.name}</b>{sample.duration != null && <small>{sample.duration} {t("min", "phút")}</small>}</span><strong>${sample.price}</strong></div></>}
        </div>
      </div>
    </div>
  </form>;
}
