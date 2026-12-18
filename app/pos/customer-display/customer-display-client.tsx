"use client";
import { useCheckInServiceOptions } from '@/lib/customer-checkin-services-preference';
import { checkInServiceVisible, normalizeCheckInServiceOptions, type CheckInServiceOptions } from '@/lib/customer-checkin-services';
import { PortableGlassTheme, usePortableGlassEligible } from "@/components/portable-glass-theme";
import { CustomerAppearanceButton } from "./customer-appearance-button";
import { PortableTouchKeyboard } from "@/app/pos/portable/touch-keyboard";
import { useSupplementalKeyboard } from "@/lib/portable-keyboard-preference";
import { SalonName, SalonIdentityContext } from "@/components/salon-member-badge";

import { GiftCustomerControl } from "@/components/gift-card/pos-gift-card";
import { VisitRewards } from "@/components/rewardlumi/visit-rewards";
import { CustomerCheckoutHeader, CustomerCheckoutReceipt, CustomerCheckoutTip as TipPanel, type TipReceiptScope } from "./customer-checkout";
import { completedCustomerCheckoutView } from "@/lib/customer-checkout-view";
import type { RewardView } from "@/types/rewardlumi";
import type { GiftSession } from "@/types/gift-card";
import { useNativeDialogNavigation } from "@/components/overlay-dismissal";
import { useTransientOverlay } from "@/components/overlay-dismissal";
import "./customer-display-responsive.css";
import { CustomerIdleScreen } from "./customer-idle-screen";
import { ReportedCheckInPanel } from "./reported-check-in-panel";
import type { ReportedCheckInCompleteResult } from "@/lib/reported-check-in-types";
import { CUSTOMER_DISPLAY_APPEARANCE_CHANGED } from "@/lib/customer-display-preferences";
import { createKioskRequestGuard } from "@/lib/kiosk-request-guard";
import { AccountSelectionPanel as CustomerIdentityChoices } from "./check-in-panels";
import type { CustomerIdentityChoice } from "@/types/customer-identity";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { CheckinReceiptPanel, type CheckinReceiptIssuer } from "./checkin-receipt-panel";
import { CheckInConfirmationPanel, ServiceSelectionPanel } from "./check-in-panels";
import { CustomerRelayEntry } from "@/app/service-relay/customer-relay";
import { notifyWaitingChanged } from "@/lib/portable-waiting";
import {usePosResourceRefresh} from '@/lib/pos-workspace-sync';

/* eslint-disable @next/next/no-img-element */

import type { CSSProperties, KeyboardEvent } from "react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { browserFullscreenSupported } from "@/lib/portable-fullscreen";
import {
  confirmCustomerDisplayLiveDraftTip,
  createLiveDraftCustomer,
  getCustomerDisplayLiveDraftTipOptions,
  getPosLiveDraft,
  resetCustomerDisplayCompletedDraft,
  saveCustomerDisplayRequestedServices,
  searchCustomerDisplayLiveDraftCustomers,
  submitCustomerDisplayPhone,
  type CustomerDisplayPhoneResult,
  type CustomerDisplayTipOption,
} from "@/app/pos/actions";
import { QrCodeTile } from "@/components/qr-code-tile";
import { connectLocalReceipt, requestLocalReceiptTip, requestLocalReceiptCustomer, dismissLocalReceipt, localReceiptSnapshot, type LocalReceiptPreview, publishLocalDisplaySnapshot, subscribeLocalDisplay } from "@/lib/pos-local-display";
import type { PairedDisplayTransport } from "@/lib/portable-workstation-client";
import {
  getPosLiveDraftRealtimeChannel,
  POS_LIVE_DRAFT_BROADCAST_EVENT,
  type PosLiveDraftBroadcastPayload,
} from "@/lib/pos-live-draft-realtime";
import {
  DEFAULT_CUSTOMER_DISPLAY_PROMO_SLIDE_URL,
  DEFAULT_CUSTOMER_DISPLAY_RECEIPT_BACKGROUND_URL,
} from "@/lib/pos-display-default-assets";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import type {
  PosLiveDraftCustomer,
  PosLiveDraftView,
} from "@/types/pos-desk";
import type { CustomerVisitRequestedService } from "@/types/customer-visit";

export type CustomerDisplaySettings = {
  appDownloadUrl: string;
  customerBackgroundImageUrl: string | null;
  customerLeftAdImageUrl: string | null;
  customerLeftAdText: string;
  customerPromoBody: string;
  customerPromoTitle: string;
  customerRightAdImageUrl: string | null;
  customerRightAdText: string;
  customerShowBarcode: boolean;
  customerShowCustomerName: boolean;
  customerShowReceiptStatus: boolean;
  customerShowSalonName: boolean;
  customerShowServiceName: boolean;
  customerShowStaffName: boolean;
  salonLogoUrl: string | null;
  salonName: string | null;
  tipSuggestions: number[];
};

type ConnectionState = "connected" | "connecting" | "reconnecting";
type DisplayMode =
  | "attract"
  | "checkin"
  | "completed"
  | "phone"
  | "profile"
  | "service_select"
  | "tip";
type TipOption = CustomerDisplayTipOption;
type CheckInState = Extract<CustomerDisplayPhoneResult, { mode: "check_in" }>;
type CustomerDisplayService = CustomerVisitRequestedService;

const CHECKIN_SUCCESS_RESET_MS = 5500;

const PHONE_KEYPAD_STYLE = {
  "--customer-display-key-size": "clamp(80px, min(9.6vh, 6.8vw), 94px)",
  gridTemplateColumns: "repeat(3, var(--customer-display-key-size))",
} as CSSProperties;

const PHONE_KEY_BASE_STYLE = {
  aspectRatio: "1 / 1",
  border: "1px solid #e7e5e4",
  boxShadow: "0 10px 24px rgba(24, 24, 27, 0.08)",
  color: "#09090b",
  fontSize: "30px",
  fontVariantNumeric: "tabular-nums",
  height: "var(--customer-display-key-size)",
  touchAction: "manipulation",
  width: "var(--customer-display-key-size)",
} as CSSProperties;

const PHONE_DIGIT_KEY_STYLE = {
  ...PHONE_KEY_BASE_STYLE,
  backgroundColor: "#fafaf9",
} as CSSProperties;

const PHONE_SECONDARY_KEY_STYLE = {
  ...PHONE_KEY_BASE_STYLE,
  backgroundColor: "#f4f4f5",
  border: "1px solid #e4e4e7",
  boxShadow: "0 10px 22px rgba(24, 24, 27, 0.06)",
  color: "#27272a",
} as CSSProperties;

const PHONE_DISABLED_KEY_STYLE = {
  ...PHONE_KEY_BASE_STYLE,
  backgroundColor: "#f4f4f5",
  border: "1px solid #e4e4e7",
  boxShadow: "none",
  color: "#a1a1aa",
} as CSSProperties;

const RECEIPT_PANEL_STYLE = {
  gap: "clamp(8px, 1.2vh, 12px)",
  gridTemplateRows: "auto auto minmax(0, 1fr) auto auto",
  padding: "clamp(14px, 1.8vh, 20px)",
} as CSSProperties;

const RECEIPT_HEADER_STYLE = {
  paddingBottom: "clamp(8px, 1.2vh, 14px)",
} as CSSProperties;

const RECEIPT_TITLE_STYLE = {
  fontSize: "clamp(32px, 4.1vh, 48px)",
  lineHeight: "1.04",
} as CSSProperties;

const RECEIPT_TOTAL_STYLE = {
  fontSize: "clamp(30px, 3.9vh, 48px)",
  lineHeight: "1",
} as CSSProperties;

const RECEIPT_LINES_SECTION_STYLE = {
  gridTemplateRows: "auto minmax(0, 1fr)",
} as CSSProperties;

const RECEIPT_COLUMNS_STYLE = {
  gridTemplateColumns:
    "minmax(0, 1fr) clamp(108px, 10vw, 140px)",
} as CSSProperties;

const RECEIPT_COLUMN_HEADER_STYLE = {
  ...RECEIPT_COLUMNS_STYLE,
  minHeight: "32px",
} as CSSProperties;

const RECEIPT_LINE_REGION_STYLE = {
  alignContent: "start",
  gridAutoRows: "auto",
  overscrollBehaviorY: "contain",
  scrollbarWidth: "thin",
  WebkitOverflowScrolling: "touch",
} as CSSProperties;

const RECEIPT_LINE_ROW_STYLE = {
  ...RECEIPT_COLUMNS_STYLE,
  maxHeight: "54px",
  minHeight: "46px",
} as CSSProperties;

const RECEIPT_ITEM_TEXT_STYLE = {
  fontSize: "16px",
  lineHeight: "1.1",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
} as CSSProperties;

const RECEIPT_SUMMARY_STYLE = {
  gap: "6px",
  padding: "10px 16px",
} as CSSProperties;

const RECEIPT_FOOTER_STYLE = {
  paddingTop: "clamp(8px, 1.2vh, 14px)",
} as CSSProperties;

function formatMoney(amount: number) {
  return new Intl.NumberFormat("en-US", {
    currency: "USD",
    style: "currency",
  }).format(amount);
}

function formatTipMoney(amount: number) {
  return new Intl.NumberFormat("en-US", {
    currency: "USD",
    style: "currency",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(amount);
}

function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function digitsOnly(value: string) {
  return value.replace(/\D/g, "");
}

function localPhoneKey(value: string | null | undefined) {
  const digits = digitsOnly(value ?? "");
  return digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
}

function formatPhoneDisplay(value: string) {
  const digits = digitsOnly(value).slice(0, 11);
  const localDigits = localPhoneKey(digits);
  const area = localDigits.slice(0, 3);
  const prefix = localDigits.slice(3, 6);
  const line = localDigits.slice(6, 10);

  if (line) {
    return `(${area}) ${prefix}-${line}`;
  }

  if (prefix) {
    return `(${area}) ${prefix}`;
  }

  if (area) {
    return `(${area}`;
  }

  return "";
}

function maskPhone(value: string | null | undefined) {
  const localDigits = localPhoneKey(value);
  const lastFour = localDigits.slice(-4);

  return lastFour ? `***-***-${lastFour}` : "Phone confirmed";
}

function isUsPhoneCandidate(value: string) {
  const digits = digitsOnly(value);
  return digits.length === 10 || (digits.length === 11 && digits.startsWith("1"));
}

function getRequestId() {
  return crypto.randomUUID();
}

function getInitials(value: string | null | undefined) {
  const words = (value ?? "Salon")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2);

  return (words.map((word) => word[0]).join("") || "S").toUpperCase();
}

function getFirstName(value: string | null | undefined) {
  return value?.trim().split(/\s+/).filter(Boolean)[0] ?? "";
}

function hasMeaningfulReceipt(liveDraft: PosLiveDraftView | null) {
  if (!liveDraft || liveDraft.status !== "draft") {
    return false;
  }

  return (
    liveDraft.staff_lines.length > 0 ||
    liveDraft.subtotal > 0 ||
    liveDraft.discount > 0 ||
    liveDraft.tax > 0 ||
    liveDraft.tip > 0 ||
    liveDraft.total > 0 ||
    liveDraft.total_before_tip > 0
  );
}

function isEmptyDraft(liveDraft: PosLiveDraftView | null) {
  return (
    Boolean(liveDraft) &&
    liveDraft?.status === "draft" &&
    !liveDraft.customer &&
    !hasMeaningfulReceipt(liveDraft)
  );
}

function getTipBase(liveDraft: PosLiveDraftView | null) {
  if (!liveDraft) {
    return 0;
  }

  if (liveDraft.total_before_tip > 0) {
    return liveDraft.total_before_tip;
  }

  return Math.max(0, liveDraft.total - liveDraft.tip);
}

function getTipOptions(settings: CustomerDisplaySettings, liveDraft: PosLiveDraftView | null) {
  const base = getTipBase(liveDraft);
  const percentages = settings.tipSuggestions
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value) && value > 0)
    .slice(0, 4);
  const source = percentages.length > 0 ? percentages : [15, 18, 20];

  return source.map((percentage) => ({
    amount: roundMoney((base * percentage) / 100),
    percentage,
  }));
}

function FullscreenIcon() {
  return (
    <svg aria-hidden="true" className="h-5 w-5" fill="none" viewBox="0 0 24 24">
      <path
        d="M8 4H4v4m12-4h4v4M8 20H4v-4m16 0v4h-4"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
      />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg aria-hidden="true" className="h-5 w-5" fill="none" viewBox="0 0 24 24">
      <path
        d="m5 12 4 4L19 6"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2.5"
      />
    </svg>
  );
}

function BackspaceIcon() {
  return (
    <svg aria-hidden="true" className="h-5 w-5" fill="none" viewBox="0 0 24 24">
      <path
        d="M20 6H9l-6 6 6 6h11V6Zm-7 4 4 4m0-4-4 4"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
      />
    </svg>
  );
}

const subscribeFullscreenSupport = () => () => {};
const customerFullscreenSupported = () => typeof window !== "undefined" && Boolean((window as Window & { kingposDisplay?: unknown }).kingposDisplay || browserFullscreenSupported());
const serverFullscreenSupported = () => false;
function FullscreenButton({
  hidden,
  onClick,
}: {
  hidden: boolean;
  onClick: () => void;
}) {
  const __vt = useWorkspaceTranslation();
  const supported = useSyncExternalStore(subscribeFullscreenSupport, customerFullscreenSupported, serverFullscreenSupported);
  if (!supported) return null;

  return (
    <button
      aria-label={__vt(hidden ? "Exit full view" : "Enter full view")}
      className="absolute right-4 top-4 z-40 grid h-12 w-12 place-items-center rounded-lg border border-white/40 bg-white/90 text-zinc-800 opacity-40 shadow-lg backdrop-blur transition hover:bg-white hover:opacity-100 focus-visible:opacity-100"
      data-customer-display-fullscreen-button
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      onPointerDown={(event) => event.stopPropagation()}
      title={__vt(hidden ? "Exit full view" : "Enter full view")}
      type="button"
    >
      <FullscreenIcon />
    </button>
  );
}

function SalonBrand({
  logoUrl,
  name,
  showName,
  tone = "light",
}: {
  logoUrl: string | null;
  name: string | null;
  showName: boolean;
  tone?: "dark" | "light";
}) {
  const __vt = useWorkspaceTranslation();

  const displayName = name?.trim() || "Your salon";
  const isLight = tone === "light";

  return (
    <div className="flex min-w-0 items-center gap-3">
      <div
        className={[
          "grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-lg border shadow-sm",
          isLight ? "border-white/30 bg-white/95" : "border-zinc-200 bg-white",
        ].join(" ")}
      >
        {logoUrl ? (
          <img
            alt={__vt(`${displayName} logo`)}
            className="h-full w-full object-cover"
            src={logoUrl}
          />
        ) : (
          <span className="text-lg font-semibold text-teal-800">
            {getInitials(displayName)}
          </span>
        )}
      </div>
      {showName ? (
        <div className="min-w-0">
          <p
            className={[
              "truncate text-sm font-medium",
              isLight ? "text-white/70" : "text-zinc-500",
            ].join(" ")}
          >
            <WorkspaceText text="Welcome to" />
          </p>
          <p
            className={[
              "truncate text-2xl font-semibold leading-tight",
              isLight ? "text-white" : "text-zinc-950",
            ].join(" ")}
          >
            <SalonName name={displayName}/>
          </p>
        </div>
      ) : null}
    </div>
  );
}

function ReylumiCornerLogo({
  behindPanels = false,
}: {
  behindPanels?: boolean;
}) {
  const __vt = useWorkspaceTranslation();

  return (
    <div
      className={[
        "pointer-events-none absolute",
        behindPanels ? "z-0 opacity-70" : "z-30 opacity-90",
      ].join(" ")}
      data-customer-display-reylumi-logo
      style={{
        bottom: "max(1rem, env(safe-area-inset-bottom))",
        right: "max(1rem, env(safe-area-inset-right))",
      }}
    >
      <img
        alt={__vt("Reylumi")}
        className="h-auto w-24 object-contain drop-shadow-lg sm:w-28"
        src="/brand/reylumi-logo-horizontal.png"
      />
    </div>
  );
}

function PhoneKeypad({
  disabled,
  onChange,
  value,
}: {
  disabled: boolean;
  onChange: (value: string) => void;
  value: string;
}) {
  const __vt = useWorkspaceTranslation();

  const digits = digitsOnly(value);
  const digitKeys = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];
  const digitButtonClass =
    "grid shrink-0 select-none place-items-center rounded-full border border-stone-200 bg-stone-50 text-3xl font-semibold tabular-nums text-zinc-950 shadow-lg outline-none transition duration-150 active:translate-y-px active:scale-95 active:shadow-sm disabled:cursor-not-allowed disabled:border-zinc-200 disabled:bg-zinc-100 disabled:text-zinc-300 focus-visible:border-teal-700 focus-visible:ring-4 focus-visible:ring-teal-700/20";
  const secondaryButtonClass =
    "grid shrink-0 select-none place-items-center rounded-full border border-zinc-200 bg-zinc-100 text-3xl font-semibold tabular-nums text-zinc-800 shadow-md outline-none transition duration-150 active:translate-y-px active:scale-95 active:shadow-sm disabled:cursor-not-allowed disabled:bg-zinc-100 disabled:text-zinc-300 focus-visible:border-teal-700 focus-visible:ring-4 focus-visible:ring-teal-700/20";

  function appendDigit(digit: string) {
    if (disabled || digits.length >= 11) {
      return;
    }

    onChange(`${digits}${digit}`);
  }

  return (
    <div
      className="mx-auto grid justify-center gap-3"
      data-customer-display-keypad-panel
      style={PHONE_KEYPAD_STYLE}
    >
      {digitKeys.map((digit) => (
        <button
          aria-label={__vt(`Digit ${digit}`)}
          className={digitButtonClass}
          disabled={disabled}
          key={digit}
          onClick={() => appendDigit(digit)}
          style={disabled ? PHONE_DISABLED_KEY_STYLE : PHONE_DIGIT_KEY_STYLE}
          type="button"
        >
          {digit}
        </button>
      ))}
      <button
        aria-label={__vt("Clear")}
        className={secondaryButtonClass}
        disabled={disabled || digits.length === 0}
        onClick={() => onChange("")}
        style={
          disabled || digits.length === 0
            ? PHONE_DISABLED_KEY_STYLE
            : PHONE_SECONDARY_KEY_STYLE
        }
        type="button"
      >
        <span className="customer-key-clear-short">C</span><span className="customer-key-clear-long"><WorkspaceText text="Clear" /></span>
      </button>
      <button
        aria-label={__vt("Digit 0")}
        className={digitButtonClass}
        disabled={disabled}
        onClick={() => appendDigit("0")}
        style={disabled ? PHONE_DISABLED_KEY_STYLE : PHONE_DIGIT_KEY_STYLE}
        type="button"
      >
        0
      </button>
      <button
        aria-label={__vt("Backspace")}
        className={secondaryButtonClass}
        disabled={disabled || digits.length === 0}
        onClick={() => onChange(digits.slice(0, -1))}
        style={
          disabled || digits.length === 0
            ? PHONE_DISABLED_KEY_STYLE
            : PHONE_SECONDARY_KEY_STYLE
        }
        type="button"
      >
        <BackspaceIcon />
      </button>
    </div>
  );
}

function PhoneEntryPanel({
  customerResults,
  customerStatus,
  disabled,
  isCustomerPending,
  isSearching,
  onConfirmCustomer,
  onPhoneInput,
  onSkipToTip,
  onSubmitPhone,
  phoneInput,
  showTipShortcut,
}: {
  customerResults: PosLiveDraftCustomer[];
  customerStatus: string | null;
  disabled: boolean;
  isCustomerPending: boolean;
  isSearching: boolean;
  onConfirmCustomer: (customer: PosLiveDraftCustomer) => void;
  onPhoneInput: (value: string) => void;
  onSkipToTip: () => void;
  onSubmitPhone: () => void;
  phoneInput: string;
  showTipShortcut: boolean;
}) {
  const __vt = useWorkspaceTranslation();

  const formattedPhone = formatPhoneDisplay(phoneInput);

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (disabled) {
      return;
    }

    if (/^\d$/.test(event.key)) {
      event.preventDefault();
      onPhoneInput(`${digitsOnly(phoneInput)}${event.key}`);
      return;
    }

    if (event.key === "Backspace") {
      event.preventDefault();
      onPhoneInput(digitsOnly(phoneInput).slice(0, -1));
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      onSubmitPhone();
    }
  }

  return (
    <section
      className="flex h-full min-h-0 flex-col bg-stone-50/95 p-5"
      data-customer-display-interaction-panel
      data-customer-display-phone
    >
      <div>
        <h2 className="text-3xl font-semibold leading-tight text-zinc-950">
          <WorkspaceText text="Welcome in" />
        </h2>
        <p className="mt-2 text-sm font-medium leading-6 text-zinc-500">
          <WorkspaceText text="Enter your phone number to check in." />
        </p>
      </div>

      <label className="mt-5 block">
        <span className="sr-only"><WorkspaceText text="Phone" /></span>
        <div
          className="grid min-h-16 items-center gap-3 rounded-2xl border border-stone-200 bg-white/85 px-4 shadow-inner transition focus-within:border-teal-700 focus-within:ring-4 focus-within:ring-teal-700/10"
          style={{ gridTemplateColumns: "minmax(0, 1fr) auto" }}
        >
          <input
            aria-label={__vt("Phone")}
            autoFocus
            className="min-w-0 bg-transparent text-3xl font-semibold tabular-nums text-zinc-950 outline-none placeholder:text-zinc-400"
            disabled={disabled}
            inputMode="tel"
            onChange={(event) => onPhoneInput(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={__vt("(xxx) xxx-xxxx")}
            readOnly
            value={formattedPhone}
          />
          <button
            aria-label={__vt("Confirm phone number")}
            className="customer-phone-inline-confirm grid h-12 w-12 shrink-0 place-items-center rounded-full bg-teal-700 text-white shadow-lg transition active:translate-y-px active:scale-95 disabled:cursor-not-allowed disabled:bg-zinc-300 disabled:shadow-none focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-teal-700/20"
            disabled={disabled || digitsOnly(phoneInput).length < 4}
            onClick={onSubmitPhone}
            type="button"
          >
            <CheckIcon />
          </button>
        </div>
      </label>

      <div className="mt-5 flex justify-center">
        <PhoneKeypad
          disabled={disabled || isCustomerPending}
          onChange={onPhoneInput}
          value={phoneInput}
        />
      </div>

      <button className="customer-phone-continue" type="button" disabled={disabled || isCustomerPending || digitsOnly(phoneInput).length < 4} onClick={onSubmitPhone}><WorkspaceText text="Continue" /> <span aria-hidden="true">→</span></button>
      <p className="customer-phone-privacy"><WorkspaceText text="Your number helps us find your profile." /></p>
      {showTipShortcut ? (
        <button
          className="mt-4 min-h-14 rounded-2xl bg-zinc-950 px-4 text-lg font-semibold text-white shadow-lg transition active:translate-y-px active:scale-95 disabled:cursor-not-allowed disabled:bg-zinc-300 disabled:shadow-none focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-zinc-950/20"
          disabled={disabled || isCustomerPending}
          onClick={onSkipToTip}
          type="button"
        >
          <WorkspaceText text="Tip" />
        </button>
      ) : null}

      <div className="mt-4 grid min-h-20 content-start gap-2" data-customer-display-phone-results>
        {isSearching ? (
          <p className="rounded-lg bg-zinc-100 px-3 py-2 text-sm font-medium text-zinc-600">
            <WorkspaceText text="Searching" />
          </p>
        ) : null}
        {customerStatus ? (
          <p className="rounded-lg bg-zinc-100 px-3 py-2 text-sm font-medium text-zinc-600">
            <WorkspaceText text={customerStatus} />
          </p>
        ) : null}
        {customerResults.length > 0 ? (
          <div className="grid gap-2">
            {customerResults.slice(0, 2).map((customer) => (
              <button
                className="min-h-12 rounded-lg border border-zinc-200 bg-white px-3 text-left transition hover:border-teal-400 disabled:cursor-not-allowed disabled:opacity-60"
                disabled={isCustomerPending || !customer.id}
                key={customer.id}
                onClick={() => onConfirmCustomer(customer)}
                type="button"
              >
                <span className="block truncate font-semibold text-zinc-950">
                  {getFirstName(customer.name) || "Guest"}
                </span>
                <span className="block text-sm text-zinc-500">
                  {maskPhone(customer.phone)}
                </span>
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}

function ProfileCreationPanel({
  hidden = false,
  nameCheck = false,
  customerStatus,
  disabled,
  isPending,
  nameInput,
  onBack,
  onNameInput,
  onSubmit,
  phone,
}: {
  hidden?: boolean;
  nameCheck?: boolean;
  customerStatus: string | null;
  disabled: boolean;
  isPending: boolean;
  nameInput: string;
  onBack: () => void;
  onNameInput: (value: string) => void;
  onSubmit: () => void;
  phone: string;
}) {
  const __vt = useWorkspaceTranslation();
  const customerKeyboard = useSupplementalKeyboard("customer");

  if (hidden) return null;
  const nameIsReady = nameInput.trim().length >= (nameCheck ? 1 : 2);

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      onSubmit();
    }
  }

  return (
    <section
      className={`grid h-full min-h-0 gap-4 bg-stone-50/95 p-5 ${nameCheck ? "overflow-y-auto" : ""}`}
      data-customer-display-create-profile
      data-customer-display-interaction-panel
      style={{ gridTemplateRows: nameCheck ? "auto auto minmax(min-content, 1fr) auto" : "auto auto minmax(0, 1fr) auto" }}
    >
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold uppercase text-teal-700">
            <WorkspaceText text={nameCheck ? "Confirm name" : "New profile"} />
          </p>
          <h2 className="mt-1 text-3xl font-semibold leading-tight text-zinc-950">
            <WorkspaceText text={nameCheck ? "Enter your name" : "Enter customer name"} />
          </h2>
          <p className="mt-2 text-sm font-medium text-zinc-500">
            {maskPhone(phone)}
          </p>
        </div>
        <button
          className="min-h-11 shrink-0 rounded-xl border border-stone-200 bg-white/80 px-3 text-sm font-semibold text-zinc-700 shadow-sm transition active:translate-y-px disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-teal-700/15"
          disabled={disabled || isPending}
          onClick={onBack}
          type="button"
        >
          <WorkspaceText text="Back" />
        </button>
      </div>

      <label className="block">
        <span className="sr-only"><WorkspaceText text="Customer name" /></span>
        <input
          aria-label={__vt("Customer name")}
          autoComplete="name"
          data-touch-keyboard-type="name"
          data-touch-keyboard-native-mode="text"
          inputMode={customerKeyboard ? "none" : "text"}
          autoFocus
          className="min-h-16 w-full rounded-2xl border border-stone-200 bg-white/85 px-4 text-2xl font-semibold text-zinc-950 shadow-inner outline-none transition placeholder:text-zinc-400 focus:border-teal-700 focus:bg-white focus:ring-4 focus:ring-teal-700/10"
          disabled={disabled || isPending}
          maxLength={80}
          onChange={(event) => onNameInput(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={__vt(nameCheck ? "Your name" : "First and last name")}
          value={nameInput}
        />
      </label>

      <div className="grid content-center gap-3">
        <p className="rounded-2xl border border-teal-700/10 bg-teal-50/80 px-4 py-3 text-sm font-medium leading-6 text-teal-900">
          <WorkspaceText text={nameCheck ? "Use the name on your Reylumi account." : "Enter your name to find your profile or start a new visit."} />
        </p>
        {customerStatus ? (
          <p className="rounded-xl bg-white/80 px-3 py-2 text-sm font-medium text-zinc-600">
            <WorkspaceText text={customerStatus} />
          </p>
        ) : null}
      </div>

      <button
        className="min-h-14 rounded-2xl bg-teal-700 px-4 font-semibold text-white shadow-lg transition active:translate-y-px active:scale-95 disabled:cursor-not-allowed disabled:bg-zinc-300 disabled:shadow-none focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-teal-700/20"
        disabled={disabled || isPending || !nameIsReady}
        onClick={onSubmit}
        type="button"
      >
        {isPending ? nameCheck ? "Checking" : "Creating" : <WorkspaceText text="Continue" />}
      </button>
    </section>
  );
}

function MoneyKeypad({
  disabled,
  onChange,
  value,
}: {
  disabled: boolean;
  onChange: (value: string) => void;
  value: string;
}) {
  const __vt = useWorkspaceTranslation();

  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];
  const buttonClass =
    "grid min-h-14 place-items-center rounded-lg border border-zinc-200 bg-white text-xl font-semibold text-zinc-950 transition hover:border-teal-400 hover:bg-teal-50 disabled:cursor-not-allowed disabled:bg-zinc-100 disabled:text-zinc-300";

  function appendDigit(digit: string) {
    if (disabled || value.length >= 6) {
      return;
    }

    onChange(`${value}${digit}`);
  }

  return (
    <div className="grid grid-cols-3 gap-2" data-customer-display-money-keypad role="group" aria-label={`${__vt("Custom tip keypad")}: ${formatTipMoney(Number(value || 0))}`}>
      {keys.map((digit) => (
        <button
          aria-label={__vt(`Custom tip digit ${digit}`)}
          className={buttonClass}
          disabled={disabled}
          key={digit}
          onClick={() => appendDigit(digit)}
          type="button"
        >
          {digit}
        </button>
      ))}
      <button
        aria-label={__vt("Clear custom tip")}
        className={buttonClass}
        disabled={disabled || value.length === 0}
        onClick={() => onChange("")}
        type="button"
      >
        C
      </button>
      <button
        aria-label={__vt("Custom tip digit 0")}
        className={buttonClass}
        disabled={disabled}
        onClick={() => appendDigit("0")}
        type="button"
      >
        0
      </button>
      <button
        aria-label={__vt("Delete custom tip digit")}
        className={buttonClass}
        disabled={disabled || value.length === 0}
        onClick={() => onChange(value.slice(0, -1))}
        type="button"
      >
        <BackspaceIcon />
      </button>
      <button type="button" className={`${buttonClass} col-span-3`} aria-label={__vt("Custom tip decimal")} disabled={disabled || value.includes(".")} onClick={() => onChange(value ? `${value}.` : "0.")}>.</button>
    </div>
  );
}

function safeAppDownloadUrl(value: string) {
  const trimmed = value.trim();

  if (!trimmed) {
    return null;
  }

  try {
    const url = new URL(trimmed);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

function CustomerAppDownloadCard({ appDownloadUrl }: { appDownloadUrl: string }) {
  const __vt = useWorkspaceTranslation();

  return (
    <aside
      className="grid w-[clamp(132px,13vw,156px)] justify-items-center gap-1.5 bg-white/86 p-2.5 text-center"
      data-customer-display-download-card
      data-customer-display-download-url={appDownloadUrl}
    >
      <div className="flex items-center gap-1.5">
        <img
          alt={__vt("")}
          aria-hidden="true"
          className="h-5 w-5 shrink-0"
          src="/brand/reylumi-favicon.png"
        />
        <p className="text-sm font-semibold leading-tight text-zinc-950">
          <WorkspaceText text="Get Reylumi" />
        </p>
      </div>
      <QrCodeTile
        ariaLabel="Reylumi app download QR code"
        className="aspect-square w-[clamp(88px,8vw,108px)] rounded-lg bg-white p-2 shadow-sm"
        dataKind="download"
        fallbackClassName="grid aspect-square w-[clamp(88px,8vw,108px)] place-items-center rounded-lg border border-dashed border-zinc-300 bg-white p-2 text-center text-[10px] font-medium text-zinc-500"
        fallbackMessage="Download link is too long."
        valueToEncode={appDownloadUrl}
      />
      <p className="text-[11px] font-medium leading-tight text-zinc-500">
        <WorkspaceText text="Scan to download the app." />
      </p>
    </aside>
  );
}

function TransactionSummaryContent({
  connectionState,
  displayMode,
  identityLabel,
  liveDraft,
  settings,
}: {
  connectionState: ConnectionState;
  displayMode: DisplayMode;
  identityLabel: string;
  liveDraft: PosLiveDraftView | null;
  settings: CustomerDisplaySettings;
}) {
  const __vt = useWorkspaceTranslation();

  const lines = liveDraft?.staff_lines ?? [];
  const appDownloadUrl = safeAppDownloadUrl(settings.appDownloadUrl);
  const showAppDownloadCard = displayMode === "tip" && Boolean(appDownloadUrl);
  const showWaiting = !hasMeaningfulReceipt(liveDraft);
  const connectionLabel =
    connectionState === "connected"
      ? "Connected"
      : connectionState === "connecting"
        ? "Connecting"
        : "Reconnecting";
  const statusLabel =
    displayMode === "tip"
      ? "Ready for tip"
      : displayMode === "checkin"
        ? "Checked in"
      : displayMode === "profile"
        ? "Creating profile"
        : connectionLabel;
  const neutralWelcomeLabel = settings.salonName?.trim()
    ? `Welcome to ${settings.salonName.trim()}`
    : "Welcome";
  const showReceiptIdentity = identityLabel !== neutralWelcomeLabel;

  return (
    <section
      className="grid h-full min-h-0 bg-stone-50/95"
      data-customer-display-summary
      style={RECEIPT_PANEL_STYLE}
    >
      <header className="min-w-0">
        <SalonBrand
          logoUrl={settings.salonLogoUrl}
          name={settings.salonName}
          showName={settings.customerShowSalonName}
          tone="dark"
        />
      </header>

      <div
        className="flex min-w-0 items-end justify-between gap-4 border-b border-stone-200"
        style={RECEIPT_HEADER_STYLE}
      >
        <div className="min-w-0">
          {showReceiptIdentity ? (
            <p className="truncate text-lg font-semibold text-zinc-700">
              {identityLabel}
            </p>
          ) : null}
          <h1
            className="mt-1 text-4xl font-semibold text-zinc-950 lg:text-5xl"
            data-customer-display-receipt-title
            style={RECEIPT_TITLE_STYLE}
          >
            <WorkspaceText text="Your Receipt" />
          </h1>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-sm font-semibold uppercase tracking-normal text-zinc-500">
            <WorkspaceText text="Current total" />
          </p>
          <p
            className="mt-1 text-4xl font-semibold text-teal-800 lg:text-5xl"
            data-customer-display-receipt-total
            style={RECEIPT_TOTAL_STYLE}
          >
            {formatMoney(liveDraft?.total ?? 0)}
          </p>
        </div>
      </div>

      <div
        className="grid min-h-0 gap-0"
        data-customer-display-receipt-section
        style={RECEIPT_LINES_SECTION_STYLE}
      >
        <div
          className="grid items-center gap-3 border-b border-stone-200 text-xs font-semibold uppercase text-zinc-500"
          data-customer-display-receipt-column-header
          style={RECEIPT_COLUMN_HEADER_STYLE}
        >
          <span><WorkspaceText text="Item" /></span>
          <span className="text-right"><WorkspaceText text="Amount" /></span>
        </div>

        {showWaiting ? (
          <div
            className="grid min-h-0 place-items-center overflow-y-auto px-4 text-center"
            data-customer-display-empty-receipt
            style={RECEIPT_LINE_REGION_STYLE}
          >
            <div className="rounded-2xl border border-dashed border-stone-300 bg-white/72 px-5 py-4">
              <p className="text-lg font-semibold text-zinc-600">
                <WorkspaceText text="Waiting for services" />
              </p>
              <p className="mt-1 text-sm font-medium text-zinc-500">
                <WorkspaceText text="Your receipt will update automatically." />
              </p>
            </div>
          </div>
        ) : (
          <div
            className="grid min-h-0 overflow-y-auto pr-1"
            data-customer-display-receipt-lines
            style={RECEIPT_LINE_REGION_STYLE}
          >
            {lines.map((line, index) => {
              const quantity = Math.max(1, line.amountParts?.length ?? 0);
              const label = settings.customerShowServiceName
                ? line.label
                : `Service ${index + 1}`;
              const staffLabel = settings.customerShowStaffName
                ? line.staffName
                : "";
              const itemTitle = [label, staffLabel].filter(Boolean).join(" - ");

              return (
                <div
                  className="grid flex-none items-center gap-3 border-b border-stone-200/75 px-2 py-1.5 last:border-b-0"
                  data-customer-display-receipt-line
                  key={line.id}
                  style={RECEIPT_LINE_ROW_STYLE}
                  title={__vt(`${itemTitle} ${formatMoney(line.amount)}`)}
                >
                  <p
                    className="min-w-0 font-semibold text-zinc-950"
                    data-customer-display-receipt-item
                    style={RECEIPT_ITEM_TEXT_STYLE}
                  >
                    <span data-customer-display-receipt-service>
                      <WorkspaceText text={label} />
                    </span>
                    {staffLabel ? (
                      <>
                        <span aria-hidden="true" className="text-zinc-400">
                          {" "}
                          <WorkspaceText text="&middot;" />{" "}
                        </span>
                        <span
                          className="font-medium text-zinc-500"
                          data-customer-display-receipt-staff
                        >
                          {staffLabel}
                        </span>
                      </>
                    ) : null}
                    {quantity > 1 ? (
                      <span
                        className="font-semibold text-zinc-500"
                        data-customer-display-receipt-quantity
                      >
                        {" "}
                        <WorkspaceText text="&times;" />{quantity}
                      </span>
                    ) : null}
                  </p>
                  <p
                    className="text-right text-base font-semibold tabular-nums text-zinc-950"
                    data-customer-display-receipt-amount
                  >
                    {formatMoney(line.amount)}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div
        className={
          showAppDownloadCard
            ? "grid items-stretch gap-3 lg:grid-cols-[minmax(0,1fr)_auto]"
            : "grid"
        }
        data-customer-display-receipt-lower
      >
        <div
          className="grid gap-1 rounded-2xl border border-stone-200 bg-white/82 text-sm font-semibold text-zinc-700 shadow-inner"
          data-customer-display-totals
          style={RECEIPT_SUMMARY_STYLE}
        >
          <div className="flex items-center justify-between gap-4">
            <span><WorkspaceText text="Subtotal" /></span>
            <span>{formatMoney(liveDraft?.subtotal ?? 0)}</span>
          </div>
          {liveDraft?.discount ? (
            <div className="flex items-center justify-between gap-4 text-zinc-500">
              <span><WorkspaceText text="Discount" /></span>
              <span>-{formatMoney(liveDraft.discount)}</span>
            </div>
          ) : null}
          <div className="flex items-center justify-between gap-4 text-zinc-500">
            <span><WorkspaceText text="Tax" /></span>
            <span>{formatMoney(liveDraft?.tax ?? 0)}</span>
          </div>
          <div className="flex items-center justify-between gap-4 text-zinc-500">
            <span><WorkspaceText text="Tip" /></span>
            <span>{formatMoney(liveDraft?.tip ?? 0)}</span>
          </div>
          <div className="mt-1 flex items-center justify-between gap-4 border-t border-stone-200 pt-2 text-lg text-teal-800">
            <span><WorkspaceText text="Total" /></span>
            <span>{formatMoney(liveDraft?.total ?? 0)}</span>
          </div>
        </div>
        {showAppDownloadCard && appDownloadUrl ? (
          <CustomerAppDownloadCard appDownloadUrl={appDownloadUrl} />
        ) : null}
      </div>

      <footer
        className="flex min-w-0 items-center justify-between gap-4 border-t border-stone-200"
        style={RECEIPT_FOOTER_STYLE}
      >
        <span className="flex min-w-0 items-center gap-2 text-sm font-medium text-zinc-500">
          <img
            alt={__vt("")}
            aria-hidden="true"
            className="h-5 w-auto shrink-0"
            src="/brand/reylumi-favicon.png"
          />
          <span className="truncate"><WorkspaceText text="Secure checkout by Reylumi" /></span>
        </span>
        {settings.customerShowReceiptStatus ? (
          <span className="shrink-0 rounded-xl border border-teal-700/10 bg-teal-50 px-3 py-2 text-sm font-semibold text-teal-800">
            <WorkspaceText text={statusLabel} />
          </span>
        ) : null}
      </footer>
    </section>
  );
}

function TransactionSummary(props: Parameters<typeof TransactionSummaryContent>[0]) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useNativeDialogNavigation(dialogRef);
  const [receiptOpen, setReceiptOpen] = useState(false);
  useTransientOverlay(() => setReceiptOpen(false), receiptOpen);
  const __vt = useWorkspaceTranslation();

  useEffect(() => {
    if (receiptOpen) dialogRef.current?.showModal();
  }, [receiptOpen]);

  // A native dialog keeps the long receipt separate from phone entry, traps
  // focus, supports Escape, and restores focus to the receipt button on close.
  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 900px)");
    const closeOnWideLayout = () => {
      if (desktop.matches) dialogRef.current?.close();
    };
    desktop.addEventListener("change", closeOnWideLayout);
    return () => desktop.removeEventListener("change", closeOnWideLayout);
  }, []);

  return (
    <div className="h-full min-h-0" data-customer-display-receipt-wrapper>
      <div className="h-full min-h-0" data-customer-display-full-receipt>
        <TransactionSummaryContent {...props} />
      </div>
      <div data-customer-display-compact-receipt>
        <div className="min-w-0">
          {props.settings.customerShowSalonName ? (
            <p className="truncate text-sm font-semibold text-zinc-700">
              <SalonName name={props.settings.salonName} />
            </p>
          ) : null}
          <p className="text-xl font-semibold text-teal-800">
            <WorkspaceText text="Total" /> {formatMoney(props.liveDraft?.total ?? 0)}
          </p>
        </div>
        <button
          aria-haspopup="dialog"
          className="min-h-11 shrink-0 rounded-xl border border-stone-200 bg-white px-3 font-semibold text-teal-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-teal-700/20"
          onClick={() => setReceiptOpen(true)}
          type="button"
        >
          <WorkspaceText text="Your Receipt" />
        </button>
      </div>
      <dialog
        aria-label={__vt("Your Receipt")}
        data-customer-display-receipt-dialog
        onClose={() => setReceiptOpen(false)}
        ref={dialogRef}
      >
        {receiptOpen ? (
          <>
            <form method="dialog" className="flex justify-end pb-2">
              <button className="min-h-11 rounded-xl border border-stone-200 px-4 font-semibold" type="submit" autoFocus>
                <WorkspaceText text="Close" />
              </button>
            </form>
            <div className="min-h-0">
              <TransactionSummaryContent {...props} />
            </div>
          </>
        ) : null}
      </dialog>
    </div>
  );
}

function CheckoutShell({
  backgroundImageUrl,
  children,
  connectionState,
  displayMode,
  error,
  identityLabel,
  liveDraft,
  settings,
  reward = null,
  gift = null,
  rewardsAvailable = true,
}: {
  backgroundImageUrl: string;
  children: React.ReactNode;
  connectionState: ConnectionState;
  displayMode: DisplayMode;
  error: string | null;
  identityLabel: string;
  liveDraft: PosLiveDraftView | null;
  settings: CustomerDisplaySettings;
  reward?: RewardView | null;
  gift?: GiftSession | null;
  rewardsAvailable?: boolean;
}) {
  if (displayMode === "tip") return <div className="customer-checkout" data-customer-checkout>
    <div className="customer-checkout-backdrop" aria-hidden="true" style={{ backgroundImage: `url(${backgroundImageUrl})` }} />
    <CustomerCheckoutHeader settings={settings} />
    <main className="customer-checkout-grid" data-customer-display-checkout>
      <CustomerCheckoutReceipt liveDraft={liveDraft} settings={settings} reward={reward} gift={gift} rewardsAvailable={rewardsAvailable} />
      <div className="customer-checkout-action-region" data-customer-display-action-region>{children}</div>
    </main>
    {error && <p className="customer-checkout-error" role="alert"><WorkspaceText text={error} /></p>}
    <p className="customer-checkout-footer">Beauty. Connected. Rewarded.</p>
  </div>;
  return (
    <div className="relative h-full w-full overflow-hidden bg-stone-100">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-cover bg-center opacity-58"
        data-customer-display-receipt-background
        style={{ backgroundImage: `url(${backgroundImageUrl})` }}
      />
      <div
        aria-hidden="true"
        className="absolute inset-0"
        style={{
          background:
            "linear-gradient(135deg, rgba(255,255,255,0.74), rgba(240,253,250,0.58) 48%, rgba(255,247,237,0.56))",
        }}
      />
      <ReylumiCornerLogo behindPanels />
      <div className="relative z-10 grid h-full place-items-center px-4 py-4 sm:px-6 sm:py-6" data-customer-display-checkout-shell>
        <div
          className="grid h-full max-h-[880px] min-h-0 w-full max-w-[1280px] gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(320px,430px)]"
          data-customer-display-checkout
        >
          <TransactionSummary
            connectionState={connectionState}
            displayMode={displayMode}
            identityLabel={identityLabel}
            liveDraft={liveDraft}
            settings={settings}
          />
          <div className="min-h-0" data-customer-display-action-region>{children}</div>
          {error ? (
            <p className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700 lg:col-span-2">
              <WorkspaceText text={error} />
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function CheckInShell({
  backgroundImageUrl,
  children,
  error,
  isFullscreen,
  onFullscreen,
  settings,
}: {
  backgroundImageUrl: string;
  children: React.ReactNode;
  error: string | null;
  isFullscreen: boolean;
  onFullscreen: () => void;
  settings: CustomerDisplaySettings;
}) {
  const __vt = useWorkspaceTranslation();

  return (
    <div className="relative h-full w-full overflow-hidden bg-stone-100">
      <img
        alt={__vt("")}
        aria-hidden="true"
        className="absolute inset-0 h-full w-full object-cover opacity-100"
        data-customer-display-checkin-background
        src={backgroundImageUrl}
      />
      <div
        aria-hidden="true"
        className="absolute inset-0"
        style={{
          background:
            "linear-gradient(135deg, rgba(255,255,255,0.82), rgba(240,253,250,0.7) 50%, rgba(255,247,237,0.58))",
        }}
      />
      <FullscreenButton hidden={isFullscreen} onClick={onFullscreen} />
      <ReylumiCornerLogo behindPanels />
      <div
        className="relative z-10 grid h-full min-h-0 px-4 py-4 sm:px-6 sm:py-6"
        data-customer-display-checkin-shell
        style={{ gridTemplateRows: "auto minmax(0, 1fr) auto" }}
      >
        <header className="flex min-w-0 items-center justify-between gap-4 pr-14">
          <SalonBrand
            logoUrl={settings.salonLogoUrl}
            name={settings.salonName}
            showName={settings.customerShowSalonName}
            tone="dark"
          />
        </header>

        <div className="grid min-h-0 place-items-center py-3">
          <div className="h-full min-h-0 w-full max-w-3xl">{children}</div>
        </div>

        {error ? (
          <p className="mx-auto max-w-3xl rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
            <WorkspaceText text={error} />
          </p>
        ) : (
          <span />
        )}
      </div>
    </div>
  );
}

function CompletedScreen({
  backgroundImageUrl,
  isFullscreen,
  liveDraft,
  onReset,
  onFullscreen,
  resetSeconds,
  gift,
}: {
  backgroundImageUrl: string;
  isFullscreen: boolean;
  liveDraft: PosLiveDraftView | null;
  onReset: () => void;
  onFullscreen: () => void;
  resetSeconds: number | null;
  gift: GiftSession | null;
}) {
  const __vt = useWorkspaceTranslation();

  const firstName = getFirstName(liveDraft?.customer?.name);
  const nameLabel = firstName ? `, ${firstName}` : "";
  const {settled,total:completedTotal}=completedCustomerCheckoutView(liveDraft,gift);

  return (
    <section
      className="relative grid h-full w-full place-items-center overflow-hidden bg-stone-50 px-6 text-center text-zinc-950"
      data-customer-display-completed
      onClick={onReset}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onReset();
        }
      }}
      role="button"
      tabIndex={0}
    >
      <img
        alt={__vt("")}
        aria-hidden="true"
        className="absolute inset-0 h-full w-full object-cover opacity-100"
        src={backgroundImageUrl}
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-br from-white/70 via-white/58 to-orange-50/48"
      />
      <FullscreenButton hidden={isFullscreen} onClick={onFullscreen} />
      <ReylumiCornerLogo />
      <div className="relative z-10 max-w-3xl">
        <p className="text-base font-semibold uppercase text-teal-800">
          <WorkspaceText text="Payment complete" />
        </p>
        <h1 className="mt-4 text-6xl font-semibold leading-tight lg:text-7xl">
          <WorkspaceText text="Thank you" />{nameLabel}!
        </h1>
        <p className="mt-5 text-3xl font-semibold text-zinc-950">
          <WorkspaceText text="Final total" /> {formatMoney(completedTotal/100)}
        </p>
        {settled?.ticketNumber&&<p className="mt-3 text-sm text-zinc-600"><WorkspaceText text="Ticket" /> {settled.ticketNumber}</p>}
        {!!settled?.giftPurchaseCents&&<p className="mt-2 text-base text-stone-700"><WorkspaceText text="Gift card" /> · {formatMoney(settled.giftPurchaseCents/100)}</p>}
        {!!settled?.giftPaidCents&&<p className="mt-2 text-base text-teal-800"><WorkspaceText text="Paid with Gift card" /> · {formatMoney(settled.giftPaidCents/100)}</p>}
        <p className="mx-auto mt-5 max-w-2xl text-xl leading-8 text-zinc-800">
          <WorkspaceText text="We appreciate your visit. Please see our team if you need anything else." />
        </p>
        <p className="mt-6 text-sm font-semibold uppercase text-teal-800">
          <WorkspaceText text="Tap to continue" />
        </p>
        {resetSeconds !== null ? (
          <p className="mt-6 text-sm font-medium text-zinc-600">
            <WorkspaceText text="Resetting in" /> {resetSeconds}s
          </p>
        ) : null}
      </div>
    </section>
  );
}

export function CustomerDisplayClient({
  serviceCatalog,
  settings:initialSettings,
  token,
  initialSnapshot,
  transport,
  showAppearanceSettings = true,
}: {
  serviceCatalog: CustomerDisplayService[];
  settings: CustomerDisplaySettings;
  token: string;
  /** Server-confirmed, scoped paired-device snapshot; ordinary web callers keep the existing live initialization. */
  initialSnapshot?: PosLiveDraftView | null;
  transport?: PairedDisplayTransport;
  /** Paired shells render their accessible Settings control outside interaction gating. */
  showAppearanceSettings?: boolean;
}) {
  const seededSnapshot = initialSnapshot?.token === token ? initialSnapshot : null;
  const issuePairedCheckinReceipt = useMemo<CheckinReceiptIssuer | undefined>(() => transport
    ? (visitId, reprint) => transport.command("checkin.receipt.issue", { visitId, ...(reprint ? { reprint: true } : {}) })
    : undefined, [transport]);
  const [liveDraft, setLiveDraft] = useState<PosLiveDraftView | null>(seededSnapshot);
  const [settings,setSettings]=useState(initialSettings);
  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    async function refresh() {
      try {
        if (transport) { const next = await transport.command<CustomerDisplaySettings>("settings", {}); if (alive && next.salonName) setSettings(next); return; }
        const response = await fetch('/api/pos/customer-display/settings?token='+encodeURIComponent(token), {cache:'no-store', signal:AbortSignal.any([controller.signal,AbortSignal.timeout(8000)])});
        if (response.ok) {const next = await response.json();if (alive && next.salonName) setSettings(next);}
      } catch { /* Keep the last confirmed salon appearance. */ }
    }
    const storage = (event: StorageEvent) => {if(event.key===CUSTOMER_DISPLAY_APPEARANCE_CHANGED)void refresh();};
    window.addEventListener(CUSTOMER_DISPLAY_APPEARANCE_CHANGED,refresh);
    window.addEventListener('storage',storage);
    return () => {alive=false;controller.abort();window.removeEventListener(CUSTOMER_DISPLAY_APPEARANCE_CHANGED,refresh);window.removeEventListener('storage',storage);};
  }, [token, transport]);
  usePosResourceRefresh(liveDraft?.salon_id,'settings',async()=>{
    if (transport) { const next = await transport.command<CustomerDisplaySettings>("settings", {}); if (next.salonName) setSettings(next); return; }
    const response=await fetch('/api/pos/customer-display/settings?token='+encodeURIComponent(token),{cache:'no-store',signal:AbortSignal.timeout(8000)});
    if(response.ok){const next=await response.json();if(next.salonName)setSettings(next);}
  });
  const [connectionState, setConnectionState] =
    useState<ConnectionState>("connecting");
  const [error, setError] = useState<string | null>(null);
  const [phoneInput, setPhoneInput] = useState("");
  const [confirmedPhone, setConfirmedPhone] = useState<string | null>(null);
  const [guestConfirmed, setGuestConfirmed] = useState(false);
  const [isChangingCustomer, setIsChangingCustomer] = useState(false);
  const [createCustomerMode, setCreateCustomerMode] = useState(false);
  const [customerNameInput, setCustomerNameInput] = useState("");
  const [reportedNameCheck, setReportedNameCheck] = useState(false);
  const [reportedAppOnly, setReportedAppOnly] = useState(false);
  const [identityCandidates, setIdentityCandidates] = useState<CustomerIdentityChoice[]>([]);
  const separateCustomerPhone = useRef<string | null>(null);
  const [newCustomerKey, setNewCustomerKey] = useState<string | null>(null);
  const [receiptPrinting, setReceiptPrinting] = useState(false);
  const [checkInState, setCheckInState] = useState<CheckInState | null>(null);
  const glass = usePortableGlassEligible();
  const deviceCheckInOptions = useCheckInServiceOptions();
  const [pairedCheckInOptions,setPairedCheckInOptions] = useState<CheckInServiceOptions|null>(null);
  const checkInOptions = pairedCheckInOptions ?? deviceCheckInOptions;
  const visibleServiceCatalog = useMemo(()=>glass ? serviceCatalog.filter(service=>checkInServiceVisible(service,checkInOptions)) : serviceCatalog,[glass,serviceCatalog,checkInOptions]);
  const [checkInReward, setCheckInReward] = useState<{visitId: string; view: RewardView | null} | null>(null);
  const [serviceSelectionState, setServiceSelectionState] =
    useState<CheckInState | null>(null);
  const [selectedServiceIds, setSelectedServiceIds] = useState<string[]>([]);
  const [customerResults, setCustomerResults] = useState<PosLiveDraftCustomer[]>(
    [],
  );
  const [customerStatus, setCustomerStatus] = useState<string | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [isCustomerPending, setIsCustomerPending] = useState(false);
  const [isServicePending, setIsServicePending] = useState(false);
  const [customTipInput, setCustomTipInput] = useState("");
  const [customTipMode, setCustomTipMode] = useState(false);
  const [isTipPending, setIsTipPending] = useState(false);
  const [resetSeconds, setResetSeconds] = useState<number | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [serverTipOptions, setServerTipOptions] = useState<TipOption[] | null>(
    null,
  );
  const lastSubmittedPhoneRef = useRef("");
  const phoneRequestGuard = useRef(createKioskRequestGuard());
  const serviceRequestGuard = useRef(createKioskRequestGuard());
  const phoneBusyOwner = useRef<object | null>(null);
  const reportedScreenEpoch = useRef(0);
  const serviceBusyOwner = useRef<object | null>(null);
  // Check-in belongs to this customer's visit, not the employee's idle cart.
  const standaloneCheckIn = useRef(false);
  const cancelEntryRequests = useCallback(() => {
    reportedScreenEpoch.current++;
    phoneBusyOwner.current = null; serviceBusyOwner.current = null;
    phoneRequestGuard.current.reset(); serviceRequestGuard.current.reset();
    setIsCustomerPending(false); setIsServicePending(false);
  }, []);
  const phoneEntryEditingRef = useRef(false);
  const [localPreviewMode, setLocalPreviewMode] = useState(false);
  const localPreview = useRef<{ value: LocalReceiptPreview; receivedAt: number } | null>(null);
  const liveDraftRef = useRef<PosLiveDraftView | null>(seededSnapshot);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const serverOffsetRef = useRef(0);
  const lastCustomerInteractionServerMsRef = useRef<number | null>(null);
  const versionRef = useRef<number | null>(seededSnapshot?.version ?? null);
  const completedResetInFlightRef = useRef(false);

  const attractImages = useMemo(() => [settings.customerLeftAdImageUrl ?? DEFAULT_CUSTOMER_DISPLAY_PROMO_SLIDE_URL, settings.customerRightAdImageUrl].filter((value): value is string => Boolean(value)), [settings.customerLeftAdImageUrl, settings.customerRightAdImageUrl]);
  const backgroundImageUrl =
    settings.customerBackgroundImageUrl ??
    DEFAULT_CUSTOMER_DISPLAY_RECEIPT_BACKGROUND_URL;
  const liveDraftCustomer = liveDraft?.customer;
  const checkoutIdentity = `${token}:${liveDraft?.id ?? ""}:${liveDraftCustomer?.id ?? "guest"}:${liveDraft?.customer_version ?? 0}`;
  const [rewardSnapshot, setRewardSnapshot] = useState<{ identity: string; view: RewardView | null } | null>(null);
  const [giftSnapshot, setGiftSnapshot] = useState<{ identity: string; session: GiftSession | null } | null>(null);
  const [rewardsAvailable, setRewardsAvailable] = useState(false);
  const checkoutReward = rewardSnapshot?.identity === checkoutIdentity ? rewardSnapshot.view : null;
  const checkoutGift = giftSnapshot?.identity === checkoutIdentity ? giftSnapshot.session : null;
  const receiveCheckoutReward = useCallback((view: RewardView | null) => setRewardSnapshot({ identity: checkoutIdentity, view }), [checkoutIdentity]);
  const receiveCheckoutGift = useCallback((session: GiftSession | null) => setGiftSnapshot(previous=>!session&&previous?.identity===checkoutIdentity&&previous.session?.status==="completed"?previous:{ identity: checkoutIdentity, session }), [checkoutIdentity]);
  const tipIdentity = useRef(checkoutIdentity);
  useEffect(() => { tipIdentity.current = checkoutIdentity; }, [checkoutIdentity]);
  const tipLock = useRef(false);
  const liveDraftResetAt = liveDraft?.reset_at;
  const liveDraftStatus = liveDraft?.status;
  const checkInFirstName = checkInState?.visit.firstName ?? null;
  const [selectionCatalog,setSelectionCatalog] = useState(visibleServiceCatalog);
  if (selectionCatalog !== visibleServiceCatalog) {
    setSelectionCatalog(visibleServiceCatalog);
    const next = selectedServiceIds.filter(id=>visibleServiceCatalog.some(service=>service.id===id));
    if (next.length !== selectedServiceIds.length) setSelectedServiceIds(next);
  }
  const selectableServiceIds = useMemo(
    () => new Set(visibleServiceCatalog.map((service) => service.id)),
    [visibleServiceCatalog],
  );
  const phoneDigits = digitsOnly(phoneInput);
  const currentServerMs = nowMs + serverOffsetMs;
  const customerInteractionInProgress =
    phoneDigits.length > 0 ||
    isSearching ||
    isCustomerPending ||
    isChangingCustomer ||
    createCustomerMode ||
    Boolean(checkInState) ||
    Boolean(serviceSelectionState) ||
    customerNameInput.trim().length > 0 ||
    customerResults.length > 0;
  const resetAtMs = liveDraftResetAt ? new Date(liveDraftResetAt).getTime() : 0;
  const completedResetActive =
    liveDraftStatus === "closed" &&
    Boolean(liveDraftResetAt) &&
    resetAtMs > currentServerMs;
  const hasCheckoutHandoff =
    liveDraftStatus === "draft" &&
    (Boolean(liveDraft?.customer_handoff_started_at) ||
      hasMeaningfulReceipt(liveDraft));
  const neutralWelcomeLabel = settings.salonName?.trim()
    ? `Welcome to ${settings.salonName.trim()}`
    : "Welcome";
  const liveDraftCustomerKeys = liveDraftCustomer
    ? [liveDraftCustomer.id, localPhoneKey(liveDraftCustomer.phone)].filter(
        (value): value is string => Boolean(value),
      )
    : [];
  const identityLabel = (() => {
    if (checkInState) {
      return `Welcome${checkInFirstName ? `, ${checkInFirstName}` : ""}`;
    }

    if (guestConfirmed) {
      return "Welcome, Guest";
    }

    if (liveDraftCustomer) {
      const profileWasJustCreated =
        customerStatus === "Customer profile created.";
      const prefix =
        profileWasJustCreated ||
        (newCustomerKey && liveDraftCustomerKeys.includes(newCustomerKey))
          ? "Welcome"
          : "Welcome back";

      return `${prefix}, ${getFirstName(liveDraftCustomer.name) || "Guest"}`;
    }

    return neutralWelcomeLabel;
  })();
  const displayMode: DisplayMode = (() => {
    if (completedResetActive) {
      return "completed";
    }

    if (checkInState) {
      return "checkin";
    }

    if (serviceSelectionState) {
      return "service_select";
    }

    if (
      (!liveDraft || isEmptyDraft(liveDraft) || (liveDraft.status === "closed" && !completedResetActive)) &&
      !customerInteractionInProgress
    ) {
      return "attract";
    }

    if (createCustomerMode && (!liveDraftCustomer || isChangingCustomer) && !guestConfirmed) {
      return "profile";
    }

    if (
      hasCheckoutHandoff &&
      (liveDraftCustomer || guestConfirmed) &&
      !isChangingCustomer
    ) {
      return "tip";
    }

    return "phone";
  })();
  const fallbackTipOptions = useMemo(
    () => getTipOptions(settings, liveDraft),
    [liveDraft, settings],
  );
  const tipOptions = localPreviewMode || !serverTipOptions?.length ? fallbackTipOptions : serverTipOptions;
  const rootClass = [
    "customer-display-kiosk-surface relative h-dvh w-dvw touch-manipulation overflow-hidden overscroll-none text-zinc-950",
    "",
  ]
    .filter(Boolean)
    .join(" ");

  const markCustomerInteraction = useCallback(() => {
    lastCustomerInteractionServerMsRef.current =
      Date.now() + serverOffsetRef.current;
  }, []);

  const applySnapshot = useCallback((snapshot: PosLiveDraftView) => {
    if (localPreview.current && Date.now() - localPreview.current.receivedAt < 2000) return;
    if (
      versionRef.current !== null &&
      snapshot.version < versionRef.current
    ) {
      return;
    }

    versionRef.current = snapshot.version;
    const nextServerOffsetMs = new Date(snapshot.server_now).getTime() - Date.now();

    serverOffsetRef.current = nextServerOffsetMs;
    setServerOffsetMs(nextServerOffsetMs);
    const previousSnapshot = liveDraftRef.current;
    if (previousSnapshot && (previousSnapshot.id !== snapshot.id || previousSnapshot.customer?.id !== snapshot.customer?.id || previousSnapshot.customer_version !== snapshot.customer_version)) {
      reportedScreenEpoch.current++;
      setCustomTipInput(""); setCustomTipMode(false);
      tipIdentity.current = `${snapshot.token}:${snapshot.id}:${snapshot.customer?.id ?? "guest"}:${snapshot.customer_version ?? 0}`;
    }
    liveDraftRef.current = snapshot;
    setLiveDraft(snapshot);
    setConnectionState("connected");

    if (
      snapshot.status === "closed" ||
      (snapshot.status === "draft" && !snapshot.customer && !hasMeaningfulReceipt(snapshot) && hasMeaningfulReceipt(previousSnapshot))
    ) {
      phoneEntryEditingRef.current = false;
      separateCustomerPhone.current = null;
      standaloneCheckIn.current = false;
      cancelEntryRequests();
      setPhoneInput("");
      setConfirmedPhone(null);
      setGuestConfirmed(false);
      setIsChangingCustomer(false);
      setCreateCustomerMode(false);
      setCustomerNameInput("");
      setIdentityCandidates([]);
      setNewCustomerKey(null);
      setCustomerResults([]);
      setCustomerStatus(null);
      setCustomTipInput("");
      setCustomTipMode(false);
      lastSubmittedPhoneRef.current = "";
    }

    if (snapshot.customer && !phoneEntryEditingRef.current) {
      standaloneCheckIn.current = false;
      setGuestConfirmed(false);
      setIsChangingCustomer(false);
      setCreateCustomerMode(false);
      setCustomerNameInput("");
      setIdentityCandidates([]);
      setCheckInState(null);
      setServiceSelectionState(null);
      setSelectedServiceIds([]);
      setConfirmedPhone(snapshot.customer.phone);
    }
  }, [cancelEntryRequests]);

  const loadLatestSnapshot = useCallback(async () => {
    if (transport) return;
    if (!token) {
      setLiveDraft(null);
      liveDraftRef.current = null;
      setConnectionState("connected");
      return;
    }

    if (initialSnapshot && !navigator.onLine) return;

    const result = await getPosLiveDraft(token);
    if (localPreview.current && Date.now() - localPreview.current.receivedAt < 2000) return;

    if (!result.ok) {
      setError(result.error);
      setConnectionState("reconnecting");
      return;
    }

    if (result.data) {
      applySnapshot(result.data);
    } else {
      setLiveDraft(null);
      liveDraftRef.current = null;
      setConnectionState("connected");
    }

    setError(null);
  }, [applySnapshot, initialSnapshot, token, transport]);

  useEffect(() => {
    if (initialSnapshot?.token !== token) return;
    const timer = window.setTimeout(() => applySnapshot(initialSnapshot), 0);
    return () => window.clearTimeout(timer);
  }, [applySnapshot, initialSnapshot, token]);

  useEffect(() => transport ? undefined : subscribeLocalDisplay(token, applySnapshot), [token, applySnapshot, transport]);
  useEffect(() => {
    const receive = (value: LocalReceiptPreview) => {
      if (value.checkInServices) {
        const options=normalizeCheckInServiceOptions(value.checkInServices);
        setPairedCheckInOptions(previous=>JSON.stringify(previous)===JSON.stringify(options)?previous:options);
      }
      const baseline = liveDraftRef.current;
      const previous = localPreview.current;
      localPreview.current = { value, receivedAt: Date.now() };
      setLocalPreviewMode(true);
      setConnectionState("connected");
      if (!previous) setError(null);
      if (previous?.value.cartId === value.cartId && previous.value.revision === value.revision && previous.value.completedAt === value.completedAt) return;
      const snapshot = localReceiptSnapshot(baseline, value);
      if (transport) {
        snapshot.id = value.cartId;
        snapshot.token = token;
        snapshot.receipt_version = (value as LocalReceiptPreview & { workstationSequence?: number }).workstationSequence ?? (baseline?.receipt_version ?? 0) + 1;
        snapshot.customer_version = (baseline?.customer_version ?? 0) + (JSON.stringify(baseline?.customer) === JSON.stringify(snapshot.customer) ? 0 : 1);
      }
      serverOffsetRef.current = 0; setServerOffsetMs(0);
      liveDraftRef.current = snapshot;
      setLiveDraft(snapshot);
      setServerTipOptions(null);
      const preserveCheckIn = standaloneCheckIn.current && !value.completedAt && !snapshot.customer && !hasMeaningfulReceipt(snapshot);
      if (!preserveCheckIn && (value.completedAt || (previous && previous.value.cartId !== value.cartId))) {
        phoneEntryEditingRef.current = false;
        standaloneCheckIn.current = false;
        cancelEntryRequests();
        setGuestConfirmed(false); setCustomTipInput(""); setCustomTipMode(false);
        setPhoneInput(""); setConfirmedPhone(null); setIsChangingCustomer(false);
        setCreateCustomerMode(false); setCustomerNameInput("");
      setIdentityCandidates([]); setCustomerResults([]);
        setCheckInState(null); setServiceSelectionState(null); setSelectedServiceIds([]);
        setCustomerStatus(null); lastSubmittedPhoneRef.current = "";
      }
    };
    if (transport) return transport.subscribe(value => {
      if (value) receive(value);
      else {
        localPreview.current = null; setLocalPreviewMode(true);
        const empty = localReceiptSnapshot(null, { cartId: "welcome", revision: "welcome", payload: { token, selectedStaffId: null, staffLines: [], customer: null, discount: 0, subtotal: 0, tax: 0, tip: 0, total: 0, totalBeforeTip: 0 } });
        liveDraftRef.current = empty; setLiveDraft(empty);
        if (!standaloneCheckIn.current) {
          cancelEntryRequests();
          setPhoneInput(""); setConfirmedPhone(null); setIsChangingCustomer(false); setGuestConfirmed(false);
        }
        setCustomTipInput(""); setCustomTipMode(false);
      }
    }, status => setConnectionState(status === "waiting" ? "connected" : status));
    const connection = connectLocalReceipt(token, { preview: receive });
    const timer = setInterval(() => {
      if (localPreview.current && Date.now() - localPreview.current.receivedAt >= 2000) {
        localPreview.current = null; setLocalPreviewMode(false);
        if (navigator.onLine) void loadLatestSnapshot().catch(() => {});
      }
    }, 1000);
    return () => { clearInterval(timer); connection.close(); localPreview.current = null; };
  }, [token, loadLatestSnapshot, transport, cancelEntryRequests]);


  const handlePhoneInput = useCallback(
    (value: string) => {
      const nextDigits = digitsOnly(value).slice(0, 11);

      markCustomerInteraction();
      phoneEntryEditingRef.current = true;
      reportedScreenEpoch.current++;
      standaloneCheckIn.current = !hasMeaningfulReceipt(liveDraftRef.current);
      phoneBusyOwner.current = null; serviceBusyOwner.current = null;
      phoneRequestGuard.current.invalidate();
      serviceRequestGuard.current.invalidate();
      setIsCustomerPending(false);
      setIsServicePending(false);
      setConfirmedPhone(null);
      setPhoneInput(nextDigits);
      separateCustomerPhone.current = null;
      setReportedNameCheck(false);
      setReportedAppOnly(false);
      setGuestConfirmed(false);
      setCreateCustomerMode(false);
      setCheckInState(null);
      setCustomerNameInput("");
      setIdentityCandidates([]);
      setNewCustomerKey(null);
      setCustomerStatus(null);
      setServiceSelectionState(null);
      setSelectedServiceIds([]);

      if (nextDigits.length < 10) {
        lastSubmittedPhoneRef.current = "";
      }
    },
    [markCustomerInteraction],
  );

  const applyCustomerPhoneResult = useCallback(
    (
      result: CustomerDisplayPhoneResult,
      phone: string,
      options?: { newCustomer?: boolean },
    ) => {
      phoneEntryEditingRef.current = false;
      separateCustomerPhone.current = null;
      setConfirmedPhone(phone);
      setGuestConfirmed(false);
      setIsChangingCustomer(false);
      setCreateCustomerMode(false);
      setCustomerNameInput("");
      setIdentityCandidates([]);
      setCustomerResults([]);
      setCustomTipInput("");
      setCustomTipMode(false);
      setServiceSelectionState(null);

      if (result.mode === "checkout") {
        standaloneCheckIn.current = false;
        setCheckInState(null);
        setSelectedServiceIds([]);
        setNewCustomerKey(
          options?.newCustomer ? localPhoneKey(phone) : null,
        );
        const preview = localPreview.current;
        if (preview && (transport || Date.now() - preview.receivedAt < 2000) && result.snapshot.customer) {
          const customer = result.snapshot.customer;
          void (transport ? transport.customer(preview.value, customer) : requestLocalReceiptCustomer(token, preview.value, customer)).then(accepted => {
            if (!accepted) { setCustomerStatus("The ticket changed. Please enter your phone again."); return; }
            // Customer identity comes from the authorized lookup; receipt amounts remain local.
            if (localPreview.current?.value.cartId !== preview.value.cartId) return;
            const value = { ...preview.value, payload: { ...preview.value.payload, customer } };
            localPreview.current = { value, receivedAt: Date.now() };
            const snapshot = localReceiptSnapshot(result.snapshot, value);
            liveDraftRef.current = snapshot; setLiveDraft(snapshot);
          });
        } else applySnapshot(result.snapshot);
        setCustomerStatus("Customer confirmed.");
        return;
      }

      notifyWaitingChanged();
      standaloneCheckIn.current = true;
      if (visibleServiceCatalog.length > 0 && !result.visit.appointmentId) {
        const nextSelectedIds = result.visit.requestedServices
          .map((service) => service.id)
          .filter((serviceId) => selectableServiceIds.has(serviceId));

        setSelectedServiceIds(nextSelectedIds);
        setServiceSelectionState(result);
        setCheckInState(null);
      } else {
        setSelectedServiceIds([]);
        setServiceSelectionState(null);
        setCheckInState(result);
      }
      setPhoneInput("");
      setNewCustomerKey(options?.newCustomer ? result.visit.customerId : null);
      setCustomerStatus(null);
      lastSubmittedPhoneRef.current = "";
    },
    [applySnapshot, selectableServiceIds, visibleServiceCatalog.length, token, transport],
  );

  const submitDisplayPhone = useCallback(async (input: { phone: string; name?: string; identityChoice?: string; newCustomer?: boolean; checkInOnly?: boolean }): Promise<Awaited<ReturnType<typeof submitCustomerDisplayPhone>>> => {
    const preview = localPreview.current;
    const baseline = liveDraftRef.current;
    const localCheckout = input.checkInOnly !== true && !!preview && !!baseline && !preview.value.completedAt && (transport || Date.now() - preview.receivedAt < 2000) && hasMeaningfulReceipt(baseline);
    const checkInOnly = input.checkInOnly === true || (!!transport ? !localCheckout : !!preview && Date.now() - preview.receivedAt < 2000 && !hasMeaningfulReceipt(baseline));
    const key = JSON.stringify([token, localPhoneKey(input.phone), input.name?.trim() ?? "", input.identityChoice ?? null, !!input.newCustomer, localCheckout, checkInOnly, localCheckout ? preview?.value.cartId : null]);
    const ticket = phoneRequestGuard.current.begin(key, getRequestId);
    const superseded = { ok: false as const, code: "request_superseded", error: "" };
    if (!ticket) return superseded;
    if (checkInOnly) standaloneCheckIn.current = true;
    phoneBusyOwner.current = ticket;
    setIsCustomerPending(true);
    try {
      let result: Awaited<ReturnType<typeof submitCustomerDisplayPhone>>;
      if (transport) {
        result = await transport.command<Awaited<ReturnType<typeof submitCustomerDisplayPhone>>>("phone", { ...input, phone: localPhoneKey(input.phone), name: input.name?.trim(), requestId: ticket.requestId, checkInOnly, localCheckout, cartId: preview?.value.cartId, revision: preview?.value.revision });
      } else if (localCheckout && baseline) {
        const found = await createLiveDraftCustomer({ ...input, name: input.name ?? "", token, requestId: ticket.requestId });
        result = !found.ok ? found : !found.data
          ? { ok: false, code: "profile_required", error: "Enter your name to continue." }
          : { ok: true, data: { mode: "checkout", visit: null, snapshot: { ...baseline, customer: found.data } } };
      } else {
        result = await submitCustomerDisplayPhone({ ...input, phone: localPhoneKey(input.phone), name: input.name?.trim(), requestId: ticket.requestId, token, checkInOnly });
      }
      return phoneRequestGuard.current.finish(ticket) ? result : superseded;
    } catch {
      return phoneRequestGuard.current.finish(ticket)
        ? { ok: false, code: "lookup_failed", error: "Unable to connect. Please try again." }
        : superseded;
    } finally {
      if (phoneBusyOwner.current === ticket) { phoneBusyOwner.current = null; setIsCustomerPending(false); }
    }
  }, [token, transport]);

  const submitPhoneLookup = useCallback(
    async (value = phoneInput) => {
      const nextDigits = digitsOnly(value).slice(0, 11);

      if (!token || liveDraftStatus !== "draft" || nextDigits.length < 4) {
        return;
      }

      markCustomerInteraction();
      setIsSearching(false);
      setError(null);

      if (!isUsPhoneCandidate(nextDigits)) {
        setCustomerStatus("Enter a 10 digit phone number.");
        return;
      }

      setConfirmedPhone(nextDigits);
      const result = await submitDisplayPhone({
        phone: nextDigits,
      });
      if (!result.ok && result.code === "request_superseded") return;

      if (!result.ok) {
        if (result.code === "profile_required" || result.code === "identity_choice_required") {
          setReportedNameCheck(result.nameCheckRequired === true);
          setReportedAppOnly(result.appConfirmationOnly === true);
          setConfirmedPhone(nextDigits);
          setGuestConfirmed(false);
          setIsChangingCustomer(true);
          setCreateCustomerMode(true);
          setCustomerNameInput("");
          setIdentityCandidates(result.candidates ?? []);
          setCustomerResults([]);
          setCustomerStatus(result.nameCheckRequired ? null : result.error);
          return;
        }

        setCustomerStatus(result.error);
        return;
      }

      applyCustomerPhoneResult(result.data, nextDigits);
    },
    [
      applyCustomerPhoneResult,
      liveDraftStatus,
      markCustomerInteraction,
      phoneInput,
      submitDisplayPhone,
      token,
    ],
  );
  const enterFullscreen = useCallback(() => {
    const native = (window as Window & { kingposDisplay?: { fullscreen(toggle?: boolean): Promise<boolean>; getFullscreen?(): Promise<boolean> } }).kingposDisplay;
    if (native) { void native.fullscreen(true).then(setIsFullscreen).catch(() => {}); return; }
    if (!browserFullscreenSupported()) return;
    if (document.fullscreenElement) { void document.exitFullscreen().catch(() => {}); return; }
    const target = rootRef.current?.closest<HTMLElement>("[data-portable-customer-shell]") ?? rootRef.current;
    void target?.requestFullscreen?.().catch(() => {});
  }, []);

  useEffect(() => {
    const intervalId = window.setInterval(() => setNowMs(Date.now()), 1000);

    return () => window.clearInterval(intervalId);
  }, []);

  useEffect(() => {
    const nextImage = attractImages[1] ?? attractImages[0];

    if (!nextImage || typeof window === "undefined") {
      return;
    }

    const image = new window.Image();
    image.src = nextImage;
  }, [attractImages]);

  useEffect(() => {
    function handleFullscreenChange() {
      const native = (window as Window & { kingposDisplay?: { fullscreen(toggle?: boolean): Promise<boolean>; getFullscreen?(): Promise<boolean> } }).kingposDisplay;
      if (native?.getFullscreen) { void native.getFullscreen().then(setIsFullscreen).catch(() => {}); }
      else setIsFullscreen(Boolean(document.fullscreenElement));
    }

    const timer = window.setInterval(handleFullscreenChange, 1000);
    handleFullscreenChange();
    document.addEventListener("fullscreenchange", handleFullscreenChange);

    return () => {
      clearInterval(timer);
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
    };
  }, []);

  useEffect(() => {
    if (transport) return;
    if (!token) {
      const timeoutId = window.setTimeout(() => {
        setLiveDraft(null);
        liveDraftRef.current = null;
        setConnectionState("connected");
      }, 0);

      return () => window.clearTimeout(timeoutId);
    }

    let isMounted = true;
    const initialLoadId = window.setTimeout(() => {
      void loadLatestSnapshot();
    }, 0);

    const supabase = createSupabaseBrowserClient();

    if (!supabase) {
      return () => {
        isMounted = false;
        window.clearTimeout(initialLoadId);
      };
    }

    const channel = supabase
      .channel(getPosLiveDraftRealtimeChannel(token), {
        config: { broadcast: { ack: false, self: true } },
      })
      .on(
        "broadcast",
        { event: POS_LIVE_DRAFT_BROADCAST_EVENT },
        (payload: { payload: PosLiveDraftBroadcastPayload }) => {
          if (!isMounted || payload.payload.token !== token) {
            return;
          }

          if (
            versionRef.current !== null &&
            payload.payload.version < versionRef.current
          ) {
            return;
          }

          void loadLatestSnapshot();
        },
      )
      .subscribe((status) => {
        if (!isMounted) {
          return;
        }

        if (status === "SUBSCRIBED") {
          setConnectionState("connected");
          void loadLatestSnapshot();
          return;
        }

        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          setConnectionState("reconnecting");
        }
      });

    return () => {
      isMounted = false;
      window.clearTimeout(initialLoadId);
      void supabase.removeChannel(channel);
    };
  }, [loadLatestSnapshot, token, transport]);

  useEffect(() => {
    if (transport) return;
    if (!token || liveDraftStatus !== "draft") {
      const timeoutId = window.setTimeout(() => setServerTipOptions(null), 0);
      return () => window.clearTimeout(timeoutId);
    }

    let cancelled = false;

    async function loadTipOptions() {
      if (initialSnapshot && !navigator.onLine) return;
      const result = await getCustomerDisplayLiveDraftTipOptions({ token });

      if (cancelled) {
        return;
      }

      setServerTipOptions(result.ok ? result.data : null);
    }

    void loadTipOptions();

    return () => {
      cancelled = true;
    };
  }, [
    liveDraft?.receipt_version,
    liveDraft?.subtotal,
    liveDraft?.tax,
    liveDraft?.tip,
    liveDraft?.total,
    liveDraft?.total_before_tip,
    liveDraftStatus,
    initialSnapshot,
    token,
    transport,
  ]);

  useEffect(() => {
    if (!liveDraft?.reset_at) {
      const timeoutId = window.setTimeout(() => setResetSeconds(null), 0);
      return () => window.clearTimeout(timeoutId);
    }

    let timeoutId: number | null = null;
    let intervalId: number | null = null;

    function updateRemaining() {
      if (!liveDraft?.reset_at) {
        setResetSeconds(null);
        return;
      }

      const serverNow = Date.now() + serverOffsetRef.current;
      const remainingMs = new Date(liveDraft.reset_at).getTime() - serverNow;
      const remainingSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
      setResetSeconds(remainingSeconds);

      if (remainingMs <= 0) {
        void loadLatestSnapshot();
      }
    }

    updateRemaining();
    intervalId = window.setInterval(updateRemaining, 250);
    const serverNow = Date.now() + serverOffsetRef.current;
    const remainingMs = new Date(liveDraft.reset_at).getTime() - serverNow;
    timeoutId = window.setTimeout(
      () => void loadLatestSnapshot(),
      Math.max(0, remainingMs + 50),
    );

    return () => {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
      if (intervalId !== null) {
        window.clearInterval(intervalId);
      }
    };
  }, [liveDraft?.reset_at, loadLatestSnapshot]);

  useEffect(() => {
    if (
      displayMode !== "phone" ||
      liveDraftStatus !== "draft" ||
      !hasCheckoutHandoff ||
      phoneDigits.length < 4 ||
      isUsPhoneCandidate(phoneDigits)
    ) {
      if (displayMode !== "profile") {
        const timeoutId = window.setTimeout(() => {
          setCustomerResults([]);
          setCustomerStatus(null);
        }, 0);
        return () => window.clearTimeout(timeoutId);
      }

      return;
    }

    let cancelled = false;
    const timeoutId = window.setTimeout(async () => {
      setIsSearching(true);
      const result = await (transport ? transport.command<Awaited<ReturnType<typeof searchCustomerDisplayLiveDraftCustomers>>>("search", { phone: phoneInput }) : searchCustomerDisplayLiveDraftCustomers({
        phone: phoneInput,
        token,
      }));

      if (cancelled) {
        return;
      }

      setIsSearching(false);

      if (!result.ok) {
        setCustomerStatus(result.error);
        return;
      }

      setCustomerResults(result.data);
      setCustomerStatus(result.data.length > 0 ? null : "No customer found.");
    }, 450);

    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [
    displayMode,
    hasCheckoutHandoff,
    liveDraftStatus,
    phoneDigits,
    phoneInput,
    token,
    transport,
  ]);

  useEffect(() => {
    if (
      displayMode !== "phone" ||
      liveDraftStatus !== "draft" ||
      !isUsPhoneCandidate(phoneDigits)
    ) {
      return;
    }

    if (lastSubmittedPhoneRef.current === phoneDigits) {
      return;
    }

    lastSubmittedPhoneRef.current = phoneDigits;
    void submitPhoneLookup(phoneDigits);
  }, [displayMode, liveDraftStatus, phoneDigits, submitPhoneLookup]);

  useEffect(() => {
    if (!checkInState || receiptPrinting) {
      return;
    }

    let timeoutId: number;
    const reset = () => {
      if (glass && document.querySelector('dialog[open], .gc-modal[role=dialog]')) { timeoutId = window.setTimeout(reset, 1000); return; }
      phoneRequestGuard.current.reset();
      serviceRequestGuard.current.reset();
      standaloneCheckIn.current = false;
      setCheckInState(null);
      setPhoneInput("");
      setConfirmedPhone(null);
      setGuestConfirmed(false);
      setIsChangingCustomer(false);
      setCreateCustomerMode(false);
      setCustomerNameInput("");
      setIdentityCandidates([]);
      setNewCustomerKey(null);
      setCustomerResults([]);
      setCustomerStatus(null);
      setCustomTipInput("");
      setCustomTipMode(false);
      setServiceSelectionState(null);
      setSelectedServiceIds([]);
      lastSubmittedPhoneRef.current = "";
    };
    timeoutId = window.setTimeout(reset, CHECKIN_SUCCESS_RESET_MS);

    return () => window.clearTimeout(timeoutId);
  }, [checkInState, receiptPrinting, glass]);

  async function confirmCustomer(customer: PosLiveDraftCustomer) {
    const phone = digitsOnly(customer.phone ?? phoneInput).slice(0, 11);

    if (!token || liveDraftStatus !== "draft" || !customer.id || !isUsPhoneCandidate(phone)) {
      return;
    }

    markCustomerInteraction();
    setError(null);

    const result = await submitDisplayPhone({ phone, name: customer.name ?? undefined, identityChoice: customer.id });

    if (!result.ok && result.code === "request_superseded") return;

    if (!result.ok) {
      setCustomerStatus(result.error);
      return;
    }

    applyCustomerPhoneResult(result.data, phone);
  }

  async function createCustomerProfile(identityChoice?: string | null) {
    if (isCustomerPending) return;
    const name = customerNameInput.trim();
    const phone = digitsOnly(confirmedPhone ?? phoneInput).slice(0, 11);

    if (!token || liveDraftStatus !== "draft") {
      return;
    }

    if (identityChoice === null) {
      separateCustomerPhone.current = phone;
      setIdentityCandidates([]);
      setCustomerNameInput("");
      setCustomerStatus("Enter your name to continue as a separate customer.");
      return;
    }

    if (!name && !identityChoice) {
      setCustomerStatus("Customer name is required.");
      return;
    }

    if (!isUsPhoneCandidate(phone)) {
      setCustomerStatus("Enter a valid phone number first.");
      return;
    }

    markCustomerInteraction();
    setError(null);

    const result = await submitDisplayPhone({ name, phone, identityChoice: identityChoice ?? undefined, newCustomer: separateCustomerPhone.current === phone });

    if (!result.ok && result.code === "request_superseded") return;

    if (!result.ok) {
      setIdentityCandidates(result.candidates ?? []);
      setCustomerStatus(result.error);
      return;
    }

    setIdentityCandidates([]);
    setConfirmedPhone(phone);
    applyCustomerPhoneResult(result.data, phone, { newCustomer: !identityChoice });
    setCustomerStatus(
      result.data.mode === "checkout"
        ? "Customer profile selected."
        : "Profile selected.",
    );
  }

  async function confirmReportedNameOnly(name: string, retry = false): Promise<ReportedCheckInCompleteResult> {
    if ((!retry && phoneBusyOwner.current) || !token || liveDraftRef.current?.status !== "draft") return { ok: false, code: "request_superseded", error: "Please try again." };
    if (hasMeaningfulReceipt(liveDraftRef.current) || liveDraftRef.current.customer_handoff_started_at) return { ok: false, code: "approval_unavailable", error: "The customer screen changed. Please enter your phone again." };
    const phone = digitsOnly(confirmedPhone ?? phoneInput).slice(0, 11);
    // Each explicit name attempt is fresh. Transport retries inside that attempt
    // still use the original kiosk request guard and canonical resolver.
    if (retry) { phoneBusyOwner.current = null; phoneRequestGuard.current.invalidate(); }
    else phoneRequestGuard.current.reset();
    const result = await submitDisplayPhone({ name: name.trim(), phone, checkInOnly: true });
    if (!result.ok && result.appConfirmationOnly) setReportedAppOnly(true);
    return result;
  }

  async function confirmTip(tipAmount: number, closeCustom = true, scope?: TipReceiptScope) {
    if (!Number.isFinite(tipAmount) || tipAmount < 0) {
      setError("Tip must be zero or greater.");
      return false;
    }

    if (scope && (!liveDraft || scope.draftId !== liveDraft.id || scope.customerVersion !== liveDraft.customer_version || scope.receiptVersion !== liveDraft.receipt_version)) {
      setError("The receipt changed. Please select your tip again.");
      return false;
    }

    if (tipLock.current) return false;
    tipLock.current = true;
    const identity = checkoutIdentity;
    markCustomerInteraction();
    setIsTipPending(true);
    setError(null);

    try {
      const preview = localPreview.current;
      if (preview && (transport || Date.now() - preview.receivedAt < 2000)) {
        const accepted = await (transport ? transport.tip(preview.value, tipAmount) : requestLocalReceiptTip(token, preview.value, tipAmount));
        if (!accepted) { setError("The receipt changed. Please select your tip again."); return false; }
        if (tipIdentity.current !== identity) return false;
        if (closeCustom) { setCustomTipInput(""); setCustomTipMode(false); }
        return true;
      }
      if (transport) { setError("Wait for the POS to reconnect before saving a tip."); return false; }
      if (!navigator.onLine) { setError("Reconnect to the POS to save your tip."); return false; }
      const result = await confirmCustomerDisplayLiveDraftTip({
        requestId: getRequestId(), tipAmount, token,
        ...(scope ?? (liveDraft ? { draftId: liveDraft.id, customerVersion: liveDraft.customer_version, receiptVersion: liveDraft.receipt_version } : {})),
      });
      if (tipIdentity.current !== identity) return false;
      if (!result.ok) { setError(result.error); return false; }
      if (closeCustom) { setCustomTipInput(""); setCustomTipMode(false); }
      applySnapshot(result.data);
      publishLocalDisplaySnapshot(result.data);
      return true;
    } catch {
      setError("Tip confirmation could not be verified. Reconnect and check the displayed amount.");
      return false;
    } finally {
      setIsTipPending(false);
      tipLock.current = false;
    }
  }

  function beginFromAttract() {
    markCustomerInteraction();
    standaloneCheckIn.current = true;
    setCheckInState(null);
    setServiceSelectionState(null);
    setSelectedServiceIds([]);
    setIsChangingCustomer(true);
  }

  function changeCustomer() {
    markCustomerInteraction();
    phoneEntryEditingRef.current = true;
    standaloneCheckIn.current = !hasMeaningfulReceipt(liveDraftRef.current);
    phoneBusyOwner.current = null; serviceBusyOwner.current = null;
    phoneRequestGuard.current.invalidate();
    serviceRequestGuard.current.reset();
    setIsCustomerPending(false);
    setIsServicePending(false);
    setCheckInState(null);
    setServiceSelectionState(null);
    setSelectedServiceIds([]);
    setIsChangingCustomer(true);
    setGuestConfirmed(false);
    setCreateCustomerMode(false);
    setCustomerNameInput("");
      setIdentityCandidates([]);
    setNewCustomerKey(null);
    setConfirmedPhone(null);
    setPhoneInput("");
    setCustomerResults([]);
    setCustomerStatus(null);
    lastSubmittedPhoneRef.current = "";
  }

  function continueToTipAsGuest() {
    if (!hasMeaningfulReceipt(liveDraft)) {
      return;
    }

    markCustomerInteraction();
    standaloneCheckIn.current = false;
    cancelEntryRequests();
    setCheckInState(null);
    setServiceSelectionState(null);
    setSelectedServiceIds([]);
    setGuestConfirmed(true);
    setIsChangingCustomer(false);
    setCreateCustomerMode(false);
    setCustomerNameInput("");
      setIdentityCandidates([]);
    setNewCustomerKey(null);
    setConfirmedPhone(null);
    setPhoneInput("");
    setCustomerResults([]);
    setCustomerStatus(null);
    lastSubmittedPhoneRef.current = "";
  }

  function returnToPhoneEntry() {
    separateCustomerPhone.current = null;
    reportedScreenEpoch.current++;
    markCustomerInteraction();
    phoneEntryEditingRef.current = true;
    standaloneCheckIn.current = !hasMeaningfulReceipt(liveDraftRef.current);
    phoneBusyOwner.current = null; serviceBusyOwner.current = null;
    phoneRequestGuard.current.invalidate();
    serviceRequestGuard.current.reset();
    setIsCustomerPending(false);
    setIsServicePending(false);
    const editablePhone = confirmedPhone ?? phoneInput;
    setPhoneInput(editablePhone);
    setConfirmedPhone(null);
    setGuestConfirmed(false);
    setIsChangingCustomer(true);
    setCheckInState(null);
    setServiceSelectionState(null);
    setSelectedServiceIds([]);
    setCreateCustomerMode(false);
    setCustomerNameInput("");
      setIdentityCandidates([]);
    setCustomerStatus(null);
    lastSubmittedPhoneRef.current = digitsOnly(editablePhone);
  }

  function toggleRequestedService(serviceId: string) {
    if (isServicePending || !selectableServiceIds.has(serviceId)) {
      return;
    }

    markCustomerInteraction();
    setSelectedServiceIds((current) =>
      current.includes(serviceId)
        ? current.filter((id) => id !== serviceId)
        : [...current, serviceId],
    );
    setError(null);
    setCustomerStatus(null);
  }

  async function submitRequestedServices() {
    if (!serviceSelectionState || !selectedServiceIds.length || !token || liveDraftStatus !== "draft") {
      return;
    }

    markCustomerInteraction();
    const ticket = serviceRequestGuard.current.begin(JSON.stringify([token, serviceSelectionState.visit.id, [...selectedServiceIds].sort()]), getRequestId);
    if (!ticket) return;
    serviceBusyOwner.current = ticket;
    setIsServicePending(true);
    setError(null);
    try {
      const result = await (transport ? transport.command<Awaited<ReturnType<typeof saveCustomerDisplayRequestedServices>>>("services", { serviceIds: selectedServiceIds.filter(id=>selectableServiceIds.has(id)), visitId: serviceSelectionState.visit.id }) : saveCustomerDisplayRequestedServices({
        serviceIds: selectedServiceIds.filter(id=>selectableServiceIds.has(id)),
        token,
        visitId: serviceSelectionState.visit.id,
      }));
      if (!serviceRequestGuard.current.finish(ticket, result.ok && result.data.mode === "check_in")) return;
      if (!result.ok) { setError(result.error); return; }
      if (result.data.mode !== "check_in") { setError("Unable to save service request. Please ask the front desk."); return; }
      setServiceSelectionState(null);
      setSelectedServiceIds([]);
      setCheckInState(result.data);
      notifyWaitingChanged();
      setCustomerStatus(null);
    } catch {
      if (!serviceRequestGuard.current.finish(ticket)) return;
      setError("Unable to connect. Please try again.");
    } finally {
      if (serviceBusyOwner.current === ticket) { serviceBusyOwner.current = null; setIsServicePending(false); }
    }
  }

  async function resetCompletedNow() {
    const preview = localPreview.current;
    if (preview?.value.completedAt && (transport || Date.now() - preview.receivedAt < 2000)) {
      if (transport) transport.dismiss(preview.value); else dismissLocalReceipt(token, preview.value.cartId);
      return;
    }
    if (transport) return;
    if (
      completedResetInFlightRef.current ||
      !token ||
      liveDraftStatus !== "closed"
    ) {
      return;
    }

    phoneRequestGuard.current.reset();
    serviceRequestGuard.current.reset();
    completedResetInFlightRef.current = true;
    setError(null);

    const result = await resetCustomerDisplayCompletedDraft({ token });

    completedResetInFlightRef.current = false;

    if (!result.ok) {
      setError(result.error);
      return;
    }

    if (result.data) {
      applySnapshot(result.data);
    } else {
      setLiveDraft(null);
      liveDraftRef.current = null;
    }

    setPhoneInput("");
    setConfirmedPhone(null);
    setGuestConfirmed(false);
    setIsChangingCustomer(false);
    setCreateCustomerMode(false);
    setCustomerNameInput("");
      setIdentityCandidates([]);
    setNewCustomerKey(null);
    setCustomerResults([]);
    setCustomerStatus(null);
    setCustomTipInput("");
    setCustomTipMode(false);
    setCheckInState(null);
    setServiceSelectionState(null);
    setSelectedServiceIds([]);
    lastSubmittedPhoneRef.current = "";
  }

  const benefitVisitId = (checkInState ?? serviceSelectionState)?.visit.id;
  const checkInPoints = benefitVisitId && checkInReward?.visitId === benefitVisitId ? checkInReward.view?.available : undefined;
  const reportedPhone = confirmedPhone ?? phoneInput;
  const reportedPanel = reportedNameCheck && !hasMeaningfulReceipt(liveDraft) && !hasCheckoutHandoff ? <ReportedCheckInPanel
    key={`${token}:${transport ? "paired" : liveDraft?.id ?? ""}:${liveDraft?.customer_version ?? 0}:${reportedPhone}`}
    token={token} phone={reportedPhone} transport={transport} appOnly={reportedAppOnly}
    disabled={!token || liveDraftStatus !== "draft"} name={customerNameInput}
    getScope={() => `${token}:${reportedScreenEpoch.current}:${hasMeaningfulReceipt(liveDraftRef.current) ? "checkout" : "check-in"}`}
    onName={value => { markCustomerInteraction(); setCustomerNameInput(value); setCustomerStatus(null); }}
    onBack={returnToPhoneEntry} onNameConfirm={confirmReportedNameOnly}
    onConfirmed={result => { if (liveDraftRef.current?.status === "draft") applyCustomerPhoneResult(result, reportedPhone); }}
  /> : null;
  return (
    <SalonIdentityContext reference={{kind:"display",value:token}}><PortableGlassTheme scope="customer" />{showAppearanceSettings && <CustomerAppearanceButton />}<div className={rootClass} ref={rootRef} data-customer-keyboard-scope>
      {!isChangingCustomer && (glass || displayMode !== "tip" && displayMode !== "attract" && !(displayMode === "phone" && !hasCheckoutHandoff)) && <div className="customer-gift-toolbar"><GiftCustomerControl key={glass ? `${token}:${benefitVisitId ?? checkoutIdentity}` : `gift:${checkoutIdentity}`} token={token} onSession={receiveCheckoutGift} /></div>}
      {displayMode === "tip" ? (
        <FullscreenButton hidden={isFullscreen} onClick={enterFullscreen} />
      ) : null}
      <div className="customer-display-auto-scale h-full w-full">
        {displayMode === "attract" || (displayMode === "phone" && !hasCheckoutHandoff) ? (
          <CustomerIdleScreen showSalonName={settings.customerShowSalonName} salonLogoUrl={settings.salonLogoUrl} activeEntry={displayMode === "phone"}
            customerLabel={liveDraftCustomer && !isChangingCustomer && settings.customerShowCustomerName ? identityLabel : undefined}
            rewardControl={liveDraftCustomer?.id && !isChangingCustomer ? <VisitRewards key={`reward:${checkoutIdentity}`} scope="display" presentation="checkout" token={token} onChange={receiveCheckoutReward} onAvailabilityChange={setRewardsAvailable} /> : undefined}
            giftControl={glass || isChangingCustomer && liveDraftCustomer ? undefined : <GiftCustomerControl key={`gift:${checkoutIdentity}`} token={token} onSession={receiveCheckoutGift} />} token={token} images={attractImages} salonName={settings.salonName ?? "Welcome"} backgroundImageUrl={settings.customerBackgroundImageUrl ?? undefined}
            title={settings.customerLeftAdText} body={settings.customerRightAdText} onBegin={beginFromAttract} fullscreenControl={<FullscreenButton hidden={isFullscreen} onClick={enterFullscreen} />}>
            <PhoneEntryPanel customerResults={customerResults} customerStatus={customerStatus}
              disabled={!token || liveDraftStatus !== "draft"} isCustomerPending={isCustomerPending} isSearching={isSearching}
              onConfirmCustomer={confirmCustomer} onPhoneInput={handlePhoneInput} onSkipToTip={continueToTipAsGuest}
              onSubmitPhone={() => void submitPhoneLookup(phoneInput)} phoneInput={phoneInput} showTipShortcut={false} />
            {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800"><WorkspaceText text={error}/></p>}
          </CustomerIdleScreen>
        ) : displayMode === "completed" ? (
          <CompletedScreen
            gift={checkoutGift}
            backgroundImageUrl={backgroundImageUrl}
            isFullscreen={isFullscreen}
            liveDraft={liveDraft}
            onFullscreen={enterFullscreen}
            onReset={() => void resetCompletedNow()}
            resetSeconds={resetSeconds}
          />
        ) : displayMode === "tip" ||
          (hasCheckoutHandoff &&
            (displayMode === "phone" || displayMode === "profile")) ? (
          <CheckoutShell
            backgroundImageUrl={backgroundImageUrl}
            connectionState={connectionState}
            displayMode={displayMode}
            error={error}
            identityLabel={identityLabel}
            liveDraft={liveDraft}
            settings={settings}
            reward={checkoutReward}
            gift={checkoutGift}
            rewardsAvailable={rewardsAvailable && connectionState === "connected"}
          >
            {displayMode === "tip" ? (
              <TipPanel
                key={checkoutIdentity}
                phone={settings.customerShowCustomerName ? maskPhone(confirmedPhone ?? liveDraftCustomer?.phone ?? phoneInput ?? "") : null}
                customTipInput={customTipInput}
                customTipMode={customTipMode}
                identityLabel={identityLabel}
                isTipPending={isTipPending}
                tipError={error}
                showReceiptStatus={settings.customerShowReceiptStatus}
                liveDraft={liveDraft}
                onChangeCustomer={changeCustomer}
                onConfirmTip={confirmTip}
                onCustomTipInput={setCustomTipInput}
                onSetCustomTipMode={setCustomTipMode}
                tipOptions={tipOptions}
                Keypad={MoneyKeypad}
                benefits={liveDraftCustomer?.id ? <VisitRewards key={`reward:${checkoutIdentity}`} scope="display" presentation="checkout" token={token} onChange={receiveCheckoutReward} onAvailabilityChange={setRewardsAvailable} /> : undefined}
                giftControl={glass ? undefined : <GiftCustomerControl key={`gift:${checkoutIdentity}`} checkout token={token} onSession={receiveCheckoutGift} />}
              />
            ) : displayMode === "profile" && reportedPanel ? reportedPanel : displayMode === "profile" ? (
              <><CustomerIdentityChoices candidates={identityCandidates} onBack={returnToPhoneEntry} disabled={isCustomerPending} onChoose={id => void createCustomerProfile(id)} /><ProfileCreationPanel hidden={identityCandidates.length > 0}
                nameCheck={reportedNameCheck}
                customerStatus={customerStatus}
                disabled={!token || liveDraftStatus !== "draft"}
                isPending={isCustomerPending}
                nameInput={customerNameInput}
                onBack={returnToPhoneEntry}
                onNameInput={(value) => {
                  markCustomerInteraction();
                  setCustomerNameInput(value);
                  setIdentityCandidates([]);
                  setCustomerStatus(null);
                }}
                onSubmit={() => void createCustomerProfile()}
                phone={confirmedPhone ?? phoneInput}
              /></>
            ) : (
              <PhoneEntryPanel
                customerResults={customerResults}
                customerStatus={customerStatus}
                disabled={!token || liveDraftStatus !== "draft"}
                isCustomerPending={isCustomerPending}
                isSearching={isSearching}
                onConfirmCustomer={confirmCustomer}
                onPhoneInput={handlePhoneInput}
                onSkipToTip={continueToTipAsGuest}
                onSubmitPhone={() => void submitPhoneLookup(phoneInput)}
                phoneInput={phoneInput}
                showTipShortcut={hasCheckoutHandoff}
              />
            )}
          </CheckoutShell>
        ) : (
          <CheckInShell
            backgroundImageUrl={backgroundImageUrl}
            error={error}
            isFullscreen={isFullscreen}
            onFullscreen={enterFullscreen}
            settings={settings}
          >
            {displayMode === "checkin" && checkInState ? (
              <div className="customer-checkin-success grid h-full min-h-0" style={{ gridTemplateRows: "minmax(0,1fr) auto" }}><CheckInConfirmationPanel checkIn={checkInState} points={checkInPoints} /><CheckinReceiptPanel compact key={checkInState.visit.id} token={token} visitId={checkInState.visit.id} onPrintingChange={setReceiptPrinting} issueReceipt={issuePairedCheckinReceipt} /></div>
            ) : displayMode === "service_select" && serviceSelectionState ? (
              <ServiceSelectionPanel
                points={checkInPoints}
                checkIn={serviceSelectionState}
                disabled={isServicePending}
                isNewCustomer={newCustomerKey === serviceSelectionState.visit.customerId}
                rewardSummary={<VisitRewards key={serviceSelectionState.visit.id} scope="display" presentation="balance" token={token} visitId={serviceSelectionState.visit.id} onChange={view => setCheckInReward({visitId: serviceSelectionState.visit.id, view})} />}
                onBack={returnToPhoneEntry}
                onSubmit={() => void submitRequestedServices()}
                selectedServiceIds={selectedServiceIds}
                services={visibleServiceCatalog}
                showCategories={glass && checkInOptions.showCategories}
                toggleService={toggleRequestedService}
              />
            ) : displayMode === "profile" && reportedPanel ? reportedPanel : displayMode === "profile" ? (
              <><CustomerIdentityChoices candidates={identityCandidates} onBack={returnToPhoneEntry} disabled={isCustomerPending} onChoose={id => void createCustomerProfile(id)} /><ProfileCreationPanel hidden={identityCandidates.length > 0}
                nameCheck={reportedNameCheck}
                customerStatus={customerStatus}
                disabled={!token || liveDraftStatus !== "draft"}
                isPending={isCustomerPending}
                nameInput={customerNameInput}
                onBack={returnToPhoneEntry}
                onNameInput={(value) => {
                  markCustomerInteraction();
                  setCustomerNameInput(value);
                  setIdentityCandidates([]);
                  setCustomerStatus(null);
                }}
                onSubmit={() => void createCustomerProfile()}
                phone={confirmedPhone ?? phoneInput}
              /></>
            ) : (
              <div className="customer-phone-with-qr">
              <PhoneEntryPanel
                customerResults={customerResults}
                customerStatus={customerStatus}
                disabled={!token || liveDraftStatus !== "draft"}
                isCustomerPending={isCustomerPending}
                isSearching={isSearching}
                onConfirmCustomer={confirmCustomer}
                onPhoneInput={handlePhoneInput}
                onSkipToTip={continueToTipAsGuest}
                onSubmitPhone={() => void submitPhoneLookup(phoneInput)}
                phoneInput={phoneInput}
                showTipShortcut={hasCheckoutHandoff}
              />
              {!hasCheckoutHandoff && <CustomerRelayEntry token={token} />}
              </div>
            )}
          </CheckInShell>
        )}
      </div>
      <PortableTouchKeyboard role="customer" scopeSelector="[data-customer-keyboard-scope]" />
    </div></SalonIdentityContext>
  );
}
