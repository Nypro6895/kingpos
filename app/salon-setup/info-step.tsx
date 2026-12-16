"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Image from "next/image";
import { SettingsIcon } from "@/app/settings/settings-icon";
import { useExperienceScope } from "@/components/experience-scope";
import { AddressAutocomplete } from "@/components/address-autocomplete";
import { loadDirectSettings, saveDirectSalonProfile } from "@/app/settings/direct-settings-actions";
import { createSettingsSalon, loadSettingsSalonList } from "@/app/settings/salon-list-actions";
import { beginBusinessClaimAction, confirmBusinessClaimAction, loadSalonSetupClaim, requestBusinessClaimSupportAction } from "@/app/claim/actions";
import { findBusinessClaimMatches } from "@/lib/business-claim-client";
import { appLocalRequestId } from "@/lib/app-local-host";
import type { BusinessClaimMatch } from "@/lib/business-claims";
import type { SalonSetting } from "@/types/salon-setting";
import { useSetupCopy } from "./copy";
import type { InfoStepProps } from "./types";
import { clearSalonInfoDrafts, EMPTY_SALON_INFO, parseSalonInfoDraft, previousSalonInfoDrafts, SALON_INFO_DRAFT_PREFIX, salonInfoForm, type SalonInfoDraft, type SalonInfoValues } from "./info-draft";
import "./info-step.css";

// Reset subscriptions live for the loaded module, including after leaving setup.
// Unmounting a step must not leave its account's draft exposed after sign-out.
if (typeof window !== "undefined") for (const event of ["reylumi:experience-reset", "reylumi:app-local-reset", "reylumi:offline-clear"]) {
  window.addEventListener(event, value => {
    const reason = (value as CustomEvent<{ reason?: string }>).detail?.reason;
    if (reason === "workspace" || reason === "context") return;
    try { clearSalonInfoDrafts(sessionStorage); } catch { /* Storage may be disabled. */ }
  });
}

type Accounts = Awaited<ReturnType<typeof loadSettingsSalonList>>;
type Claim = Awaited<ReturnType<typeof loadSalonSetupClaim>>;
type Loaded = { accountId: string; accounts: Accounts["accounts"]; canCreate: boolean; canManage: boolean; setting?: SalonSetting; viewerId: string | null; scope: string | null };

function valuesForSetting(setting?: SalonSetting): SalonInfoValues {
  return setting ? { name: setting.business_name, phone: setting.phone ?? "", address_line1: setting.address_line1 ?? "",
    address_line2: setting.address_line2 ?? "", city: setting.city ?? "", state: setting.state ?? "", postal_code: setting.postal_code ?? "",
    business_description: setting.business_description ?? "", owner_is_staff: false } : { ...EMPTY_SALON_INFO };
}

export function InfoStep(props: InfoStepProps) {
  const copy = useSetupCopy();
  const experience = useExperienceScope();
  const viewerId = experience?.context.viewerId ?? null, scope = experience?.context.scope ?? null;
  const [selectedAccount, setSelectedAccount] = useState(props.accountId);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const callbacks = useRef(props);
  useEffect(() => { callbacks.current = props; });
  useEffect(() => {
    let active = true;
    callbacks.current.setBusy(true);
    void (async () => {
      await Promise.resolve();
      if (!active) return null;
      setLoaded(null); setLoadError("");
      if (props.salonId) {
        const result = await loadDirectSettings("salon-profile", props.salonId);
        if (result.kind !== "salon-profile") throw new Error("Salon information is unavailable.");
        return { accountId: "", accounts: [], canCreate: false, canManage: result.canManage, setting: result.setting, viewerId, scope } satisfies Loaded;
      }
      let result = await loadSettingsSalonList(selectedAccount);
      // An unspecified starting workspace can be a manager workspace. Select an
      // actual owned active account; an explicitly selected account stays pinned.
      if (!selectedAccount && !result.canCreate) {
        const owned = result.accounts.find(account => account.canCreate);
        if (owned) result = await loadSettingsSalonList(owned.id);
      }
      return { accountId: result.accountId, accounts: result.accounts, canCreate: result.canCreate, canManage: result.canCreate, viewerId: result.viewerId ?? viewerId, scope } satisfies Loaded;
    })().then(result => {
      if (!active || !result) return;
      if (!props.salonId) {
        // Keep the starting account in the URL before a claim changes cookies.
        // Only the account ID is included; draft contact information stays local.
        const url = new URL(window.location.href); url.searchParams.set("accountId", result.accountId);
        window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
      }
      setLoaded(result);
    }).catch(error => {
      if (active) { setLoadError(error instanceof Error ? error.message : copy("Salon information could not load. Try again.", "Không tải được thông tin salon. Hãy thử lại.")); callbacks.current.onActionLabel?.(copy("Try again", "Thử lại")); }
    }).finally(() => { if (active) callbacks.current.setBusy(false); });
    return () => { active = false; };
  }, [props.salonId, selectedAccount, attempt, copy, viewerId, scope]);

  if (!loaded) return <form id={props.formId} onSubmit={event => { event.preventDefault(); if (loadError) setAttempt(value => value + 1); }} className="su-info-loading" role={loadError ? "alert" : "status"}>
    <p>{loadError || copy("Loading salon information…", "Đang tải thông tin salon…")}</p>
    {loadError ? <button type="button" className="su-link" onClick={() => setAttempt(value => value + 1)}>{copy("Try again", "Thử lại")}</button> : null}
  </form>;
  return <InfoEditor key={`${loaded.viewerId}:${props.salonId || "new"}:${loaded.accountId}`} {...props} loaded={loaded} onAccount={accountId => {
    setSelectedAccount(accountId);
    const url = new URL(window.location.href); url.searchParams.set("accountId", accountId);
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }} />;
}

function InfoEditor({ loaded, onAccount, ...props }: InfoStepProps & { loaded: Loaded; onAccount: (id: string) => void }) {
  const copy = useSetupCopy();
  const draftKey = loaded.viewerId ? `${SALON_INFO_DRAFT_PREFIX}${loaded.viewerId}:${props.salonId ? `salon:${props.salonId}` : `account:${loaded.accountId}`}` : "";
  const [initial] = useState(() => {
    try { return draftKey ? parseSalonInfoDraft(sessionStorage.getItem(draftKey), loaded.accountId, loaded.scope) : null; } catch { return null; }
  });
  const [values, setValues] = useState<SalonInfoValues>(initial?.values ?? valuesForSetting(loaded.setting));
  const [createdSalonId, setCreatedSalonId] = useState(initial?.createdSalonId ?? "");
  const [legacyKey, setLegacyKey] = useState(initial?.legacyKey ?? "");
  const [previousDrafts] = useState(() => { try { return loaded.viewerId && !props.salonId && !initial ? previousSalonInfoDrafts(sessionStorage, loaded.scope) : []; } catch { return []; } });
  const [uncertain, setUncertain] = useState(initial?.uncertain ?? false);
  const [claimId, setClaimId] = useState(initial?.claimSalonId ?? "");
  const [matches, setMatches] = useState<BusinessClaimMatch[]>([]);
  const [different, setDifferent] = useState(false);
  const [lookup, setLookup] = useState<"idle" | "checking" | "clear" | "error">("idle");
  const [lookupAttempt, setLookupAttempt] = useState(0);
  const [error, setError] = useState("");
  const [missingField, setMissingField] = useState<string | null>(null);
  const infoForm = useRef<HTMLFormElement>(null);
  const requestKey = useRef(initial?.requestKey ?? appLocalRequestId());
  const lock = useRef(false);
  const mounted = useRef(true);
  const callbacks = useRef(props);
  useEffect(() => { callbacks.current = props; });
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    const control = missingField ? infoForm.current?.elements.namedItem(missingField) : null;
    if (!(control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement)) return;
    const description = control.getAttribute("aria-describedby");
    control.setAttribute("aria-invalid", "true");
    control.setAttribute("aria-describedby", `${props.formId}-info-error`);
    return () => {
      control.removeAttribute("aria-invalid");
      if (description) control.setAttribute("aria-describedby", description); else control.removeAttribute("aria-describedby");
    };
  }, [missingField, props.formId]);

  function persist(overrides: Partial<SalonInfoDraft> = {}) {
    const draft: SalonInfoDraft = { version: 1, accountId: loaded.accountId, requestKey: requestKey.current, values,
      ...(createdSalonId ? { createdSalonId } : {}), ...(uncertain ? { uncertain: true } : {}), ...(claimId ? { claimSalonId: claimId } : {}), ...(legacyKey ? { legacyKey } : {}), ...overrides };
    try { if (draftKey) sessionStorage.setItem(draftKey, JSON.stringify(draft)); } catch { /* Retain the in-memory key when browser storage is unavailable. */ }
  }
  useEffect(() => {
    persist();
    callbacks.current.onName(values.name);
  // The draft is scoped to this component's pinned account/salon.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values, createdSalonId, uncertain, claimId, legacyKey]);
  useEffect(() => {
    callbacks.current.onClaimChange?.(Boolean(claimId));
    return () => { callbacks.current.onClaimChange?.(false); };
  }, [claimId]);
  useEffect(() => {
    if (claimId) return;
    callbacks.current.onActionLabel?.(copy("Save & continue", "Lưu & tiếp tục"));
  }, [claimId, copy]);

  const matchKey = JSON.stringify([values.name, values.phone, values.address_line1, values.address_line2, values.city, values.state]);
  useEffect(() => {
    if (props.salonId || createdSalonId || claimId || uncertain) return;
    const hasSearch = values.phone.replace(/\D/g, "").length >= 10 || values.address_line1.trim().length >= 5 && Boolean(values.city.trim() || values.state.trim())
      || values.name.trim().length >= 3 && Boolean(values.city.trim());
    let active = true;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setMatches([]); setDifferent(false);
      if (!hasSearch) { setLookup("idle"); return; }
      setLookup("checking");
      const deadline = setTimeout(() => controller.abort(), 12000);
      try {
        const result = await findBusinessClaimMatches({ name: values.name, phone: values.phone, address: values.address_line1,
          unit: values.address_line2, city: values.city, state: values.state }, controller.signal);
        if (!active) return;
        if (controller.signal.aborted) { setLookup("error"); return; }
        setMatches(result.matches); setLookup(result.error ? "error" : "clear");
      } finally { clearTimeout(deadline); }
    }, 450);
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  // Only fields that the existing matcher accepts participate in duplicate reads.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchKey, props.salonId, createdSalonId, claimId, uncertain, lookupAttempt]);

  function validateInfo() {
    const required = [
      ["name", copy("Enter the salon name.", "Nhập tên salon.")],
      ["phone", copy("Enter the salon phone number.", "Nhập số điện thoại tiệm.")],
      ["address_line1", copy("Enter the street address.", "Nhập địa chỉ salon.")],
      ["city", copy("Enter the city.", "Nhập thành phố.")],
      ["state", copy("Enter the state.", "Nhập bang.")],
      ["postal_code", copy("Enter the ZIP code.", "Nhập mã ZIP.")],
      ["business_description", copy("Add a short salon introduction.", "Thêm phần giới thiệu ngắn về salon.")],
    ] as const;
    const missing = required.find(([field]) => !values[field].trim());
    if (!missing) { setMissingField(null); return true; }
    const [field, message] = missing;
    setMissingField(field); setError(message);
    // A recovered uncertain request may just have unlocked its inputs. Focus
    // after React has applied the disabled/busy state to the current form.
    requestAnimationFrame(() => {
      const control = infoForm.current?.elements.namedItem(field);
      if (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement) {
        control.focus(); control.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
    });
    return false;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || props.busy) return;
    if (!loaded.canManage) { setError(copy("You do not have permission to save this salon. Choose an active account you own.", "Bạn không có quyền lưu salon này. Hãy chọn nhóm quyền đang hoạt động mà bạn sở hữu.")); return; }
    if (!uncertain && !validateInfo()) return;
    lock.current = true; props.setBusy(true); setError(""); props.onError("");
    let targetSalonId = props.salonId || createdSalonId;
    persist();
    try {
      if (!targetSalonId) {
        // Mark the outcome uncertain before transport. Reload/retry reuses the
        // exact request key and values, never an accidental second creation.
        setUncertain(true); persist({ uncertain: true });
        const form = salonInfoForm(values);
        if (different) form.set("duplicate_acknowledged", "yes");
        const result = await createSettingsSalon(loaded.accountId, requestKey.current, form);
        if (!result.ok) {
          setUncertain(false); persist({ uncertain: false });
          if ("matches" in result && result.matches) setMatches(result.matches);
          throw new Error(result.error);
        }
        targetSalonId = result.salonId;
        setCreatedSalonId(targetSalonId); setUncertain(false);
        persist({ createdSalonId: targetSalonId, uncertain: false });
      }
      // Reconcile the exact outstanding UUID before editing an older uncertain
      // draft. The known salon ID is retained even if required details are missing.
      if (uncertain) { setUncertain(false); persist({ createdSalonId: targetSalonId, uncertain: false }); }
      if (!validateInfo()) return;
      const saved = await saveDirectSalonProfile(targetSalonId, {
        business_name: values.name.trim(), phone: values.phone.trim() || null,
        address_line1: values.address_line1.trim() || null, address_line2: values.address_line2.trim() || null,
        city: values.city.trim() || null, state: values.state.trim() || null, postal_code: values.postal_code.trim() || null,
        business_description: values.business_description.trim() || null,
      });
      if (!saved.ok) throw new Error(saved.error);
      // Clear only after the canonical record is known and the whole step saved.
      try { sessionStorage.removeItem(draftKey); if (legacyKey) sessionStorage.removeItem(legacyKey); } catch { /* Storage is optional. */ }
      await props.onSaved(targetSalonId);
    } catch (failure) {
      if (mounted.current) setError(failure instanceof Error ? failure.message : copy("The save result could not be confirmed. Retry this step.", "Chưa xác nhận được kết quả lưu. Hãy thử lại bước này."));
    } finally { lock.current = false; props.setBusy(false); }
  }

  if (claimId) return <InlineClaim {...props} salonId={claimId} onBack={() => { setClaimId(""); setError(""); setMissingField(null); }} onApproved={async salonId => {
    try { sessionStorage.removeItem(draftKey); if (legacyKey) sessionStorage.removeItem(legacyKey); } catch { /* Storage is optional. */ }
    await props.onSaved(salonId);
  }} />;

  const blocked = props.busy || !loaded.canManage || uncertain;
  const update = (field: keyof SalonInfoValues, value: string | boolean) => {
    setValues(previous => ({ ...previous, [field]: value })); setError(""); setMissingField(null);
    if (!["postal_code", "business_description", "owner_is_staff"].includes(field)) { setMatches([]); setDifferent(false); }
  };
  return <>
    {error ? <p id={`${props.formId}-info-error`} role="alert" className="su-info-error">{error}</p> : null}
    {!loaded.canManage ? <p role="alert" className="su-note">{copy("Choose an active business account you own to create a salon. Your access to this salon may have changed.", "Chọn nhóm quyền đang hoạt động mà bạn sở hữu để tạo salon. Quyền truy cập salon này có thể đã thay đổi.")}</p> : null}
    {uncertain ? <p role="status" className="su-note">{copy("The previous creation result is unconfirmed. Retry Save & continue with these same details to recover it safely.", "Chưa xác nhận được kết quả tạo trước đó. Nhấn Lưu & tiếp tục với thông tin này để kiểm tra lại an toàn.")}</p> : null}
    {createdSalonId ? <p role="status" className="su-note">{copy("Your salon has been created. Save this step to finish its contact details.", "Salon đã được tạo. Lưu bước này để hoàn tất thông tin liên hệ.")}</p> : null}
    {previousDrafts.length > 0 && !legacyKey && !createdSalonId && !uncertain ? <details className="su-note su-info-recovery"><summary>{copy("Previous unsaved salon details", "Thông tin salon chưa lưu trước đây")}</summary>
      <p>{copy("Choose a previous draft to use with this shared access group:", "Chọn bản nháp để dùng với nhóm quyền đang chọn:")} <strong>{loaded.accounts.find(account => account.id === loaded.accountId)?.name}</strong></p>
      {previousDrafts.map(draft => <button type="button" className="su-link" key={draft.key} disabled={props.busy || !loaded.canManage} onClick={() => { setValues(draft.values); setLegacyKey(draft.key); persist({ values: draft.values, legacyKey: draft.key }); }}>{copy("Use saved draft", "Dùng bản nháp")}: {draft.values.name || draft.values.phone || draft.values.address_line1}</button>)}
    </details> : null}
    <form ref={infoForm} id={props.formId} noValidate onSubmit={submit} className="su-info-form" data-setup-dirty={JSON.stringify(values) !== JSON.stringify(valuesForSetting(loaded.setting)) ? "true" : undefined}>
      <div className="su-columns">
        <fieldset className="su-info-fields" disabled={blocked}>
          {!props.salonId && loaded.accounts.length > 1 ? <label className="su-field">{copy("Shared access group", "Nhóm quyền dùng chung")}<select value={loaded.accountId} onChange={event => onAccount(event.target.value)} disabled={Boolean(createdSalonId) || uncertain}>
            {loaded.accounts.filter(account => account.canCreate).map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
          </select><small className="su-muted">{copy("Existing account permissions apply to this salon.", "Salon dùng quyền truy cập của nhóm đã chọn.")}</small></label> : null}
          <label className="su-field">{copy("Salon name", "Tên salon")}<input name="name" autoComplete="organization" value={values.name} maxLength={160} required onChange={event => update("name", event.target.value)} /></label>
          <div className="su-grid su-info-contact">
            <label className="su-field">{copy("Salon phone", "Điện thoại tiệm")}<input name="phone" type="tel" autoComplete="tel" maxLength={40} value={values.phone} required onChange={event => update("phone", event.target.value)} /></label>
            <AddressAutocomplete key={`address:${draftKey}:${legacyKey}`} label={copy("Street address", "Địa chỉ")} required defaultValue={values.address_line1} onValueChange={value => update("address_line1", value)} className="su-info-address" />
          </div>
          <label className="su-field">{copy("Suite / unit (optional)", "Phòng / unit (không bắt buộc)")}<input name="address_line2" autoComplete="address-line2" maxLength={100} value={values.address_line2} onChange={event => update("address_line2", event.target.value)} /></label>
          <div className="su-info-location-grid">
            <label className="su-field">{copy("City", "Thành phố")}<input name="city" autoComplete="address-level2" maxLength={100} value={values.city} required onChange={event => update("city", event.target.value)} onInput={event => update("city", event.currentTarget.value)} /></label>
            <label className="su-field">{copy("State", "Bang")}<input name="state" autoComplete="address-level1" maxLength={100} value={values.state} required onChange={event => update("state", event.target.value)} onInput={event => update("state", event.currentTarget.value)} /></label>
            <label className="su-field">{copy("ZIP code", "ZIP")}<input name="postal_code" autoComplete="postal-code" maxLength={20} value={values.postal_code} required onChange={event => update("postal_code", event.target.value)} onInput={event => update("postal_code", event.currentTarget.value)} /></label>
          </div>
          <input type="hidden" name="country" value="US" />
          <label className="su-field">{copy("Short introduction", "Giới thiệu ngắn")}<textarea name="business_description" rows={3} maxLength={2000} value={values.business_description} required onChange={event => update("business_description", event.target.value)} /></label>
          {!props.salonId && !createdSalonId ? <label className="su-row su-info-owner"><input className="su-check" name="owner_is_staff" type="checkbox" checked={values.owner_is_staff} onChange={event => update("owner_is_staff", event.target.checked)} /><span>{copy("I also perform services at this salon", "Tôi cũng làm dịch vụ tại salon")}<small className="su-muted">{copy("Add my personal profile to the team. Choose my booking access in the next step; I keep my Owner access.", "Thêm hồ sơ cá nhân của tôi vào đội ngũ. Chọn quyền nhận lịch ở bước tiếp theo; tôi vẫn giữ quyền Chủ salon.")}</small></span></label> : null}
        </fieldset>
        <aside className="su-info-aside">
          {!props.salonId && !createdSalonId ? <section className="su-note" aria-live="polite">
            <strong>{lookup === "checking" ? copy("Checking existing profiles…", "Đang kiểm tra hồ sơ đã có…") : lookup === "error" ? copy("Existing profiles could not be checked", "Chưa kiểm tra được hồ sơ đã có") : matches.length ? copy("Your salon may already be on Reylumi", "Salon của bạn có thể đã có trên Reylumi") : lookup === "clear" ? copy("No matching public profile found", "Không thấy hồ sơ công khai trùng") : copy("Check for an existing salon", "Kiểm tra salon đã có")}</strong>
            <p>{lookup === "error" ? copy("Your details are retained. Retry the lookup before creating a salon.", "Thông tin đã được giữ lại. Hãy thử kiểm tra lại trước khi tạo salon.") : lookup === "clear" && !matches.length ? copy("You can continue creating a salon with these details.", "Bạn có thể tiếp tục tạo salon với thông tin này.") : copy("Use your salon phone and address to find an existing profile and keep its posts and followers.", "Dùng số điện thoại và địa chỉ để tìm hồ sơ cũ, giữ lại bài đăng và người theo dõi.")}</p>
            {lookup === "error" ? <button type="button" className="su-link" disabled={props.busy} onClick={() => setLookupAttempt(value => value + 1)}>{copy("Check again", "Kiểm tra lại")}</button> : null}
            {matches.map(match => <div className="su-info-match" key={match.salon_id}>
              <strong>{match.name}</strong><p>{match.address}</p>{match.phone ? <p>{match.phone}</p> : null}
              <small>{match.phone_match && match.address_match ? copy("Same phone and address", "Trùng số điện thoại và địa chỉ") : match.phone_match ? copy("Same phone", "Trùng số điện thoại") : match.address_match ? copy("Similar address", "Địa chỉ tương tự") : copy("Similar name", "Tên tương tự")}</small>
              <button type="button" className="su-secondary" disabled={props.busy || uncertain} onClick={() => { persist({ claimSalonId: match.salon_id }); setClaimId(match.salon_id); }}>{copy("This is my salon", "Đây là salon của tôi")}</button>
            </div>)}
            {matches.length ? <label className="su-row su-info-different"><input className="su-check" type="checkbox" checked={different} onChange={event => setDifferent(event.target.checked)} disabled={props.busy} /><span>{copy("My salon is different — continue creating", "Salon của tôi khác, tiếp tục tạo mới")}</span></label> : null}
          </section> : null}
          <section className="su-box su-info-preview" aria-label={copy("Customer information preview", "Xem trước thông tin với khách")}>
            <p className="su-muted su-info-eyebrow">{copy("Information shown to customers", "Thông tin hiển thị với khách")}</p>
            <h3>{values.name || copy("Your salon name", "Tên salon của bạn")}</h3>
            {values.phone ? <p><SettingsIcon name="phone" /><span>{values.phone}</span></p> : null}
            {[values.address_line1, values.address_line2, values.city, values.state, values.postal_code].some(Boolean) ? <p><SettingsIcon name="pin" /><span>{[values.address_line1, values.address_line2, values.city, values.state, values.postal_code].filter(Boolean).join(", ")}</span></p> : null}
            {values.business_description ? <p className="su-info-preview-description">{values.business_description}</p> : null}
          </section>
        </aside>
      </div>
    </form>
  </>;
}

function InlineClaim({ salonId, onBack, onApproved, ...props }: InfoStepProps & { salonId: string; onBack: () => void; onApproved: (id: string) => Promise<void> }) {
  const copy = useSetupCopy();
  const [claim, setClaim] = useState<Claim | null>(null);
  const [error, setError] = useState("");
  const [code, setCode] = useState("");
  const [requestId, setRequestId] = useState("");
  const [support, setSupport] = useState(false);
  const [retryPhone, setRetryPhone] = useState(false);
  const [notice, setNotice] = useState("");
  const [attempt, setAttempt] = useState(0);
  const lock = useRef(false);
  const mounted = useRef(true);
  const callbacks = useRef(props);
  useEffect(() => { callbacks.current = props; });
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    let active = true;
    callbacks.current.setBusy(true);
    void Promise.resolve().then(() => { if (active) setError(""); return loadSalonSetupClaim(salonId); }).then(result => {
      if (!active) return;
      setClaim(result); callbacks.current.onName(result.salon.name);
      setRequestId(result.request?.status === "otp_pending" ? result.request.id : "");
      const waitingForReview = result.request?.status === "waiting" || result.request?.status === "needs_info";
      setSupport(!waitingForReview && (result.mode === "support" || !result.deliveryMethods.sms && !result.deliveryMethods.call));
    }).catch(failure => { if (active) setError(failure instanceof Error ? failure.message : copy("Could not load this ownership request.", "Không tải được yêu cầu nhận quyền này.")); })
      .finally(() => { if (active) callbacks.current.setBusy(false); });
    return () => { active = false; };
  }, [salonId, attempt, copy]);
  const waiting = claim?.request?.status === "waiting" || claim?.request?.status === "needs_info";
  const denied = claim?.request?.status === "rejected" || claim?.request?.status === "expired";
  const canContinue = Boolean(claim?.canManage);
  useEffect(() => {
    callbacks.current.onActionLabel?.(!claim ? copy("Try again", "Thử lại") : canContinue ? copy("Continue setup", "Tiếp tục thiết lập") : waiting && !support && !retryPhone || denied ? copy("Check request status", "Kiểm tra yêu cầu") : support ? copy("Submit support request", "Gửi yêu cầu hỗ trợ") : requestId ? copy("Confirm code", "Xác nhận mã") : claim.deliveryMethods.sms ? copy("Send SMS code", "Gửi mã SMS") : copy("Request a phone call", "Nhận cuộc gọi"));
  }, [canContinue, waiting, support, retryPhone, denied, requestId, claim, copy]);
  useEffect(() => {
    if (!waiting || support || retryPhone) return;
    const timer = setInterval(() => { if (document.visibilityState === "visible" && !lock.current) setAttempt(value => value + 1); }, 30000);
    return () => clearInterval(timer);
  }, [waiting, support, retryPhone]);
  async function run(operation: () => Promise<void>) {
    if (lock.current || props.busy) return;
    lock.current = true; props.setBusy(true); setError(""); props.onError("");
    try { await operation(); }
    catch (failure) { if (mounted.current) setError(failure instanceof Error ? failure.message : copy("Could not complete this request. Please try again.", "Chưa hoàn tất được yêu cầu. Hãy thử lại.")); }
    finally { lock.current = false; props.setBusy(false); }
  }
  async function send(channel: "sms" | "call", form: HTMLFormElement) {
    const authority = form.elements.namedItem("authorized");
    if (!(authority instanceof HTMLInputElement) || !authority.reportValidity()) return;
    await run(async () => {
      const result = await beginBusinessClaimAction(salonId, channel, new FormData(form).get("authorized") === "yes");
      if (result.supportRequired) { setSupport(true); setClaim(previous => previous ? { ...previous, mode: "support" } : previous); return; }
      if (result.error) throw new Error(result.error);
      setRequestId(result.requestId ?? ""); setCode("");
      setNotice(channel === "sms" ? copy("Code sent to the phone already listed on this salon.", "Mã đã được gửi đến số lưu trên hồ sơ salon.") : copy("Answer the salon phone and follow the instructions to hear your code.", "Nhận cuộc gọi tại tiệm và làm theo hướng dẫn để nghe mã."));
    });
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget;
    if (!claim) { setAttempt(value => value + 1); return; }
    if (canContinue) { await run(() => onApproved(salonId)); return; }
    if (waiting && !support && !retryPhone || denied) { setAttempt(value => value + 1); return; }
    if (support) {
      const data = new FormData(form);
      await run(async () => { const result = await requestBusinessClaimSupportAction(salonId, data); if (result.error) throw new Error(result.error); setSupport(false); setAttempt(value => value + 1); });
      return;
    }
    if (!requestId) { await send(claim.deliveryMethods.sms ? "sms" : "call", form); return; }
    await run(async () => {
      const result = await confirmBusinessClaimAction(requestId, code);
      if (result.supportRequired) { setSupport(true); setClaim(previous => previous ? { ...previous, mode: "support" } : previous); return; }
      if (result.error) throw new Error(result.error);
      if (result.status === "approved") await onApproved(salonId);
      else { setRetryPhone(false); setAttempt(value => value + 1); }
    });
  }
  return <>
    {error ? <p role="alert" className="su-info-error">{error}</p> : null}
    <form id={props.formId} onSubmit={submit} className="su-info-form" data-setup-dirty={code ? "true" : undefined} onChange={event => { event.currentTarget.dataset.setupDirty = "true"; }}>
      {!claim ? <div role="status">{copy("Loading the existing salon…", "Đang tải salon đã có…")}{error ? <button type="button" className="su-link" onClick={() => setAttempt(value => value + 1)}>{copy("Try again", "Thử lại")}</button> : null}</div> : <div className="su-columns su-info-claim">
        <article className="su-box su-info-claim-card">
          {claim.salon.imageUrl ? <Image src={claim.salon.imageUrl} width={560} height={240} unoptimized alt={copy("Salon cover", "Ảnh bìa salon")} /> : <div className="su-info-claim-initial">{claim.salon.name.slice(0, 1)}</div>}
          <div><div className="su-between"><h3>{claim.salon.name}</h3><span className="su-info-claim-badge">{claim.mode === "phone" ? copy("Unclaimed", "Chưa có chủ") : copy("Managed salon", "Đã có người quản lý")}</span></div>
            <p>{claim.salon.address}</p><p>{claim.salon.phone}</p><p className="su-info-claim-description">{copy("Claim this existing profile to keep its posts and followers.", "Nhận quyền quản lý để giữ lại hồ sơ, bài đăng và người theo dõi hiện có.")}</p></div>
        </article>
        <section className="su-info-claim-fields">
          {canContinue ? <div className="su-note"><strong>{copy("You can manage this salon", "Bạn có quyền quản lý salon này")}</strong><p>{copy("Continue setting up its existing profile.", "Tiếp tục thiết lập trên hồ sơ đã có.")}</p></div> : waiting && !retryPhone ? <div className="su-note"><strong>{copy("Waiting for ownership review", "Đang chờ xét duyệt quyền quản lý")}</strong><p>{claim.request?.reviewReason || copy("Your request is saved. Support will notify you when there is a decision or more information is needed.", "Yêu cầu đã được lưu. Bộ phận hỗ trợ sẽ thông báo khi có quyết định hoặc cần thêm thông tin.")}</p></div> : denied ? <div className="su-note"><strong>{copy("Review the decision with support", "Xem quyết định và trao đổi với hỗ trợ")}</strong><p>{claim.request?.reviewReason}</p></div> : <><h3>{support ? copy("Request ownership review", "Yêu cầu xét duyệt quyền quản lý") : copy("Verify the salon phone", "Xác minh số điện thoại của tiệm")}</h3>
            <p className="su-muted">{support ? copy("A different phone or a salon with existing management needs support review. The current owner keeps access during review.", "Số khác hoặc salon đã có người quản lý cần được hỗ trợ xét duyệt. Chủ hiện tại vẫn giữ quyền trong thời gian này.") : copy("The code goes only to the phone saved on this profile.", "Mã chỉ được gửi đến số điện thoại đã lưu trên hồ sơ này.")}</p></>}
          {claim.request?.supportReportId ? <a className="su-link" href={`/support/${claim.request.supportReportId}`}>{copy("View request & conversation", "Xem yêu cầu và cuộc trao đổi")}</a> : null}
          {!canContinue ? <a className="su-link" href={`/claim/${salonId}?setup=1`}>{copy("Open ownership request details", "Mở chi tiết yêu cầu nhận quyền")}</a> : null}
          {!canContinue && !denied && (!waiting || support || retryPhone) ? <>
            <label className="su-row"><input className="su-check" name="authorized" value="yes" type="checkbox" required disabled={props.busy} />{copy("I own this salon or am authorized to manage it.", "Tôi sở hữu hoặc có quyền quản lý salon này.")}</label>
            {support ? <><label className="su-field">{copy("Your connection to this salon", "Mối liên hệ của bạn với salon")}<textarea name="reason" required minLength={10} maxLength={2000} rows={4} disabled={props.busy} /></label><label className="su-field">{copy("Supporting documents (optional)", "Giấy tờ hỗ trợ (không bắt buộc)")}<input name="attachments" type="file" accept="image/jpeg,image/png,application/pdf" multiple disabled={props.busy} /><small className="su-muted">{copy("Up to 3 private JPG, PNG or PDF files, 5 MB each.", "Tối đa 3 tệp JPG, PNG hoặc PDF riêng tư, mỗi tệp 5 MB.")}</small></label></> : <>
              <div className="su-row su-info-send"><button type="button" className="su-secondary" disabled={props.busy || !claim.deliveryMethods.sms} onClick={event => { const form = event.currentTarget.form; if (form) void send("sms", form); }}>{copy("Send SMS code", "Gửi mã SMS")}</button><button type="button" className="su-link" disabled={props.busy || !claim.deliveryMethods.call} onClick={event => { const form = event.currentTarget.form; if (form) void send("call", form); }}>{copy("Call me with a code", "Nhận cuộc gọi")}</button></div>
              {requestId ? <label className="su-field">{copy("Verification code", "Mã xác minh")}<input name="code" className="su-info-code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ""))} required disabled={props.busy} /><small className="su-muted">{copy("Codes expire after 10 minutes. Wait 60 seconds between sends.", "Mã hết hạn sau 10 phút. Chờ 60 giây giữa các lần gửi.")}</small></label> : null}
              <button type="button" className="su-link" disabled={props.busy} onClick={() => setSupport(true)}>{copy("Can't access this phone? Contact support", "Không dùng được số này? Liên hệ hỗ trợ")}</button>
            </>}
          </> : null}
          {notice && !support ? <p role="status" className="su-muted">{notice}</p> : null}
          {!canContinue && waiting && !support ? <button type="button" className="su-link" disabled={props.busy} onClick={() => setSupport(true)}>{copy("Add supporting information", "Bổ sung thông tin hỗ trợ")}</button> : null}
          {!canContinue && claim.request?.canRetryPhone && !retryPhone ? <button type="button" className="su-link" disabled={props.busy} onClick={() => { setRetryPhone(true); setSupport(false); setRequestId(""); setCode(""); }}>{copy("Verify salon phone again", "Xác minh lại số điện thoại tiệm")}</button> : null}
          {support && claim.mode === "phone" && (claim.deliveryMethods.sms || claim.deliveryMethods.call) ? <button type="button" className="su-link" disabled={props.busy} onClick={() => setSupport(false)}>{copy("Use the listed phone", "Dùng số đã lưu trên hồ sơ")}</button> : null}
          <button type="button" className="su-link su-info-claim-back" disabled={props.busy} onClick={onBack}>{copy("My salon is different — continue creating", "Salon của tôi khác, tiếp tục tạo mới")} →</button>
        </section>
      </div>}
    </form>
    <p className="su-note su-info-claim-note">{copy("After access is granted, continue setup on this existing profile. A claim does not award the blue verification badge.", "Sau khi được cấp quyền, bạn tiếp tục thiết lập trên hồ sơ đã có. Nhận quyền quản lý không tự cấp huy hiệu xác minh xanh.")}</p>
  </>;
}
