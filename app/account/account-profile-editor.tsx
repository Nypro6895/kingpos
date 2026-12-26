"use client";
import "../settings/settings-personal-compact.css";
import { useOverlayPortalHost, useTransientOverlay } from "@/components/overlay-dismissal";
import { useDialogViewport } from "@/components/use-dialog-viewport";
import { useSettingsDialogActions } from "@/app/settings/settings-dialog-layer";

import {
  WorkspaceText,
  useWorkspaceTranslation,
} from "@/components/workspace-language";
import styles from "./account-profile-editor.module.css";
import { PhoneSafety, ReleaseRequest } from "./phone-safety";
import { authorizePhoneChangeAction } from "@/app/account/phone-change-actions";
import { LanguageSetting } from "@/components/salon-language-preferences";
import { TimeZoneSelect } from "@/components/time-zone-select";
import {
  getAccountAvatarUploadSessionAction,
  sendAccountPhoneVerificationOtpAction,
  updateAccountProfileAction,
  verifyAccountPhoneOtpAction,
  type AccountProfileActionResult,
} from "@/app/account/actions";
import {
  ACCOUNT_AVATAR_ALLOWED_IMAGE_TYPES,
  ACCOUNT_AVATAR_IMAGE_LIMIT,
  encodeStoragePath,
  safeAccountAvatarUrl,
} from "@/lib/account-avatar";
import type { KingUser } from "@/types/user";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useTransition,
  type ChangeEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";

type EditableFieldName =
  "display_name" | "first_name" | "last_name" | "phone" | "timezone";

type ProfileValues = Record<EditableFieldName, string>;
type PhoneClaimState = NonNullable<AccountProfileActionResult["phoneClaim"]>;

type AccountProfileEditorProps = {
  createdAtLabel: string;
  user: KingUser;
  compact?: boolean;
  embedded?: boolean;
  sectionId?: string;
  phoneVerified?: boolean;
  avatarOnly?: boolean;
  phoneOnly?: boolean;
  onSaved?: () => void;
};

type VerificationPhoneClaimState = Extract<
  PhoneClaimState,
  { status: "verification_required" }
>;

type ProfileFieldProps = {
  label: string;
  onEdit?: () => void;
  value: string | null | undefined;
};

type EditableFieldProps = {
  autoComplete?: string;
  label: string;
  name: EditableFieldName;
  onChange: (name: EditableFieldName, value: string) => void;
  value: string;
};

type PhoneVerificationDialogProps = {
  conflict: boolean;
  busy: boolean;
  claim: VerificationPhoneClaimState;
  code: string;
  error: string;
  notice: string;
  onClose: () => void;
  onCodeChange: (value: string) => void;
  onSend: () => void;
  onVerify: () => void;
  returnFocusRef: RefObject<HTMLElement | null>;
  resendWaitSeconds: number;
  sending: boolean;
  sent: boolean;
  successMessage: string;
  verifying: boolean;
};

const acceptedMimeTypes = new Set<string>(ACCOUNT_AVATAR_ALLOWED_IMAGE_TYPES);

function valuesFromUser(user: KingUser): ProfileValues {
  return {
    display_name: user.display_name ?? "",
    first_name: user.first_name ?? "",
    last_name: user.last_name ?? "",
    phone: user.phone ?? "",
    timezone: user.timezone ?? "America/Chicago",
  };
}

function initialsFor(label: string | null | undefined) {
  const parts = (label ?? "").trim().split(/\s+/).filter(Boolean);

  if (parts.length === 0) {
    return "K";
  }

  return parts
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
}

function displayName(input: {
  email: string | null;
  firstName: string;
  lastName: string;
  name: string;
}) {
  const fullName = [input.firstName, input.lastName]
    .filter(Boolean)
    .join(" ")
    .trim();

  return input.name.trim() || fullName || input.email || "Reylumi account";
}

function displayValue(value: string | null | undefined) {
  return value?.trim() || "Not provided";
}

function maskPhoneForOtp(phone: string) {
  const digits = phone.replace(/\D/g, "");
  const last4 = digits.slice(-4) || "this number";

  return `••• ••• ${last4}`;
}

function readImage(file: File) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();

    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Image could not be read."));
    };
    image.src = url;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, quality: number) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error("Image could not be processed."));
          return;
        }

        resolve(blob);
      },
      "image/webp",
      quality,
    );
  });
}

async function processAvatar(file: File) {
  const image = await readImage(file);
  const side = Math.min(image.naturalWidth, image.naturalHeight);
  const sx = Math.max(0, (image.naturalWidth - side) / 2);
  const sy = Math.max(0, (image.naturalHeight - side) / 2);
  const outputSize = Math.min(1024, side);
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");

  if (!context) {
    throw new Error("Image processor is not available.");
  }

  canvas.width = outputSize;
  canvas.height = outputSize;
  context.drawImage(image, sx, sy, side, side, 0, 0, outputSize, outputSize);

  let quality = 0.9;
  let blob = await canvasToBlob(canvas, quality);

  while (blob.size > 500 * 1024 && quality > 0.72) {
    quality -= 0.06;
    blob = await canvasToBlob(canvas, quality);
  }

  return new File([blob], `account-avatar-${crypto.randomUUID()}.webp`, {
    type: "image/webp",
  });
}

function uploadToSupabase(input: {
  accessToken: string;
  anonKey: string;
  blob: File;
  bucket: string;
  onProgress: (value: number) => void;
  path: string;
  supabaseUrl: string;
}) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const objectUrl = `${input.supabaseUrl.replace(/\/$/, "")}/storage/v1/object/${encodeURIComponent(
      input.bucket,
    )}/${encodeStoragePath(input.path)}`;

    xhr.open("POST", objectUrl);
    xhr.setRequestHeader("Authorization", `Bearer ${input.accessToken}`);
    xhr.setRequestHeader("apikey", input.anonKey);
    xhr.setRequestHeader("Content-Type", input.blob.type);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        input.onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        input.onProgress(100);
        resolve();
        return;
      }

      reject(new Error(xhr.responseText || "Upload failed."));
    };
    xhr.onerror = () => reject(new Error("Upload failed."));
    xhr.send(input.blob);
  });
}

function ProfileField({ label, onEdit, value }: ProfileFieldProps) {
  const display = displayValue(value);

  return (
    <div className="settings-profile-row grid gap-1 border-b border-zinc-100 px-4 py-3 last:border-b-0 sm:grid-cols-[12rem_minmax(0,1fr)] sm:items-center">
      <dt className="text-xs font-semibold uppercase text-zinc-500">
        <WorkspaceText text={label} />
      </dt>
      <dd className="min-w-0">
        {onEdit ? (
          <button
            className="flex min-h-11 w-full items-center rounded-md px-0 text-left text-sm font-semibold text-zinc-950 transition hover:text-brand-orange focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-950"
            onClick={onEdit}
            type="button"
          >
            <span
              className={
                value?.trim()
                  ? "break-words"
                  : "break-words font-normal text-zinc-500"
              }
            >
              {value?.trim() ? display : <WorkspaceText text="Not provided" />}
            </span>
          </button>
        ) : (
          <span className="flex min-h-6 items-center break-words text-sm font-semibold text-zinc-950">
            {value?.trim() ? display : <WorkspaceText text="Not provided" />}
          </span>
        )}
      </dd>
    </div>
  );
}

function EditableField({
  autoComplete,
  label,
  name,
  onChange,
  value,
}: EditableFieldProps) {
  const instanceId = useId();
  const fieldId = `account-profile-${instanceId}-${name}`;

  return (
    <div className="settings-profile-row grid gap-2 border-b border-zinc-100 px-4 py-3 last:border-b-0 sm:grid-cols-[12rem_minmax(0,1fr)] sm:items-center">
      <label
        className="text-xs font-semibold uppercase text-zinc-500"
        htmlFor={fieldId}
      >
        <WorkspaceText text={label} />
      </label>
      {(name as string) === "language" ? (
        <select
          id={fieldId}
          name={name}
          value={value}
          onChange={(event) => onChange(name, event.currentTarget.value)}
          className="block min-h-11 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm"
        >
          <option value="en">English</option>
          <option value="vi">Tiếng Việt</option>
          {!["en", "vi"].includes(value) ? (
            <option value={value}>{value}</option>
          ) : null}
        </select>
      ) : name === "timezone" ? (
        <TimeZoneSelect
          compactLabel
          id={fieldId}
          name={name}
          className="block min-h-11 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm"
          value={value}
          onChange={(event) => onChange(name, event.currentTarget.value)}
        />
      ) : (
        <input
          autoComplete={autoComplete}
          type={name === "phone" ? "tel" : "text"}
          inputMode={name === "phone" ? "tel" : undefined}
          className="block min-h-11 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm font-semibold text-zinc-950 outline-none transition placeholder:text-zinc-400 focus:border-zinc-950 focus:ring-2 focus:ring-zinc-950/10"
          id={fieldId}
          name={name}
          onChange={(event) => onChange(name, event.currentTarget.value)}
          value={value}
        />
      )}
    </div>
  );
}

function ReadonlyField({ label, value }: ProfileFieldProps) {
  return (
    <div className="settings-profile-row grid gap-2 border-b border-zinc-100 px-4 py-3 last:border-b-0 sm:grid-cols-[12rem_minmax(0,1fr)] sm:items-center">
      <span className="text-xs font-semibold uppercase text-zinc-500">
        <WorkspaceText text={label} />
      </span>
      <span className="flex min-h-11 min-w-0 items-center [overflow-wrap:anywhere] rounded-md border border-zinc-200 bg-zinc-50 px-3 text-sm font-semibold text-zinc-950">
        {displayValue(value)}
      </span>
    </div>
  );
}

function VerificationDialogLayer({ children, onClose, returnFocusRef, canDismiss = true }: {
  children: ReactNode;
  onClose: () => void;
  returnFocusRef: RefObject<HTMLElement | null>;
  canDismiss?: boolean;
}) {
  const host = useOverlayPortalHost();
  const layerRef = useRef<HTMLDivElement>(null);
  useDialogViewport(layerRef, Boolean(host));
  const dismiss = useEffectEvent(() => {
    if (canDismiss) onClose();
  });

  useLayoutEffect(() => {
    const layer = layerRef.current;
    if (!host || !layer) return;
    const dialog = layer.querySelector<HTMLElement>('[role="dialog"]');
    const opener = returnFocusRef.current ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const openedAt = window.location.href;
    layer.hidden = false;
    dialog?.focus({ preventScroll: true });
    const viewport = window.visualViewport;
    let focusFrame = 0;
    const revealFocusedField = () => {
      cancelAnimationFrame(focusFrame);
      focusFrame = requestAnimationFrame(() => {
        const field = document.activeElement;
        if (!(field instanceof HTMLElement) || !layer.contains(field) || !field.matches("input,textarea,select")) return;
        const visibleTop = viewport?.offsetTop ?? 0;
        const visibleBottom = visibleTop + (viewport?.height ?? window.innerHeight);
        // Scroll only the modal's panel, keeping the profile draft's page in place.
        for (let panel = field.parentElement; panel && panel !== layer; panel = panel.parentElement) {
          if (!/(auto|scroll)/.test(getComputedStyle(panel).overflowY) || panel.scrollHeight <= panel.clientHeight) continue;
          const bounds = panel.getBoundingClientRect(), target = field.getBoundingClientRect();
          const top = Math.max(visibleTop, bounds.top) + 12;
          const bottom = Math.min(visibleBottom, bounds.bottom) - 12;
          const delta = target.bottom > bottom ? target.bottom - bottom : target.top < top ? target.top - top : 0;
          if (delta) panel.scrollTop += delta;
        }
      });
    };
    layer.addEventListener("focusin", revealFocusedField);
    viewport?.addEventListener("resize", revealFocusedField);
    viewport?.addEventListener("scroll", revealFocusedField);
    window.addEventListener("resize", revealFocusedField);
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        dismiss();
        return;
      }
      if (event.key !== "Tab" || !dialog) return;
      const targets = Array.from(dialog.querySelectorAll<HTMLElement>(
        'a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]',
      )).filter(element => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden");
      const first = targets[0], last = targets.at(-1);
      const active = document.activeElement;
      if (!first || !last) {
        event.preventDefault();
        dialog.focus({ preventScroll: true });
      } else if (event.shiftKey && (active === first || active === dialog || !dialog.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || active === dialog || !dialog.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      // Activity can retain the page's state while disconnecting its effects.
      // Hide the body portal immediately; route cleanup only closes visibility.
      const restoreFocus = layer.contains(document.activeElement) || document.activeElement === document.body;
      layer.hidden = true;
      cancelAnimationFrame(focusFrame);
      layer.removeEventListener("focusin", revealFocusedField);
      viewport?.removeEventListener("resize", revealFocusedField);
      viewport?.removeEventListener("scroll", revealFocusedField);
      window.removeEventListener("resize", revealFocusedField);
      document.removeEventListener("keydown", onKeyDown);
      if (restoreFocus && window.location.href === openedAt && opener?.isConnected && opener.getClientRects().length) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [host, returnFocusRef]);

  return host ? createPortal(
    <div className="fixed inset-0 z-[120]" data-account-verification-layer hidden ref={layerRef}>
      {children}
    </div>, host,
  ) : null;
}

function PhoneVerificationDialog({
  conflict,
  busy,
  claim,
  code,
  error,
  notice,
  onClose,
  onCodeChange,
  onSend,
  onVerify,
  returnFocusRef,
  resendWaitSeconds,
  sending,
  sent,
  successMessage,
  verifying,
}: PhoneVerificationDialogProps) {
  const __vt = useWorkspaceTranslation();

  return (
    <VerificationDialogLayer onClose={onClose} returnFocusRef={returnFocusRef} canDismiss={!successMessage}>
    <div className="absolute inset-0 z-50 flex items-end justify-center bg-zinc-950/45 px-3 py-4 backdrop-blur-sm sm:items-center sm:px-6">
      <button
        aria-label={__vt("Close phone verification")}
        className="absolute inset-0 cursor-default"
        disabled={Boolean(successMessage)}
        onClick={onClose}
        type="button"
      />
      <div
        aria-labelledby="phone-verification-title"
        aria-modal="true"
        className={styles.phoneVerification + " settings-compact-v2 settings-personal-dialog relative min-h-0 max-h-full w-full max-w-md overflow-y-auto overscroll-contain rounded-2xl bg-surface p-5 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] shadow-[0_24px_80px_rgba(23,19,22,0.22)] outline-none sm:p-6"}
        role="dialog"
        tabIndex={-1}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2
              className="text-xl font-extrabold text-text-primary"
              id="phone-verification-title"
            >
              <WorkspaceText text="Verify phone number" />
            </h2>
            <p className="mt-2 text-sm font-medium leading-6 text-text-secondary">
              <WorkspaceText
                text={
                  conflict ? "Review a request for" : sent
                    ? "Enter the verification code sent to"
                    : "Send a verification code to"
                }
              />{" "}
              <span className="font-bold text-text-primary">
                {maskPhoneForOtp(claim.normalizedPhone)}
              </span>
              .
            </p>
          </div>
          <button
            className="min-h-11 rounded-full px-3 text-sm font-bold text-text-secondary transition hover:bg-surface-muted hover:text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-orange disabled:pointer-events-none disabled:opacity-0"
            disabled={Boolean(successMessage)}
            onClick={onClose}
            type="button"
          >
            <WorkspaceText text="Close" />
          </button>
        </div>

        {successMessage ? (
          <div className="mt-5 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-4 text-sm font-semibold text-emerald-800">
            <WorkspaceText text={successMessage} />
          </div>
        ) : (
          <div className="mt-5 grid gap-4">
            {conflict ? <ReleaseRequest key={claim.normalizedPhone} phone={claim.normalizedPhone} /> : null}
            {conflict ? null : !sent ? (
              <button
                className="min-h-12 rounded-full bg-brand-orange px-5 text-sm font-extrabold text-white shadow-[0_14px_30px_rgba(255,107,53,0.2)] transition hover:bg-brand-orange/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-orange disabled:cursor-wait disabled:opacity-60"
                disabled={!claim.canSendOtp || busy}
                onClick={onSend}
                type="button"
              >
                <WorkspaceText text={sending ? "Sending..." : "Send code"} />
              </button>
            ) : (
              <>
                <div className="settings-otp-code-field grid gap-1.5">
                  <label
                    className="text-xs font-bold uppercase tracking-[0.12em] text-text-secondary"
                    htmlFor="phone-verification-code"
                  >
                    <WorkspaceText text="Verification code" />
                  </label>
                  <input
                    autoComplete="one-time-code"
                    className="min-h-14 min-w-0 w-full rounded-2xl border border-border-subtle bg-surface-muted px-4 text-center text-2xl font-extrabold tracking-[0.28em] text-text-primary outline-none transition focus:border-brand-orange focus:ring-4 focus:ring-brand-orange/10"
                    id="phone-verification-code"
                    inputMode="numeric"
                    maxLength={6}
                    onChange={(event) =>
                      onCodeChange(event.currentTarget.value)
                    }
                    placeholder={__vt("000000")}
                    value={code}
                  />
                </div>
                <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
                  <button
                    className="min-h-12 rounded-full bg-brand-orange px-5 text-sm font-extrabold text-white shadow-[0_14px_30px_rgba(255,107,53,0.2)] transition hover:bg-brand-orange/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-orange disabled:cursor-not-allowed disabled:opacity-60"
                    disabled={busy || code.length !== 6}
                    onClick={onVerify}
                    type="button"
                  >
                    <WorkspaceText
                      text={verifying ? "Verifying..." : "Verify"}
                    />
                  </button>
                  <button
                    className="min-h-12 rounded-full border border-border-subtle px-4 text-sm font-bold text-text-primary transition hover:border-brand-orange/40 hover:bg-brand-orange-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-orange disabled:cursor-not-allowed disabled:opacity-60"
                    disabled={busy || resendWaitSeconds > 0}
                    onClick={onSend}
                    type="button"
                  >
                    <WorkspaceText
                      text={
                        resendWaitSeconds > 0
                          ? `Resend in ${resendWaitSeconds}s`
                          : "Resend code"
                      }
                    />
                  </button>
                </div>
              </>
            )}

            {!claim.canSendOtp ? (
              <p className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900">
                {claim.reason}
              </p>
            ) : null}
            {notice ? (
              <p className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
                <WorkspaceText text={notice} />
              </p>
            ) : null}
            {error && !conflict ? (
              <p role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">
                <WorkspaceText text={error} />
              </p>
            ) : null}
          </div>
        )}
      </div>
    </div>
    </VerificationDialogLayer>
  );
}

export function AccountProfileEditor({
  createdAtLabel,
  user,
  compact = false,
  embedded = false,
  sectionId = "profile-contact",
  avatarOnly = false,
  phoneOnly = false,
  onSaved,

  phoneVerified = false,
}: AccountProfileEditorProps) {
  const __vt = useWorkspaceTranslation();
  const dialogActions = useSettingsDialogActions();

  const router = useRouter();
  const verificationTriggerRef = useRef<HTMLElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const [avatarUrl, setAvatarUrl] = useState(user.avatar_url);
  const [avatarPreviewUrl, setAvatarPreviewUrl] = useState(
    safeAccountAvatarUrl(user.avatar_url),
  );
  const [editing, setEditing] = useState(avatarOnly || phoneOnly);
  const [emailVerificationOpen, setEmailVerificationOpen] = useState(false);
  useTransientOverlay(() => setEmailVerificationOpen(false), emailVerificationOpen, true);
  const [emailCode, setEmailCode] = useState("");
  const [emailSent, setEmailSent] = useState(false);
  const [emailAuthorizedPhone, setEmailAuthorizedPhone] = useState<
    string | null
  >(null);
  const [emailBusy, setEmailBusy] = useState(false);
  const profileSaveLock = useRef(false);

  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [phoneClaim, setPhoneClaim] = useState<PhoneClaimState | null>(null);
  const [conflict, setConflict] = useState(false);
  const [emailChallenge, setEmailChallenge] = useState("");
  const [phoneOtpCode, setPhoneOtpCode] = useState("");
  const [phoneOtpError, setPhoneOtpError] = useState("");
  const [phoneOtpNotice, setPhoneOtpNotice] = useState("");
  const [phoneOtpSent, setPhoneOtpSent] = useState(false);
  const [phoneOtpSuccessMessage, setPhoneOtpSuccessMessage] = useState("");
  const [phoneVerificationOpen, setPhoneVerificationOpen] = useState(false);
  useTransientOverlay(
    () => setPhoneVerificationOpen(false),
    phoneVerificationOpen,
    true,
  );
  const [resendWaitSeconds, setResendWaitSeconds] = useState(0);
  const [progress, setProgress] = useState(0);
  const [savedAvatarUrl, setSavedAvatarUrl] = useState(user.avatar_url);
  const [snapshotAvatarUrl, setSnapshotAvatarUrl] = useState(user.avatar_url);
  const [snapshotValues, setSnapshotValues] = useState<ProfileValues>(
    valuesFromUser(user),
  );
  const [uploading, setUploading] = useState(false);
  const [values, setValues] = useState<ProfileValues>(valuesFromUser(user));
  const [saving, startSaving] = useTransition();
  const [phoneOtpSending, startPhoneOtpSend] = useTransition();
  const [phoneOtpVerifying, startPhoneOtpVerify] = useTransition();
  const currentName = displayName({
    email: user.email,
    firstName: values.first_name,
    lastName: values.last_name,
    name: values.display_name,
  });
  const busy = uploading || saving || phoneOtpSending || phoneOtpVerifying;
  const avatarChanged = avatarUrl !== savedAvatarUrl;
  const phoneVerificationClaim =
    phoneVerificationOpen && phoneClaim?.status === "verification_required"
      ? phoneClaim
      : null;
  const otpSuccessTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
      }
      if (otpSuccessTimerRef.current) {
        window.clearTimeout(otpSuccessTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (resendWaitSeconds <= 0) {
      return;
    }

    const timer = window.setTimeout(() => {
      setResendWaitSeconds((currentSeconds) => Math.max(currentSeconds - 1, 0));
    }, 1000);

    return () => window.clearTimeout(timer);
  }, [resendWaitSeconds]);

  function updateValue(name: EditableFieldName, value: string) {
    setValues((currentValues) => ({
      ...currentValues,
      [name]: value,
    }));
  }

  function beginEdit() {
    setError("");
    setNotice("");
    setPhoneClaim(null);
    setPhoneVerificationOpen(false);
    resetPhoneOtpState();
    setSnapshotAvatarUrl(avatarUrl);
    setSnapshotValues(values);
    setEditing(true);
  }

  function cancelEdit() {
    setError("");
    setNotice("");
    setPhoneClaim(null);
    setPhoneVerificationOpen(false);
    resetPhoneOtpState();
    setAvatarUrl(snapshotAvatarUrl);
    setAvatarPreviewUrl(safeAccountAvatarUrl(snapshotAvatarUrl));
    setValues(snapshotValues);
    setEditing(avatarOnly || phoneOnly);
    setEmailVerificationOpen(false);
    setEmailSent(false);
    setEmailCode("");
    setEmailAuthorizedPhone(null);
  }

  function removeAvatar() {
    setAvatarUrl(null);
    setAvatarPreviewUrl(null);
  }

  function profilePayload(phoneOverride?: string) {
    const payload: Record<string, unknown> = {
      display_name: values.display_name,
      first_name: values.first_name,
      last_name: values.last_name,
      phone: phoneOverride ?? values.phone,
      verify_phone: !phoneOverride && !!values.phone && !phoneVerified && (phoneOnly || !editing || emailAuthorizedPhone === values.phone),
      timezone: values.timezone,
    };

    if (avatarChanged) {
      payload.avatar_url = avatarUrl ?? "";
    }

    return payload;
  }

  function clearOtpSuccessTimer() {
    if (otpSuccessTimerRef.current) {
      window.clearTimeout(otpSuccessTimerRef.current);
      otpSuccessTimerRef.current = null;
    }
  }

  function resetPhoneOtpState() {
    setConflict(false);
    clearOtpSuccessTimer();
    setPhoneOtpCode("");
    setPhoneOtpError("");
    setPhoneOtpNotice("");
    setPhoneOtpSent(false);
    setPhoneOtpSuccessMessage("");
    setResendWaitSeconds(0);
  }

  function closePhoneVerificationDialog() {
    setEmailAuthorizedPhone(null);
    setPhoneVerificationOpen(false);
    resetPhoneOtpState();
  }

  function updatePhoneOtpCode(value: string) {
    setPhoneOtpCode(value.replace(/\D/g, "").slice(0, 6));
  }

  function finishVerifiedPhoneSave(input: {
    linkedCount: number;
    message: string;
    verifiedPhone: string;
    selectionRequired?: boolean;
  }) {
    const nextValues = {
      ...values,
      phone: input.verifiedPhone,
    };

    setValues(nextValues);
    setSavedAvatarUrl(avatarUrl);
    setSnapshotAvatarUrl(avatarUrl);
    setSnapshotValues(nextValues);
    setEditing(phoneOnly);
    setEmailAuthorizedPhone(null);
    setPhoneOtpError("");
    setPhoneOtpNotice("");
    setPhoneOtpSuccessMessage(input.message);
    setNotice(input.message);

    clearOtpSuccessTimer();
    otpSuccessTimerRef.current = window.setTimeout(() => {
      setPhoneVerificationOpen(false);
      setPhoneClaim({
        linkedCount: input.linkedCount,
        message: input.message,
        normalizedPhone: input.verifiedPhone,
        status: "connected",
      });
      resetPhoneOtpState();
      if (input.selectionRequired) router.push(compact ? "/welcome/phone?next=/my-place" : "/welcome/phone?next=/activity");
      router.refresh();
    }, 900);
  }

  async function authorizeEmail() {
    setEmailBusy(true);
    setError("");
    try {
      const result = await authorizePhoneChangeAction({
        phone: values.phone,
        challenge: emailChallenge,
        code: emailSent ? emailCode : undefined,
      });
      if (result.error) {
        setError(result.error);
        return;
      }
      if (result.verified) {
        setEmailAuthorizedPhone(values.phone);
        if (!editing && !phoneOnly) setEditing(true);
        setEmailVerificationOpen(false);
        setEmailCode("");
        setEmailSent(false);
        setNotice(values.phone.trim() ? "Email verified. Save to verify your new phone." : "Email verified. Save to remove your phone.");
      } else { setEmailChallenge(result.challenge ?? ""); setEmailSent(true); }
    } catch {
      setError("Could not verify your email. Try again.");
    } finally {
      setEmailBusy(false);
    }
  }
  function saveProfile() {
    verificationTriggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (
      (values.phone !== snapshotValues.phone || (values.phone && !phoneVerified && (phoneOnly || !editing))) &&
      emailAuthorizedPhone !== values.phone
    ) {
      setEmailVerificationOpen(true);
      setError("");
      return;
    }
    if (uploading || profileSaveLock.current) {
      return;
    }

    setError("");
    setNotice("");
    setPhoneClaim(null);
    setPhoneVerificationOpen(false);
    resetPhoneOtpState();

    profileSaveLock.current = true;
    startSaving(async () => {
      try {
        const result = await updateAccountProfileAction(profilePayload());

        if (result.error) {
          setEmailAuthorizedPhone(null);
          setError(result.error);
          return;
        }

        if (result.phoneClaim?.status === "verification_required") {
          setPhoneClaim(result.phoneClaim);
          setPhoneVerificationOpen(true);
          return;
        }

        setSavedAvatarUrl(avatarUrl);
        setSnapshotAvatarUrl(avatarUrl);
        setSnapshotValues(values);
        setEditing(phoneOnly);
        setEmailAuthorizedPhone(null);
        setPhoneClaim(result.phoneClaim ?? null);
        setNotice(result.phoneClaim?.message ?? "Profile saved.");
        onSaved?.();
        if (
          result.phoneClaim?.status === "connected" &&
          result.phoneClaim.selectionRequired
        ) {
          router.push(compact ? "/welcome/phone?next=/my-place" : "/welcome/phone?next=/activity");
        }
        router.refresh();
      } catch {
        setError("Could not save. Your changes are still here.");
      } finally {
        profileSaveLock.current = false;
      }
    });
  }

  function sendPhoneOtp() {
    if (
      phoneClaim?.status !== "verification_required" ||
      resendWaitSeconds > 0
    ) {
      return;
    }

    setPhoneOtpError("");
    setPhoneOtpNotice("");

    startPhoneOtpSend(async () => {
      try {
      const result = await sendAccountPhoneVerificationOtpAction({
        phone: phoneClaim.normalizedPhone,
      });

      if (result.error) {
        setConflict(result.code === "phone_conflict");
        setPhoneOtpError(result.error);
        return;
      }

      if (result.status === "already_verified") {
        const verifiedPhone =
          result.normalizedPhone ?? phoneClaim.normalizedPhone;
        const profileResult = await updateAccountProfileAction(
          profilePayload(verifiedPhone),
        );

        if (profileResult.error) {
          setPhoneOtpError(profileResult.error);
          return;
        }

        const linkedCount =
          result.linkedCount ??
          (profileResult.phoneClaim?.status === "connected"
            ? profileResult.phoneClaim.linkedCount
            : 0);
        const message =
          result.message ??
          (profileResult.phoneClaim?.status === "connected"
            ? profileResult.phoneClaim.message
            : "Phone verified.");

        finishVerifiedPhoneSave({
          linkedCount,
          message,
          verifiedPhone,
          selectionRequired:
            result.selectionRequired ||
            (profileResult.phoneClaim?.status === "connected" &&
              profileResult.phoneClaim.selectionRequired),
        });
        return;
      }

      setPhoneOtpSent(true);
      setPhoneOtpNotice(result.message ?? "Verification code sent.");
      setResendWaitSeconds(
        result.resendAfterSeconds ?? phoneClaim.resendCooldownSeconds,
      );
      } catch { setPhoneOtpError("Delivery could not be confirmed. Please retry."); }
    });
  }

  function verifyPhoneOtp() {
    if (
      phoneClaim?.status !== "verification_required" ||
      !phoneOtpCode.trim()
    ) {
      return;
    }

    setPhoneOtpError("");
    setPhoneOtpNotice("");

    startPhoneOtpVerify(async () => {
      try {
      const result = await verifyAccountPhoneOtpAction({
        code: phoneOtpCode,
        phone: phoneClaim.normalizedPhone,
      });

      if (result.error) {
        setConflict(result.code === "phone_conflict");
        setPhoneOtpError(result.error);
        return;
      }

      const verifiedPhone =
        result.normalizedPhone ?? phoneClaim.normalizedPhone;
      const profileResult = await updateAccountProfileAction(
        profilePayload(verifiedPhone),
      );

      if (profileResult.error) {
        setPhoneOtpError(profileResult.error);
        return;
      }

      const linkedCount =
        result.linkedCount ??
        (profileResult.phoneClaim?.status === "connected"
          ? profileResult.phoneClaim.linkedCount
          : 0);
      const message =
        result.message ??
        (linkedCount > 0
          ? "Your phone is verified. Your visits stay with your account."
          : "Phone verified.");

      finishVerifiedPhoneSave({
        linkedCount,
        message,
        verifiedPhone,
        selectionRequired:
          result.selectionRequired ||
          (profileResult.phoneClaim?.status === "connected" &&
            profileResult.phoneClaim.selectionRequired),
      });
      } catch { setPhoneOtpError("Check your current phone in Settings before retrying."); }
    });
  }

  async function uploadAvatar(file: File | null) {
    setError("");
    setNotice("");

    if (!file) {
      return;
    }

    if (!acceptedMimeTypes.has(file.type)) {
      setError("Use a JPEG, PNG, or WebP image.");
      return;
    }

    if (file.size > ACCOUNT_AVATAR_IMAGE_LIMIT) {
      setError("Avatar image is too large.");
      return;
    }

    setUploading(true);
    setProgress(0);

    try {
      const processed = await processAvatar(file);
      const session = await getAccountAvatarUploadSessionAction();

      await uploadToSupabase({
        accessToken: session.accessToken,
        anonKey: session.anonKey,
        blob: processed,
        bucket: session.bucket,
        onProgress: setProgress,
        path: session.path,
        supabaseUrl: session.supabaseUrl,
      });

      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
      }

      objectUrlRef.current = URL.createObjectURL(processed);
      setAvatarPreviewUrl(objectUrlRef.current);
      setAvatarUrl(session.publicUrl);
    } catch (uploadError) {
      setError(
        uploadError instanceof Error ? uploadError.message : "Upload failed.",
      );
    } finally {
      setUploading(false);

      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  }

  function onFileChange(event: ChangeEvent<HTMLInputElement>) {
    void uploadAvatar(event.currentTarget.files?.[0] ?? null);
  }

  function onEditorKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      if (editing && !busy) saveProfile();
    }
  }

  return (
    <div
      className={
        compact ? "settings-style settings-personal-profile bg-white px-4 py-3" : "settings-style settings-personal-profile"
      }
    >
      <section
        className={`scroll-mt-6${embedded ? " settings-content-root" : ""}`}
        id={embedded ? undefined : sectionId}
        data-profile-editing={editing}

        onKeyDown={onEditorKeyDown}
      >
        {!embedded ? (
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-zinc-950">
                <WorkspaceText
                  text={compact ? "Personal" : "Profile & contact"}
                />
              </h2>
            </div>
          </div>
        ) : null}

        <div
          className={
            compact
              ? "bg-white"
              : "overflow-clip rounded-lg border border-border-subtle bg-white"
          }
        >
          {!phoneOnly ? (
            <div
              className={
                compact
                  ? "relative flex min-w-0 items-start justify-between gap-2 py-1"
                  : "personal-profile-heading flex items-center justify-between gap-3 border-b border-zinc-100 px-4 py-4"
              }
            >
              <div
                className={
                  compact
                    ? "flex min-w-0 flex-1 items-start gap-3"
                    : "flex min-w-0 items-center gap-4"
                }
              >
                <span
                  className={
                    compact
                      ? "grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-full bg-orange-50 text-sm text-orange-700"
                      : "grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-full border border-border-subtle bg-brand-orange-soft text-lg font-extrabold text-brand-orange"
                  }
                >
                  {avatarPreviewUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      alt={__vt(`${currentName} avatar`)}
                      className="h-full w-full object-cover"
                      src={avatarPreviewUrl}
                    />
                  ) : (
                    initialsFor(currentName)
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <p
                    className={
                      compact
                        ? "truncate text-sm font-medium text-zinc-950"
                        : "truncate text-xl font-semibold text-zinc-950"
                    }
                  >
                    {currentName}
                  </p>
                  {!embedded ? (
                    <p
                      className={
                        compact
                          ? "mt-1 truncate text-xs text-zinc-500"
                          : "mt-1 truncate text-sm font-semibold text-zinc-500"
                      }
                    >
                      <WorkspaceText text={user.email ?? "Personal account"} />
                    </p>
                  ) : null}
                  {compact && !editing ? (
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-zinc-500">
                      {values.phone ? <span>{values.phone}</span> : null}
                      {values.phone &&
                      ((phoneVerified && values.phone === user.phone) ||
                        (phoneClaim?.status === "connected" &&
                          phoneClaim.normalizedPhone === values.phone)) ? (
                        <span className="rounded-full bg-teal-50 px-2 py-0.5 text-xs font-semibold text-teal-700">
                          <WorkspaceText text="Verified ✓" />
                        </span>
                      ) : (
                        <button
                          className="!min-h-11 text-xs font-semibold text-[#d65c2b] hover:underline disabled:opacity-50"
                          disabled={busy}
                          type="button"
                          onClick={values.phone ? saveProfile : beginEdit}
                        >
                          <WorkspaceText
                            text={
                              busy
                                ? "Checking…"
                                : values.phone
                                  ? "Verify phone"
                                  : "Add phone"
                            }
                          />
                        </button>
                      )}
                    </div>
                  ) : null}
                </div>
              </div>

              {!editing ? (
                <button
                  className="min-h-11 min-w-11 shrink-0 rounded-md px-2 text-sm font-semibold text-brand-orange transition hover:bg-brand-orange-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-950"
                  aria-label={
                    compact ? __vt("Edit personal information") : undefined
                  }
                  onClick={beginEdit}
                  type="button"
                >
                  {compact ? (
                    <span aria-hidden="true">⋯</span>
                  ) : (
                    <WorkspaceText text="Edit" />
                  )}
                </button>
              ) : (
                <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
                  <input
                    accept={ACCOUNT_AVATAR_ALLOWED_IMAGE_TYPES.join(",")}
                    className="sr-only"
                    onChange={onFileChange}
                    ref={fileInputRef}
                    type="file"
                  />
                  <button
                    className="!min-h-11 rounded-md border border-zinc-300 px-3 text-sm font-semibold text-zinc-950 transition hover:bg-zinc-50 disabled:cursor-wait disabled:opacity-60"
                    disabled={busy}
                    onClick={() => fileInputRef.current?.click()}
                    type="button"
                  >
                    <WorkspaceText
                      text={
                        uploading && progress > 0
                          ? `Uploading ${progress}%`
                          : "Change photo"
                      }
                    />
                  </button>
                  {avatarPreviewUrl ? (
                    <button
                      className="!min-h-11 rounded-md border border-zinc-300 px-3 text-sm font-semibold text-zinc-950 transition hover:bg-zinc-50 disabled:cursor-wait disabled:opacity-60"
                      disabled={busy}
                      onClick={removeAvatar}
                      type="button"
                    >
                      <WorkspaceText text="Remove photo" />
                    </button>
                  ) : null}
                </div>
              )}
            </div>
          ) : null}
          {compact ? (
            <nav
              aria-label={__vt("Personal settings")}
              className="flex flex-wrap items-center gap-x-4 text-xs text-zinc-600"
            >
              <Link
                className="inline-flex min-h-11 min-w-11 items-center hover:text-orange-600"
                href="/settings?section=personal-profile"
              >
                <WorkspaceText text="Account settings" />
              </Link>
              <Link
                className="inline-flex min-h-11 min-w-11 items-center hover:text-orange-600"
                href="/settings?section=login-security"
              >
                <WorkspaceText text="Security" />
              </Link>
            </nav>
          ) : null}
          {editing ? (
            <>
              {!avatarOnly ? (
                <div>
                  {!phoneOnly ? (
                    <>
                      <EditableField
                        autoComplete="nickname"
                        label={__vt("Display name")}
                        name="display_name"
                        onChange={updateValue}
                        value={values.display_name}
                      />
                      <ReadonlyField label={__vt("Email")} value={user.email} />
                    </>
                  ) : null}
                  <EditableField
                    autoComplete="tel"
                    label={__vt("Phone")}
                    name="phone"
                    onChange={updateValue}
                    value={values.phone}
                  />
                  <div className={styles.phoneVerification}><PhoneSafety onRemoved={() => {
                    setValues(previous => ({ ...previous, phone: "" }));
                    setSnapshotValues(previous => ({ ...previous, phone: "" }));
                    setPhoneClaim(null);
                    setEmailAuthorizedPhone(null);
                    setNotice("Phone removed. Your history stays with your account.");
                    onSaved?.();
                  }} /></div>
                  {!phoneOnly ? (
                    <>
                      <div className="settings-profile-legal grid gap-2 border-b border-zinc-100 px-4 py-3">
                        <span className="text-sm font-semibold">
                          <WorkspaceText text="Legal name" />
                        </span>
                        <div className="settings-profile-legal-fields grid grid-cols-2 gap-2">
                          <label className="grid gap-1 text-xs">
                            <WorkspaceText text="Legal first name" />
                            <input
                              className="min-h-11 min-w-0 rounded-md border px-3"
                              autoComplete="given-name"
                              value={values.first_name}
                              placeholder={__vt("First · middle")}
                              onChange={(e) =>
                                updateValue("first_name", e.target.value)
                              }
                            />
                          </label>
                          <label className="grid gap-1 text-xs">
                            <WorkspaceText text="Legal last name" />
                            <input
                              className="min-h-11 min-w-0 rounded-md border px-3"
                              autoComplete="family-name"
                              value={values.last_name}
                              placeholder={__vt("Last")}
                              onChange={(e) =>
                                updateValue("last_name", e.target.value)
                              }
                            />
                          </label>
                        </div>
                      </div>
                      <LanguageSetting />
                      <EditableField
                        label={__vt("Timezone")}
                        name="timezone"
                        onChange={updateValue}
                        value={values.timezone}
                      />
                      <ReadonlyField
                        label={__vt("Created")}
                        value={createdAtLabel}
                      />
                    </>
                  ) : null}
                </div>
              ) : null}
              <div
                className={`settings-personal-profile-actions ${avatarOnly || dialogActions ? "static" : `${styles.actions} sticky bottom-0 z-20`} border-t border-zinc-200 bg-white/95 px-4 py-3 shadow-[0_-10px_30px_rgba(24,24,27,.08)] backdrop-blur`}
              >
                <div className="flex items-center justify-end gap-2">
                  <button
                    className="!min-h-11 rounded-md border border-zinc-300 px-4 text-sm font-semibold text-zinc-950 transition hover:bg-zinc-50 disabled:cursor-wait disabled:opacity-60"
                    disabled={busy}
                    onClick={cancelEdit}
                    type="button"
                  >
                    <WorkspaceText text="Cancel" />
                  </button>
                  <button
                    className="!min-h-11 rounded-md bg-zinc-950 px-5 text-sm font-semibold text-white transition hover:bg-zinc-800 disabled:cursor-wait disabled:opacity-60"
                    disabled={busy}
                    onClick={saveProfile}
                    type="button"
                  >
                    <WorkspaceText
                      text={saving ? "Saving..." : "Save profile"}
                    />
                  </button>
                </div>
              </div>
            </>
          ) : !compact && !phoneOnly ? (
            <dl>
              <ProfileField
                label={__vt("Display name")}
                onEdit={beginEdit}
                value={currentName}
              />
              <ProfileField label={__vt("Email")} value={user.email} />
              <ProfileField
                label={__vt("Phone")}
                onEdit={beginEdit}
                value={values.phone}
              />
              <ProfileField
                label={__vt("Legal name")}
                onEdit={beginEdit}
                value={[values.first_name, values.last_name]
                  .filter(Boolean)
                  .join(" ")}
              />
              <div className="col-span-full">
                <LanguageSetting />
              </div>
              <ProfileField
                label={__vt("Timezone")}
                onEdit={beginEdit}
                value={values.timezone}
              />

              <ProfileField label={__vt("Created")} value={createdAtLabel} />
            </dl>
          ) : null}
        </div>

        {error ? (
          <p
            role="alert"
            className="mt-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800"
          >
            <WorkspaceText text={error} />
          </p>
        ) : null}
        {notice ? (
          <p
            role="status"
            className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800"
          >
            <WorkspaceText text={notice} />
          </p>
        ) : null}

        {emailVerificationOpen ? (
          <VerificationDialogLayer onClose={() => setEmailVerificationOpen(false)} returnFocusRef={verificationTriggerRef} canDismiss={!emailBusy}>
          <div
            className={styles.phoneVerification + " settings-security-dialog settings-compact-v2 settings-personal-dialog"}
            style={{ position: "absolute" }}
            role="dialog"
            aria-modal="true"
            aria-label={__vt("Verify phone change")}
            tabIndex={-1}
          >
            <section className="grid min-h-0 min-w-0 gap-4 overscroll-contain" style={{ maxHeight: "100%" }}>
              <h3>
                <WorkspaceText text="Verify phone change" />
              </h3>
              <p>
                <WorkspaceText text="Verify your account email to change your phone." />{" "}
                <span className="break-all">{user.email}</span>
              </p>
              {!values.phone.trim() ? <p>Saving will remove this number from sign-in and pause messages to it. Your salon history will stay in place.</p> : null}
              {emailSent ? (
                <label className="grid gap-2">
                  <WorkspaceText text="Email code" />
                  <input
                    autoComplete="one-time-code"
                    inputMode="numeric"
                    className="min-h-11 min-w-0 w-full rounded-md border px-3"
                    value={emailCode}
                    onChange={(e) => setEmailCode(e.target.value)}
                  />
                </label>
              ) : null}
              {error ? <p role="alert">{error}</p> : null}
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={emailBusy}
                  className="settings-button settings-personal-text-action min-h-11 rounded-md border px-4"
                  onClick={() => {
                    setEmailVerificationOpen(false);
                    setEmailSent(false);
                    setEmailCode("");
                  }}
                >
                  <WorkspaceText text="Cancel" />
                </button>
                <button
                  type="button"
                  disabled={emailBusy || (emailSent && !emailCode.trim())}
                  className="settings-button settings-primary-button min-h-11 rounded-md border px-4"
                  onClick={() => void authorizeEmail()}
                >
                  <WorkspaceText
                    text={
                      emailBusy
                        ? "Please wait…"
                        : emailSent
                          ? "Verify"
                          : "Send email code"
                    }
                  />
                </button>
              </div>
            </section>
          </div>
          </VerificationDialogLayer>
        ) : null}
        {phoneVerificationClaim ? (
          <PhoneVerificationDialog
            conflict={conflict}
            busy={busy}
            claim={phoneVerificationClaim}
            code={phoneOtpCode}
            error={phoneOtpError}
            notice={phoneOtpNotice}
            onClose={closePhoneVerificationDialog}
            onCodeChange={updatePhoneOtpCode}
            onSend={sendPhoneOtp}
            onVerify={verifyPhoneOtp}
            returnFocusRef={verificationTriggerRef}
            resendWaitSeconds={resendWaitSeconds}
            sending={phoneOtpSending}
            sent={phoneOtpSent}
            successMessage={__vt(phoneOtpSuccessMessage)}
            verifying={phoneOtpVerifying}
          />
        ) : null}
      </section>
    </div>
  );
}
