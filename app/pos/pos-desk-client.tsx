"use client";
import { startPosWaitingClock } from "@/lib/pos-waiting-clock";
import { AppointmentStaffDialog } from "./appointment-staff-dialog";
import { loadAppointmentVisitStaff, reassignAppointmentVisitStaff } from "@/app/service-relay/actions";
import { portableLoadAppointmentVisitStaff, portableReassignAppointmentVisitStaff } from "@/app/pos/portable/actions";
import { readCheckInServiceOptions, CHECKIN_SERVICES_CHANGED } from '@/lib/customer-checkin-services';
import { serviceAddOnIds as checkInExtraIds } from '@/lib/pos-service-catalog';
import { isCatalogAddOn as isCheckInAddOn } from '@/lib/service-addons';
import {DraftRegistrationRecovery} from "@/app/pos/portable/draft-registration-recovery";
import {WaitingCustomerLookup} from "@/app/pos/portable/waiting-customer-lookup";
import { SalonName } from "@/components/salon-member-badge";
import { optionalReceiptPrintSnapshot } from "@/lib/provisional-receipt-print";

import { useNativeDialogNavigation, useTransientOverlay } from "@/components/overlay-dismissal";
import { useOverlayViewport } from "@/components/use-overlay-viewport";
import { usePortablePosLayoutPreferences } from "@/lib/portable-pos-layout-preference";
import { usePortablePosLayoutSettingsAvailable } from "./portable/portable-pos-layout-settings";
import "./pos-two-pane.css";
import "./pos-fixed-keypad.css";
import "./pos-approved-layout.css";
import { useHeldTicketQueue } from "@/lib/use-held-ticket-queue";
import { useClosedHeldTicket } from "@/lib/use-closed-held-ticket";
import {
  WorkspaceText,
  useWorkspaceTranslation,
} from "@/components/workspace-language";
import { ActionFeedback } from "@/components/action-feedback";
import type { HoldPosDraftInput, HeldTicketLink } from "@/types/staff-scan";
import { DeskRelay } from "@/app/service-relay/desk-relay";
import {
  getPosHeldTicketState,
  loadServiceRelay,
  updatePosHeldTicket,
} from "@/app/service-relay/actions";
import {
  heldTicketCustomer,
  heldTicketSessionLines,
  preserveHeldEdits,
  archiveClosedHeldEdits,
} from "@/lib/held-pos-ticket";
import type { RelayTicket } from "@/types/service-relay";
import { usePosResourceRefresh } from "@/lib/pos-workspace-sync";
import {
  PORTABLE_BOOKING_TICKET,
  type BookingTicketRequest,
} from "@/lib/portable-booking-ticket";
import { PORTABLE_TURN_ADJUST_DISABLED_MESSAGE } from "@/lib/pos-portable-capabilities";
import { CustomerName } from "@/components/customer-name";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { QrCodeTile } from "@/components/qr-code-tile";
import { usePathname, useRouter } from "next/navigation";
import { calculateTicketTotals } from "@/lib/pos-ticket-calculations";
import { parsePosAmountInput } from "@/lib/pos-desk-amounts";
import {
  serviceDefaultAmount,
  findPosAddOnTarget,
} from "@/lib/pos-service-catalog";
import {
  normalizeWorkspacePreferences,
  type PosWorkspacePreferences,
} from "@/lib/pos-workspace-preferences";
import { AdaptivePosWorkspace } from "./adaptive-pos-workspace";
import { ServiceCatalog } from "./service-catalog";
import { getStaffTurnToneLevel } from "@/lib/pos-staff-turn-tone";
import {
  getPosLiveDraftRealtimeChannel,
  POS_LIVE_DRAFT_BROADCAST_EVENT,
  type PosLiveDraftBroadcastPayload,
} from "@/lib/pos-live-draft-realtime";
import { searchTextMatches } from "@/lib/search-normalization";
import {
  getPosStaffRealtimeChannel,
  POS_STAFF_BROADCAST_EVENT,
  type PosStaffBroadcastPayload,
} from "@/lib/pos-staff-realtime";
import {
  connectLocalReceipt,
  type LocalReceiptPreview,
} from "@/lib/pos-local-display";
import { connectPairedStaffReceipt, type StaffReceiptCallbacks } from "@/lib/portable-workstation-client";
import {
  savePortableOperation,
  listPortableOperations,
  PORTABLE_OPERATIONS_CHANGED,
} from "@/lib/portable-operations";
import {
  mergePortableStaff,
  usePortableWorkspaceState,
} from "@/app/pos/portable/portable-workspace-state";
import { PortableCustomerAction } from "@/app/pos/portable/portable-customer-action";
import { PortableDraftControls } from "@/app/pos/portable/portable-draft-controls";
import { SharedDraftPicker, draftClock, type SharedDraftRow } from "@/app/pos/portable/shared-draft-picker";
import { recoveryWithSharedLink, sharedRecoveryPayload, type SharedDraftLink } from "@/lib/portable-shared-draft";
import type { PortableSharedDraft, SharedDraftSaveInput } from "@/types/portable-shared-draft";
import { usePortableCloseGuard } from "@/app/pos/portable/use-portable-close-guard";
import { portableBusinessDate } from "@/lib/portable-business-day";
import {
  GiftPosControl,
  GiftDeliveryReceipt,
  type GiftCheckout,
} from "@/components/gift-card/pos-gift-card";
import { VisitRewards } from "@/components/rewardlumi/visit-rewards";
import type { GiftSession } from "@/types/gift-card";
import type { RewardView } from "@/types/rewardlumi";
import { CustomServiceDialog } from "./custom-service-dialog";
import { useSupplementalKeyboard } from "@/lib/portable-keyboard-preference";
import { CompactCheckoutAdjustments } from "./compact-checkout-adjustments";
import { WAITING_CHANGED } from "@/lib/portable-waiting";
import {
  appointmentSelectionAssignments,
  appointmentCustomerSelection,
  appointmentServiceStaffId,
  appointmentWaitingSelection,
  type AppointmentSelectionAssignment,
} from "@/lib/appointment-waiting-selection";
import { isPosConnectionError, posUserMessage } from "@/lib/pos-user-messages";
import { usePortableDraft, portableDraftStates } from "@/app/pos/portable/use-portable-draft";
import { StaffAvatar } from "@/app/pos/portable/staff-avatar";
import { desktopDevice } from "@/lib/portable-device-storage";
import { registerPortableServiceWorker } from "@/lib/portable-service-worker";
import { subscribeLocalDisplay } from "@/lib/pos-local-display";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import {
  resolveScannedCheckinReceipt,
  cancelWaitingVisitForPos,
  createPosDeskCustomer,
  getPosLiveDraft,
  searchPosDeskCustomers,
  selectWaitingVisitForPos,
  submitPosDeskReceipt,
  touchCustomerDisplayLiveDraftActivity,
  updatePosActiveDraft,
  updatePosLiveDraftCustomer,
} from "@/app/pos/actions";
import type { CustomerVisitQueueItem } from "@/types/customer-visit";
import type {
  PosDeskCustomer,
  PosDeskSessionLine,
  PosDeskSessionView,
  PosDeskService,
  PosDeskStaff,
  PosLiveDraftCustomer,
  PosLiveDraftView,
} from "@/types/pos-desk";

type PosDeskDefaults = {
  adsFooter: string;
  largeTurnThreshold: number;
  showServiceName: boolean;
  showStaffName: boolean;
  staffCheckInEnabled: boolean;
  taxEnabled: boolean;
  tipSuggestions: number[];
};

type CustomerSelectionIntent = { cartId: string | null; revision: string; isCurrent?: () => boolean };

type DraftState = {
  appointmentAssignments?: AppointmentSelectionAssignment[];
  appointmentStaffSelectionExplicit?: boolean;
  sharedDraft?: SharedDraftLink;
  sharedDraftAttemptId?: string;
  customerQueueNumber?: number | null;
  heldRequestedServices?: { id: string; name: string }[];
  heldTicket?: HeldTicketLink;
  convertedHeldTicket?: HeldTicketLink;
  sourceBookingId?: string | null;
  sourceBookingUpdatedAt?: string | null;
  amountInput: string;
  customerId: string | null;
  customerLookup: string;
  customerName: string;
  newCustomer?: { name: string; phone: string; email: string };
  customerVisitId: string | null;
  discountInput: string;
  discountType: "fixed_amount" | "percentage";
  editingLineId: string | null;
  giftCardInput: string;
  note: string;
  selectedServiceId: string | null;
  customServiceName?: string;
  selectedStaffId: string | null;
  tipInput: string;
};

type KeypadMode =
  | "amount"
  | "customer_create_phone"
  | "customer_search"
  | "discount"
  | "gift_card"
  | "tip";

type CustomerCreateDraft = {
  email: string;
  name: string;
  phone: string;
};

type CustomerCreateField = "email" | "name" | "phone";
type SubmittedCustomerClaim = {
  claimPath: string;
  expiresAt: string;
  token: string;
};

type PosToast = {
  amount?: string;
  detail?: string;
  id: number;
  title: string;
  tone: "error" | "success";
};

type PosDeskClientActions = {
  adjustStaffTurn: (input: {
    delta: number;
    operatorPasscode: string;
    operatorStaffId: string;
    reason: string;
    targetStaffId: string;
  }) => Promise<
    | {
        data: {
          delta: number;
          isOperatorPasscodeDefault: boolean;
          newTurn: number;
          oldTurn: number;
          operatorStaffId: string;
          targetStaffId: string;
          today: string;
        };
        ok: true;
      }
    | { error: string; ok: false }
  >;
  cancelWaitingVisitForPos: typeof cancelWaitingVisitForPos;
  createPosDeskCustomer: typeof createPosDeskCustomer;
  getPosLiveDraft: typeof getPosLiveDraft;
  searchPosDeskCustomers: typeof searchPosDeskCustomers;
  selectWaitingVisitForPos: typeof selectWaitingVisitForPos;
  resolveScannedCheckinReceipt?: typeof resolveScannedCheckinReceipt;
  submitPosDeskReceipt: typeof submitPosDeskReceipt;
  touchCustomerDisplayLiveDraftActivity: typeof touchCustomerDisplayLiveDraftActivity;
  updatePosActiveDraft: typeof updatePosActiveDraft;
  updatePosLiveDraftCustomer: typeof updatePosLiveDraftCustomer;
};

const emptyDraft: DraftState = {
  amountInput: "",
  customerId: null,
  customerLookup: "",
  customerName: "",
  customerVisitId: null,
  discountInput: "",
  discountType: "fixed_amount",
  editingLineId: null,
  giftCardInput: "",
  note: "",
  selectedServiceId: null,
  selectedStaffId: null,
  tipInput: "",
};

const emptyCustomerCreateDraft: CustomerCreateDraft = {
  email: "",
  name: "",
  phone: "",
};

const EMPTY_REQUESTED_SERVICES: NonNullable<
  PosLiveDraftCustomer["requestedServices"]
> = [];

const POS_TOAST_DISMISS_MS = 5000;
const WAITING_DRAWER_MARGIN = 12;
const WAITING_DRAWER_DESKTOP_WIDTH = 420;
const WAITING_DRAWER_PORTABLE_WIDTH = 460;
const WAITING_DRAWER_MAX_HEIGHT = 560;
const DISPLAY_IDLE_RESET_SECONDS = 180;
const DISPLAY_ACTIVITY_THROTTLE_MS = 5000;
const PASSCODE_IDLE_CLEAR_MS = 2 * 60 * 1000;
const STAFF_TURN_HOLD_MS = 3000;
const STAFF_TURN_HOLD_MOVE_CANCEL_PX = 10;

type WaitingDrawerPlacement = {
  left: number;
  maxHeight: number;
  top: number;
  width: number;
};

function formatMoney(amount: number) {
  return new Intl.NumberFormat("en-US", {
    currency: "USD",
    style: "currency",
  }).format(amount);
}

function formatAppointmentTime(value: string | null) {
  if (!value) {
    return null;
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return null;
  }

  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function formatWaitDuration(value: string) {
  const checkedInAt = new Date(value).getTime();

  if (Number.isNaN(checkedInAt)) {
    return "Waiting";
  }

  const totalMinutes = Math.max(
    0,
    Math.floor((Date.now() - checkedInAt) / 60000),
  );

  if (totalMinutes < 1) {
    return "Just now";
  }

  if (totalMinutes < 60) {
    return `${totalMinutes}m`;
  }

  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
}

function getVisitSourceLabel(source: CustomerVisitQueueItem["source"]) {
  if (source === "appointment") {
    return "Appt";
  }

  if (source === "walk_in") {
    return "Walk-in";
  }

  return "Screen";
}

function getWaitingVisitMetaParts(visit: CustomerVisitQueueItem) {
  const appointmentTime = formatAppointmentTime(visit.appointmentStartAt);

  return [
    formatWaitDuration(visit.checkedInAt),
    appointmentTime ?? getVisitSourceLabel(visit.source),
    visit.serviceLabel,
    visit.assignedStaffName,
  ].filter((part): part is string => Boolean(part));
}

function normalizeKeypadInput(current: string, key: string) {
  if (key === "." && current.split("/").at(-1)?.includes(".")) {
    return current;
  }

  if (key === "/" && (!current || current.endsWith("/"))) {
    return current;
  }

  return `${current}${key}`;
}

function getFirstName(name: string) {
  return name.trim().split(/\s+/)[0] || name;
}

function getSalonInitials(name: string) {
  return (
    name
      .trim()
      .split(/\s+/)
      .map((part) => part[0])
      .filter(Boolean)
      .slice(0, 2)
      .join("")
      .toUpperCase() || "S"
  );
}

function getCustomerCreateDraftFromLookup(lookup: string): CustomerCreateDraft {
  const trimmed = lookup.trim();
  const looksLikeEmail = trimmed.includes("@");
  const looksLikePhone = /[0-9]/.test(trimmed) && !looksLikeEmail;

  return {
    email: looksLikeEmail ? trimmed : "",
    name: looksLikePhone || looksLikeEmail ? "" : trimmed,
    phone: looksLikePhone ? trimmed : "",
  };
}

function getDigitsOnly(value: string) {
  return value.replace(/\D/g, "");
}

function isCompleteUsPhone(value: string) {
  const digits = getDigitsOnly(value);
  return (
    digits.length === 10 || (digits.length === 11 && digits.startsWith("1"))
  );
}

function canOfferCustomerCreate(value: string) {
  const trimmed = value.trim();
  return isCompleteUsPhone(trimmed) || trimmed.length >= 6;
}

const STAFF_TURN_TONE_CLASSES = [
  "border-cyan-200/90 bg-gradient-to-br from-cyan-100/90 via-teal-50/90 to-white/80 text-zinc-950 shadow-[0_10px_24px_rgba(8,145,178,0.10)]",
  "border-lime-200/90 bg-gradient-to-br from-lime-100/90 via-green-50/90 to-white/80 text-zinc-950 shadow-[0_12px_26px_rgba(101,163,13,0.12)]",
  "border-yellow-300/90 bg-gradient-to-br from-yellow-100/95 via-amber-50/90 to-white/82 text-zinc-950 shadow-[0_14px_30px_rgba(217,119,6,0.14)]",
  "border-orange-300/90 bg-gradient-to-br from-orange-100/95 via-amber-100/90 to-white/82 text-zinc-950 shadow-[0_16px_34px_rgba(234,88,12,0.16)]",
  "border-rose-300/90 bg-gradient-to-br from-rose-100/95 via-orange-100/90 to-white/82 text-zinc-950 shadow-[0_18px_38px_rgba(244,63,94,0.18)]",
];

function clampNumber(value: number, min: number, max: number) {
  if (max < min) {
    return min;
  }

  return Math.min(max, Math.max(min, value));
}

function getWaitingDrawerPlacement(
  anchorRect: DOMRect | null,
  viewportWidth: number,
  viewportHeight: number,
  portable: boolean,
): WaitingDrawerPlacement {
  const availableWidth = Math.max(0, viewportWidth - WAITING_DRAWER_MARGIN * 2);
  const preferredWidth = portable
    ? WAITING_DRAWER_PORTABLE_WIDTH
    : WAITING_DRAWER_DESKTOP_WIDTH;
  const width = Math.min(preferredWidth, availableWidth);
  const anchorBottom = anchorRect?.bottom ?? WAITING_DRAWER_MARGIN;
  const anchorTop = anchorRect?.top ?? WAITING_DRAWER_MARGIN;
  const preferredTop = anchorBottom + 8;
  const heightLimit = Math.min(
    WAITING_DRAWER_MAX_HEIGHT,
    Math.max(0, viewportHeight - WAITING_DRAWER_MARGIN * 2),
  );
  const availableBelow = viewportHeight - preferredTop - WAITING_DRAWER_MARGIN;
  const top =
    availableBelow >= 240
      ? preferredTop
      : clampNumber(
          anchorTop - heightLimit - 8,
          WAITING_DRAWER_MARGIN,
          viewportHeight - heightLimit - WAITING_DRAWER_MARGIN,
        );
  const maxHeight = Math.max(
    0,
    Math.min(
      WAITING_DRAWER_MAX_HEIGHT,
      viewportHeight - top - WAITING_DRAWER_MARGIN,
    ),
  );
  const preferredLeft = anchorRect?.left ?? WAITING_DRAWER_MARGIN;
  const rightAlignedLeft = anchorRect
    ? anchorRect.right - width
    : WAITING_DRAWER_MARGIN;
  const left =
    preferredLeft + width <= viewportWidth - WAITING_DRAWER_MARGIN ||
    rightAlignedLeft < WAITING_DRAWER_MARGIN
      ? preferredLeft
      : rightAlignedLeft;

  return {
    left: clampNumber(
      left,
      WAITING_DRAWER_MARGIN,
      viewportWidth - width - WAITING_DRAWER_MARGIN,
    ),
    maxHeight,
    top,
    width,
  };
}

function getStaffCardToneClass(toneLevel: number, selected: boolean) {
  const boundedToneLevel = clampNumber(
    toneLevel,
    0,
    STAFF_TURN_TONE_CLASSES.length - 1,
  );

  return [
    STAFF_TURN_TONE_CLASSES[boundedToneLevel],
    selected
      ? "ring-2 ring-brand-orange ring-offset-2 ring-offset-white after:absolute after:right-2 after:top-2 after:h-2.5 after:w-2.5 after:rounded-full after:bg-white after:ring-2 after:ring-brand-orange after:content-['']"
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function hasPositiveAmount(line: PosDeskSessionLine) {
  return line.amount > 0;
}

function ReceiptClock({
  className = "text-sm text-zinc-600",
  timeOnly = false,
}: {
  className?: string;
  timeOnly?: boolean;
} = {}) {
  const [currentTime, setCurrentTime] = useState("");

  useEffect(() => {
    function updateClock() {
      const now = new Date();
      setCurrentTime(
        timeOnly
          ? now.toLocaleTimeString([], {
              hour: "numeric",
              minute: "2-digit",
            })
          : now.toLocaleString(),
      );
    }

    const timeoutId = window.setTimeout(updateClock, 0);
    const intervalId = window.setInterval(updateClock, 1000);

    return () => {
      window.clearTimeout(timeoutId);
      window.clearInterval(intervalId);
    };
  }, [timeOnly]);

  return <time className={className}>{currentTime}</time>;
}

function liveLineToSessionLine(
  line: PosLiveDraftView["staff_lines"][number],
  index: number,
): PosDeskSessionLine {
  return {
    amount: line.amount,
    amount_input:
      line.amountInput ?? (line.amount > 0 ? String(line.amount) : ""),
    amount_parts: line.amountParts ?? [],
    id: line.id,
    service_id: line.serviceId ?? null,
    service_label: line.label || `Service ${index + 1}`,
    sort_order: line.sortOrder ?? index + 1,
    staff_id: line.staffId,
    staff_name: line.staffName,
    turn_large_count: 0,
    turn_small_count: 0,
  };
}

export function PosDeskClient({
  sharedDraftActions,
  heldTicketLoad,
  heldTicketState,
  heldTicketUpdate,
  heldTicketCancel,
  holdSharedDraft,
  actions,
  canAdjustStaffTurn = false,
  activeSession,
  defaults: initialDefaults,
  offlineDraftSyncEnabled = false,
  pairedWorkstation = false,
  preferences,
  liveDraft,
  salonLogoUrl,
  salonName,
  services: initialServices,
  surface = "standard",
  staff: serverStaff,
  today,
  waitingVisits = [],
}: {
  sharedDraftActions?: {
    list: () => Promise<{ rows?: PortableSharedDraft[]; error?: string }>;
    save: (input: SharedDraftSaveInput) => Promise<{ draft?: PortableSharedDraft; error?: string }>;
    cancel: (input: { id: string; revision: number }) => Promise<{ draft?: PortableSharedDraft; error?: string }>;
  };
  actions?: Partial<PosDeskClientActions>;
  heldTicketLoad?: typeof loadServiceRelay;
  heldTicketState?: typeof getPosHeldTicketState;
  heldTicketUpdate?: typeof updatePosHeldTicket;
  heldTicketCancel?: (input: { visitId: string; revision: number }) => Promise<{ ok?: boolean; error?: string }>;
  holdSharedDraft?: (
    input: HoldPosDraftInput,
  ) => Promise<{
    shared?: boolean;
    ticket?: RelayTicket | null;
    error?: string;
  }>;
  canAdjustStaffTurn?: boolean;
  activeSession: PosDeskSessionView | null;
  defaults: PosDeskDefaults;
  offlineDraftSyncEnabled?: boolean;
  /** Server-confirmed enrollment, fixed before the desk is mounted. */
  pairedWorkstation?: boolean;
  preferences?: PosWorkspacePreferences;
  liveDraft: PosLiveDraftView | null;
  salonLogoUrl?: string | null;
  salonName: string;
  services: PosDeskService[];
  surface?: "portable" | "standard";
  staff: PosDeskStaff[];
  today?: string;
  waitingVisits?: CustomerVisitQueueItem[];
}) {
  const __vt = useWorkspaceTranslation();

  const portableWorkspaceState = usePortableWorkspaceState();
  const catalogPreferences = normalizeWorkspacePreferences(
    portableWorkspaceState?.preferences ?? preferences,
  );
  const replaceAmountLineRef = useRef<string | null>(null);
  const layoutPreferences = usePortablePosLayoutPreferences();
  const layoutAvailable = usePortablePosLayoutSettingsAvailable();
  const twoPaneLayout = surface === "portable" && layoutAvailable && layoutPreferences.layout === "two";
  const deskElement = useRef<HTMLDivElement>(null);
  const [compactWorkspace, setCompactWorkspace] = useState(true);
  useLayoutEffect(() => {
    const element = deskElement.current;
    if (!element || surface !== "portable") return;
    const measure = () => {
      const bounds = element.getBoundingClientRect();
      setCompactWorkspace(bounds.width < 1280 || bounds.height < 850);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element); measure();
    return () => observer.disconnect();
  }, [surface]);
  const amountInputs = useRef(new Map<string, HTMLInputElement>());
  const requestedAmountFocus = useRef<string | null>(null);
  const [amountFocusTick, setAmountFocusTick] = useState(0);
  const twoServicePicker = useRef<HTMLDialogElement>(null);
  const supplementalKeyboard = useSupplementalKeyboard();
  const showSupplementalKeyboard =
    surface !== "portable" || supplementalKeyboard;
  const [services, setServices] = useState(initialServices);
  const [defaults, setDefaults] = useState(initialDefaults);
  const [saveActionTarget, setSaveActionTarget] = useState<HTMLDivElement | null>(null);
  const staff = useMemo(
    () =>
      mergePortableStaff(
        serverStaff,
        portableWorkspaceState,
        today,
        defaults.staffCheckInEnabled,
      ),
    [serverStaff, portableWorkspaceState, today, defaults.staffCheckInEnabled],
  );
  const assignmentStaffIds = useRef(new Set(staff.map(member => member.id)));
  useEffect(() => { assignmentStaffIds.current = new Set(staff.map(member => member.id)); }, [staff]);
  useEffect(() => {
    if (
      !portableWorkspaceState ||
      today !== portableWorkspaceState.businessDate
    )
      return;
    for (const member of serverStaff) {
      const attendance = portableWorkspaceState.attendanceByStaffId[member.id];
      if (
        attendance &&
        member.today_status === attendance.status &&
        member.turns.queueTurns >= (attendance.queueTurnCount ?? 0)
      ) {
        portableWorkspaceState.setAttendance(member.id, null);
      }
    }
  }, [serverStaff, portableWorkspaceState, today]);
  const adjustStaffTurnAction = actions?.adjustStaffTurn;
  const cancelWaitingVisitAction =
    actions?.cancelWaitingVisitForPos ?? cancelWaitingVisitForPos;
  const createCustomerAction =
    actions?.createPosDeskCustomer ?? createPosDeskCustomer;
  const getLiveDraftAction = actions?.getPosLiveDraft ?? getPosLiveDraft;
  const searchCustomersAction =
    actions?.searchPosDeskCustomers ?? searchPosDeskCustomers;
  const selectWaitingVisitAction =
    actions?.selectWaitingVisitForPos ?? selectWaitingVisitForPos;
  const submitReceiptAction =
    actions?.submitPosDeskReceipt ?? submitPosDeskReceipt;
  const updateActiveDraftAction =
    actions?.updatePosActiveDraft ?? updatePosActiveDraft;
  const updateLiveDraftCustomerAction =
    actions?.updatePosLiveDraftCustomer ?? updatePosLiveDraftCustomer;
  const touchLiveDraftActivityAction =
    actions?.touchCustomerDisplayLiveDraftActivity ??
    touchCustomerDisplayLiveDraftActivity;
  const router = useRouter();
  const pathname = usePathname();
  const liveDraftIsOpen = liveDraft?.status === "draft";
  const initialLiveDraftCustomer = liveDraftIsOpen ? liveDraft.customer : null;
  const initialLiveDraftSelectedStaffId = liveDraftIsOpen
    ? liveDraft.selected_staff_id
    : null;
  const initialLiveDraftTip = liveDraftIsOpen ? liveDraft.tip : 0;
  const [draftStaffLines, setDraftStaffLines] = useState<PosDeskSessionLine[]>(
    liveDraftIsOpen
      ? liveDraft.staff_lines.map(liveLineToSessionLine)
      : (activeSession?.lines ?? []),
  );
  const initialSelectedLine =
    draftStaffLines.find(
      (line) => line.staff_id === initialLiveDraftSelectedStaffId,
    ) ?? null;
  const [draft, setDraft] = useState<DraftState>({
    ...emptyDraft,
    amountInput: initialSelectedLine?.amount_input ?? "",
    customerId: initialLiveDraftCustomer?.id ?? null,
    customerLookup: initialLiveDraftCustomer?.phone ?? "",
    customerName: initialLiveDraftCustomer?.name ?? "",
    customerVisitId: initialLiveDraftCustomer?.visitId ?? null,
    editingLineId: initialSelectedLine?.id ?? null,
    selectedServiceId: initialSelectedLine?.service_id ?? null,
    selectedStaffId: initialLiveDraftSelectedStaffId,
    tipInput: initialLiveDraftTip ? String(initialLiveDraftTip) : "",
  });
  const [customerCreateDraft, setCustomerCreateDraft] =
    useState<CustomerCreateDraft>(emptyCustomerCreateDraft);
  const [customerCreateField, setCustomerCreateField] =
    useState<CustomerCreateField>("name");
  const [customerResults, setCustomerResults] = useState<PosDeskCustomer[]>([]);
  const [customerSearchComplete, setCustomerSearchComplete] = useState(false);
  const [customerEdit, setCustomerEdit] = useState<{ cartId: string | null; customerKey: string; query: string } | null>(null);
  const customerSearchInput = useRef<HTMLInputElement>(null);
  const [keypadMode, setKeypadMode] = useState<KeypadMode>("amount");
  const [serviceSearch, setServiceSearch] = useState("");
  const [showCustomerCreateModal, setShowCustomerCreateModal] = useState(false);
  const [showCustomService, setShowCustomService] = useState(false);
  useTransientOverlay(() => setShowCustomService(false), showCustomService);
  const [parkedVisitIds, setParkedVisitIds] = useState<string[]>([]);
  const [showServicePicker, setShowServicePicker] = useState(false);
  useTransientOverlay(() => setShowServicePicker(false), twoPaneLayout && showServicePicker);
  useNativeDialogNavigation(twoServicePicker);
  useOverlayViewport(twoServicePicker, twoPaneLayout && showServicePicker, "panel");
  useEffect(() => {
    const dialog = twoServicePicker.current;
    if (twoPaneLayout && showServicePicker && dialog && !dialog.open) dialog.showModal();
  }, [twoPaneLayout, showServicePicker]);
  const [turnAdjustStaff, setTurnAdjustStaff] = useState<PosDeskStaff | null>(
    null,
  );
  useTransientOverlay(() => setTurnAdjustStaff(null), Boolean(turnAdjustStaff));
  const [turnAdjustDelta, setTurnAdjustDelta] = useState(0);
  const [turnAdjustReason, setTurnAdjustReason] = useState("");
  const [turnAdjustOperatorStaffId, setTurnAdjustOperatorStaffId] =
    useState("");
  const [turnAdjustOperatorPasscode, setTurnAdjustOperatorPasscode] =
    useState("");
  const [turnAdjustError, setTurnAdjustError] = useState("");
  const [turnHoldStaffId, setTurnHoldStaffId] = useState<string | null>(null);
  const [turnHoldProgress, setTurnHoldProgress] = useState(0);
  const [liveCustomer, setLiveCustomer] = useState<PosLiveDraftCustomer | null>(
    initialLiveDraftCustomer,
  );
  const [removedWaitingVisitIds, setRemovedWaitingVisitIds] = useState<
    Set<string>
  >(() => new Set());
  const [waitingVisitBusyId, setWaitingVisitBusyId] = useState<string | null>(
    null,
  );
  const [waitingDrawerOpen, setWaitingDrawerOpen] = useState(false);
  const [assignmentVisit, setAssignmentVisit] = useState<CustomerVisitQueueItem | null>(null);
  const [pendingWaitingCustomer, setPendingWaitingCustomer] = useState<CustomerVisitQueueItem | null>(null);
  const pendingWaitingIntent = useRef<CustomerSelectionIntent | null>(null);
  const [pendingExternalCustomer, setPendingExternalCustomer] = useState<PosLiveDraftCustomer | null>(null);
  const customerApproval = useRef<{ resolve: (approved:boolean)=>void; timer: ReturnType<typeof setTimeout> } | null>(null);
  useEffect(()=>()=>{if(customerApproval.current){clearTimeout(customerApproval.current.timer);customerApproval.current.resolve(false);customerApproval.current=null;}},[]);
  useTransientOverlay(()=>{pendingWaitingIntent.current=null;setPendingWaitingCustomer(null);},Boolean(pendingWaitingCustomer));
  useTransientOverlay(()=>finishCustomerApproval(false),Boolean(pendingExternalCustomer));
  const [pendingWaitingRemoval, setPendingWaitingRemoval] = useState<{ visit: CustomerVisitQueueItem; action: "left" | "remove" } | null>(null);
  const [sharedDraftRows, setSharedDraftRows] = useState<PortableSharedDraft[]>([]);
  const [sharedSnapshotReady, setSharedSnapshotReady] = useState(false);
  const closedSharedArchiveRef = useRef<string | null>(null);
  const sharedDraftRowsRef = useRef<PortableSharedDraft[]>([]);
  const sharedEpochRef = useRef(0);
  const sharedReadRef = useRef(0);
  const [portableLegacyDraftCount, setPortableLegacyDraftCount] = useState(0);
  const [sharedDraftError, setSharedDraftError] = useState<string | null>(null);
  const sharedMutationRef = useRef(false);
  useTransientOverlay(() => setWaitingDrawerOpen(false), waitingDrawerOpen);
  const [waitingDrawerPlacement, setWaitingDrawerPlacement] =
    useState<WaitingDrawerPlacement | null>(null);
  const [openWaitingVisitMenuId, setOpenWaitingVisitMenuId] = useState<
    string | null
  >(null);
  useTransientOverlay(
    () => setOpenWaitingVisitMenuId(null),
    Boolean(openWaitingVisitMenuId),
  );

  const [toast, setToast] = useState<PosToast | null>(null);
  const [customerClaim, setCustomerClaim] =
    useState<SubmittedCustomerClaim | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [closedNotice, setClosedNotice] = useState("");
  const [heldConflict, setHeldConflict] = useState<string | null>(null);
  const [isResetting, setIsResetting] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSharingDraft, setIsSharingDraft] = useState(false);
  const [liveDraftSyncNonce, setLiveDraftSyncNonce] = useState(0);
  const [posActivityTick, setPosActivityTick] = useState(0);
  const [, setLastAction] = useState("Ready");
  const [isPending, startTransition] = useTransition();
  const discountInputRef = useRef<HTMLInputElement | null>(null);
  const liveDraftVersionRef = useRef(liveDraft?.version ?? 0);
  const lastSyncedLiveDraftPayloadKeyRef = useRef("");
  const lastCompletedDisplayTouchSyncRef = useRef(0);
  const holdCompletedDisplayRef = useRef(liveDraft?.status === "closed");
  const holdStaffPointerRef = useRef<{
    completed: boolean;
    intervalId: number | null;
    pointerId: number;
    staff: PosDeskStaff;
    startClientX: number;
    startClientY: number;
    startedAt: number;
    target: HTMLButtonElement | null;
    timeoutId: number | null;
  } | null>(null);
  const resetInFlightRef = useRef(false);
  const suppressNextStaffClickRef = useRef(false);
  const submitLockedRef = useRef(false);
  const receiptRequestRef = useRef<string | null>(null);
  const tipInputRef = useRef<HTMLInputElement | null>(null);
  const waitingButtonRef = useRef<HTMLButtonElement | null>(null);
  const receiptLocked = isResetting || isSubmitting || isSharingDraft;
  const receiptLockMessage = isSubmitting
    ? "Receipt is submitting. Please wait."
    : isResetting
      ? "Receipt is resetting. Please wait."
      : isSharingDraft ? "Ticket is syncing. Please wait." : "Receipt is locked.";
  const liveDraftToken = liveDraft?.token;
  const giftCheckout = useRef<GiftCheckout>(() => Promise.resolve(null));
  const [giftSession, setGiftSession] = useState<GiftSession | null>(null);
  const [giftDelivery, setGiftDelivery] = useState<GiftSession | null>(null);
  const registerGiftCheckout = useCallback((fn: GiftCheckout) => {
    giftCheckout.current = fn;
  }, []);
  const [rewardView, setRewardView] = useState<RewardView | null>(null);
  useEffect(() => {
    const desktop = desktopDevice();
    if (!desktop?.display || !liveDraftToken || !portableWorkspaceState?.scope)
      return;
    let active = true;
    void desktop.display.pair(liveDraftToken);
    const prepare = async () => {
      if (
        desktop.offline ||
        !navigator.onLine ||
        !("serviceWorker" in navigator)
      )
        return;
      const worker = await registerPortableServiceWorker();
      if (active)
        worker?.postMessage({
          kind: "portable-prepare",
          scope: portableWorkspaceState.scope,
          displayPath:
            "/pos/customer-display?token=" + encodeURIComponent(liveDraftToken),
        });
    };
    void prepare().catch(() => {});
    window.addEventListener("online", prepare);
    return () => {
      active = false;
      window.removeEventListener("online", prepare);
    };
  }, [liveDraftToken, portableWorkspaceState?.scope]);
  const staffRealtimeSalonId =
    liveDraft?.salon_id ?? activeSession?.salon_id ?? null;
  const sharedSummary = useHeldTicketQueue(
    sharedDraftActions ? null : staffRealtimeSalonId,
    sharedDraftActions ? undefined : heldTicketLoad,
  );
  const isPortableSurface = surface === "portable";
  const localFirstDraft = isPortableSurface && (Boolean(sharedDraftActions) || offlineDraftSyncEnabled || pairedWorkstation);
  const waitingScope = portableWorkspaceState?.scope;
  const refreshSharedRows = useCallback(async () => {
    if (!sharedDraftActions) return [];
    if(sharedMutationRef.current)return sharedDraftRowsRef.current;
    const epoch=sharedEpochRef.current,request=++sharedReadRef.current;
    const result = await sharedDraftActions.list();
    if(epoch!==sharedEpochRef.current || request!==sharedReadRef.current || sharedMutationRef.current)return sharedDraftRowsRef.current;
    if (result.error || !result.rows) throw new Error(result.error ?? "Could not refresh saved drafts.");
    sharedDraftRowsRef.current = result.rows;
    setSharedDraftRows(result.rows);
    setSharedSnapshotReady(true);
    setSharedDraftError(null);
    return result.rows;
  }, [sharedDraftActions]);
  const loadLegacySavedTickets = useCallback(async () => {
    if (!heldTicketLoad) return { data: undefined, error: "Could not load service drafts." };
    const result = await heldTicketLoad(true);
    if (result.data) {
      const linked = new Set(sharedDraftRowsRef.current.map(row => row.visitId).filter(Boolean));
      const tickets = result.data.tickets.filter(ticket => ticket.lines.length > 0 && !linked.has(ticket.visitId));
      setPortableLegacyDraftCount(tickets.length);
      return { ...result, data: { ...result.data, tickets } };
    }
    return result;
  }, [heldTicketLoad]);
  useEffect(() => {
    if (!isPortableSurface || !sharedDraftActions) return;
    let active = true, running = false;
    const refresh = async () => {
      if (running || !navigator.onLine || document.visibilityState !== "visible") return;
      running = true;
      try { await refreshSharedRows(); if (active) await loadLegacySavedTickets(); }
      catch (error) { if (active) setSharedDraftError(error instanceof Error ? error.message : "Reconnect to refresh drafts."); }
      finally { running = false; }
    };
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, 15000);
    window.addEventListener("focus", refresh); window.addEventListener("online", refresh); window.addEventListener(WAITING_CHANGED, refresh);
    return () => { active = false; window.clearInterval(timer); window.removeEventListener("focus", refresh); window.removeEventListener("online", refresh); window.removeEventListener(WAITING_CHANGED, refresh); };
  }, [isPortableSurface, sharedDraftActions, refreshSharedRows, loadLegacySavedTickets]);
  const [receiptScan, setReceiptScan] = useState("");
  const [receiptScanBusy, setReceiptScanBusy] = useState(false);
  const [receiptScanError, setReceiptScanError] = useState("");
  const [currentWaitingVisits, setCurrentWaitingVisits] =
    useState(waitingVisits);
  const [editingVisit, setEditingVisit] =
    useState<CustomerVisitQueueItem | null>(null);
  useTransientOverlay(() => setEditingVisit(null), Boolean(editingVisit));
  const [visitEditName, setVisitEditName] = useState("");
  const [visitEditPhone, setVisitEditPhone] = useState("");
  const waitingRequestRunning = useRef(false);
  const refreshWaiting = useCallback(async () => {
    if (
      !isPortableSurface ||
      !navigator.onLine ||
      (isPortableSurface && pathname !== "/pos/portable") ||
      document.visibilityState !== "visible" ||
      waitingRequestRunning.current
    )
      return;
    waitingRequestRunning.current = true;
    try {
      const response = await fetch("/api/pos/portable/waiting?protocol=2", {
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) return;
      const result = await response.json();
      if (result.ok && Array.isArray(result.data)) {
        let rows: CustomerVisitQueueItem[] = result.data;
        if (waitingScope && localFirstDraft) {
          for (const operation of await listPortableOperations(waitingScope)) {
            if (operation.kind !== "visit" || operation.state === "synced")
              continue;
            const payload = operation.payload;
            rows =
              payload.action === "edit"
                ? rows.map((row) =>
                    row.id === payload.visitId
                      ? {
                          ...row,
                          customerName: String(payload.name),
                          customerPhone: String(payload.phone),
                        }
                      : row,
                  )
                : rows.filter((row) => row.id !== payload.visitId);
          }
        }
        setCurrentWaitingVisits(rows);
        try {
          if (waitingScope && localFirstDraft) localStorage.setItem(
            `kingpos:waiting:checkin-only:${waitingScope}`,
            JSON.stringify({ at: Date.now(), rows }),
          );
        } catch {
          /* Queue cache is optional; receipt durability is checked separately. */
        }
      }
    } catch {
      /* Keep the last queue while offline. */
    } finally {
      waitingRequestRunning.current = false;
    }
  }, [localFirstDraft, waitingScope, isPortableSurface, pathname]);
  useEffect(() => {
    if (!localFirstDraft) return;
    try {
      const cached = JSON.parse(
        localStorage.getItem(`kingpos:waiting:checkin-only:${waitingScope}`) ?? "null",
      );
      if (
        cached &&
        Date.now() - cached.at < 86400000 &&
        Array.isArray(cached.rows)
      )
        queueMicrotask(() => setCurrentWaitingVisits(cached.rows));
    } catch {
      /* Fetch a fresh queue when connected. */
    }
    if (waitingScope)
      void listPortableOperations(waitingScope)
        .then((operations) => {
          setCurrentWaitingVisits((current) =>
            operations
              .filter((op) => op.kind === "visit" && op.state !== "synced")
              .reduce(
                (rows, op) =>
                  op.payload.action === "edit"
                    ? rows.map((row) =>
                        row.id === op.payload.visitId
                          ? {
                              ...row,
                              customerName: String(op.payload.name),
                              customerPhone: String(op.payload.phone),
                            }
                          : row,
                      )
                    : rows.filter((row) => row.id !== op.payload.visitId),
                current,
              ),
          );
        })
        .catch(() => {});
    queueMicrotask(() => {
      void refreshWaiting();
    });
    const channel =
      typeof BroadcastChannel === "undefined"
        ? null
        : new BroadcastChannel(WAITING_CHANGED);
    const refresh = () => {
      void refreshWaiting();
    };
    if (channel) channel.onmessage = refresh;
    window.addEventListener("online", refresh);
    window.addEventListener(WAITING_CHANGED, refresh);
    window.addEventListener(PORTABLE_OPERATIONS_CHANGED, refresh);
    // Recover missed check-in events while Waiting is closed. The versioned
    // cache above intentionally ignores the former scheduled-only queue.
    const stopClock = startPosWaitingClock(refresh);
    return () => {
      stopClock();
      channel?.close();
      window.removeEventListener("online", refresh);
      window.removeEventListener(WAITING_CHANGED, refresh);
      window.removeEventListener(PORTABLE_OPERATIONS_CHANGED, refresh);
    };
  }, [localFirstDraft, refreshWaiting, waitingScope]);
  useEffect(() => {
    if (!isPortableSurface || localFirstDraft) return;
    const refresh = () => { void refreshWaiting(); };
    const first = window.setTimeout(refresh, 0);
    const stopClock = startPosWaitingClock(refresh);
    window.addEventListener(WAITING_CHANGED, refresh);
    return () => { window.clearTimeout(first); stopClock(); window.removeEventListener(WAITING_CHANGED, refresh); };
  }, [isPortableSurface, localFirstDraft, refreshWaiting]);
  const selectedWaitingVisitId = draft.customerVisitId;
  const visitQueue = useMemo(
    () =>
      (isPortableSurface ? currentWaitingVisits : waitingVisits).filter(
        (visit) =>
          !removedWaitingVisitIds.has(visit.id) &&
          visit.id !== selectedWaitingVisitId &&
          !parkedVisitIds.includes(visit.id),
      ),
    [
      removedWaitingVisitIds,
      waitingVisits,
      currentWaitingVisits,
      isPortableSurface,
      selectedWaitingVisitId,
      parkedVisitIds,
    ],
  );
  const updateWaitingDrawerPlacement = useCallback(() => {
    if (typeof window === "undefined") {
      return;
    }

    setWaitingDrawerPlacement(
      getWaitingDrawerPlacement(
        waitingButtonRef.current?.getBoundingClientRect() ?? null,
        window.innerWidth,
        window.innerHeight,
        isPortableSurface || window.innerWidth < 640,
      ),
    );
  }, [isPortableSurface]);

  const selectedCustomer = liveCustomer;
  const requestedServices =
    selectedCustomer?.requestedServices ?? EMPTY_REQUESTED_SERVICES;
  const serviceIdSet = useMemo(
    () => new Set(services.map((service) => service.id)),
    [services],
  );
  const tipAmount = Number(draft.tipInput || 0);
  const discountAmount = Number(draft.discountInput || 0);
  const staffLines = draftStaffLines;
  useLayoutEffect(() => {
    if (!twoPaneLayout) { requestedAmountFocus.current = null; return; }
    if (receiptLocked || !requestedAmountFocus.current) return;
    const id = requestedAmountFocus.current;
    if (draft.editingLineId !== id) return;
    const input = amountInputs.current.get(id);
    if (!input) return;
    requestedAmountFocus.current = null;
    input.focus({ preventScroll: true });
    input.select();
  }, [twoPaneLayout, amountFocusTick, draft.editingLineId, receiptLocked]);
  useEffect(() => {
    const element = deskElement.current;
    if (!twoPaneLayout || !element) return;
    const viewport = window.visualViewport;
    let frame = 0;
    function fit() {
      if (!element) return;
      if (viewport && Math.abs(viewport.scale - 1) > .01) {
        element.style.removeProperty("--pos-two-visible-height");
        element.removeAttribute("data-pos-two-keyboard-open");
        return;
      }
      const height = viewport?.height ?? window.innerHeight;
      const active = document.activeElement;
      const textInput = active instanceof HTMLTextAreaElement || (active instanceof HTMLInputElement && !["button", "checkbox", "color", "file", "hidden", "image", "radio", "range", "reset", "submit"].includes(active.type));
      const editable = textInput && !active.matches(":disabled") && !active.readOnly && active.inputMode !== "none";
      const keyboard = editable && window.innerHeight - height > 100;
      element.toggleAttribute("data-pos-two-keyboard-open", Boolean(keyboard));
      if (!keyboard) {
        element.style.removeProperty("--pos-two-visible-height");
        return;
      }
      const visible = Math.max(180, (viewport?.offsetTop ?? 0) + height - element.getBoundingClientRect().top);
      element.style.setProperty("--pos-two-visible-height", `${visible}px`);
    }
    function schedule() { cancelAnimationFrame(frame); frame = requestAnimationFrame(fit); }
    fit();
    viewport?.addEventListener("resize", schedule);
    viewport?.addEventListener("scroll", schedule);
    window.addEventListener("resize", schedule);
    document.addEventListener("focusin", schedule);
    document.addEventListener("focusout", schedule);
    return () => {
      cancelAnimationFrame(frame);
      viewport?.removeEventListener("resize", schedule);
      viewport?.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      document.removeEventListener("focusin", schedule);
      document.removeEventListener("focusout", schedule);
      element.style.removeProperty("--pos-two-visible-height");
      element.removeAttribute("data-pos-two-keyboard-open");
    };
  }, [twoPaneLayout]);
  const positiveStaffLines = useMemo(
    () => staffLines.filter(hasPositiveAmount),
    [staffLines],
  );
  const unpricedRequestedServices = useMemo(
    () =>
      requestedServices.filter(
        (service) =>
          !positiveStaffLines.some((line) => line.service_id === service.id),
      ),
    [positiveStaffLines, requestedServices],
  );
  const tipSuggestions =
    defaults.tipSuggestions.length > 0
      ? defaults.tipSuggestions.slice(0, 4)
      : [5, 10, 15, 20];
  const sortedStaff = useMemo(
    () =>
      isPortableSurface
        ? staff
            .map((member) => {
              const attendance =
                portableWorkspaceState?.attendanceByStaffId[member.id];

              if (!attendance) return member;

              return {
                ...member,
                check_in_at: attendance.checkInAt ?? member.check_in_at,
                check_in_sequence:
                  attendance.checkInSequence ?? member.check_in_sequence,
                today_status: attendance.status as PosDeskStaff["today_status"],
                turns: {
                  ...member.turns,
                  queueTurns:
                    attendance.queueTurnCount ?? member.turns.queueTurns,
                },
              };
            })
            .sort(
              (left, right) =>
                (left.turns.queueTurns ?? left.turns.largeTurns) -
                  (right.turns.queueTurns ?? right.turns.largeTurns) ||
                (left.check_in_sequence ?? Number.MAX_SAFE_INTEGER) -
                  (right.check_in_sequence ?? Number.MAX_SAFE_INTEGER) ||
                left.display_name.localeCompare(right.display_name),
            )
        : staff,
    [isPortableSurface, portableWorkspaceState, staff],
  );
  const staffTurnToneCounts = useMemo(
    () =>
      sortedStaff.map(
        (member) => member.turns.queueTurns ?? member.turns.largeTurns,
      ),
    [sortedStaff],
  );
  const customerClaimUrl = useMemo(() => {
    if (!customerClaim) {
      return null;
    }

    if (typeof window === "undefined") {
      return customerClaim.claimPath;
    }

    return new URL(customerClaim.claimPath, window.location.origin).toString();
  }, [customerClaim]);
  const totalLines = useMemo(
    () => staffLines.map((line) => ({ line_total: line.amount })),
    [staffLines],
  );
  const filteredServices = useMemo(() => {
    return services.filter((service) =>
      searchTextMatches([service.name, service.category], serviceSearch),
    );
  }, [serviceSearch, services]);
  const baseTotals = useMemo(
    () =>
      calculateTicketTotals({
        discountType: draft.discountType,
        discountValue:
          Number.isFinite(discountAmount) && discountAmount > 0
            ? discountAmount
            : 0,
        items: totalLines,
        tipType: "fixed_amount",
        tipValue: Number.isFinite(tipAmount) && tipAmount > 0 ? tipAmount : 0,
      }),
    [discountAmount, draft.discountType, tipAmount, totalLines],
  );
  const rewardDiscount =
    rewardView?.request?.status === "confirmed"
      ? rewardView.request.valueCents / 100
      : 0;
  const totals =
    rewardDiscount > 0
      ? calculateTicketTotals({
          items: totalLines,
          discountType: "fixed_amount",
          discountValue: baseTotals.discount_amount + rewardDiscount,
          tipValue: baseTotals.tip_value,
        })
      : baseTotals;
  const pendingFinancialWork = Boolean(giftSession?.status === "open" && (giftSession.amount > 0 || giftSession.purchase > 0)) ||
    Boolean(rewardView?.request && ["requested","suggested","confirmed"].includes(rewardView.request.status));
  const pendingFinancialMessage = "Finish or remove the pending gift card or reward request before saving, resetting or changing this ticket. Your work is kept.";
  const rewardReceipt = {
    sharedDraftId: draft.sharedDraft?.id,
    sharedDraftRevision: draft.sharedDraft?.revision,
    newCustomer: draft.newCustomer,
    customerId: draft.customerId ?? selectedCustomer?.id,
    customerVisitId: draft.customerVisitId ?? selectedCustomer?.visitId ?? null,
    discountType: draft.discountType,
    discountValue: baseTotals.discount_value,
    lines: positiveStaffLines.map((line, index) => ({
      amountInput: line.amount_input,
      amountParts: line.amount_parts,
      serviceId: line.service_id,
      serviceLabel: line.service_label || `Service ${index + 1}`,
      staffId: line.staff_id,
      total: line.amount,
    })),
  };
  const liveStaffLines = useMemo<PosLiveDraftView["staff_lines"]>(
    () =>
      staffLines.map((line, index) => ({
        amount: line.amount,
        amountInput: line.amount_input,
        amountParts: line.amount_parts,
        id: line.id,
        label: line.service_label || `Service ${index + 1}`,
        serviceId: line.service_id,
        sortOrder: line.sort_order,
        staffId: line.staff_id,
        staffName: line.staff_name ?? "Assigned staff",
      })),
    [staffLines],
  );
  const liveTotalBeforeTip = useMemo(
    () => Math.max(0, totals.total - totals.tip_amount),
    [totals.tip_amount, totals.total],
  );
  const liveDraftPayloadKey = useMemo(
    () =>
      JSON.stringify({
        ...(localFirstDraft ? { customer: liveCustomer } : {}),
        discount: totals.discount_amount,
        selectedStaffId: draft.selectedStaffId,
        staffLines: liveStaffLines,
        subtotal: totals.subtotal,
        tax: totals.tax_amount,
        tip: totals.tip_amount,
        token: liveDraftToken,
        total: totals.total,
        totalBeforeTip: liveTotalBeforeTip,
      }),
    [
      localFirstDraft,
      liveCustomer,
      draft.selectedStaffId,
      liveDraftToken,
      liveStaffLines,
      liveTotalBeforeTip,
      totals.discount_amount,
      totals.subtotal,
      totals.tax_amount,
      totals.tip_amount,
      totals.total,
    ],
  );
  const hasUnsavedDraftWork = useMemo(
    () =>
      staffLines.length > 0 ||
      Boolean(selectedCustomer) ||
      Boolean(draft.customerId) ||
      Boolean(draft.customerLookup.trim()) ||
      Boolean(draft.customerName.trim()) ||
      Boolean(draft.customerVisitId) ||
      Boolean(draft.discountInput.trim()) ||
      Boolean(draft.giftCardInput.trim()) ||
      Boolean(draft.note.trim()) ||
      Boolean(draft.tipInput.trim()) ||
      Boolean(draft.selectedServiceId) ||
      Boolean(draft.customServiceName) ||
      Boolean(draft.selectedStaffId),
    [
      draft.customerId,
      draft.customerLookup,
      draft.customerName,
      draft.customerVisitId,
      draft.discountInput,
      draft.giftCardInput,
      draft.note,
      draft.selectedServiceId,
      draft.customServiceName,
      draft.selectedStaffId,
      draft.tipInput,
      selectedCustomer,
      staffLines.length,
    ],
  );
  usePortableCloseGuard(localFirstDraft && hasUnsavedDraftWork);
  useEffect(() => {
    if (surface !== "portable" || !staffRealtimeSalonId) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      try {
        const saved = JSON.parse(
          localStorage.getItem("kingpos:catalog:" + staffRealtimeSalonId) ??
            "null",
        );
        if (Array.isArray(saved)) setServices(saved);
      } catch {
        /* The initial catalog remains usable. */
      }
    });
    return () => {
      active = false;
    };
  }, [surface, staffRealtimeSalonId]);
  usePosResourceRefresh(
    surface === "portable" ? staffRealtimeSalonId : null,
    "catalog",
    async () => {
      const data = portableWorkspaceState?.readResource
        ? await portableWorkspaceState.readResource<{ services: PosDeskService[] }>("catalog")
        : await fetch("/api/pos/portable/workspace?resource=catalog", {
            cache: "no-store", signal: AbortSignal.timeout(8000),
          }).then(response => {
            if (!response.ok) throw new Error("Could not refresh the service catalog.");
            return response.json();
          });
      if (!Array.isArray(data.services)) throw new Error("The service catalog response is incomplete.");
      setServices(data.services);
      try {
        localStorage.setItem(
          "kingpos:catalog:" + staffRealtimeSalonId,
          JSON.stringify(data.services),
        );
      } catch {
        /* Ticket persistence uses its separate durable store. */
      }
    },
  );
  usePosResourceRefresh(
    staffRealtimeSalonId,
    "waiting",
    async () => {
      await refreshWaiting();
      if (sharedDraftActions) await refreshSharedRows();
    },
    { enabled: !isPortableSurface || pathname === "/pos/portable" },
  );
  useEffect(() => {
    if (hasUnsavedDraftWork) return;
    const next = portableWorkspaceState?.settings;
    if (!next) return;
    let active = true;
    queueMicrotask(() => {
      if (active)
        setDefaults((current) => ({
          ...current,
          largeTurnThreshold: Number(
            next.large_turn_threshold ?? current.largeTurnThreshold,
          ),
          staffCheckInEnabled:
            typeof next.staff_check_in_enabled === "boolean"
              ? next.staff_check_in_enabled
              : current.staffCheckInEnabled,
          tipSuggestions: Array.isArray(next.tip_suggestions)
            ? (next.tip_suggestions as number[])
            : current.tipSuggestions,
        }));
    });
    return () => {
      active = false;
    };
  }, [hasUnsavedDraftWork, portableWorkspaceState?.settings]);
  const recovery = useMemo(
    () => ({
      draft: { ...draft, giftCardInput: "" },
      lines: draftStaffLines,
      customer: liveCustomer,
    }),
    [draft, draftStaffLines, liveCustomer],
  );
  function recoveryFromHeld(found: RelayTicket): typeof recovery {
    const lines = heldTicketSessionLines(found),
      customer = heldTicketCustomer(found),
      first = lines[0];
    const appointmentAssignments = found.appointmentId ? appointmentSelectionAssignments(found) : undefined;
    const pendingOffer = found.offers.find(offer => offer.status === "working" || offer.status === "offered");
    const bookedServiceId = appointmentAssignments?.[0]?.serviceId ?? null;
    const bookedStaffId = appointmentServiceStaffId(appointmentAssignments, bookedServiceId, new Set(staff.map(member => member.id)));
    return {
      draft: {
        ...emptyDraft,
        appointmentAssignments,
        appointmentStaffSelectionExplicit: false,
        heldRequestedServices: found.requestedServices,
        heldTicket: { visitId: found.visitId, revision: found.revision },
        customerQueueNumber: found.queueNumber,
        note: found.draftNote ?? "",
        customerId: customer.id,
        customerName: customer.name,
        customerVisitId: found.visitId,
        editingLineId: first?.id ?? null,
        selectedStaffId: first?.staff_id ?? pendingOffer?.staffId ?? bookedStaffId ?? null,
        selectedServiceId: first?.service_id ?? pendingOffer?.serviceId ?? bookedServiceId,
        amountInput: first?.amount_input ?? "",
        tipInput: String(found.draftTip || ""),
        discountInput: String(found.draftDiscount || ""),
      },
      lines,
      customer,
    };
  }
  async function loadSharedRecovery(row:PortableSharedDraft) {
    let value=recoveryWithSharedLink<typeof recovery>(row);
    const booking=row.booking;
    if(value.draft.sourceBookingId && booking && booking.updatedAt!==value.draft.sourceBookingUpdatedAt) {
      if(booking.customerId===value.draft.customerId && !booking.receiptId && ["scheduled","confirmed","checked_in","in_service"].includes(booking.status) && !["requested","cancelled","declined"].includes(booking.confirmationStatus ?? "")) {
        value={...value,draft:{...value.draft,sourceBookingUpdatedAt:booking.updatedAt}};
        const appointmentTime=new Date(booking.startAt).toLocaleString("en-US",{month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZone:portableWorkspaceState?.timezone});
        setClosedNotice(`Appointment updated: ${appointmentTime}. This ticket's services are kept; review them before Submit.`);
      } else {
        setClosedNotice(twoPaneLayout ? "This appointment changed or is no longer available. Review it in Book, or use Change on this receipt to detach the appointment while keeping services." : "This appointment changed or is no longer available. Review it in Book, or choose the customer pencil, then Use as walk-in to keep services without the appointment.");
      }
    }
    if(!value.draft.heldTicket || !heldTicketLoad)return value;
    const latest=await heldTicketLoad(true);
    if(latest.error || !latest.data)throw new Error(latest.error ?? "Connect to open this service draft.");
    const held=latest.data.tickets.find(ticket=>ticket.visitId===value.draft.heldTicket!.visitId);
    if(!held)throw new Error("This service ticket was closed at another register. Refresh Saved tickets.");
    if(held.revision===value.draft.heldTicket.revision)return value;
    if(portableWorkspaceState)preserveHeldEdits(portableWorkspaceState.scope,value,`Edits · ${value.draft.customerName}`);
    setClosedNotice("This service ticket changed at another register. Its latest version is open; your earlier draft edits are kept in Saved tickets.");
    const next=recoveryFromHeld(held);
    return {...next,draft:{...next.draft,sharedDraft:value.draft.sharedDraft}};
  }
  const restorePortableDraft = useCallback((saved: typeof recovery) => {
    if (
      !saved?.draft ||
      !Array.isArray(saved.lines) ||
      saved.lines.length > 200
    )
      return;
    setCustomerEdit(null);
    setKeypadMode(current => current === "customer_search" ? "amount" : current);
    setToast(null);
    setDraft({ ...emptyDraft, ...saved.draft, giftCardInput: "" });
    setDraftStaffLines(saved.lines);
    setLiveCustomer(saved.customer ?? null);
  }, []);
  const onPortableVersion = useCallback((version: number) => {
    liveDraftVersionRef.current = Math.max(
      liveDraftVersionRef.current,
      version,
    );
  }, []);
  const {
    ready: portableDraftReady,
    enqueue: enqueuePortableDraft,
    flush: flushPortableDraft,
    observeVersion: observePortableVersion,
    persistLocal: persistLocalPortableDraft,
    checkpoint: checkpointPortableDraft,
    recoveryKey: portableRecoveryKey,
    registrationReview,legacyCandidates,recoverRegistration,chooseLegacy,
  } = usePortableDraft({
    timezone: portableWorkspaceState?.timezone,
    paired: pairedWorkstation,
    legacyTokens:portableWorkspaceState?.legacyDraftTokens,
    registrationGeneration:portableWorkspaceState?.enrollmentGeneration,
    registeredDeviceId:portableWorkspaceState?.deviceId,
    scope:
      localFirstDraft && liveDraftToken
        ? `${staffRealtimeSalonId}:${liveDraftToken}`
        : null,
    operationScope: portableWorkspaceState?.scope,
    busy: hasUnsavedDraftWork,
    operationBusy: receiptLocked,
    financialPending: pendingFinancialWork,
    version: liveDraft?.version ?? 0,
    recovery,
    emptyRecovery: {
      draft: { ...emptyDraft, giftCardInput: "", note: "" },
      lines: [],
      customer: null,
    },
    restore: restorePortableDraft,
    onVersion: onPortableVersion,
  });
  const pendingLocalTip = useRef<number | null>(null);
  async function saveSharedRecovery(value: typeof recovery, state: "active" | "saved", importId?: string) {
    if(pendingFinancialWork && !importId)throw new Error(pendingFinancialMessage);
    if (!sharedDraftActions || !navigator.onLine) throw new Error("Reconnect to sync this ticket across devices. Your work is kept on this device.");
    if (sharedMutationRef.current) throw new Error("This ticket is already syncing. Please wait.");
    sharedMutationRef.current = true;
    sharedEpochRef.current++;
    setIsSharingDraft(true);
    try {
      const link = value.draft.sharedDraft;
      const id = link?.id ?? value.draft.sharedDraftAttemptId ?? importId ?? (localCartId.current ??= crypto.randomUUID());
      const startingCart = localCartId.current;
      const startingPayload = currentPortablePayload.current;
      if(!link && !importId && !value.draft.sharedDraftAttemptId) {
        const attempted={...localRecovery.current,draft:{...localRecovery.current.draft,sharedDraftAttemptId:id}};
        if(!persistLocalPortableDraft(JSON.parse(currentPortablePayload.current),attempted)) throw new Error("Could not preserve this save attempt. Your ticket is kept.");
        checkpointPortableDraft(attempted);localRecovery.current=attempted;
        setDraft(current=>({...current,sharedDraftAttemptId:id}));
      }
      const result = await sharedDraftActions.save({
        id, expectedRevision: link?.revision ?? 0,
        payload: sharedRecoveryPayload(value), state,
        label: `${value.draft.customerName || "Walk-in ticket"} · ${value.lines.map(line => line.service_label).filter(Boolean).join(" / ")}`.slice(0,300),
        visitId: value.draft.customerVisitId,
        bookingId: value.draft.sourceBookingId ?? null,
      });
      if (result.error || !result.draft) throw new Error(result.error ?? "Could not sync this draft. Your ticket has been kept.");
      const next = recoveryWithSharedLink<typeof recovery>(result.draft);
      sharedDraftRowsRef.current = [...sharedDraftRowsRef.current.filter(row => row.id !== result.draft!.id), result.draft];
      setSharedDraftRows(sharedDraftRowsRef.current);
      setSharedDraftError(null);
      if(!importId && (startingCart!==localCartId.current || startingPayload!==currentPortablePayload.current)) throw new Error("This ticket changed while syncing. Your shared draft is kept in Saved tickets; your current work has not been replaced.");
      return next;
    } finally { sharedEpochRef.current++;sharedMutationRef.current = false; setIsSharingDraft(false); }
  }
  function applySharedRecovery(value: typeof recovery) {
    const payload = {
      ...JSON.parse(currentPortablePayload.current), customer: value.customer,
      selectedStaffId: value.draft.selectedStaffId,
      staffLines: value.lines.map(line => ({id:line.id,staffId:line.staff_id,staffName:line.staff_name ?? "",serviceId:line.service_id,label:line.service_label,amount:line.amount,amountInput:line.amount_input,amountParts:line.amount_parts,sortOrder:line.sort_order})),
    };
    if (!persistLocalPortableDraft(payload, value)) throw new Error("Could not update this device. The shared draft is kept.");
    currentPortablePayload.current = JSON.stringify(payload);
    localRecovery.current = value;
    if (value.draft.sharedDraft) {
      localCartId.current = value.draft.sharedDraft.id;
      receiptRequestRef.current = value.draft.sharedDraft.id;
    }
    checkpointPortableDraft(value);
    restorePortableDraft(value);
  }
  function finishCustomerApproval(approved:boolean) {
    const pending=customerApproval.current;
    customerApproval.current=null;setPendingExternalCustomer(null);
    if(pending){clearTimeout(pending.timer);pending.resolve(approved);}
  }
  async function approveCustomerChange(customer:PosLiveDraftCustomer) {
    const current=localRecovery.current.draft;
    if ((!current.customerId && !current.customerName) || (customer.id && current.customerId===customer.id)) return true;
    if (customerApproval.current) return false;
    return new Promise<boolean>(resolve=>{
      const timer=setTimeout(()=>finishCustomerApproval(false),45000);
      customerApproval.current={resolve,timer};setPendingExternalCustomer(customer);
    });
  }
  async function syncCustomerIdentity(customer:PosLiveDraftCustomer, expected?:CustomerSelectionIntent) {
    const original:CustomerSelectionIntent=expected ?? {cartId:localCartId.current,revision:currentPortablePayload.current};
    if(original.isCurrent && !original.isCurrent()) return false;
    if(!await approveCustomerChange(customer)) return false;
    if((original.isCurrent && !original.isCurrent()) || submitLockedRef.current || resetInFlightRef.current || sharedMutationRef.current ||
      original.cartId!==localCartId.current || original.revision!==currentPortablePayload.current) return false;
    const value=localRecovery.current;
    // Selecting the same profile again is not a request to detach its claimed
    // visit/booking, which is correctly absent from the Waiting projection.
    const preserveCurrentLinks=!!customer.id && value.draft.customerId===customer.id &&
      (!customer.visitId || customer.visitId===value.draft.customerVisitId);
    const matches=preserveCurrentLinks ? [] : currentWaitingVisits.filter(visit=>visit.customerId===customer.id && (!customer.visitId || (visit.visitId ?? visit.id)===customer.visitId));
    if(matches.length>1 && !customer.visitId){setWaitingDrawerOpen(true);showError("Choose this customer's check-in or appointment from Waiting.");return false;}
    const visit=matches[0];
    const nextDraft:DraftState={...value.draft,customerId:customer.id,customerName:customer.name,customerLookup:customer.phone ?? "",newCustomer:undefined,
      customerVisitId:preserveCurrentLinks ? value.draft.customerVisitId : customer.visitId ?? (visit?.queueKind === "booking" ? null : visit?.visitId ?? visit?.id ?? null),
      sourceBookingId:preserveCurrentLinks ? value.draft.sourceBookingId : visit?.queueKind === "booking" ? visit.appointmentId : null,
      sourceBookingUpdatedAt:preserveCurrentLinks ? value.draft.sourceBookingUpdatedAt : visit?.queueKind === "booking" ? visit.appointmentUpdatedAt ?? null : null,
      customerQueueNumber:preserveCurrentLinks ? value.draft.customerQueueNumber : visit?.queueNumber,
      ...(visit && !preserveCurrentLinks ? appointmentWaitingSelection(visit, serviceIdSet, new Set(staff.map(member => member.id))) :
        appointmentCustomerSelection(customer, value.draft, serviceIdSet, new Set(staff.map(member => member.id)))),
      ...(value.draft.heldTicket && value.draft.customerId!==customer.id ? {convertedHeldTicket:value.draft.heldTicket,heldTicket:undefined} : {}),
    };
    const next=await saveSharedRecovery({...value,draft:nextDraft,customer:{...(preserveCurrentLinks ? value.customer : {}),...customer,visitId:nextDraft.customerVisitId}},"active");
    applySharedRecovery(next);
    setCustomerResults([]);setCustomerSearchComplete(false);void refreshWaiting();
    return true;
  }
  const sharedHandlers = useRef({save:saveSharedRecovery,apply:applySharedRecovery,customer:syncCustomerIdentity,financialPending:pendingFinancialWork});
  useEffect(()=>{sharedHandlers.current={save:saveSharedRecovery,apply:applySharedRecovery,customer:syncCustomerIdentity,financialPending:pendingFinancialWork};});
  const workstationDirty = useRef(hasUnsavedDraftWork);
  const workstationPending = useRef(true);
  useEffect(() => { workstationDirty.current = hasUnsavedDraftWork; }, [hasUnsavedDraftWork]);
  useEffect(() => {
    const scope = portableWorkspaceState?.scope;
    if (!pairedWorkstation || !scope) { workstationPending.current = false; return; }
    let active = true;
    const read = () => { void listPortableOperations(scope).then(items => { if (active) workstationPending.current = items.some(item => item.state === "pending" || item.state === "attention"); }).catch(() => { if (active) workstationPending.current = true; }); };
    read(); window.addEventListener(PORTABLE_OPERATIONS_CHANGED, read);
    return () => { active = false; window.removeEventListener(PORTABLE_OPERATIONS_CHANGED, read); };
  }, [pairedWorkstation, portableWorkspaceState?.scope]);
  useEffect(() => {
    if (!isPortableSurface) return;
    const guard = (event: Event) => {
      const detail = (event as CustomEvent<{ allowed: boolean; error?: string }>).detail;
      if (!detail) return;
      const pending = portableWorkspaceState?.scope ? portableDraftStates.get(portableWorkspaceState.scope)?.pending : false;
      if (hasUnsavedDraftWork || pending || workstationPending.current || submitLockedRef.current || resetInFlightRef.current) {
        detail.allowed = false;
        detail.error = "Finish or save this ticket and wait for pending work to sync before changing the POS workstation.";
      }
    };
    window.addEventListener("kingpos:workstation-can-change", guard);
    return () => window.removeEventListener("kingpos:workstation-can-change", guard);
  }, [isPortableSurface, hasUnsavedDraftWork, portableWorkspaceState?.scope]);
  useEffect(() => {
    if (!isPortableSurface) return;
    const guard=(event:Event)=>{
      const detail=(event as CustomEvent<{allowed:boolean}>).detail;
      if(submitLockedRef.current||resetInFlightRef.current||workstationPending.current||
        (localFirstDraft?!portableDraftReady:hasUnsavedDraftWork))detail.allowed=false;
    };
    window.addEventListener("kingpos:window-can-transfer",guard);
    return()=>window.removeEventListener("kingpos:window-can-transfer",guard);
  },[isPortableSurface,localFirstDraft,portableDraftReady,hasUnsavedDraftWork]);
  useEffect(() => {
    if (!isPortableSurface) return;
    const receive = async (event: Event) => {
      const { appointment, respond, isCurrent } = (
        event as CustomEvent<BookingTicketRequest>
      ).detail;
      if (receiptLocked || (localFirstDraft && !portableDraftReady)) {
        respond("POS is busy. Try again when the current operation finishes.");
        return;
      }
      if (draft.sourceBookingId === appointment.id) {
        respond(
          draft.sourceBookingUpdatedAt === appointment.updatedAt
            ? undefined
            : "This appointment changed. Save or reset the current POS draft before opening its updated services.",
        );
        return;
      }
      if (hasUnsavedDraftWork) {
        respond(
          "POS has an unfinished ticket. Save it for later or finish it before opening this appointment.",
        );
        return;
      }
      if (
        !appointment.customerId ||
        (!sharedDraftActions && (!appointment.lines?.length ||
        appointment.lines.some((line) => !line.staffId || !line.serviceId)))
      ) {
        respond(
          "Assign a professional to every service before creating a ticket.",
        );
        return;
      }
      const lines: PosDeskSessionLine[] = (appointment.lines ?? []).map(
        (line, index) => ({
          id: crypto.randomUUID(),
          service_id: line.serviceId,
          service_label: line.serviceName,
          staff_id: line.staffId ?? "",
          staff_name:
            staff.find((member) => member.id === line.staffId)?.display_name ??
            appointment.staffName ??
            null,
          amount: Number(line.price),
          amount_input: String(line.price),
          amount_parts: [Number(line.price)],
          sort_order: index,
          turn_large_count: 0,
          turn_small_count: 0,
        }),
      );
      const first = lines[0];
      const customer = {
        id: appointment.customerId,
        name: appointment.customerName ?? "",
        phone: appointment.customerPhone,
      };
      const nextDraft: DraftState = {
        ...emptyDraft,
        sourceBookingId: appointment.id,
        sourceBookingUpdatedAt: appointment.updatedAt,
        customerId: appointment.customerId,
        customerLookup: appointment.customerPhone ?? "",
        customerName: appointment.customerName ?? "",
        selectedStaffId: first?.staff_id ?? null,
        selectedServiceId: first?.service_id ?? null,
        editingLineId: first?.id ?? null,
        amountInput: first?.amount_input ?? "",
      };
      const nextRecovery = { draft: nextDraft, lines, customer };
      const subtotal = lines.reduce((sum, line) => sum + line.amount, 0);
      const payload = {
        ...JSON.parse(liveDraftPayloadKey),
        customer,
        selectedStaffId: first?.staff_id ?? null,
        staffLines: lines.map((line) => ({
          id: line.id,
          staffId: line.staff_id,
          staffName: line.staff_name ?? "Assigned staff",
          serviceId: line.service_id,
          label: line.service_label,
          amount: line.amount,
          amountInput: line.amount_input,
          amountParts: line.amount_parts,
          sortOrder: line.sort_order,
        })),
        discount: 0,
        tax: 0,
        tip: 0,
        subtotal,
        total: subtotal,
        totalBeforeTip: subtotal,
      };
      if (sharedDraftActions && localFirstDraft) {
        try {
          const saved=await sharedHandlers.current.save(nextRecovery,"active");
          if(isCurrent && !isCurrent()) return;
          sharedHandlers.current.apply(saved);
          setKeypadMode("amount");respond();void refreshWaiting();
        } catch(error){respond(error instanceof Error ? error.message : "Could not sync this booking ticket. Nothing was replaced.");}
        return;
      }
      if (
        localFirstDraft &&
        !persistLocalPortableDraft(payload, nextRecovery)
      ) {
        respond(
          "Unable to save this ticket on the device. Nothing was replaced.",
        );
        return;
      }
      restorePortableDraft(nextRecovery);
      setKeypadMode("amount");
      respond();
    };
    window.addEventListener(PORTABLE_BOOKING_TICKET, receive);
    return () => window.removeEventListener(PORTABLE_BOOKING_TICKET, receive);
  }, [
    isPortableSurface,
    receiptLocked,
    localFirstDraft,
    portableDraftReady,
    draft.sourceBookingId,
    draft.sourceBookingUpdatedAt,
    hasUnsavedDraftWork,
    staff,
    persistLocalPortableDraft,
    liveDraftPayloadKey,
    restorePortableDraft,
    refreshWaiting,
    sharedDraftActions,
  ]);
  const localCartId = useRef<string | null>(null);
  const customerSelectionKey = JSON.stringify([selectedCustomer?.id ?? null, selectedCustomer?.name ?? ""]);
  const editingCustomer = isPortableSurface && !twoPaneLayout && customerEdit !== null && customerEdit.cartId === localCartId.current && customerEdit.customerKey === customerSelectionKey;
  const customerLookup = editingCustomer ? customerEdit.query : draft.customerLookup;
  function changeCustomerLookup(query: string) {
    setCustomerResults([]);
    setCustomerSearchComplete(false);
    if (editingCustomer) setCustomerEdit(current => current ? { ...current, query } : null);
    else updateDraft({ customerId: null, customerLookup: query });
  }
  const completedLocalReceipt = useRef<LocalReceiptPreview | null>(null);
  const localDisplaySeenAt = useRef(0);
  const localRecovery = useRef(recovery);
  const pairedReceiptPublisher = useRef<(() => void) | null>(null);
  useEffect(() => {
    localRecovery.current = recovery;
  }, [recovery]);
  const lastQueuedPortablePayload = useRef(liveDraftPayloadKey);
  const currentPortablePayload = useRef(liveDraftPayloadKey);
  useEffect(() => {
    currentPortablePayload.current = liveDraftPayloadKey;
  }, [liveDraftPayloadKey]);
  useEffect(() => {
    if (
      !localFirstDraft ||
      !portableDraftReady ||
      !liveDraftToken ||
      isResetting ||
      isSubmitting
    )
      return;
    if (holdCompletedDisplayRef.current && !hasUnsavedDraftWork) {
      lastQueuedPortablePayload.current = liveDraftPayloadKey;
      return;
    }
    if (lastQueuedPortablePayload.current === liveDraftPayloadKey) return;
    holdCompletedDisplayRef.current = false;
    completedLocalReceipt.current = null;
    lastQueuedPortablePayload.current = liveDraftPayloadKey;
    enqueuePortableDraft(JSON.parse(liveDraftPayloadKey));
  }, [
    enqueuePortableDraft,
    hasUnsavedDraftWork,
    localFirstDraft,
    isResetting,
    isSubmitting,
    liveDraftPayloadKey,
    liveDraftToken,
    portableDraftReady,
  ]);

  useEffect(() => {
    if (!localFirstDraft || !portableDraftReady || !liveDraftToken) return;
    localCartId.current ??= localRecovery.current.draft.sharedDraft?.id ?? localRecovery.current.draft.sharedDraftAttemptId ?? crypto.randomUUID();
    const callbacks: StaffReceiptCallbacks & { displayPresent(): void } = {
      state: () => {
        const pending = portableWorkspaceState?.scope ? portableDraftStates.get(portableWorkspaceState.scope) : undefined;
        return { dirty: workstationDirty.current, pending: workstationPending.current || !!pending?.pending || !!pending?.attention, busy: submitLockedRef.current || resetInFlightRef.current };
      },
      displayPresent: () => {
        localDisplaySeenAt.current = Date.now();
      },
      dismissCompleted: (cartId) => {
        if (completedLocalReceipt.current?.cartId === cartId) {
          completedLocalReceipt.current = null;
          pairedReceiptPublisher.current?.();
        }
      },
      customer: async (request) => {
        if (request.cartId !== localCartId.current) return undefined;
        if (
          submitLockedRef.current ||
          resetInFlightRef.current ||
          request.revision !== currentPortablePayload.current
        )
          return false;
        const customer = request.customer;
        if(sharedDraftActions) {
          try{return await sharedHandlers.current.customer(customer,{cartId:request.cartId,revision:request.revision});}
          catch(error){setError(error instanceof Error ? error.message : "Could not sync this customer. Your ticket is kept.");return false;}
        }
        const nextRecovery = {
          ...localRecovery.current,
          customer,
          draft: {
            ...localRecovery.current.draft,
            customerId: customer.id,
            customerName: customer.name,
            customerLookup: customer.phone ?? "",
            customerVisitId: customer.visitId ?? null,
            ...appointmentCustomerSelection(customer, localRecovery.current.draft, new Set(services.map(service => service.id)), assignmentStaffIds.current),
          },
        };
        const nextPayload = {
          ...JSON.parse(currentPortablePayload.current),
          customer,
          selectedStaffId: nextRecovery.draft.selectedStaffId,
        };
        if (!persistLocalPortableDraft(nextPayload, nextRecovery)) return false;
        currentPortablePayload.current = JSON.stringify(nextPayload);
        localRecovery.current = nextRecovery;
        setLiveCustomer(customer);
        setDraft(nextRecovery.draft);
        pairedReceiptPublisher.current?.();
        return true;
      },
      tip: (request) => {
        if (request.cartId !== localCartId.current) return undefined;
        if (
          submitLockedRef.current ||
          resetInFlightRef.current ||
          request.revision !== currentPortablePayload.current
        )
          return false;
        const payload = JSON.parse(currentPortablePayload.current);
        const nextPayload = {
          ...payload,
          tip: request.amount,
          total: payload.totalBeforeTip + request.amount,
        };
        const nextRecovery = {
          ...localRecovery.current,
          draft: {
            ...localRecovery.current.draft,
            tipInput: String(request.amount),
          },
        };
        if (!persistLocalPortableDraft(nextPayload, nextRecovery)) return false;
        pendingLocalTip.current = request.amount;
        currentPortablePayload.current = JSON.stringify(nextPayload);
        localRecovery.current = nextRecovery;
        setDraft((current) => ({
          ...current,
          tipInput: String(request.amount),
        }));
        pairedReceiptPublisher.current?.();
        return true;
      },
    };
    const connection = connectLocalReceipt(liveDraftToken, callbacks);
    const expectedStaff = portableWorkspaceState?.scope && portableWorkspaceState.enrollmentGeneration
      ? {keyId:portableWorkspaceState.scope.split(':')[1],generation:portableWorkspaceState.enrollmentGeneration}
      : undefined;
    const paired = pairedWorkstation && expectedStaff ? connectPairedStaffReceipt(callbacks, expectedStaff, portableWorkspaceState?.scope) : null;
    let pairedCompletionTimer: ReturnType<typeof setTimeout> | null = null;
    const checkInServices = () => ({ ...readCheckInServiceOptions(), addOnIds: [...new Set([...services.filter(isCheckInAddOn).map(service=>service.id), ...services.flatMap(checkInExtraIds)])] });
    const pairedPublish = () => {
      if (pairedCompletionTimer !== null) { clearTimeout(pairedCompletionTimer); pairedCompletionTimer = null; }
      if (!paired || submitLockedRef.current || resetInFlightRef.current || !localCartId.current) return;
      const completed = completedLocalReceipt.current;
      const remaining = completed ? Date.parse(completed.resetAt!) - Date.now() : 0;
      // The paired stream is event driven; expiration itself must publish the
      // next idle draft even when nobody types after submitting the receipt.
      if (remaining > 0) pairedCompletionTimer = setTimeout(pairedPublish, remaining + 1);
      paired.publish({ ...(completed && remaining > 0 ? completed : {
        cartId: localCartId.current,
        revision: currentPortablePayload.current,
        payload: JSON.parse(currentPortablePayload.current),
      }), checkInServices: checkInServices() });
    };
    pairedReceiptPublisher.current = pairedPublish;
    window.addEventListener(CHECKIN_SERVICES_CHANGED, pairedPublish);
    pairedPublish();
    let lastPublished = "",
      publishedAt = 0;
    const publish = () => {
      if (
        !submitLockedRef.current &&
        !resetInFlightRef.current &&
        localCartId.current
      ) {
        const completed = completedLocalReceipt.current;
        const preview =
          completed && Date.parse(completed.resetAt!) > Date.now()
            ? completed
            : {
                cartId: localCartId.current,
                revision: currentPortablePayload.current,
                payload: JSON.parse(currentPortablePayload.current),
              };
        const signature = JSON.stringify(preview);
        if (signature === lastPublished && Date.now() - publishedAt < 1000)
          return;
        lastPublished = signature;
        publishedAt = Date.now();
        connection.publish({ ...preview, checkInServices: checkInServices() });
      }
    };
    publish();
    const timer = setInterval(publish, 100);
    return () => {
      clearInterval(timer);
      if (pairedCompletionTimer !== null) clearTimeout(pairedCompletionTimer);
      connection.close();
      paired?.close();
      window.removeEventListener(CHECKIN_SERVICES_CHANGED, pairedPublish);
      if (pairedReceiptPublisher.current === pairedPublish) pairedReceiptPublisher.current = null;
    };
  }, [
    localFirstDraft,
    portableDraftReady,
    liveDraftToken,
    persistLocalPortableDraft,
    pairedWorkstation,
    services,
    portableWorkspaceState?.scope,
    portableWorkspaceState?.enrollmentGeneration,
    sharedDraftActions,
  ]);
  // Paired devices receive each committed React edit immediately. The existing
  // Windows BroadcastChannel cadence remains unchanged above.
  useEffect(() => {
    pairedReceiptPublisher.current?.();
  }, [liveDraftPayloadKey, isResetting, isSubmitting, hasUnsavedDraftWork, pairedWorkstation, portableDraftReady]);

  const idleResetKey = useMemo(
    () =>
      JSON.stringify({
        customerId: draft.customerId,
        customerLookup: draft.customerLookup,
        customerName: draft.customerName,
        customerVisitId: draft.customerVisitId,
        discountInput: draft.discountInput,
        discountType: draft.discountType,
        giftCardInput: draft.giftCardInput,
        lines: staffLines.map((line) => ({
          amountInput: line.amount_input,
          id: line.id,
          serviceId: line.service_id,
          staffId: line.staff_id,
        })),
        note: draft.note,
        selectedServiceId: draft.selectedServiceId,
        customServiceName: draft.customServiceName,
        selectedStaffId: draft.selectedStaffId,
        tipInput: draft.tipInput,
      }),
    [
      draft.customerId,
      draft.customerLookup,
      draft.customerName,
      draft.customerVisitId,
      draft.discountInput,
      draft.discountType,
      draft.giftCardInput,
      draft.note,
      draft.selectedServiceId,
      draft.customServiceName,
      draft.selectedStaffId,
      draft.tipInput,
      staffLines,
    ],
  );

  const updateDraft = useCallback((next: Partial<DraftState>) => {
    if(sharedMutationRef.current) return;
    setDraft((current) => ({ ...current,
      ...((next.customerId !== undefined && next.customerId !== current.customerId) ||
        (next.customerVisitId !== undefined && next.customerVisitId !== current.customerVisitId) ?
        {appointmentAssignments:undefined,appointmentStaffSelectionExplicit:undefined} : {}),
      ...next }));
    setError(null);
  }, []);

  const showToast = useCallback((input: Omit<PosToast, "id">) => {
    setToast({
      ...input,
      id: Date.now(),
    });
  }, []);

  const showError = useCallback(
    (message: string) => {
      if (localFirstDraft && isPosConnectionError(message)) return;
      const detail = posUserMessage(message);
      setError(detail);
      showToast({
        detail,
        title: "Please check",
        tone: "error",
      });
    },
    [showToast, localFirstDraft],
  );

  useEffect(() => {
    if (!toast) {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      setToast((current) => (current?.id === toast.id ? null : current));
    }, POS_TOAST_DISMISS_MS);

    return () => window.clearTimeout(timeoutId);
  }, [toast]);

  useEffect(() => {
    if (!waitingDrawerOpen) {
      return;
    }

    updateWaitingDrawerPlacement();
    function closeWaitingOnEscape(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape") {
        return;
      }

      setWaitingDrawerOpen(false);
      setOpenWaitingVisitMenuId(null);
    }

    window.addEventListener("keydown", closeWaitingOnEscape);
    window.addEventListener("resize", updateWaitingDrawerPlacement);
    window.addEventListener("scroll", updateWaitingDrawerPlacement, true);

    return () => {
      window.removeEventListener("keydown", closeWaitingOnEscape);
      window.removeEventListener("resize", updateWaitingDrawerPlacement);
      window.removeEventListener("scroll", updateWaitingDrawerPlacement, true);
    };
  }, [updateWaitingDrawerPlacement, waitingDrawerOpen]);

  const clearStaffTurnHold = useCallback(() => {
    const hold = holdStaffPointerRef.current;

    if (hold?.timeoutId !== null && hold?.timeoutId !== undefined) {
      window.clearTimeout(hold.timeoutId);
    }

    if (hold?.intervalId !== null && hold?.intervalId !== undefined) {
      window.clearInterval(hold.intervalId);
    }

    if (hold?.target?.hasPointerCapture(hold.pointerId)) {
      hold.target.releasePointerCapture(hold.pointerId);
    }

    holdStaffPointerRef.current = null;
    setTurnHoldStaffId(null);
    setTurnHoldProgress(0);
  }, []);

  const markPosActivity = useCallback(() => {
    setPosActivityTick((current) => current + 1);

    if (
      localFirstDraft ||
      !liveDraftToken ||
      !holdCompletedDisplayRef.current ||
      resetInFlightRef.current ||
      submitLockedRef.current
    ) {
      return;
    }

    const now = Date.now();

    if (
      now - lastCompletedDisplayTouchSyncRef.current <
      DISPLAY_ACTIVITY_THROTTLE_MS
    ) {
      return;
    }

    lastCompletedDisplayTouchSyncRef.current = now;

    void touchLiveDraftActivityAction({
      resetSeconds: DISPLAY_IDLE_RESET_SECONDS,
      token: liveDraftToken,
    }).then((result) => {
      if (result.ok) {
        if (result.data) {
          liveDraftVersionRef.current = result.data.version;
        }
        return;
      }

      showError(result.error);
      setLastAction("Display activity sync failed");
    });
  }, [
    localFirstDraft,
    liveDraftToken,
    showError,
    touchLiveDraftActivityAction,
  ]);

  const focusReceiptMoneyInput = useCallback(
    (mode: "discount" | "tip") => {
      setKeypadMode(mode);
      window.requestAnimationFrame(() => {
        if (mode === "discount") {
          discountInputRef.current?.focus();
          return;
        }

        tipInputRef.current?.focus();
      });
    },
    [setKeypadMode],
  );

  useEffect(() => {
    window.addEventListener("pointerdown", markPosActivity, { passive: true });
    window.addEventListener("keydown", markPosActivity);

    return () => {
      window.removeEventListener("pointerdown", markPosActivity);
      window.removeEventListener("keydown", markPosActivity);
    };
  }, [markPosActivity]);

  useEffect(() => clearStaffTurnHold, [clearStaffTurnHold, pathname]);

  useEffect(() => {
    window.addEventListener("blur", clearStaffTurnHold);

    return () => {
      window.removeEventListener("blur", clearStaffTurnHold);
    };
  }, [clearStaffTurnHold]);

  useEffect(() => {
    if (!showCustomerCreateModal && !showServicePicker && !turnAdjustStaff) {
      return;
    }

    const timeoutId = window.setTimeout(clearStaffTurnHold, 0);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [
    clearStaffTurnHold,
    showCustomerCreateModal,
    showServicePicker,
    turnAdjustStaff,
  ]);

  useEffect(() => {
    if (!turnAdjustStaff || !turnAdjustOperatorPasscode) {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      setTurnAdjustOperatorPasscode("");
    }, PASSCODE_IDLE_CLEAR_MS);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [turnAdjustOperatorPasscode, turnAdjustStaff]);

  useEffect(() => {
    if (keypadMode === "discount") {
      discountInputRef.current?.focus();
    }

    if (keypadMode === "tip") {
      tipInputRef.current?.focus();
    }
  }, [keypadMode]);

  const publishCustomerToLiveDraft = useCallback(
    (customer: PosLiveDraftCustomer | null) => {
      if (resetInFlightRef.current || submitLockedRef.current) {
        return;
      }

      setLiveCustomer(customer);

      if (localFirstDraft) return;

      if (!liveDraftToken) {
        return;
      }

      startTransition(async () => {
        if (resetInFlightRef.current || submitLockedRef.current) {
          return;
        }

        if (localFirstDraft && !(await flushPortableDraft())) {
          showError(
            "Customer is selected locally. Reconnect and sync the receipt before continuing.",
          );
          return;
        }
        const result = await updateLiveDraftCustomerAction({
          customer,
          token: liveDraftToken,
        });

        if (resetInFlightRef.current || submitLockedRef.current) {
          return;
        }

        if (!result.ok) {
          showError(result.error);
          setLastAction("Customer sync failed");
          return;
        }

        liveDraftVersionRef.current = result.data.version;
        observePortableVersion(result.data.version);
      });
    },
    [
      flushPortableDraft,
      localFirstDraft,
      liveDraftToken,
      observePortableVersion,
      showError,
      startTransition,
      updateLiveDraftCustomerAction,
    ],
  );

  const saveCustomerToSession = useCallback(
    (customer?: PosDeskCustomer) => {
      if (receiptLocked) {
        showError(receiptLockMessage);
        setLastAction("Customer save blocked");
        return;
      }
      if (customer && sharedDraftActions && localFirstDraft) {
        void sharedHandlers.current.customer({id:customer.id,name:customer.name,phone:customer.phone}).then(applied => { if (applied) { setCustomerEdit(null); setKeypadMode("amount"); } }).catch(error=>showError(error instanceof Error ? error.message : "Could not add this customer."));
        return;
      }

      const nextCustomer = customer
        ? {
            id: customer.id,
            name: customer.name,
            phone: customer.phone,
          }
        : draft.customerName.trim() || draft.customerLookup.trim()
          ? {
              id: null,
              name: draft.customerName.trim() || draft.customerLookup.trim(),
              phone: draft.customerLookup.trim() || null,
            }
          : null;

      if (customer) {
        setCustomerEdit(null);
        if (isPortableSurface) setKeypadMode("amount");
        updateDraft({
          customerId: customer.id,
          newCustomer: undefined,
          customerLookup: customer.phone ?? customer.email ?? customer.name,
          customerName: customer.name,
          customerVisitId: null,
        });
        setCustomerResults([]);
        setCustomerSearchComplete(false);
      }

      if (nextCustomer) {
        publishCustomerToLiveDraft(nextCustomer);
      }
      setLastAction("Customer saved locally");
    },
    [
      draft.customerLookup,
      draft.customerName,
      publishCustomerToLiveDraft,
      receiptLockMessage,
      receiptLocked,
      showError,
      updateDraft,
      sharedDraftActions,
      localFirstDraft,
      isPortableSurface,
    ],
  );

  useEffect(() => {
    if (localFirstDraft || !liveDraftToken || isResetting || isSubmitting) {
      return;
    }

    if (holdCompletedDisplayRef.current && !hasUnsavedDraftWork) {
      return;
    }

    const shouldFlushCompletedHold =
      holdCompletedDisplayRef.current && hasUnsavedDraftWork;

    if (shouldFlushCompletedHold) {
      holdCompletedDisplayRef.current = false;
    }

    let timeoutId: number | undefined;
    const flushLiveDraft = () => {
      if (resetInFlightRef.current || submitLockedRef.current) {
        timeoutId = window.setTimeout(flushLiveDraft, 100);
        return;
      }

      void updateActiveDraftAction({
        discount: totals.discount_amount,
        selectedStaffId: draft.selectedStaffId,
        staffLines: liveStaffLines,
        subtotal: totals.subtotal,
        tax: totals.tax_amount,
        tip: totals.tip_amount,
        token: liveDraftToken,
        total: totals.total,
        totalBeforeTip: liveTotalBeforeTip,
      }).then((result) => {
        if (!result.ok) {
          showError(result.error);
          setLastAction("Live draft sync failed");
          return;
        }

        liveDraftVersionRef.current = result.data.version;
        lastSyncedLiveDraftPayloadKeyRef.current = liveDraftPayloadKey;
      });
    };

    timeoutId = window.setTimeout(
      flushLiveDraft,
      shouldFlushCompletedHold ? 0 : 350,
    );

    return () => {
      if (timeoutId !== undefined) {
        window.clearTimeout(timeoutId);
      }
    };
  }, [
    draft.selectedStaffId,
    hasUnsavedDraftWork,
    isResetting,
    isSubmitting,
    liveDraftSyncNonce,
    localFirstDraft,
    liveDraftPayloadKey,
    liveDraftToken,
    liveStaffLines,
    liveTotalBeforeTip,
    totals.discount_amount,
    totals.subtotal,
    totals.tax_amount,
    totals.tip_amount,
    totals.total,
    updateActiveDraftAction,
    showError,
  ]);

  useEffect(() => {
    if (
      localFirstDraft ||
      !liveDraftToken ||
      !hasUnsavedDraftWork ||
      isResetting ||
      isSubmitting
    ) {
      return;
    }

    const intervalId = window.setInterval(() => {
      if (lastSyncedLiveDraftPayloadKeyRef.current === liveDraftPayloadKey) {
        return;
      }

      if (resetInFlightRef.current || submitLockedRef.current) {
        return;
      }

      void updateActiveDraftAction({
        discount: totals.discount_amount,
        selectedStaffId: draft.selectedStaffId,
        staffLines: liveStaffLines,
        subtotal: totals.subtotal,
        tax: totals.tax_amount,
        tip: totals.tip_amount,
        token: liveDraftToken,
        total: totals.total,
        totalBeforeTip: liveTotalBeforeTip,
      }).then((result) => {
        if (!result.ok) {
          showError(result.error);
          setLastAction("Live draft sync failed");
          return;
        }

        liveDraftVersionRef.current = result.data.version;
        lastSyncedLiveDraftPayloadKeyRef.current = liveDraftPayloadKey;
      });
    }, 1000);

    return () => window.clearInterval(intervalId);
  }, [
    localFirstDraft,
    draft.selectedStaffId,
    hasUnsavedDraftWork,
    isResetting,
    isSubmitting,
    liveDraftPayloadKey,
    liveDraftToken,
    liveStaffLines,
    liveTotalBeforeTip,
    totals.discount_amount,
    totals.subtotal,
    totals.tax_amount,
    totals.tip_amount,
    totals.total,
    updateActiveDraftAction,
    showError,
  ]);

  useEffect(() => {
    if ((selectedCustomer && !editingCustomer) || receiptLocked) {
      return;
    }

    const lookup = customerLookup.trim();

    if (lookup.length < 2) {
      return;
    }

    let cancelled = false;
    const timeoutId = window.setTimeout(() => {
      startTransition(async () => {
        try {
          const cacheKey =
            localFirstDraft && portableWorkspaceState
              ? `kingpos:customer-cache:${portableWorkspaceState.scope}`
              : null;
          let cached: PosDeskCustomer[] = [];
          if (cacheKey) {
            try {
              cached = JSON.parse(localStorage.getItem(cacheKey) ?? "[]");
            } catch {}
            const matches = cached.filter((customer) =>
              [customer.name, customer.phone, customer.email].some((value) =>
                value?.toLowerCase().includes(lookup.toLowerCase()),
              ),
            );
            if (matches.length && !cancelled) {
              setCustomerResults(matches);
              setCustomerSearchComplete(true);
            }
          }
          const results =
            localFirstDraft && !navigator.onLine
              ? cached.filter((customer) =>
                  [customer.name, customer.phone, customer.email].some(
                    (value) =>
                      value?.toLowerCase().includes(lookup.toLowerCase()),
                  ),
                )
              : await searchCustomersAction(lookup);
          if (cacheKey && results.length) {
            const merged = new Map(
              [...cached, ...results].map((customer) => [
                customer.id,
                customer,
              ]),
            );
            try {
              localStorage.setItem(
                cacheKey,
                JSON.stringify([...merged.values()].slice(-1000)),
              );
            } catch {}
          }

          if (cancelled) {
            return;
          }

          setCustomerResults(results);
          setCustomerSearchComplete(true);

          if (results.length === 0 && isCompleteUsPhone(lookup)) {
            setCustomerCreateDraft(getCustomerCreateDraftFromLookup(lookup));
            setCustomerCreateField("phone");
            setKeypadMode("customer_create_phone");
            setShowCustomerCreateModal(true);
            setLastAction("Customer create opened");
          }
        } catch (error) {
          if (!cancelled) {
            showError(
              error instanceof Error
                ? error.message
                : "Unable to search customer.",
            );
            setCustomerSearchComplete(true);
            setLastAction("Customer search failed");
          }
        }
      });
    }, 650);

    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [
    customerLookup,
    editingCustomer,
    localFirstDraft,
    portableWorkspaceState,
    receiptLocked,
    searchCustomersAction,
    selectedCustomer,
    showError,
  ]);

  const applyCustomerDisplaySnapshot = useCallback(
    (snapshot: PosLiveDraftView) => {
      // The paired display exchanges identity and tip directly with this cart.
      // A delayed cloud draft must not resurrect the previous customer or tip.
      if (localFirstDraft && Date.now() - localDisplaySeenAt.current < 2000)
        return;
      if (snapshot.version <= liveDraftVersionRef.current) {
        return;
      }

      liveDraftVersionRef.current = snapshot.version;
      const local = JSON.parse(currentPortablePayload.current);
      const linesKey = (lines: PosLiveDraftView["staff_lines"]) =>
        JSON.stringify(
          lines.map((line) => [
            line.staffId,
            line.serviceId ?? null,
            line.amount,
          ]),
        );
      const compatible =
        !localFirstDraft ||
        ((snapshot.status !== "closed" ||
          submitLockedRef.current ||
          holdCompletedDisplayRef.current) &&
          snapshot.subtotal === local.subtotal &&
          snapshot.discount === local.discount &&
          snapshot.tax === local.tax &&
          linesKey(snapshot.staff_lines) === linesKey(local.staffLines));
      observePortableVersion(snapshot.version, compatible);
      if (!compatible) return;
      if (pendingLocalTip.current !== null) {
        if (snapshot.tip !== pendingLocalTip.current) return;
        pendingLocalTip.current = null;
      }

      if (snapshot.status === "closed") {
        setLastAction("Customer display showing final receipt");
        return;
      }

      setLiveCustomer(snapshot.customer);
      setDraft((current) => {
        const next: DraftState = {
          ...current,
          tipInput: snapshot.tip > 0 ? String(snapshot.tip) : "",
        };

        if (snapshot.customer) {
          next.customerId = snapshot.customer.id;
          next.customerLookup =
            snapshot.customer.phone ?? current.customerLookup;
          next.customerName = snapshot.customer.name;
          next.customerVisitId = snapshot.customer.visitId ?? null;
          const firstRequestedServiceId =
            snapshot.customer.requestedServices?.find((service) =>
              serviceIdSet.has(service.id),
            )?.id ?? null;

          if (
            firstRequestedServiceId &&
            (!current.selectedServiceId ||
              !serviceIdSet.has(current.selectedServiceId))
          ) {
            next.selectedServiceId = firstRequestedServiceId;
          }
          Object.assign(next, appointmentCustomerSelection(snapshot.customer, current, serviceIdSet, assignmentStaffIds.current));
        }

        if (
          !snapshot.customer &&
          (current.customerId || current.customerVisitId)
        ) {
          next.customerId = null;
          next.customerLookup = "";
          next.customerName = "";
          next.customerVisitId = null;
          next.appointmentAssignments = undefined;
          next.appointmentStaffSelectionExplicit = undefined;
        }

        return next;
      });
      setLastAction("Customer display synced");
    },
    [localFirstDraft, observePortableVersion, serviceIdSet],
  );

  useEffect(
    () =>
      liveDraftToken
        ? subscribeLocalDisplay(liveDraftToken, applyCustomerDisplaySnapshot)
        : undefined,
    [liveDraftToken, applyCustomerDisplaySnapshot],
  );

  useEffect(() => {
    if (!liveDraftToken) {
      return;
    }

    const token = liveDraftToken;
    let isMounted = true;

    async function loadLatestSnapshot() {
      const result = await getLiveDraftAction(token);

      if (!isMounted || !result.ok || !result.data) {
        return;
      }

      applyCustomerDisplaySnapshot(result.data);
    }

    void loadLatestSnapshot();

    const supabase = createSupabaseBrowserClient();

    if (!supabase) {
      return () => {
        isMounted = false;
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
          if (payload.payload.token !== token) {
            return;
          }

          void loadLatestSnapshot();
        },
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          void loadLatestSnapshot();
        }
      });

    return () => {
      isMounted = false;
      void supabase.removeChannel(channel);
    };
  }, [applyCustomerDisplaySnapshot, getLiveDraftAction, liveDraftToken]);

  useEffect(() => {
    if (!staffRealtimeSalonId || localFirstDraft) {
      return;
    }

    const supabase = createSupabaseBrowserClient();

    if (!supabase) {
      return;
    }

    const channel = supabase
      .channel(getPosStaffRealtimeChannel(staffRealtimeSalonId))
      .on(
        "broadcast",
        { event: POS_STAFF_BROADCAST_EVENT },
        ({ payload }: { payload: PosStaffBroadcastPayload }) => {
          if (
            payload.salonId === staffRealtimeSalonId &&
            !(isPortableSurface && payload.source === "attendance")
          ) {
            router.refresh();
          }
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [isPortableSurface, localFirstDraft, router, staffRealtimeSalonId]);

  function createStaffLine(
    staffId: string,
    sortOrder: number,
    serviceId: string | null = null,
    customName = "",
  ): PosDeskSessionLine {
    const staffMember = staff.find((member) => member.id === staffId);
    const service = services.find((item) => item.id === serviceId);
    const amountInput = serviceDefaultAmount(service?.base_price);
    const amount = Number(amountInput || 0);

    return {
      amount,
      amount_input: amountInput,
      amount_parts: amount > 0 ? [amount] : [],
      id: crypto.randomUUID(),
      service_id: serviceId,
      service_label: service?.name ?? (customName || `Service ${sortOrder}`),
      sort_order: sortOrder,
      staff_id: staffId,
      staff_name: staffMember?.display_name ?? null,
      turn_large_count: amount >= defaults.largeTurnThreshold ? 1 : 0,
      turn_small_count:
        amount > 0 && amount < defaults.largeTurnThreshold ? 1 : 0,
    };
  }

  function getNextRequestedServiceIdForLine(
    currentLine: PosDeskSessionLine | null,
  ) {
    if (requestedServices.length === 0) {
      return null;
    }

    const completedServiceIds = new Set(
      staffLines
        .filter(hasPositiveAmount)
        .map((line) => line.service_id)
        .filter((serviceId): serviceId is string => Boolean(serviceId)),
    );

    if (currentLine?.service_id) {
      completedServiceIds.add(currentLine.service_id);
    }

    return (
      requestedServices.find((service) => !completedServiceIds.has(service.id))
        ?.id ?? null
    );
  }

  function createNextStaffEntry(
    staffId: string,
    currentLine: PosDeskSessionLine | null,
  ) {
    const nextServiceId = getNextRequestedServiceIdForLine(currentLine);
    return createStaffLine(
      staffId,
      staffLines.length + 1,
      nextServiceId ?? null,
    );
  }

  function getActiveLine(lines = staffLines) {
    return lines.find((line) => line.id === draft.editingLineId) ?? null;
  }

  function getStaffLine(staffId: string, lines = staffLines) {
    return lines.find((line) => line.staff_id === staffId) ?? null;
  }

  function focusLine(line: PosDeskSessionLine) {
    replaceAmountLineRef.current = line.id;
    setDraft((current) => ({
      ...current,
      amountInput: line.amount_input,
      editingLineId: line.id,
      selectedServiceId: line.service_id,
      customServiceName: line.service_id ? "" : line.service_label,
      selectedStaffId: line.staff_id,
    }));
    setKeypadMode("amount");
    setError(null);
    requestTwoPaneAmountFocus(line.id);
  }

  function requestTwoPaneAmountFocus(id: string) {
    if (!twoPaneLayout) return;
    requestedAmountFocus.current = id;
    setAmountFocusTick(value => value + 1);
  }

  function releaseCompletedDisplayHold() {
    if (holdCompletedDisplayRef.current) {
      holdCompletedDisplayRef.current = false;
    }
  }

  function queueLiveDraftSync() {
    setLiveDraftSyncNonce((current) => current + 1);
  }

  function openTurnAdjustment(member: PosDeskStaff) {
    if (!adjustStaffTurnAction || !isPortableSurface) {
      return;
    }

    clearStaffTurnHold();
    if (!canAdjustStaffTurn) {
      showError(PORTABLE_TURN_ADJUST_DISABLED_MESSAGE);
      return;
    }
    setTurnAdjustStaff(member);
    setTurnAdjustDelta(0);
    setTurnAdjustReason("");
    setTurnAdjustOperatorPasscode("");
    setTurnAdjustOperatorStaffId(
      sortedStaff.find((candidate) => candidate.id !== member.id)?.id ?? "",
    );
    setTurnAdjustError("");
  }

  function handleStaffPointerDown(
    event: ReactPointerEvent<HTMLButtonElement>,
    member: PosDeskStaff,
  ) {
    if (
      !adjustStaffTurnAction ||
      !isPortableSurface ||
      receiptLocked ||
      (event.button !== 0 && event.pointerType === "mouse")
    ) {
      return;
    }

    clearStaffTurnHold();
    const startedAt = event.timeStamp;
    const hold = {
      completed: false,
      intervalId: null as number | null,
      pointerId: event.pointerId,
      staff: member,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startedAt,
      target: event.currentTarget,
      timeoutId: null as number | null,
    };

    hold.timeoutId = window.setTimeout(() => {
      const current = holdStaffPointerRef.current;

      if (!current || current.pointerId !== event.pointerId) {
        return;
      }

      current.completed = true;
      suppressNextStaffClickRef.current = true;
      openTurnAdjustment(member);
    }, STAFF_TURN_HOLD_MS);
    hold.intervalId = window.setInterval(() => {
      const current = holdStaffPointerRef.current;

      if (!current || current.pointerId !== event.pointerId) {
        return;
      }

      setTurnHoldProgress(
        Math.min(
          1,
          (performance.now() - current.startedAt) / STAFF_TURN_HOLD_MS,
        ),
      );
    }, 40);
    holdStaffPointerRef.current = hold;
    setTurnHoldStaffId(member.id);
    setTurnHoldProgress(0.02);
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handleStaffPointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
    const hold = holdStaffPointerRef.current;

    if (!hold || hold.pointerId !== event.pointerId) {
      return;
    }

    const moved = Math.hypot(
      event.clientX - hold.startClientX,
      event.clientY - hold.startClientY,
    );

    if (moved > STAFF_TURN_HOLD_MOVE_CANCEL_PX) {
      clearStaffTurnHold();
    }
  }

  function handleStaffPointerEnd(event: ReactPointerEvent<HTMLButtonElement>) {
    const hold = holdStaffPointerRef.current;

    if (!hold || hold.pointerId !== event.pointerId) {
      return;
    }

    if (hold.completed) {
      suppressNextStaffClickRef.current = true;
    }

    clearStaffTurnHold();
  }

  function handleStaffCardClick(staffId: string) {
    if (suppressNextStaffClickRef.current) {
      suppressNextStaffClickRef.current = false;
      return;
    }

    selectStaff(staffId);
  }

  function handleStaffCardKeyDown(
    event: ReactKeyboardEvent<HTMLButtonElement>,
    member: PosDeskStaff,
  ) {
    if (
      (event.key === "Enter" && event.shiftKey) ||
      event.key === "ContextMenu"
    ) {
      event.preventDefault();
      openTurnAdjustment(member);
    }
  }

  function selectStaff(staffId: string) {
    if (receiptLocked) {
      showError(receiptLockMessage);
      setLastAction("Staff select blocked");
      return;
    }

    releaseCompletedDisplayHold();
    if (draft.appointmentAssignments?.length) {
      setDraft(current => ({ ...current, appointmentStaffSelectionExplicit: true }));
    }

    const existingStaffLine = getStaffLine(staffId);
    const activeLine = getActiveLine();

    if (activeLine && !hasPositiveAmount(activeLine)) {
      if (existingStaffLine && existingStaffLine.id !== activeLine.id) {
        setDraftStaffLines((current) =>
          current.filter((line) => line.id !== activeLine.id),
        );
        focusLine(existingStaffLine);
        queueLiveDraftSync();
        setLastAction("Empty staff line removed");
        return;
      }

      if (existingStaffLine) {
        focusLine(existingStaffLine);
        queueLiveDraftSync();
        setLastAction("Existing staff line selected");
        return;
      }

      const staffMember = staff.find((member) => member.id === staffId);
      const replacementLine = {
        ...activeLine,
        staff_id: staffId,
        staff_name: staffMember?.display_name ?? null,
      };

      setDraftStaffLines((current) =>
        current.map((line) =>
          line.id === activeLine.id ? replacementLine : line,
        ),
      );
      focusLine(replacementLine);
      queueLiveDraftSync();
      setLastAction("Empty staff line replaced");
      return;
    }

    if (existingStaffLine && (!activeLine || !hasPositiveAmount(activeLine))) {
      focusLine(existingStaffLine);
      queueLiveDraftSync();
      setLastAction("Existing staff line selected");
      return;
    }

    const nextLine =
      activeLine && hasPositiveAmount(activeLine)
        ? createNextStaffEntry(staffId, activeLine)
        : createStaffLine(
            staffId,
            staffLines.length + 1,
            draft.selectedServiceId,
            draft.customServiceName,
          );
    setDraftStaffLines((current) => [...current, nextLine]);
    focusLine(nextLine);
    queueLiveDraftSync();
    setLastAction("Staff line selected");
  }

  function editLine(line: PosDeskSessionLine) {
    replaceAmountLineRef.current = line.id;
    updateDraft({
      amountInput: line.amount_input,
      editingLineId: line.id,
      selectedServiceId: line.service_id,
      customServiceName: line.service_id ? "" : line.service_label,
      selectedStaffId: line.staff_id,
    });
    setKeypadMode("amount");
    requestTwoPaneAmountFocus(line.id);
  }

  function removeLine(lineId: string) {
    if (receiptLocked) {
      showError(receiptLockMessage);
      setLastAction("Edit blocked");
      return;
    }

    const nextLines = staffLines.filter((line) => line.id !== lineId);
    setDraftStaffLines(nextLines);
    setLastAction("Line removed");
    setDraft((current) => ({
      ...current,
      amountInput: current.editingLineId === lineId ? "" : current.amountInput,
      editingLineId:
        current.editingLineId === lineId ? null : current.editingLineId,
      selectedStaffId:
        current.editingLineId === lineId ? null : current.selectedStaffId,
    }));
  }

  function updateSelectedStaffAmount(amountInput: string) {
    replaceAmountLineRef.current = null;
    if (!draft.editingLineId) {
      showError("Select staff before entering an amount.");
      setLastAction("Amount blocked");
      return;
    }

    setDraft((current) => ({
      ...current,
      amountInput,
    }));
    setError(null);

    setDraftStaffLines((current) =>
      current.map((line) => {
        if (line.id !== draft.editingLineId) {
          return line;
        }

        if (!amountInput.trim()) {
          return {
            ...line,
            amount: 0,
            amount_input: "",
            amount_parts: [],
            turn_large_count: 0,
            turn_small_count: 0,
          };
        }

        const parsedAmount = parsePosAmountInput(amountInput);

        if (!parsedAmount.isValid) {
          return {
            ...line,
            amount_input: amountInput,
          };
        }

        const turnLargeCount = parsedAmount.parts.filter(
          (part) => part >= defaults.largeTurnThreshold,
        ).length;

        return {
          ...line,
          amount: parsedAmount.total,
          amount_input: amountInput,
          amount_parts: parsedAmount.parts,
          turn_large_count: turnLargeCount,
          turn_small_count: parsedAmount.parts.length - turnLargeCount,
        };
      }),
    );
    queueLiveDraftSync();
    setLastAction("Line amount synced");
  }

  function selectAddOn(serviceId: string) {
    if (receiptLocked) return;
    const target = findPosAddOnTarget(
      services,
      staffLines,
      draft.editingLineId,
      serviceId,
    );
    if (!target) {
      showError("Select staff and the main service before adding an add-on.");
      return;
    }
    releaseCompletedDisplayHold();
    if (target.existing) {
      focusLine(target.existing);
      return;
    }
    const nextLine = createStaffLine(
      target.parentLine.staff_id!,
      staffLines.length + 1,
      serviceId,
    );
    setDraftStaffLines((current) => {
      const next = [...current];
      next.splice(target.insertAt, 0, nextLine);
      return next.map((line, index) => ({ ...line, sort_order: index + 1 }));
    });
    focusLine(nextLine);
    queueLiveDraftSync();
    setShowServicePicker(false);
    setServiceSearch("");
  }

  function selectService(serviceId: string | null, customName = "") {
    releaseCompletedDisplayHold();

    const service = services.find((item) => item.id === serviceId);
    const bookedStaffId = draft.appointmentStaffSelectionExplicit ? undefined :
      appointmentServiceStaffId(draft.appointmentAssignments, serviceId, new Set(staff.map(member => member.id)));
    const selectedStaffId = bookedStaffId !== undefined ? bookedStaffId : draft.selectedStaffId;

    if (!draft.editingLineId && !selectedStaffId) {
      updateDraft({
        selectedServiceId: serviceId,
        selectedStaffId,
        customServiceName: customName,
      });
      setShowServicePicker(false);
      setServiceSearch("");
      setKeypadMode("amount");
      return;
    }

    const activeLine = getActiveLine();

    if (bookedStaffId === null && activeLine) {
      updateDraft({ selectedServiceId: serviceId, customServiceName: customName,
        selectedStaffId: null, editingLineId: null, amountInput: "" });
      setShowServicePicker(false);
      setServiceSearch("");
      setKeypadMode("amount");
      return;
    }

    if (activeLine && hasPositiveAmount(activeLine)) {
      const staffId = bookedStaffId !== undefined ? bookedStaffId : activeLine.staff_id ?? selectedStaffId;

      if (!staffId) {
        updateDraft({
          selectedServiceId: serviceId,
          customServiceName: customName,
        });
        setShowServicePicker(false);
        setServiceSearch("");
        setKeypadMode("amount");
        return;
      }

      const nextLine = createStaffLine(
        staffId,
        staffLines.length + 1,
        serviceId,
        customName,
      );

      setDraftStaffLines((current) => [...current, nextLine]);
      focusLine(nextLine);
      queueLiveDraftSync();
      setShowServicePicker(false);
      setServiceSearch("");
      setKeypadMode("amount");
      return;
    }

    const lineToUpdate =
      activeLine && (bookedStaffId === undefined || activeLine.staff_id === bookedStaffId) ? activeLine :
      (selectedStaffId
        ? createStaffLine(
            selectedStaffId,
            staffLines.length + 1,
            serviceId,
            customName,
          )
        : null);

    if (!lineToUpdate) {
      return;
    }

    const amountInput = serviceDefaultAmount(service?.base_price);
    const amount = Number(amountInput || 0);
    const updatedLine = {
      ...lineToUpdate,
      amount,
      amount_input: amountInput,
      amount_parts: amount > 0 ? [amount] : [],
      turn_large_count: amount >= defaults.largeTurnThreshold ? 1 : 0,
      turn_small_count:
        amount > 0 && amount < defaults.largeTurnThreshold ? 1 : 0,
      service_id: serviceId,
      service_label:
        service?.name ?? (customName || `Service ${lineToUpdate.sort_order}`),
    };
    replaceAmountLineRef.current = updatedLine.id;

    setDraftStaffLines((current) => {
      if (current.some((line) => line.id === updatedLine.id)) {
        return current.map((line) =>
          line.id === updatedLine.id ? updatedLine : line,
        );
      }

      return [...current, updatedLine];
    });
    updateDraft({
      amountInput: updatedLine.amount_input,
      editingLineId: updatedLine.id,
      selectedServiceId: serviceId,
      customServiceName: customName,
      selectedStaffId: updatedLine.staff_id,
    });
    setShowServicePicker(false);
    setServiceSearch("");
    setKeypadMode("amount");
    requestTwoPaneAmountFocus(updatedLine.id);
  }

  function changeTwoPaneAmount(id: string, raw: string) {
    if (!twoPaneLayout || receiptLocked || draft.editingLineId !== id || !/^[\d./]*$/.test(raw)) return;
    releaseCompletedDisplayHold();
    updateSelectedStaffAmount(raw);
  }

  function handleTwoPaneAmountKey(event: ReactKeyboardEvent<HTMLInputElement>, id: string) {
    if (event.key === "Enter") { event.preventDefault(); return; }
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (receiptLocked || draft.editingLineId !== id) return;
    if (replaceAmountLineRef.current === id && /^[\d./]$/.test(event.key)) {
      event.preventDefault();
      const input = event.currentTarget;
      releaseCompletedDisplayHold();
      // Reuse the keypad's first-key replacement rule, including the initial
      // slash exception. Later native edits retain their caret/selection.
      updateSelectedStaffAmount(normalizeKeypadInput(event.key === "/" ? draft.amountInput : event.key === "." ? "0" : "", event.key));
      requestAnimationFrame(() => input.setSelectionRange(input.value.length, input.value.length));
    } else if (event.key.length === 1 && !/^[\d./]$/.test(event.key)) {
      event.preventDefault();
    }
  }

  function appendNumericInput(current: string, key: string) {
    if (key === "/" || (key === "." && current.includes("."))) {
      return current;
    }

    return `${current}${key}`;
  }

  function handleKeypadKey(key: string) {
    releaseCompletedDisplayHold();

    if (keypadMode === "customer_search") {
      if (/^\d$/.test(key)) {
        changeCustomerLookup(`${customerLookup}${key}`);
      }
      return;
    }

    if (keypadMode === "customer_create_phone") {
      if (/^\d$/.test(key)) {
        setCustomerCreateDraft((current) => ({
          ...current,
          phone: `${current.phone}${key}`,
        }));
      }
      return;
    }

    if (keypadMode === "tip") {
      if (key !== "/") {
        updateDraft({ tipInput: appendNumericInput(draft.tipInput, key) });
      }
      return;
    }

    if (keypadMode === "discount") {
      if (key !== "/") {
        updateDraft({
          discountInput: appendNumericInput(draft.discountInput, key),
        });
      }
      return;
    }

    if (keypadMode === "gift_card") {
      return;
    }

    const replace =
      replaceAmountLineRef.current === draft.editingLineId && key !== "/";
    updateSelectedStaffAmount(
      normalizeKeypadInput(replace ? "" : draft.amountInput, key),
    );
  }

  function handleKeypadBack() {
    releaseCompletedDisplayHold();

    if (keypadMode === "customer_search") {
      changeCustomerLookup(customerLookup.slice(0, -1));
      return;
    }

    if (keypadMode === "customer_create_phone") {
      setCustomerCreateDraft((current) => ({
        ...current,
        phone: current.phone.slice(0, -1),
      }));
      return;
    }

    if (keypadMode === "tip") {
      updateDraft({ tipInput: draft.tipInput.slice(0, -1) });
      return;
    }

    if (keypadMode === "discount") {
      updateDraft({ discountInput: draft.discountInput.slice(0, -1) });
      return;
    }

    updateSelectedStaffAmount(draft.amountInput.slice(0, -1));
  }

  function handleKeypadClear() {
    releaseCompletedDisplayHold();

    if (keypadMode === "customer_search") {
      changeCustomerLookup("");
      return;
    }

    if (keypadMode === "customer_create_phone") {
      setCustomerCreateDraft((current) => ({ ...current, phone: "" }));
      return;
    }

    if (keypadMode === "tip") {
      updateDraft({ tipInput: "" });
      saveTipToSession("");
      return;
    }

    if (keypadMode === "discount") {
      updateDraft({ discountInput: "" });
      return;
    }

    updateSelectedStaffAmount("");
  }

  const clearDraft = useCallback(() => {
    setHeldConflict(null);
    setDraft(emptyDraft);
    setDraftStaffLines([]);
    setLiveCustomer(null);

    setError(null);
    setCustomerClaim(null);
    setCustomerResults([]);
    setCustomerSearchComplete(false);
    setCustomerCreateDraft(emptyCustomerCreateDraft);
    setCustomerCreateField("name");
    setKeypadMode("amount");
    setServiceSearch("");
    setShowCustomerCreateModal(false);
    setShowServicePicker(false);
  }, [setKeypadMode]);

  function clearSubmittedDraft() {
    if (localFirstDraft) {
      const empty = { draft: { ...emptyDraft, giftCardInput: "", note: "" }, lines: [], customer: null };
      // The sale/queued receipt is already committed. Retire its recovery and
      // per-ticket identities before another customer or a late display ACK.
      checkpointPortableDraft(empty);
      localRecovery.current = empty;
      currentPortablePayload.current = JSON.stringify({
        ...JSON.parse(currentPortablePayload.current),
        customer: null, selectedStaffId: null, staffLines: [],
        discount: 0, subtotal: 0, tax: 0, tip: 0, total: 0, totalBeforeTip: 0,
      });
      lastQueuedPortablePayload.current = currentPortablePayload.current;
      localCartId.current = crypto.randomUUID();
      pendingLocalTip.current = null;
    }
    receiptRequestRef.current = null;
    clearDraft();
  }

  useEffect(()=>{
    const link=draft.sharedDraft;
    if(!link || !sharedSnapshotReady || !portableWorkspaceState || receiptLocked || sharedMutationRef.current || sharedDraftRows.some(row=>row.id===link.id))return;
    let active=true;
    queueMicrotask(()=>{if(!active)return;try {
      const fingerprint=JSON.stringify(recovery);
      if(closedSharedArchiveRef.current!==fingerprint) {
        archiveClosedHeldEdits(portableWorkspaceState.scope,recovery,draft.customerName || "Ticket");
        closedSharedArchiveRef.current=fingerprint;
      }
      const empty={draft:{...emptyDraft},lines:[],customer:null};
      if(!persistLocalPortableDraft(JSON.parse(currentPortablePayload.current),empty))throw new Error("Could not preserve this device state. Your work is still open.");
      checkpointPortableDraft(empty);localRecovery.current=empty;localCartId.current=crypto.randomUUID();receiptRequestRef.current=null;
      clearDraft();setClosedNotice("This draft was closed at another register. Your unsent edits are kept in Saved tickets · Read only.");
    } catch(error){setError(error instanceof Error ? error.message : "Could not preserve edits. Keep this ticket open.");}});
    return()=>{active=false;};
  },[draft.sharedDraft,draft.customerName,sharedSnapshotReady,portableWorkspaceState,receiptLocked,sharedDraftRows,recovery,persistLocalPortableDraft,checkpointPortableDraft,clearDraft]);
  const closeHeldTicket = () => {
    if (
      !draft.heldTicket ||
      !portableWorkspaceState ||
      submitLockedRef.current ||
      resetInFlightRef.current
    )
      return;
    try {
      archiveClosedHeldEdits(
        portableWorkspaceState.scope,
        recovery,
        draft.customerName || "Ticket",
      );
      const next = { draft: { ...emptyDraft }, lines: [], customer: null };
      if (!persistLocalPortableDraft(JSON.parse(liveDraftPayloadKey), next))
        return;
      checkpointPortableDraft(next);
      localCartId.current = crypto.randomUUID();
      receiptRequestRef.current = null;
      clearDraft();
      setClosedNotice(
        "This ticket was closed at another register. Your unsent edits are kept in Saved tickets · Read only.",
      );
    } catch {
      setHeldConflict("Unable to preserve edits. Keep this ticket open.");
    }
  };
  useClosedHeldTicket({
    visitId: draft.sharedDraft ? undefined : draft.heldTicket?.visitId,
    blocked: receiptLocked,
    read: heldTicketState,
    close: closeHeldTicket,
  });
  const syncEmptyLiveDraft = useCallback(async () => {
    if (!liveDraftToken) {
      return;
    }

    const customerResult = await updateLiveDraftCustomerAction({
      customer: null,
      token: liveDraftToken,
    });

    if (!customerResult.ok) {
      throw new Error(customerResult.error);
    }

    const draftResult = await updateActiveDraftAction({
      discount: 0,
      selectedStaffId: null,
      staffLines: [],
      subtotal: 0,
      tax: 0,
      tip: 0,
      token: liveDraftToken,
      total: 0,
      totalBeforeTip: 0,
    });

    if (!draftResult.ok) {
      throw new Error(draftResult.error);
    }

    liveDraftVersionRef.current = draftResult.data.version;
    observePortableVersion(draftResult.data.version);
  }, [
    liveDraftToken,
    observePortableVersion,
    updateActiveDraftAction,
    updateLiveDraftCustomerAction,
  ]);

  const resetReceipt = useCallback(
    async (reason: "saved" | "manual" | "submitted" = "manual") => {
      if(sharedMutationRef.current) return false;
      if(pendingFinancialWork && reason!=="submitted"){setError(pendingFinancialMessage);return false;}
      if (resetInFlightRef.current) {
        return;
      }

      resetInFlightRef.current = true;
      holdCompletedDisplayRef.current = false;
      setIsResetting(true);
      setError(null);

      try {
        if (!localFirstDraft) await syncEmptyLiveDraft();
        if (localFirstDraft) {
          const empty = { draft: { ...emptyDraft }, lines: [], customer: null };
          const payload = { ...JSON.parse(liveDraftPayloadKey), customer: null,
            selectedStaffId: null, staffLines: [], discount: 0, subtotal: 0,
            tax: 0, tip: 0, total: 0, totalBeforeTip: 0 };
          if (!persistLocalPortableDraft(payload, empty)) {
            throw new Error("Unable to reset on this device. Your ticket is still open.");
          }
          currentPortablePayload.current = JSON.stringify(payload);
          localRecovery.current = empty;
          localCartId.current = crypto.randomUUID();
          completedLocalReceipt.current = null;
          pendingLocalTip.current = null;
        }
        clearDraft();
        receiptRequestRef.current = null;

        if (reason === "saved") {
          setLastAction("Ticket saved for later");
        } else if (reason === "manual") {
          setLastAction("Receipt reset");
        }

        return true;
      } catch (error) {
        showError(
          error instanceof Error
            ? error.message
            : "Unable to reset POS receipt.",
        );
        setLastAction("Reset failed");
        return false;
      } finally {
        resetInFlightRef.current = false;
        setIsResetting(false);
      }
    },
    [clearDraft, localFirstDraft, showError, syncEmptyLiveDraft, liveDraftPayloadKey, persistLocalPortableDraft, pendingFinancialWork],
  );

  function submitReceipt() {
    if(sharedMutationRef.current){showError("Ticket is syncing. Please wait.");return;}
    if (localFirstDraft && !portableDraftReady) return;
    if (
      portableWorkspaceState &&
      portableWorkspaceState.businessDate !==
        portableBusinessDate(portableWorkspaceState.timezone)
    ) {
      showError(
        "A new day has started. Please check in before creating a ticket.",
      );
      return;
    }
    if (submitLockedRef.current) {
      showError("Receipt is already submitting. Please wait.");
      setLastAction("Submit already running");
      return;
    }

    if (isResetting) {
      showError("Receipt is resetting. Please wait.");
      setLastAction("Submit blocked");
      return;
    }

    const positiveLines = staffLines.filter(hasPositiveAmount);
    if(sharedDraftActions && staffLines.some(line=>!line.staff_id || !Number.isFinite(line.amount) || line.amount<=0)) {
      showError("Complete staff and amounts on every line, or remove unfinished lines before Submit.");
      return;
    }
    if (draft.sourceBookingId && positiveLines.length !== staffLines.length) {
      showError(
        "Enter an amount for each appointment service before submitting the ticket.",
      );
      return;
    }
    if (
      localFirstDraft &&
      !draft.heldTicket &&
      positiveLines.some(
        (line) => !staff.some((member) => member.id === line.staff_id),
      )
    ) {
      showError(
        "A staff member is no longer working. Choose an available staff member before submitting.",
      );
      return;
    }

    if (
      positiveLines.length === 0 &&
      !(giftSession?.status === "open" && giftSession.purchase > 0)
    ) {
      setDraftStaffLines([]);
      updateDraft({
        amountInput: "",
        editingLineId: null,
        selectedStaffId: null,
      });
      showError("Add at least one service amount before submit.");
      setLastAction("Submit blocked");
      return;
    }

    if (
      positiveLines.length > 0 &&
      positiveLines.length !== staffLines.length
    ) {
      setDraftStaffLines(positiveLines);
      if (!positiveLines.some((line) => line.id === draft.editingLineId)) {
        const firstLine = positiveLines[0];
        updateDraft({
          amountInput: firstLine.amount_input,
          editingLineId: firstLine.id,
          selectedServiceId: firstLine.service_id,
          selectedStaffId: firstLine.staff_id,
        });
      }
    }

    if (rewardView?.request?.status === "confirmed" && !navigator.onLine) {
      showError("Reconnect before using rewards.");
      return;
    }
    const submitLines = positiveLines.map((line, index) => ({
      amountInput: line.amount_input,
      amountParts: line.amount_parts,
      serviceId: line.service_id,
      serviceLabel: line.service_label || `Service ${index + 1}`,
      staffId: line.staff_id,
      total: line.amount,
    }));

    submitLockedRef.current = true;
    setIsSubmitting(true);
    setCustomerClaim(null);
    const submittedCustomerName =
      draft.customerName.trim() ||
      selectedCustomer?.name ||
      draft.customerLookup.trim() ||
      "Walk-in Customer";
    const submittedTotal =
      giftSession?.status === "open"
        ? (giftSession.total + giftSession.purchase - giftSession.amount) / 100
        : totals.total;
    startTransition(async () => {
      try {
        setError(null);
        const giftResult = await giftCheckout.current();
        if (giftResult?.ticketId || giftResult?.giftSaleId) {
          holdCompletedDisplayRef.current = true;
          if (localFirstDraft) {
            pendingLocalTip.current = null;
            completedLocalReceipt.current = {
              cartId:localCartId.current ??= crypto.randomUUID(),
              revision:currentPortablePayload.current,
              payload:JSON.parse(currentPortablePayload.current),
              settledReceipt:{ticketNumber:giftResult.ticketNumber,giftPurchaseCents:giftResult.session?.purchase??0,giftPaidCents:giftResult.session?.amount??0},
              completedAt:new Date().toISOString(),resetAt:new Date(Date.now()+30_000).toISOString(),
            };
          }
          clearSubmittedDraft();
          setRewardView(null);
          setGiftSession(null);
          showToast({
            amount: formatMoney(submittedTotal),
            detail: submittedCustomerName,
            title: "Sale saved",
            tone: "success",
          });
          setLastAction("Reward and gift checkout complete");
          return;
        }
        const input = {
          sharedDraftId: draft.sharedDraft?.id,
          sharedDraftRevision: draft.sharedDraft?.revision,
          newCustomer: draft.newCustomer,
          requestId:
            receiptRequestRef.current ??
            (receiptRequestRef.current = crypto.randomUUID()),
          rewardSettlementId: rewardView?.request
            ? (localCartId.current ??= crypto.randomUUID())
            : undefined,
          rewardQuote:
            rewardView?.request?.status === "confirmed"
              ? rewardView.request.quote
              : null,
          sourceBookingId: draft.sourceBookingId,
          sourceBookingUpdatedAt: draft.sourceBookingUpdatedAt,
          customerId: draft.customerId ?? selectedCustomer?.id,
          customerLookup: draft.customerLookup || selectedCustomer?.phone,
          customerName: draft.customerName || selectedCustomer?.name,
          customerVisitId:
            draft.customerVisitId ?? selectedCustomer?.visitId ?? null,
          discountType: draft.discountType,
          discountValue: baseTotals.discount_value,
          lines: submitLines,
          liveDraftToken,
          liveDraftVersion: liveDraftToken ? liveDraftVersionRef.current : undefined,
          note: draft.note,
          tipAmount: totals.tip_value,
        };

        if (draft.heldTicket) {
          if (!heldTicketUpdate) {
            showError(
              "Shared ticket connection is unavailable. Your edits are kept.",
            );
            return;
          }
          if (
            submitLines.some((line) => !line.serviceId) ||
            draft.giftCardInput
          ) {
            showError(
              "Select staff, services and amounts before sharing this ticket.",
            );
            return;
          }
          const result = await heldTicketUpdate({
            ...draft.heldTicket,
            note: draft.note,
            lines: positiveLines.map((line) => ({
              id: line.id,
              staffId: line.staff_id,
              serviceId: line.service_id!,
              amount: String(line.amount),
            })),
            tip: totals.tip_amount,
            discount: totals.discount_amount,
            finalize: true,
          });
          if (result.error || !result.ticketId) {
            setHeldConflict(result.error ?? "Could not submit held ticket.");
            showError(result.error ?? "Could not submit held ticket.");
            return;
          }
          if (result.alreadyClosed) {
            submitLockedRef.current = false;
            closeHeldTicket();
            return;
          }
          if (draft.customerVisitId)
            setRemovedWaitingVisitIds(
              (current) => new Set([...current, draft.customerVisitId!]),
            );
          clearSubmittedDraft();
          showToast({
            amount: formatMoney(submittedTotal),
            detail: submittedCustomerName,
            title: "Ticket submitted",
            tone: "success",
          });
          return;
        }
        if (localFirstDraft && portableWorkspaceState?.offlineEnabled && !rewardView?.request && !draft.sharedDraft) {
          // Commit the business command before clearing the form. Network and
          // display-draft conflicts must never prevent saving the next ticket.
          const staffAttendance: Record<
            string,
            { status: string; queueTurnCount: number }
          > = {};
          for (const line of submitLines) {
            const member = staff.find((row) => row.id === line.staffId);
            if (!member) continue;
            const previous =
              staffAttendance[line.staffId]?.queueTurnCount ??
              member.turns.queueTurns;
            staffAttendance[line.staffId] = {
              status: member.today_status,
              queueTurnCount:
                previous +
                line.amountParts.filter(
                  (amount) => amount >= defaults.largeTurnThreshold,
                ).length,
            };
          }
          await savePortableOperation(portableWorkspaceState.scope, "receipt", {
            ...input,
            printSnapshot: optionalReceiptPrintSnapshot({
              capturedAt: new Date().toISOString(), customerName: submittedCustomerName,
              lines: submitLines.map(line => ({ service_name: line.serviceLabel, assigned_staff: staff.find(member => member.id === line.staffId)?.display_name ?? "Unassigned", line_total: line.total })),
              totals: { subtotal: totals.subtotal, discount: totals.discount_amount, tax: totals.tax_amount, tip: totals.tip_amount, grand_total: totals.total },
            }),
            staffAttendance,
            staffTurnDeltas: Object.fromEntries(
              Object.entries(staffAttendance).map(([id, value]) => [
                id,
                value.queueTurnCount -
                  (staff.find((s) => s.id === id)?.turns.queueTurns ?? 0),
              ]),
            ),
            newCustomer:
              draft.newCustomer &&
              draft.newCustomer.name === draft.customerName &&
              (draft.newCustomer.phone || draft.newCustomer.email) ===
                draft.customerLookup
                ? draft.newCustomer
                : undefined,
            liveDraftToken: undefined,
            liveDraftVersion: undefined,
            localDraftKey: portableRecoveryKey.current,
          });
          if (draft.customerVisitId)
            setRemovedWaitingVisitIds(
              (current) => new Set([...current, draft.customerVisitId!]),
            );
          pendingLocalTip.current = null;
          completedLocalReceipt.current = {
            cartId: localCartId.current!,
            revision: currentPortablePayload.current,
            payload: JSON.parse(currentPortablePayload.current),
            completedAt: new Date().toISOString(),
            resetAt: new Date(Date.now() + 30_000).toISOString(),
          };
          holdCompletedDisplayRef.current = true;
          clearSubmittedDraft();
          showToast({
            amount: formatMoney(submittedTotal),
            detail: submittedCustomerName,
            title: "Ticket saved",
            tone: "success",
          });
          setLastAction("Receipt saved");
          return;
        }
        const result = await submitReceiptAction(input);

        if (!result.ok) {
          showError(result.error);
          setLastAction("Submit failed");
          return;
        }

        holdCompletedDisplayRef.current = true;
        if (localFirstDraft && liveDraftToken) {
          try {
            const latest = await getLiveDraftAction(liveDraftToken);
            if (latest.ok && latest.data)
              observePortableVersion(latest.data.version);
          } catch {
            /* A read failure must not report a completed sale as failed. */
          }
        }
        clearSubmittedDraft();
        showToast({
          amount: formatMoney(submittedTotal),
          detail: submittedCustomerName,
          title: `Ticket ${result.ticketNumber} submitted`,
          tone: "success",
        });
        setCustomerClaim(result.customerClaim ?? null);
        setLastAction("Receipt submitted");
      } catch (error) {
        if (draft.heldTicket)
          setHeldConflict(
            error instanceof Error
              ? error.message
              : "Unable to submit held ticket. Your edits are kept.",
          );
        showError(
          error instanceof Error
            ? error.message
            : "Unable to submit POS receipt.",
        );
        setLastAction("Submit failed");
      } finally {
        submitLockedRef.current = false;
        setIsSubmitting(false);
      }
    });
  }

  function cancelActiveSession() {
    void resetReceipt("manual");
  }

  function closeTurnAdjustment() {
    setTurnAdjustStaff(null);
    setTurnAdjustDelta(0);
    setTurnAdjustReason("");
    setTurnAdjustOperatorPasscode("");
    setTurnAdjustOperatorStaffId("");
    setTurnAdjustError("");
  }

  function submitTurnAdjustment() {
    if (!turnAdjustStaff || !adjustStaffTurnAction || isPending) {
      return;
    }

    if (turnAdjustDelta === 0) {
      setTurnAdjustError("Choose plus one or minus one before confirming.");
      return;
    }

    if (!turnAdjustOperatorStaffId) {
      setTurnAdjustError("Choose the manager approving this adjustment.");
      return;
    }

    if (turnAdjustOperatorPasscode.length < 4) {
      setTurnAdjustError("Enter the manager passcode.");
      return;
    }

    if (!turnAdjustReason.trim()) {
      setTurnAdjustError("Reason is required.");
      return;
    }

    const staffName = turnAdjustStaff.display_name;
    startTransition(async () => {
      const result = await adjustStaffTurnAction({
        delta: turnAdjustDelta,
        operatorPasscode: turnAdjustOperatorPasscode,
        operatorStaffId: turnAdjustOperatorStaffId,
        reason: turnAdjustReason.trim(),
        targetStaffId: turnAdjustStaff.id,
      });

      setTurnAdjustOperatorPasscode("");

      if (!result.ok) {
        setTurnAdjustError(result.error);
        return;
      }

      closeTurnAdjustment();
      showToast({
        detail: `${staffName} ${result.data.delta > 0 ? "+" : ""}${
          result.data.delta
        } to ${result.data.newTurn}`,
        title: "Turn adjusted",
        tone: "success",
      });
      setLastAction("Staff turn adjusted");
      router.refresh();
    });
  }

  async function clearSelectedCustomer() {
    if (receiptLocked || sharedMutationRef.current) return false;
    if (sharedDraftActions && localFirstDraft) {
      try {
        const nextDraft = { ...draft, customerId: null, customerLookup: "", customerName: "", customerVisitId: null,
          sourceBookingId: null, sourceBookingUpdatedAt: null, newCustomer: undefined,
          appointmentAssignments: undefined, appointmentStaffSelectionExplicit: undefined,
          ...(draft.heldTicket ? {convertedHeldTicket:draft.heldTicket,heldTicket:undefined} : {}) };
        applySharedRecovery(await saveSharedRecovery({...recovery,draft:nextDraft,customer:null}, "active"));
        setCustomerResults([]);setCustomerSearchComplete(false);setShowCustomerCreateModal(false);
        setLastAction("Customer cleared");
        return true;
      } catch (error) { showError(error instanceof Error ? error.message : "Could not remove customer. Your ticket is kept."); return false; }
    }
    if (draft.heldTicket) {
      showError("Save this ticket before selecting another customer.");
      return false;
    }
    updateDraft({
      customerId: null,
      customerLookup: "",
      customerName: "",
      customerVisitId: null,
      appointmentAssignments: undefined,
      appointmentStaffSelectionExplicit: undefined,
    });
    setCustomerResults([]);
    setCustomerSearchComplete(false);
    setShowCustomerCreateModal(false);
    publishCustomerToLiveDraft(null);
    setLastAction("Customer cleared");
    return true;
  }

  function editSelectedCustomer() {
    if (receiptLocked || sharedMutationRef.current) return;
    if (draft.heldTicket && !(sharedDraftActions && localFirstDraft)) {
      showError("Save this ticket before selecting another customer.");
      return;
    }
    setCustomerResults([]);
    setCustomerSearchComplete(false);
    setCustomerEdit({ cartId: localCartId.current, customerKey: customerSelectionKey, query: "" });
    setKeypadMode("customer_search");
    requestAnimationFrame(() => customerSearchInput.current?.focus());
  }

  function cancelCustomerSearch() {
    setCustomerEdit(null);
    setCustomerResults([]);
    setCustomerSearchComplete(false);
    setKeypadMode("amount");
  }

  async function handleWalkInCustomer() {
    if (await clearSelectedCustomer()) cancelCustomerSearch();
  }

  async function selectWaitingVisit(visit: CustomerVisitQueueItem, confirmed = false, expected?:CustomerSelectionIntent) {
    const intent:CustomerSelectionIntent=expected ?? {cartId:localCartId.current,revision:currentPortablePayload.current};
    if((intent.isCurrent && !intent.isCurrent()) || intent.cartId!==localCartId.current || intent.revision!==currentPortablePayload.current) {
      pendingWaitingIntent.current=null;setPendingWaitingCustomer(null);
      showError("This ticket changed. Choose the customer again.");return;
    }
    if (receiptLocked || sharedMutationRef.current) { showError(receiptLockMessage); return; }
    if(pendingFinancialWork){showError(pendingFinancialMessage);return;}
    const currentCustomerId = draft.customerId ?? liveCustomer?.id;
    if (!confirmed && (currentCustomerId || draft.customerName) && currentCustomerId !== visit.customerId) {
      pendingWaitingIntent.current=intent;
      setPendingWaitingCustomer(visit);
      return;
    }
    if (sharedDraftActions && localFirstDraft) {
      setWaitingVisitBusyId(visit.id);
      try {
        const visitId = visit.queueKind === "booking" ? null : visit.visitId ?? visit.id;
        const customer = {id:visit.customerId,name:visit.customerName,phone:visit.customerPhone,requestedServices:visit.requestedServices,visitId};
        const nextDraft: DraftState = {
          ...draft, customerId:visit.customerId,customerLookup:visit.customerPhone ?? "",customerName:visit.customerName,customerVisitId:visitId,
          customerQueueNumber:visit.queueNumber,
          sourceBookingId:visit.queueKind === "booking" ? visit.appointmentId : null,sourceBookingUpdatedAt:visit.queueKind === "booking" ? visit.appointmentUpdatedAt ?? null : null,newCustomer:undefined,
          selectedServiceId:draft.selectedServiceId ?? visit.requestedServices.find(service=>serviceIdSet.has(service.id))?.id ?? null,
          ...appointmentWaitingSelection(visit, serviceIdSet, new Set(staff.map(member => member.id))),
          ...(draft.heldTicket && draft.heldTicket.visitId !== visitId ? {convertedHeldTicket:draft.heldTicket,heldTicket:undefined} : {}),
        };
        applySharedRecovery(await saveSharedRecovery({...recovery,draft:nextDraft,customer}, "active"));
        setRemovedWaitingVisitIds(current=>new Set([...current,visit.id]));
        setWaitingDrawerOpen(false);pendingWaitingIntent.current=null;setPendingWaitingCustomer(null);
        setKeypadMode("amount");
        void refreshWaiting();
        setLastAction("Waiting customer added to current ticket");
      } catch (error) { showError(error instanceof Error ? error.message : "Could not add this customer. Your ticket is kept."); }
      finally {setWaitingVisitBusyId(null);}
      return;
    }
    if (draft.heldTicket) {
      showError("Save this ticket before selecting another customer.");
      return;
    }
    if (receiptLocked) {
      showError(receiptLockMessage);
      setLastAction("Waiting client select blocked");
      return;
    }

    if (!liveDraftToken) {
      showError("Live draft is unavailable. Open POS again and retry.");
      setLastAction("Waiting client select blocked");
      return;
    }

    if (localFirstDraft) {
      const customer = {
        id: visit.customerId,
        name: visit.customerName,
        phone: visit.customerPhone,
        requestedServices: visit.requestedServices,
        visitId: visit.id,
      };
      const nextDraft = {
        ...draft,
        customerId: visit.customerId,
        customerLookup: visit.customerPhone ?? "",
        customerName: visit.customerName,
        customerVisitId: visit.id,
        selectedServiceId:
          visit.requestedServices.find((service) =>
            serviceIdSet.has(service.id),
          )?.id ?? draft.selectedServiceId,
        ...appointmentWaitingSelection(visit, serviceIdSet, new Set(staff.map(member => member.id))),
      };
      const nextRecovery = { ...recovery, draft: nextDraft, customer };
      if (
        !persistLocalPortableDraft(
          { ...JSON.parse(liveDraftPayloadKey), customer, selectedStaffId: nextDraft.selectedStaffId },
          nextRecovery,
        )
      ) {
        showError("Unable to save on this device. Try again.");
        return;
      }
      restorePortableDraft(nextRecovery);
      setWaitingDrawerOpen(false);
      return;
    }
    setWaitingVisitBusyId(visit.id);
    startTransition(async () => {
      try {
        const result = await selectWaitingVisitAction({
          token: liveDraftToken,
          visitId: visit.id,
        });

        if (!result.ok) {
          showError(result.error);
          setLastAction("Waiting client select failed");
          return;
        }

        if (result.data.snapshot) {
          applyCustomerDisplaySnapshot(result.data.snapshot);
        } else {
          const customer = {
            id: visit.customerId,
            name: visit.customerName,
            phone: visit.customerPhone,
            requestedServices: visit.requestedServices,
            visitId: visit.id,
          };
          const firstRequestedServiceId =
            visit.requestedServices.find((service) =>
              serviceIdSet.has(service.id),
            )?.id ?? null;
          setLiveCustomer(customer);
          updateDraft({
            customerId: visit.customerId,
            customerLookup: visit.customerPhone ?? "",
            customerName: visit.customerName,
            customerVisitId: visit.id,
            selectedServiceId:
              firstRequestedServiceId ?? draft.selectedServiceId,
          });
        }

        if (visit.appointmentId) {
          updateDraft(appointmentWaitingSelection(visit, serviceIdSet, new Set(staff.map(member => member.id))));
        }
        setLastAction("Waiting client selected");
        setOpenWaitingVisitMenuId(null);
        setWaitingDrawerOpen(false);
      } catch (error) {
        showError(
          error instanceof Error
            ? error.message
            : "Unable to select waiting client.",
        );
        setLastAction("Waiting client select failed");
      } finally {
        setWaitingVisitBusyId((current) =>
          current === visit.id ? null : current,
        );
      }
    });
  }

  async function changeLocalVisit(
    visit: CustomerVisitQueueItem,
    action: "remove" | "left" | "edit",
  ) {
    if (!portableWorkspaceState) return;
    const name = visitEditName.trim();
    const phone = visitEditPhone.replace(/\D/g, "");
    if (
      action === "edit" &&
      (!name || phone.length < 10 || phone.length > 15)
    ) {
      showError("Enter a name and valid phone number.");
      return;
    }
    try {
      await savePortableOperation(portableWorkspaceState.scope, "visit", {
        visitId: visit.id,
        action,
        ...(action === "edit" ? { name, phone } : {}),
      });
      if (action === "edit") {
        setCurrentWaitingVisits((rows) =>
          rows.map((row) =>
            row.id === visit.id
              ? { ...row, customerName: name, customerPhone: phone }
              : row,
          ),
        );
        setEditingVisit(null);
      } else
        setRemovedWaitingVisitIds((current) => new Set([...current, visit.id]));
    } catch {
      showError("Unable to save on this device. Try again.");
    } finally {
      setWaitingVisitBusyId(null);
    }
  }
  function removeWaitingVisit(visit: CustomerVisitQueueItem) {
    if (localFirstDraft) {
      void changeLocalVisit(visit, "remove");
      return;
    }
    setWaitingVisitBusyId(visit.id);
    startTransition(async () => {
      try {
        const result = await cancelWaitingVisitAction({
          visitId: visit.id,
        });

        if (!result.ok) {
          showError(result.error);
          setLastAction("Waiting client remove failed");
          return;
        }

        setRemovedWaitingVisitIds((current) => {
          const next = new Set(current);
          next.add(visit.id);
          return next;
        });

        if (draft.customerVisitId === visit.id) {
          const customer = liveCustomer
            ? { ...liveCustomer, visitId: null }
            : null;

          updateDraft({ customerVisitId: null });

          if (customer) {
            publishCustomerToLiveDraft(customer);
          }
        }

        showToast({
          detail: getFirstName(visit.customerName),
          title: "Removed from waiting",
          tone: "success",
        });
        setLastAction("Waiting client removed");
        setOpenWaitingVisitMenuId(null);
      } catch (error) {
        showError(
          error instanceof Error
            ? error.message
            : "Unable to remove waiting client.",
        );
        setLastAction("Waiting client remove failed");
      } finally {
        setWaitingVisitBusyId((current) =>
          current === visit.id ? null : current,
        );
      }
    });
  }

  function openCustomerCreateFromLookup() {
    setCustomerCreateDraft(
      getCustomerCreateDraftFromLookup(customerLookup),
    );
    setCustomerCreateField(
      isCompleteUsPhone(customerLookup) ? "phone" : "name",
    );
    setKeypadMode(
      isCompleteUsPhone(customerLookup)
        ? "customer_create_phone"
        : "amount",
    );
    setShowCustomerCreateModal(true);
    setLastAction("Customer create opened");
  }

  async function createCustomerFromModal() {
    const name = customerCreateDraft.name.trim();

    if (!name) {
      showError("Customer name is required.");
      setLastAction("Customer create blocked");
      return;
    }

    if (localFirstDraft && sharedDraftActions) {
      const customer={name,phone:customerCreateDraft.phone,email:customerCreateDraft.email};
      try {
        const originalCart=localCartId.current,originalPayload=currentPortablePayload.current;
        if(!await approveCustomerChange({id:null,name,phone:customer.phone || null}))return;
        if(originalCart!==localCartId.current || originalPayload!==currentPortablePayload.current)return;
        const value=localRecovery.current;
        const nextDraft:DraftState={...value.draft,customerId:null,customerName:name,customerLookup:customer.phone || customer.email,customerVisitId:null,
          sourceBookingId:null,sourceBookingUpdatedAt:null,customerQueueNumber:null,newCustomer:customer,
          appointmentAssignments:undefined,appointmentStaffSelectionExplicit:undefined,
          ...(value.draft.heldTicket ? {convertedHeldTicket:value.draft.heldTicket,heldTicket:undefined} : {}),
        };
        applySharedRecovery(await saveSharedRecovery({...value,draft:nextDraft,customer:{id:null,name,phone:customer.phone || null}},"active"));
        setShowCustomerCreateModal(false);setCustomerCreateDraft(emptyCustomerCreateDraft);
      } catch(error){showError(error instanceof Error ? error.message : "Could not sync this new customer. Your ticket is kept.");}
      return;
    }
    if (localFirstDraft) {
      const customer = {
        name,
        phone: customerCreateDraft.phone,
        email: customerCreateDraft.email,
      };
      updateDraft({
        customerId: null,
        customerName: name,
        customerLookup: customer.phone || customer.email,
        customerVisitId: null,
        newCustomer: customer,
      });
      publishCustomerToLiveDraft({
        id: null,
        name,
        phone: customer.phone || null,
      });
      setShowCustomerCreateModal(false);
      setCustomerCreateDraft(emptyCustomerCreateDraft);
      return;
    }
    startTransition(async () => {
      const result = await createCustomerAction({
        email: customerCreateDraft.email,
        name,
        phone: customerCreateDraft.phone,
      });

      if (!result.ok) {
        showError(result.error);
        setLastAction("Customer create failed");
        return;
      }

      setShowCustomerCreateModal(false);
      setCustomerCreateDraft(emptyCustomerCreateDraft);
      saveCustomerToSession(result.data);
      setLastAction("Customer created");
    });
  }

  function saveTipToSession(value: string) {
    const nextTip = Number(value || 0);

    if (!Number.isFinite(nextTip) || nextTip < 0) {
      showError("Tip must be zero or greater.");
      setLastAction("Tip save blocked");
      return;
    }

    if (receiptLocked) {
      showError(receiptLockMessage);
      setLastAction("Tip save blocked");
      return;
    }

    setLastAction("Tip saved locally");
  }

  function updateCustomerCreateField(value: string) {
    setCustomerCreateDraft((current) => ({
      ...current,
      [customerCreateField]: value,
    }));
  }

  function appendCustomerCreateText(value: string) {
    setCustomerCreateDraft((current) => ({
      ...current,
      [customerCreateField]: `${current[customerCreateField]}${value}`,
    }));
  }

  function backspaceCustomerCreateText() {
    setCustomerCreateDraft((current) => ({
      ...current,
      [customerCreateField]: current[customerCreateField].slice(0, -1),
    }));
  }

  function clearCustomerCreateText() {
    updateCustomerCreateField("");
  }

  function renderCustomerCreateKeyboard() {
    const letterKeys = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
    const numberKeys = "1234567890".split("");
    const symbolKeys = ["@", ".", "-", "_"];
    const keys =
      customerCreateField === "phone"
        ? numberKeys
        : customerCreateField === "email"
          ? [...letterKeys, ...numberKeys, ...symbolKeys]
          : letterKeys;

    return (
      <div className="mt-4 rounded border border-zinc-200 bg-zinc-50 p-3">
        {customerCreateField === "email" ? (
          <div className="mb-3 grid grid-cols-2 gap-2">
            {["@gmail.com", "@yahoo.com", "@icloud.com", ".com"].map(
              (suffix) => (
                <button
                  className="rounded border border-zinc-300 bg-white px-3 py-2 text-sm font-medium"
                  key={suffix}
                  onClick={() => appendCustomerCreateText(suffix)}
                  type="button"
                >
                  {suffix}
                </button>
              ),
            )}
          </div>
        ) : null}
        <div
          className={
            customerCreateField === "phone"
              ? "grid grid-cols-3 gap-2"
              : "grid grid-cols-6 gap-2"
          }
        >
          {keys.map((key) => (
            <button
              className="min-h-10 rounded bg-white px-2 text-sm font-semibold shadow-sm"
              key={key}
              onClick={() => appendCustomerCreateText(key)}
              type="button"
            >
              {key}
            </button>
          ))}
        </div>
        <div className="mt-2 grid grid-cols-3 gap-2">
          {customerCreateField === "name" ? (
            <button
              className="min-h-10 rounded border border-zinc-300 bg-white text-sm font-medium"
              onClick={() => appendCustomerCreateText(" ")}
              type="button"
            >
              <WorkspaceText text="Space" />
            </button>
          ) : (
            <span />
          )}
          <button
            className="min-h-10 rounded border border-zinc-300 bg-white text-sm font-medium"
            onClick={backspaceCustomerCreateText}
            type="button"
          >
            <WorkspaceText text="Backspace" />
          </button>
          <button
            className="min-h-10 rounded border border-zinc-300 bg-white text-sm font-medium"
            onClick={clearCustomerCreateText}
            type="button"
          >
            <WorkspaceText text="Clear" />
          </button>
        </div>
      </div>
    );
  }

  const rootClass = isPortableSurface
    ? "portable-pos-auto-scale grid h-full min-h-0 w-full flex-1 gap-2 overflow-hidden"
    : "grid min-h-[calc(100vh-120px)] grid-cols-1 gap-4 xl:grid-cols-[380px_minmax(360px,1fr)_360px]";
  const incompleteTwoPaneAmount = twoPaneLayout && staffLines.some(line => Boolean(line.amount_input.trim()) && !parsePosAmountInput(line.amount_input).isValid);
  const rootStyle = isPortableSurface
    ? {
        gridTemplateColumns:
          "minmax(220px, .95fr) minmax(180px, 1.7fr) minmax(240px, 1fr)",
      }
    : undefined;
  const panelClass = [
    "flex min-h-0 flex-col overflow-hidden rounded-lg border border-white/70 bg-white/80 shadow-[0_18px_46px_rgba(24,24,27,0.10)] backdrop-blur",
    isPortableSurface ? "p-3" : "p-4",
  ].join(" ");
  const showSubtotalRow =
    isPortableSurface &&
    (totals.discount_amount > 0 ||
      totals.tax_amount !== 0 ||
      totals.tip_amount > 0);
  const receiptTotal = (
    <div
      className={isPortableSurface ? "ml-auto flex min-w-0 flex-col items-end gap-1 text-right font-semibold" : "flex items-end justify-between gap-3 border-t border-zinc-200 pt-2 text-xl font-semibold"}
      data-pos-receipt-total
    >
      <span className="text-sm uppercase text-zinc-500">
        <WorkspaceText text={giftSession?.status === "open" && giftSession.amount>0 ? "Amount due" : "Total"} />
      </span>
      <span className={isPortableSurface ? "max-w-full break-all text-2xl tabular-nums" : "text-2xl tabular-nums"}>
        {formatMoney(giftSession?.status === "open" ? (giftSession.total+giftSession.purchase-giftSession.amount)/100 : totals.total)}
      </span>
    </div>
  );
  const waitingDrawerTitle = isPortableSurface ? "Waiting" : visitQueue.length
    ? `${visitQueue.length} customer${visitQueue.length === 1 ? "" : "s"} waiting`
    : "No customer waiting";
  const waitingRows = (
    <div className="grid gap-2">
      {visitQueue.map((visit, index) => {
        const selected = selectedWaitingVisitId === visit.id;
        const busy = waitingVisitBusyId === visit.id;
        const menuOpen = openWaitingVisitMenuId === visit.id;
        const meta = getWaitingVisitMetaParts(visit);

        if (isPortableSurface) return (
          <article key={visit.id} className="border-b border-zinc-200 py-3" data-pos-waiting-row>
            <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2">
              <p className="min-w-0 truncate text-sm font-semibold"><span className="mr-2 text-xs font-medium text-zinc-500">#{visit.queueNumber ?? index + 1}</span>{visit.customerName}</p>
              <button type="button" className="min-h-11 shrink-0 rounded-lg bg-teal-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
                data-pos-waiting-row-select aria-label={__vt(`Start ticket for ${visit.customerName}`)} disabled={receiptLocked || busy || !liveDraftToken}
                onClick={() => { void selectWaitingVisit(visit); }}><WorkspaceText text={busy ? "Opening…" : "Start ticket"}/></button>
              <div className="relative">
                <button type="button" className="min-h-11 min-w-11 rounded-lg border border-zinc-200" aria-label={__vt(`More actions for ${visit.customerName}`)} aria-expanded={menuOpen}
                  onClick={()=>setOpenWaitingVisitMenuId(menuOpen ? null : visit.id)} disabled={receiptLocked || busy}>•••</button>
                {menuOpen && <div className="absolute right-0 top-full z-30 mt-1 min-w-44 rounded-lg border border-zinc-200 bg-white p-1 shadow-xl">
                  {visit.appointmentId && visit.queueKind !== "booking" && <button type="button" className="block min-h-11 w-full px-3 text-left text-sm"
                    onClick={() => { setOpenWaitingVisitMenuId(null); setAssignmentVisit(visit); }}><WorkspaceText text="Change staff" /></button>}
                  {visit.appointmentId && visit.queueKind !== "booking" && <a className="block min-h-11 px-3 py-3 text-sm" href={`/pos/portable/book?date=${visit.appointmentStartAt ? portableBusinessDate(portableWorkspaceState?.timezone ?? "America/Chicago",visit.appointmentStartAt) : today}`}><WorkspaceText text="Manage booking" /></a>}
                  {visit.queueKind === "booking" ? <a className="block min-h-11 px-3 py-3 text-sm" href={`/pos/portable/book?date=${visit.appointmentStartAt ? portableBusinessDate(portableWorkspaceState?.timezone ?? "America/Chicago",visit.appointmentStartAt) : today}`}><WorkspaceText text="Manage booking"/></a> : <>
                    <button type="button" className="block min-h-11 w-full px-3 text-left text-sm" onClick={()=>{setOpenWaitingVisitMenuId(null);setEditingVisit(visit);setVisitEditName(visit.customerName);setVisitEditPhone(visit.customerPhone ?? "");}}><WorkspaceText text="Edit customer details"/></button>
                    <button type="button" className="block min-h-11 w-full px-3 text-left text-sm" onClick={()=>{setOpenWaitingVisitMenuId(null);setPendingWaitingRemoval({visit,action:"left"});}}><WorkspaceText text="Left salon"/></button>
                    <button type="button" className="block min-h-11 w-full px-3 text-left text-sm text-red-700" onClick={()=>{setOpenWaitingVisitMenuId(null);setPendingWaitingRemoval({visit,action:"remove"});}}><WorkspaceText text="Remove from waiting"/></button>
                  </>}
                </div>}
              </div>
            </div>
            <p className="mt-1 text-xs text-zinc-500"><WorkspaceText text={visit.appointmentId ? "Appointment" : "Check-in"}/>{" "}{draftClock(visit.appointmentId ? visit.appointmentStartAt ?? visit.checkedInAt : visit.checkedInAt,portableWorkspaceState?.timezone)}</p>
            <p className="mt-1 text-sm">{visit.serviceLabel || visit.requestedServices.map(service=>service.name).join(" / ") || __vt("Services not selected")}</p>
            <p className="mt-1 text-xs text-zinc-500">{[visit.assignedStaffName,visit.customerPhone ? `•••• ${visit.customerPhone.replace(/\D/g,"").slice(-4)}` : null].filter(Boolean).join(" · ")}</p>
          </article>
        );

        return (
          <div
            className={[
              "grid min-h-16 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-b border-zinc-100 p-1.5",
              selected
                ? "border-emerald-400 bg-emerald-50"
                : "border-zinc-200 bg-white hover:border-zinc-300 hover:bg-zinc-50",
            ].join(" ")}
            data-pos-waiting-row
            key={visit.id}
          >
            <button
              aria-label={__vt(`Select ${visit.customerName} from waiting`)}
              className="grid min-h-14 min-w-0 rounded px-2 py-1 text-left transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-950 disabled:cursor-wait disabled:opacity-60"
              data-pos-waiting-row-select
              disabled={
                (!localFirstDraft && isPending) ||
                receiptLocked ||
                !liveDraftToken ||
                busy
              }
              onClick={() => selectWaitingVisit(visit)}
              type="button"
            >
              <div className="min-w-0">
                <div className="flex min-w-0 items-center gap-2">
                  <p className="truncate text-sm font-semibold text-zinc-950">
                    {visit.customerName}
                  </p>
                  {selected ? (
                    <span className="shrink-0 rounded-full bg-emerald-600 px-2 py-0.5 text-[11px] font-semibold text-white">
                      <WorkspaceText text="Selected" />
                    </span>
                  ) : null}
                  {busy ? (
                    <span className="shrink-0 rounded-full bg-zinc-200 px-2 py-0.5 text-[11px] font-semibold text-zinc-700">
                      <WorkspaceText text="Working" />
                    </span>
                  ) : null}
                </div>
                <p className="mt-0.5 line-clamp-2 text-xs leading-5 text-zinc-600">
                  {[
                    visit.customerPhone
                      ? `•••• ${visit.customerPhone.replace(/\D/g, "").slice(-4)}`
                      : null,
                    ...meta,
                  ]
                    .filter(Boolean)
                    .join(" / ")}
                </p>
              </div>
            </button>
            {localFirstDraft || visit.appointmentId ? (
              <div className="flex flex-wrap justify-end gap-1">
                {visit.appointmentId && visit.queueKind !== "booking" && <button type="button" className="min-h-11 max-w-24 rounded-lg border border-zinc-200 px-2 text-xs font-semibold text-teal-700"
                  aria-label={__vt(`Change staff for ${visit.customerName}`)} disabled={receiptLocked || busy}
                  onClick={() => setAssignmentVisit(visit)}><WorkspaceText text="Change staff" /></button>}
                {localFirstDraft && <>
                <PortableCustomerAction
                  action="edit"
                  name={visit.customerName}
                  onClick={() => {
                    setEditingVisit(visit);
                    setVisitEditName(visit.customerName);
                    setVisitEditPhone(visit.customerPhone ?? "");
                  }}
                />
                <PortableCustomerAction
                  action="left"
                  name={visit.customerName}
                  onClick={() => void changeLocalVisit(visit, "left")}
                />
                <PortableCustomerAction
                  action="remove"
                  name={visit.customerName}
                  onClick={() => removeWaitingVisit(visit)}
                />
                </>}
              </div>
            ) : (
              <div className="relative">
                <button
                  aria-expanded={menuOpen}
                  aria-label={__vt(`More actions for ${visit.customerName}`)}
                  className="grid h-10 w-10 place-items-center rounded-md border border-zinc-300 bg-white text-sm font-bold text-zinc-700 disabled:opacity-50"
                  disabled={isPending || busy}
                  onClick={() =>
                    setOpenWaitingVisitMenuId((current) =>
                      current === visit.id ? null : visit.id,
                    )
                  }
                  type="button"
                >
                  ...
                </button>
                {menuOpen ? (
                  <div className="absolute right-0 top-11 z-10 w-44 rounded-md border border-zinc-200 bg-white p-1 shadow-lg">
                    <button
                      className="min-h-10 w-full rounded px-3 text-left text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                      disabled={isPending || busy}
                      onClick={() => removeWaitingVisit(visit)}
                      type="button"
                    >
                      <WorkspaceText text="Remove from waiting" />
                    </button>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
  const waitingButton = isPortableSurface ? (
    <button type="button" ref={waitingButtonRef} data-pos-waiting-launcher aria-expanded={waitingDrawerOpen}
      aria-label={__vt(`Open waiting list, ${visitQueue.length} waiting`)}
      className={`inline-flex min-h-11 items-center justify-center gap-2 border-b-2 px-3 py-2 text-sm font-semibold ${waitingDrawerOpen ? "border-teal-700 bg-teal-50 text-teal-900" : "border-transparent text-zinc-700"}`}
      onClick={()=>{updateWaitingDrawerPlacement();setWaitingDrawerOpen(value=>!value);void refreshWaiting();}}>
      <WorkspaceText text="Waiting"/><span className={twoPaneLayout ? "tabular-nums" : "rounded bg-zinc-100 px-1.5 text-xs tabular-nums"} data-pos-waiting-count>{visitQueue.length}</span>{!twoPaneLayout && <span aria-hidden="true" data-pos-ticket-menu-chevron>⌄</span>}
    </button>
  ) : (
    <button
      aria-expanded={waitingDrawerOpen}
      aria-label={__vt(
        `Open waiting list${visitQueue.length > 0 ? `, ${visitQueue.length} waiting` : ""}`,
      )}
      className="inline-flex min-h-9 shrink-0 items-center gap-2 rounded-md border border-zinc-300 bg-white px-2.5 py-1.5 text-sm font-semibold text-zinc-950 shadow-sm transition hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-950"
      data-pos-waiting-launcher
      onClick={() => {
        updateWaitingDrawerPlacement();
        setWaitingDrawerOpen((current) => {
          if (current) {
            setOpenWaitingVisitMenuId(null);
          }

          return !current;
        });
      }}
      ref={waitingButtonRef}
      type="button"
    >
      {isPortableSurface && twoPaneLayout ? (
        <><span><WorkspaceText text="Waiting" /></span>{visitQueue.length > 0 && <span data-pos-waiting-count>{visitQueue.length}</span>}</>
      ) : isPortableSurface ? (
        <>
          <svg
            aria-hidden="true"
            className="h-5 w-5 shrink-0 text-teal-800"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
          >
            <circle cx="9" cy="8" r="3" />
            <path d="M3 21v-2a6 6 0 0 1 12 0v2m1-16a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 5v2" />
          </svg>
          <span className="min-w-0">
            <span className="block text-sm font-semibold">
              <WorkspaceText text="Customers" />
            </span>
            <span className="mt-1 block text-xs font-normal text-zinc-500">
              <WorkspaceText
                text={
                  visitQueue.length
                    ? `${visitQueue.length} waiting`
                    : "No customer waiting"
                }
              />
            </span>
          </span>
        </>
      ) : (
        <span>
          <WorkspaceText text="Waiting" />
        </span>
      )}
      {!isPortableSurface && visitQueue.length > 0 ? (
        <span
          className="rounded-full bg-zinc-950 px-2 py-0.5 text-xs font-semibold text-white"
          data-pos-waiting-count
        >
          {visitQueue.length}
        </span>
      ) : null}
    </button>
  );
  const waitingDrawer = waitingDrawerOpen ? (
    <div
      className="fixed inset-0 z-[45] pointer-events-none"
      data-pos-waiting-portal-layer
    >
      <div
        aria-hidden="true"
        className={
          isPortableSurface
            ? "absolute inset-0 pointer-events-auto bg-black/20"
            : "absolute inset-0 pointer-events-auto bg-transparent"
        }
        onClick={() => {
          setWaitingDrawerOpen(false);
          setOpenWaitingVisitMenuId(null);
        }}
      />
      <div
        aria-label={__vt(waitingDrawerTitle)}
        className="fixed z-10 pointer-events-auto flex min-w-0 flex-col overflow-hidden rounded-lg border border-zinc-200 bg-white/95 shadow-2xl backdrop-blur"
        data-pos-waiting-drawer
        data-pos-waiting-drawer-placement={
          isPortableSurface ||
          (waitingDrawerPlacement?.width ?? WAITING_DRAWER_DESKTOP_WIDTH) <
            WAITING_DRAWER_DESKTOP_WIDTH
            ? "sheet"
            : "popover"
        }
        role="dialog"
        style={
          isPortableSurface
            ? {
                left: 16,
                top: 88,
                bottom: 16,
                width: "min(560px, calc(100vw - 32px))",
              }
            : (waitingDrawerPlacement ?? {
                left: WAITING_DRAWER_MARGIN,
                maxHeight: WAITING_DRAWER_MAX_HEIGHT,
                top: WAITING_DRAWER_MARGIN,
                width: WAITING_DRAWER_DESKTOP_WIDTH,
              })
        }
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-zinc-200 px-4 py-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-zinc-950">
              {waitingDrawerTitle}
            </h2>
            <p className="text-xs font-medium text-zinc-500">
              <WorkspaceText text="Checked-in appointments first, then walk-ins." />
            </p>
          </div>
          <button
            className="min-h-11 rounded-md border border-zinc-300 bg-white px-3 text-sm font-semibold"
            onClick={() => {
              setWaitingDrawerOpen(false);
              setOpenWaitingVisitMenuId(null);
            }}
            type="button"
          >
            <WorkspaceText text="Close" />
          </button>
        </div>
        <div
          className="min-h-0 flex-1 overflow-auto px-3 py-3"
          data-pos-waiting-drawer-scroll
        >
          {isPortableSurface && localFirstDraft && sharedDraftActions ? <WaitingCustomerLookup
            key={`${portableWorkspaceState?.scope}:${portableWorkspaceState?.enrollmentGeneration}:${localCartId.current ?? "new"}`}
            disabled={receiptLocked || !portableDraftReady}
            search={searchCustomersAction}
            selectCustomer={async (customer,isCurrent) => {
              if(!isCurrent()) return false;
              if(receiptLocked || !portableDraftReady || !localCartId.current) throw new Error("Wait for this POS ticket to be ready.");
              const applied=await sharedHandlers.current.customer({id:customer.id,name:customer.name,phone:customer.phone},{cartId:localCartId.current,revision:currentPortablePayload.current,isCurrent});
              if(applied){setWaitingDrawerOpen(false);setLastAction("Customer added to current ticket");}
              return applied;
            }}
            scanReceipt={async (code,isCurrent) => {
              const cartId=localCartId.current, revision=currentPortablePayload.current;
              if(!isCurrent()) return false;
              if(receiptLocked || !portableDraftReady || !cartId) throw new Error("Wait for this POS ticket to be ready.");
              const result=await (actions?.resolveScannedCheckinReceipt ?? resolveScannedCheckinReceipt)(code);
              if(!isCurrent()) return false;
              if(cartId!==localCartId.current || revision!==currentPortablePayload.current || submitLockedRef.current || resetInFlightRef.current || sharedMutationRef.current) {
                throw new Error("This ticket changed while reading the receipt. Scan it again for the current ticket.");
              }
              if(result.error || !result.visit) throw new Error(result.error ?? "Receipt could not be scanned. Please retry.");
              await selectWaitingVisit(result.visit,false,{cartId,revision,isCurrent});
              const selected=localRecovery.current.draft;
              return selected.customerId===result.visit.customerId && (result.visit.queueKind==="booking"
                ? selected.sourceBookingId===result.visit.appointmentId
                : selected.customerVisitId===(result.visit.visitId ?? result.visit.id));
            }}
          /> : <form
            className="mb-3 flex flex-wrap gap-2"
            onSubmit={async (event) => {
              event.preventDefault();
              if (receiptScanBusy || receiptLocked) return;
              setReceiptScanBusy(true);
              setReceiptScanError("");
              try {
                const result = await (
                  actions?.resolveScannedCheckinReceipt ??
                  resolveScannedCheckinReceipt
                )(receiptScan);
                if (result.error || !result.visit) {
                  setReceiptScanError(
                    result.error ?? "Receipt could not be scanned.",
                  );
                  return;
                }
                selectWaitingVisit(result.visit);
                setReceiptScan("");
              } catch {
                setReceiptScanError(
                  "Receipt could not be scanned. Please retry.",
                );
              } finally {
                setReceiptScanBusy(false);
              }
            }}
          >
            <label
              className="w-full text-sm font-semibold"
              htmlFor="checkin-receipt-scan"
            >
              <WorkspaceText text="Scan check-in receipt to start a ticket" />
            </label>
            <input
              id="checkin-receipt-scan"
              className="min-h-11 min-w-0 flex-1 rounded-md border p-2 text-sm"
              placeholder={__vt("Scan QR with your scanner")}
              value={receiptScan}
              onChange={(event) => setReceiptScan(event.target.value)}
              disabled={receiptScanBusy || receiptLocked}
            />
            <button
              type="submit"
              className="min-h-11 rounded-md border px-3 text-sm"
              disabled={receiptScanBusy || receiptLocked || !receiptScan.trim()}
            >
              {receiptScanBusy ? (
                <WorkspaceText text="Loading…" />
              ) : (
                "Start ticket"
              )}
            </button>
            {receiptScanError && (
              <p className="w-full text-sm text-red-700" role="alert">
                <WorkspaceText text={receiptScanError} />
              </p>
            )}
          </form>}
          {visitQueue.length === 0 ? (
            <div className="rounded-md border border-zinc-200 bg-zinc-50 px-3 py-3 text-sm font-medium text-zinc-600">
              <WorkspaceText text="Waiting 0" />
            </div>
          ) : (
            waitingRows
          )}
        </div>
        <div className="flex shrink-0 justify-end border-t border-zinc-200 px-4 py-3">
          <button
            className="min-h-11 rounded-md border border-zinc-300 bg-white px-3 text-sm font-semibold text-zinc-700"
            onClick={() => {
              setOpenWaitingVisitMenuId(null);
              if (isPortableSurface) void refreshWaiting();
              else router.refresh();
            }}
            type="button"
          >
            <WorkspaceText text="Refresh" />
          </button>
        </div>
      </div>
    </div>
  ) : null;
  const waitingDrawerLayer =
    waitingDrawer &&
    (!isPortableSurface || pathname === "/pos/portable") &&
    typeof document !== "undefined"
      ? createPortal(waitingDrawer, document.body)
      : null;

  const historyClaimControl = (
    customerClaim && customerClaimUrl ? (
              <div className="mb-3 grid justify-items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50/80 px-3 py-4 text-center shadow-sm" data-pos-history-claim>
                <div>
                  <p className="text-sm font-bold text-emerald-950">
                    <WorkspaceText text="Save receipt & visit history to ReyLUMI" />
                  </p>
                  <p className="mt-1 text-xs font-medium text-emerald-800">
                    <WorkspaceText text="Scan with your phone to connect this visit." />
                  </p>
                </div>
                <QrCodeTile
                  ariaLabel="Customer history claim QR code"
                  className="aspect-square w-40 rounded-lg bg-white p-3 shadow-sm"
                  dataKind="claim"
                  fallbackMessage="Open the claim link on the customer's phone."
                  valueToEncode={customerClaimUrl}
                />
                <a
                  className="text-xs font-bold text-emerald-900 underline"
                  href={customerClaim.claimPath}
                  rel="noreferrer"
                  target="_blank"
                >
                  <WorkspaceText text="Open claim link" />
                </a>
              </div>
            ) : null
  );

  const adjustmentsControl = (
    <CompactCheckoutAdjustments
      showLabels={twoPaneLayout}
      showFullLabels={!twoPaneLayout}
      disabled={receiptLocked}
      discountInput={draft.discountInput}
      discountType={draft.discountType}
      tipInput={draft.tipInput}
      tipSuggestions={tipSuggestions}
      onApply={(mode, value, discountType) => {
        if (receiptLocked) return;
        if (mode === "tip") {
          updateDraft({ tipInput: value });
          saveTipToSession(value);
        } else {
          updateDraft({ discountInput: value, discountType });
        }
        setKeypadMode("amount");
      }}
    />
  );

  const rewardsControl = (
    <div className="contents" data-pos-rewards-slot>
    {(draft.customerId || selectedCustomer?.id) && (
      <VisitRewards
        presentation={isPortableSurface && !twoPaneLayout ? "portable" : undefined}
        compact={isPortableSurface && (compactWorkspace || twoPaneLayout)}
        key={draft.customerId ?? selectedCustomer?.id}
        scope="pos"
        token={liveDraftToken}
        receipt={rewardReceipt}
        onChange={setRewardView}
      />
    )}
    </div>
  );
  const giftControl = (
    <div className="mt-3" data-pos-gift-card-slot>
    <GiftPosControl
      presentation={isPortableSurface && !twoPaneLayout ? "portable" : undefined}
      compact={isPortableSurface && (compactWorkspace || twoPaneLayout)}
      token={liveDraftToken}
      onCheckout={registerGiftCheckout}
      onSession={setGiftSession}
      onDelivery={setGiftDelivery}
      receipt={{
        ...rewardReceipt,
        sourceBookingId: draft.sourceBookingId,
        sourceBookingUpdatedAt: draft.sourceBookingUpdatedAt,
        customerName: draft.customerName || selectedCustomer?.name,
        customerLookup: draft.customerLookup || selectedCustomer?.phone,
        tipAmount: baseTotals.tip_value,
        note: draft.note,
        _rewardRevision: rewardView?.request?.revision ?? 0,
      }}
    />
    </div>
  );

  return (
    <div className={localFirstDraft ? "flex h-full min-h-0 flex-col" : "contents"} data-pos-desk-frame>
      {localFirstDraft&&<DraftRegistrationRecovery required={registrationReview} candidates={legacyCandidates} recover={recoverRegistration} choose={chooseLegacy}/>}
      {pendingWaitingCustomer && <div className="fixed inset-0 z-[85] grid place-items-center bg-black/30 p-4" role="alertdialog" aria-modal="true" aria-label={__vt("Change customer?")}>
        <section className="w-full max-w-md space-y-4 rounded-xl bg-white p-5 shadow-xl">
          <h2 className="font-semibold"><WorkspaceText text="Change customer?"/></h2>
          <p>{draft.customerName || liveCustomer?.name}{" → "}{pendingWaitingCustomer.customerName}</p>
          <p className="text-sm text-zinc-600"><WorkspaceText text="The services on this ticket stay the same."/></p>
          <div className="flex justify-end gap-2"><button type="button" className="min-h-11 rounded-lg border px-3" disabled={receiptLocked} onClick={()=>{pendingWaitingIntent.current=null;setPendingWaitingCustomer(null);}}><WorkspaceText text="Cancel"/></button>
            <button type="button" className="min-h-11 rounded-lg bg-teal-700 px-3 text-white disabled:opacity-50" disabled={receiptLocked} onClick={()=>{const intent=pendingWaitingIntent.current;if(intent)void selectWaitingVisit(pendingWaitingCustomer,true,intent);}}><WorkspaceText text={isSharingDraft ? "Changing…" : "Change customer"}/></button></div>
        </section>
      </div>}
      {pendingExternalCustomer && <div className="fixed inset-0 z-[85] grid place-items-center bg-black/30 p-4" role="alertdialog" aria-modal="true" aria-label={__vt("Change customer?")}>
        <section className="w-full max-w-md space-y-4 rounded-xl bg-white p-5 shadow-xl"><h2 className="font-semibold"><WorkspaceText text="Change customer?"/></h2>
          <p>{draft.customerName || liveCustomer?.name}{" → "}{pendingExternalCustomer.name}</p><p className="text-sm text-zinc-600"><WorkspaceText text="The services on this ticket stay the same."/></p>
          <div className="flex justify-end gap-2"><button type="button" className="min-h-11 rounded-lg border px-3" onClick={()=>finishCustomerApproval(false)}><WorkspaceText text="Cancel"/></button>
          <button type="button" className="min-h-11 rounded-lg bg-teal-700 px-3 text-white" onClick={()=>finishCustomerApproval(true)}><WorkspaceText text="Change customer"/></button></div>
        </section>
      </div>}
      {pendingWaitingRemoval && <div className="fixed inset-0 z-[85] grid place-items-center bg-black/30 p-4" role="alertdialog" aria-modal="true" aria-label={__vt("Remove customer from waiting?")}>
        <section className="w-full max-w-md space-y-4 rounded-xl bg-white p-5 shadow-xl">
          <h2 className="font-semibold"><WorkspaceText text={pendingWaitingRemoval.action === "left" ? "Mark customer as left salon?" : "Remove customer from waiting?"}/></h2>
          <p>{pendingWaitingRemoval.visit.customerName}</p><p className="text-sm text-zinc-600"><WorkspaceText text="This updates the waiting list for all devices."/></p>
          <div className="flex justify-end gap-2"><button type="button" className="min-h-11 rounded-lg border px-3" onClick={()=>setPendingWaitingRemoval(null)}><WorkspaceText text="Cancel"/></button>
            <button type="button" className="min-h-11 rounded-lg border border-red-300 px-3 text-red-700" onClick={()=>{const pending=pendingWaitingRemoval;setPendingWaitingRemoval(null);void changeLocalVisit(pending.visit,pending.action);}}><WorkspaceText text="Confirm"/></button></div>
        </section>
      </div>}
      {editingVisit && (
        <div
          className="fixed inset-0 z-[80] grid place-items-center bg-black/30"
          role="dialog"
          aria-label={__vt("Edit waiting customer")}
          aria-modal="true"
          onClick={(event) => {
            if (event.target === event.currentTarget && !waitingVisitBusyId)
              setEditingVisit(null);
          }}
        >
          <form
            data-offline-local-submit={localFirstDraft ? "true" : undefined}
            className="grid gap-3 rounded-xl bg-white p-6 shadow-xl"
            autoComplete="off"
            onSubmit={(event) => {
              event.preventDefault();
              void changeLocalVisit(editingVisit, "edit");
            }}
          >
            <h2 className="font-semibold">
              <WorkspaceText text="Edit customer" />
            </h2>
            <label>
              <WorkspaceText text="Name" />
              <input
                className="block border p-2"
                value={visitEditName}
                onChange={(event) => setVisitEditName(event.target.value)}
                autoComplete="off"
                maxLength={120}
              />
            </label>
            <label>
              <WorkspaceText text="Phone" />
              <input
                className="block border p-2"
                value={visitEditPhone}
                onChange={(event) => setVisitEditPhone(event.target.value)}
                autoComplete="off"
                inputMode="tel"
              />
            </label>
            <div className="flex justify-end gap-4">
              <button
                type="button"
                disabled={Boolean(waitingVisitBusyId)}
                onClick={() => setEditingVisit(null)}
              >
                <WorkspaceText text="Cancel" />
              </button>
              <button
                type="submit"
                disabled={Boolean(waitingVisitBusyId)}
                aria-busy={Boolean(waitingVisitBusyId)}
              >
                {waitingVisitBusyId ? (
                  <WorkspaceText text="Saving…" />
                ) : (
                  <WorkspaceText text="Save" />
                )}
              </button>
            </div>
          </form>
        </div>
      )}
      {toast ? (
        <div
          aria-live="polite"
          className="fixed left-1/2 top-1/2 z-[70] w-[min(420px,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-lg border border-white/80 bg-white/78 p-4 shadow-[0_22px_60px_rgba(24,24,27,0.18)] backdrop-blur-xl"
          data-pos-toast
          data-pos-toast-tone={toast.tone}
          role={toast.tone === "error" ? "alert" : "status"}
        >
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-white/92 via-white/74 to-teal-50/64" />
          <div className="relative flex items-start gap-3">
            <div
              aria-hidden="true"
              className={[
                "mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full shadow-[0_0_0_5px_rgba(255,255,255,0.62)]",
                toast.tone === "success" ? "bg-emerald-500" : "bg-red-500",
              ].join(" ")}
            />
            <div className="min-w-0 flex-1">
              <p className="text-base font-bold text-zinc-950">
                <WorkspaceText text={toast.title} />
              </p>
              {toast.detail ? (
                <p className="mt-1 truncate text-sm font-medium text-zinc-600">
                  {toast.detail}
                </p>
              ) : null}
              {toast.amount ? (
                <p
                  className="mt-2 text-3xl font-black leading-none tracking-normal text-zinc-950 tabular-nums"
                  data-pos-toast-amount
                >
                  {toast.amount}
                </p>
              ) : null}
            </div>
            <button
              aria-label={__vt("Close notification")}
              className="grid h-8 w-8 shrink-0 place-items-center rounded-md border border-white/80 bg-white/80 text-sm font-bold text-zinc-600 shadow-sm transition hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-950"
              data-pos-toast-close
              onClick={() => setToast(null)}
              onPointerDown={(event) => event.stopPropagation()}
              type="button"
            >
              X
            </button>
          </div>
        </div>
      ) : null}
      {showCustomService && (
        <CustomServiceDialog
          showKeyboard={showSupplementalKeyboard}
          onCancel={() => setShowCustomService(false)}
          onDone={(name) => {
            selectService(null, name);
            setShowCustomService(false);
          }}
        />
      )}
      {waitingDrawerLayer}
      {assignmentVisit && <AppointmentStaffDialog key={`${portableWorkspaceState?.scope ?? staffRealtimeSalonId}:${assignmentVisit.id}`}
        visitId={assignmentVisit.visitId ?? assignmentVisit.id} customerName={assignmentVisit.customerName}
        load={isPortableSurface ? portableLoadAppointmentVisitStaff : loadAppointmentVisitStaff}
        save={isPortableSurface ? portableReassignAppointmentVisitStaff : reassignAppointmentVisitStaff}
        onSaved={async () => { await refreshWaiting(); }} onClose={() => setAssignmentVisit(null)} />}
      {showCustomerCreateModal ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/40 px-4"
          data-touch-keyboard="off"
          onClick={(event) => {
            if (
              event.target === event.currentTarget &&
              !isPending &&
              !isSubmitting
            )
              setShowCustomerCreateModal(false);
          }}
        >
          <div className="max-h-[92vh] w-full max-w-lg overflow-auto rounded-lg border border-zinc-200 bg-white p-4 shadow-xl">
            <div className="mb-3">
              <h2 className="text-lg font-semibold">
                <WorkspaceText text="New Customer" />
              </h2>
              <p className="text-sm text-zinc-600">
                <WorkspaceText text="No matching customer found." />
              </p>
            </div>
            <div className="space-y-3">
              <label className="block text-sm font-medium">
                <WorkspaceText text="Name" />
                <input
                  className="mt-1 w-full rounded border border-zinc-300 px-3 py-2"
                  onChange={(event) =>
                    setCustomerCreateDraft((current) => ({
                      ...current,
                      name: event.target.value,
                    }))
                  }
                  onFocus={() => {
                    setCustomerCreateField("name");
                    setKeypadMode("amount");
                  }}
                  value={customerCreateDraft.name}
                  inputMode={showSupplementalKeyboard ? "none" : "text"}
                />
              </label>
              <label className="block text-sm font-medium">
                <WorkspaceText text="Phone" />
                <input
                  className="mt-1 w-full rounded border border-zinc-300 px-3 py-2"
                  onChange={(event) =>
                    setCustomerCreateDraft((current) => ({
                      ...current,
                      phone: event.target.value,
                    }))
                  }
                  inputMode={showSupplementalKeyboard ? "none" : "tel"}
                  onFocus={() => {
                    setCustomerCreateField("phone");
                    setKeypadMode("customer_create_phone");
                  }}
                  value={customerCreateDraft.phone}
                />
              </label>
              <label className="block text-sm font-medium">
                <WorkspaceText text="Email" />
                <input
                  className="mt-1 w-full rounded border border-zinc-300 px-3 py-2"
                  onChange={(event) =>
                    setCustomerCreateDraft((current) => ({
                      ...current,
                      email: event.target.value,
                    }))
                  }
                  onFocus={() => {
                    setCustomerCreateField("email");
                    setKeypadMode("amount");
                  }}
                  type="email"
                  value={customerCreateDraft.email}
                  inputMode={showSupplementalKeyboard ? "none" : "email"}
                />
              </label>
              {showSupplementalKeyboard && renderCustomerCreateKeyboard()}
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                className="rounded border border-zinc-300 bg-white px-3 py-2 text-sm font-medium"
                onClick={() => setShowCustomerCreateModal(false)}
                type="button"
              >
                <WorkspaceText text="Cancel" />
              </button>
              <button
                className="rounded bg-zinc-950 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
                disabled={
                  (!localFirstDraft && isPending) ||
                  isResetting ||
                  isSubmitting ||
                  (localFirstDraft && !portableDraftReady)
                }
                onClick={createCustomerFromModal}
                type="button"
              >
                <WorkspaceText text="Done" />
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {showServicePicker && twoPaneLayout && <dialog
        ref={twoServicePicker}
        data-pos-two-service-picker
        data-pos-service-picker
        data-touch-keyboard="off"
        className="overflow-hidden rounded-lg border border-white/70 bg-white/90 p-4 shadow-2xl backdrop-blur backdrop:bg-zinc-950/40"
        aria-label={__vt("All services")}
        onCancel={() => setShowServicePicker(false)}
        onClose={() => setShowServicePicker(false)}
        onClick={event => { if (event.target === event.currentTarget) {
          const bounds = event.currentTarget.getBoundingClientRect();
          if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) setShowServicePicker(false);
        } }}
      >
        <header><h2 className="text-lg font-semibold"><WorkspaceText text="All services" /></h2><button type="button" className="rounded border border-zinc-300 bg-white px-3 py-2 text-sm font-medium" onClick={() => setShowServicePicker(false)}><WorkspaceText text="Close" /></button></header>
        <input type="search" data-touch-keyboard="off" autoComplete="off" className="w-full rounded border border-zinc-300 px-3 py-2" aria-label={__vt("Search services")} placeholder={__vt("Search services")} value={serviceSearch} onChange={event => setServiceSearch(event.target.value)} onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setShowServicePicker(false); } else if (event.key === "Enter") event.preventDefault(); }} />
        <ServiceCatalog services={services} preferences={catalogPreferences} selectedId={draft.selectedServiceId} disabled={receiptLocked} compact hideToolbar externalQuery={serviceSearch} customServiceDisabled={Boolean(draft.heldTicket)} onSelect={selectService} onSelectAddOn={selectAddOn} onCustomService={() => { setShowServicePicker(false); setShowCustomService(true); setKeypadMode("amount"); }} />
      </dialog>}
      {showServicePicker && !twoPaneLayout ? (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-zinc-950/40 px-4"
          onClick={(event) => {
            if (event.target === event.currentTarget)
              setShowServicePicker(false);
          }}
        >
          <div
            className="max-h-[86vh] w-full max-w-2xl overflow-hidden rounded-lg border border-white/70 bg-white/90 p-4 shadow-2xl backdrop-blur"
            data-pos-service-picker
          >
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className="text-lg font-semibold">
                <WorkspaceText text="Select Service" />
              </h2>
              <button
                className="rounded border border-zinc-300 bg-white px-3 py-2 text-sm font-medium"
                onClick={() => setShowServicePicker(false)}
                type="button"
              >
                <WorkspaceText text="Close" />
              </button>
            </div>
            {!isPortableSurface && (
              <input
                className="mb-3 w-full rounded border border-zinc-300 px-4 py-3 text-lg"
                onChange={(event) => setServiceSearch(event.target.value)}
                placeholder={__vt("Search services")}
                value={serviceSearch}
              />
            )}
            <div className="grid max-h-[58vh] grid-cols-1 gap-2 overflow-auto sm:grid-cols-2">
              {!isPortableSurface && (
                <button
                  className="min-h-14 rounded-lg border border-zinc-200 bg-zinc-50/80 px-4 py-3 text-left text-sm font-semibold text-zinc-700 transition hover:bg-white"
                  onClick={() => selectService(null)}
                  type="button"
                >
                  <WorkspaceText text="Custom amount" />
                </button>
              )}
              <div className="col-span-full">
                <ServiceCatalog
                  services={isPortableSurface ? services : filteredServices}
                  preferences={catalogPreferences}
                  selectedId={draft.selectedServiceId}
                  disabled={receiptLocked}
                  onSelect={selectService}
                  compact={isPortableSurface}
                  onSelectAddOn={selectAddOn}
                  onCustomService={
                    isPortableSurface
                      ? () => {
                          setShowServicePicker(false);
                          setShowCustomService(true);
                          setKeypadMode("amount");
                        }
                      : undefined
                  }
                />
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {turnAdjustStaff ? (
        <div
          aria-modal="true"
          className="fixed inset-0 z-50 grid place-items-center bg-zinc-950/40 p-4"
          role="dialog"
        >
          <div className="grid max-h-[calc(100dvh-2rem)] w-full max-w-md gap-4 overflow-auto rounded-lg border border-zinc-200 bg-white p-4 shadow-2xl">
            <div>
              <p className="text-sm font-semibold text-zinc-500">
                <WorkspaceText text="Adjust turn" />
              </p>
              <h2 className="text-xl font-semibold text-zinc-950">
                {turnAdjustStaff.display_name}
              </h2>
              <p className="mt-1 text-sm text-zinc-600">
                <WorkspaceText text="Current canonical turn" />{" "}
                <span className="font-semibold text-zinc-950">
                  {turnAdjustStaff.turns.queueTurns ??
                    turnAdjustStaff.turns.largeTurns}
                </span>
              </p>
            </div>

            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
              <button
                className="min-h-12 rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm font-semibold text-zinc-950 disabled:opacity-40"
                disabled={
                  (turnAdjustStaff.turns.queueTurns ??
                    turnAdjustStaff.turns.largeTurns) +
                    turnAdjustDelta <=
                  0
                }
                onClick={() =>
                  setTurnAdjustDelta((current) =>
                    Math.max(
                      -(
                        turnAdjustStaff.turns.queueTurns ??
                        turnAdjustStaff.turns.largeTurns
                      ),
                      current - 1,
                    ),
                  )
                }
                type="button"
              >
                <WorkspaceText text="Minus one" />
              </button>
              <div className="grid min-w-24 justify-items-center rounded-md bg-zinc-50 px-3 py-2">
                <span className="text-xs font-semibold text-zinc-500">
                  <WorkspaceText text="Projected" />
                </span>
                <span className="text-3xl font-bold tabular-nums">
                  {Math.max(
                    0,
                    (turnAdjustStaff.turns.queueTurns ??
                      turnAdjustStaff.turns.largeTurns) + turnAdjustDelta,
                  )}
                </span>
              </div>
              <button
                className="min-h-12 rounded-md bg-zinc-950 px-3 py-2 text-sm font-semibold text-white"
                onClick={() => setTurnAdjustDelta((current) => current + 1)}
                type="button"
              >
                <WorkspaceText text="Plus one" />
              </button>
            </div>

            <label className="grid gap-2">
              <span className="text-sm font-medium text-zinc-700">
                <WorkspaceText text="Manager" />
              </span>
              <select
                className="min-h-11 rounded-md border border-zinc-300 bg-white px-3 text-sm"
                onChange={(event) =>
                  setTurnAdjustOperatorStaffId(event.target.value)
                }
                value={turnAdjustOperatorStaffId}
              >
                <option value="">
                  <WorkspaceText text="Choose manager" />
                </option>
                {sortedStaff
                  .filter((member) => member.id !== turnAdjustStaff.id)
                  .map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.display_name}
                    </option>
                  ))}
              </select>
            </label>

            <label className="grid gap-2">
              <span className="text-sm font-medium text-zinc-700">
                <WorkspaceText text="Manager passcode" />
              </span>
              <input
                autoComplete="off"
                className="min-h-11 rounded-md border border-zinc-300 px-3 text-center text-lg font-semibold tracking-[0.2em]"
                inputMode="numeric"
                onChange={(event) =>
                  setTurnAdjustOperatorPasscode(event.target.value)
                }
                type="text"
                style={{ WebkitTextSecurity: "disc" } as React.CSSProperties}
                name="staff-approval-code"
                data-lpignore="true"
                data-1p-ignore
                value={turnAdjustOperatorPasscode}
              />
            </label>

            <label className="grid gap-2">
              <span className="text-sm font-medium text-zinc-700">
                <WorkspaceText text="Reason" />
              </span>
              <textarea
                className="min-h-20 rounded-md border border-zinc-300 px-3 py-2 text-sm"
                onChange={(event) => setTurnAdjustReason(event.target.value)}
                value={turnAdjustReason}
              />
            </label>

            <p className="text-xs leading-5 text-amber-800">
              <WorkspaceText text="Use the approving manager's own staff passcode. Reset default passcodes in Staff Settings." />
            </p>

            {turnAdjustError ? (
              <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">
                <WorkspaceText text={turnAdjustError} />
              </p>
            ) : null}

            <div className="grid grid-cols-2 gap-2">
              <button
                className="min-h-11 rounded-md border border-zinc-300 bg-white px-3 py-2 font-semibold"
                onClick={closeTurnAdjustment}
                type="button"
              >
                <WorkspaceText text="Cancel" />
              </button>
              <button
                className="min-h-11 rounded-md bg-zinc-950 px-3 py-2 font-semibold text-white disabled:bg-zinc-300"
                disabled={isPending || turnAdjustDelta === 0}
                onClick={submitTurnAdjustment}
                aria-busy={isPending}
                type="button"
              >
                <ActionFeedback pending={isPending} pendingLabel="Confirming…">
                  <WorkspaceText text="Confirm" />
                </ActionFeedback>
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {closedNotice && (
        <div role="status" className="rounded border border-amber-300 p-3">
          {closedNotice}
          <button type="button" onClick={() => setClosedNotice("")}>
            Close
          </button>
        </div>
      )}
      {(heldConflict || error) && draft.heldTicket && (
        <div
          role="alert"
          className="rounded border border-amber-300 bg-amber-50 p-3 text-sm"
        >
          <WorkspaceText text={heldConflict || error || ""} />
          <button
            type="button"
            disabled={receiptLocked}
            onClick={async () => {
              if (
                !heldTicketLoad ||
                !portableWorkspaceState ||
                submitLockedRef.current
              )
                return;
              submitLockedRef.current = true;
              setIsSubmitting(true);
              try {
                const latest = await heldTicketLoad(true),
                  found = latest.data?.tickets.find(
                    (t) => t.visitId === draft.heldTicket!.visitId,
                  );
                if (!found) {
                  const state = await heldTicketState?.(
                    draft.heldTicket!.visitId,
                  );
                  if (state?.data?.completed || state?.data?.cancelled) {
                    submitLockedRef.current = false;
                    closeHeldTicket();
                    return;
                  }
                  throw Error(
                    state?.error ?? latest.error ?? "Could not refresh ticket.",
                  );
                }
                preserveHeldEdits(
                  portableWorkspaceState.scope,
                  recovery,
                  `Edits · ${draft.customerName}`,
                );
                const next = recoveryFromHeld(found);
                if (
                  persistLocalPortableDraft(
                    JSON.parse(liveDraftPayloadKey),
                    next,
                  )
                )
                  restorePortableDraft(next);
              } catch (e) {
                showError(
                  e instanceof Error
                    ? e.message
                    : "Could not refresh held ticket.",
                );
              } finally {
                submitLockedRef.current = false;
                setIsSubmitting(false);
              }
            }}
          >
            <WorkspaceText text="Load latest · keep my edits" />
          </button>
        </div>
      )}
      <div
        className={rootClass}
        data-pos-desk-root
        data-pos-desk-surface={surface}
        data-pos-layout={twoPaneLayout ? "two" : "current"}
        ref={deskElement}
        style={rootStyle}
      >
        {twoPaneLayout && <><div className={panelClass} data-pos-two-frame="receipt" aria-hidden="true" /><div className={panelClass} data-pos-two-frame="workspace" aria-hidden="true" /></>}
        <section className={panelClass} data-pos-receipt-panel>
          <div
            className={
              isPortableSurface
                ? "hidden"
                : "shrink-0 border-b border-zinc-200 pb-3"
            }
            data-pos-receipt-header
          >
            {isPortableSurface ? (
              <div className="flex min-w-0 items-center gap-2">
                {salonLogoUrl ? (
                  <>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      alt={__vt(`${salonName} logo`)}
                      className="h-9 w-9 shrink-0 rounded-md border border-zinc-200 object-cover"
                      src={salonLogoUrl}
                    />
                  </>
                ) : (
                  <span
                    aria-hidden="true"
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-md bg-zinc-950 text-xs font-semibold text-white"
                  >
                    {getSalonInitials(salonName)}
                  </span>
                )}
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold leading-tight">
                    <SalonName
                      name={salonName}
                      salonId={staffRealtimeSalonId}
                      currentSalon
                    />
                  </p>
                  <p className="text-[11px] font-medium leading-tight text-zinc-500">
                    {today ? `${today} / ` : null}
                    <ReceiptClock
                      className="text-[11px] font-medium leading-tight text-zinc-500"
                      timeOnly
                    />
                  </p>
                </div>
              </div>
            ) : (
              <div>
                <p className="text-lg font-semibold">
                  <SalonName
                    name={salonName}
                    salonId={staffRealtimeSalonId}
                    currentSalon
                  />
                </p>
                <ReceiptClock />
              </div>
            )}
            {!liveDraft ? (
              <p className="mt-3 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                <WorkspaceText text="Live draft is unavailable. Local POS still works." />
              </p>
            ) : null}
          </div>

          <div
            className={
              isPortableSurface
                ? "shrink-0 space-y-2 border-b border-zinc-200 py-2"
                : "shrink-0 space-y-3 border-b border-zinc-200 py-3"
            }
            data-pos-customer-header
          >
            <div className="contents" data-pos-ticket-shortcuts>
            {!(
              isPortableSurface &&
              localFirstDraft &&
              portableWorkspaceState
            ) && (
              <div className="flex items-center justify-between gap-2">
                {!isPortableSurface && (
                  <label className="block text-sm font-medium">
                    <WorkspaceText text="Customer" />
                  </label>
                )}
                <div className="relative shrink-0">{waitingButton}</div>
              </div>
            )}
            {localFirstDraft && portableWorkspaceState && (
              <PortableDraftControls
                presentation={twoPaneLayout ? "links" : undefined}
                businessDate={portableWorkspaceState.businessDate}
                menuBar={isPortableSurface}
                saveActionTarget={isPortableSurface ? saveActionTarget : undefined}
                sharedOnly={Boolean(sharedDraftActions)}
                timezone={portableWorkspaceState.timezone}
                disabled={isSharingDraft}
                sharedSummary={sharedDraftActions ? {
                  open: sharedDraftRows.filter(row => row.state === "saved").length + portableLegacyDraftCount,
                  active: sharedDraftRows.filter(row => row.state === "active").length,
                } : sharedSummary}
                migrateSaved={sharedDraftActions ? async row => { await saveSharedRecovery(row.value,"saved",row.id); return true; } : undefined}
                resolveSaved={async (value) => {
                  if (value.draft.sharedDraft && sharedDraftActions) {
                    const rows=await refreshSharedRows(),found=rows.find(row=>row.id===value.draft.sharedDraft!.id);
                    if (!found) {
                      archiveClosedHeldEdits(portableWorkspaceState.scope,value,value.draft.customerName || "Ticket");
                      setClosedNotice("This draft was closed at another register. Your unsent edits are kept in Saved tickets · Read only.");
                      return null;
                    }
                    if(found.revision!==value.draft.sharedDraft.revision) {
                      archiveClosedHeldEdits(portableWorkspaceState.scope,value,`Edits · ${value.draft.customerName}`);
                      return await loadSharedRecovery(found);
                    }
                    return await loadSharedRecovery({...found,payload:sharedRecoveryPayload(value)});
                  }
                  if (!value.draft.heldTicket || !heldTicketLoad) return value;
                  const state = await heldTicketState?.(
                    value.draft.heldTicket.visitId,
                  );
                  if (!state?.data)
                    throw Error(state?.error ?? "Connect to open this ticket.");
                  const latest = await heldTicketLoad(true);
                  const found = latest.data?.tickets.find(
                    (t) => t.visitId === value.draft.heldTicket!.visitId,
                  );
                  if (!found && !state.data.completed && !state.data.cancelled)
                    throw Error(latest.error ?? "Could not open this ticket.");
                  if (!found) {
                    archiveClosedHeldEdits(
                      portableWorkspaceState.scope,
                      value,
                      value.draft.customerName || "Ticket",
                    );
                    setClosedNotice(
                      "This ticket was closed at another register. Your unsent edits are kept in Saved tickets · Read only.",
                    );
                    return null;
                  }
                  if (found.revision !== value.draft.heldTicket.revision)
                    preserveHeldEdits(
                      portableWorkspaceState.scope,
                      value,
                      `Edits · ${value.draft.customerName}`,
                    );
                  return found.revision === value.draft.heldTicket.revision
                    ? value
                    : recoveryFromHeld(found);
                }}
                sharedTickets={
                  sharedDraftActions ? (open) => <>
                    {sharedDraftError && <p role="alert" className="my-2 text-sm text-red-700"><WorkspaceText text={sharedDraftError}/></p>}
                    <SharedDraftPicker<typeof recovery>
                      presentation={isPortableSurface ? "portable" : undefined}
                      timezone={portableWorkspaceState.timezone}
                      load={async()=> (await refreshSharedRows()).map((row):SharedDraftRow<typeof recovery>=>{
                        const value=recoveryWithSharedLink<typeof recovery>(row);
                        const estimate=calculateTicketTotals({items:value.lines.map(line=>({line_total:line.amount})),discountType:value.draft.discountType,discountValue:Number(value.draft.discountInput)||0,tipValue:Number(value.draft.tipInput)||0});
                        return {id:row.id,revision:row.revision,state:row.state === "active" ? "active" : "saved",isCurrent:row.id === localRecovery.current.draft.sharedDraft?.id,number:value.draft.customerQueueNumber ?? undefined,customerName:value.draft.customerName || null,
                          label:value.lines.map(line=>`${line.service_label || "Service not selected"} · ${line.staff_name || staff.find(member=>member.id===line.staff_id)?.display_name || "Staff not selected"}`).join(" / ") || "Services not selected",
                          detail:value.lines.some(line=>line.amount>0) ? `Estimated ${formatMoney(estimate.total)}` : "Not priced",updatedAt:row.updatedAt};
                      })}
                      open={async row=>{
                        const current=localRecovery.current;
                        if(row.id===current.draft.sharedDraft?.id && hasUnsavedDraftWork) {
                          if(pendingFinancialWork)throw new Error(pendingFinancialMessage);
                          const startingCart=localCartId.current;
                          const assertCurrent=()=>{
                            if(sharedHandlers.current.financialPending)throw new Error(pendingFinancialMessage);
                            if(localRecovery.current!==current || localCartId.current!==startingCart || submitLockedRef.current || resetInFlightRef.current || sharedMutationRef.current)
                              throw new Error("This ticket changed while opening. Your current work is kept. Open it again when ready.");
                          };
                          const fresh=(await refreshSharedRows()).find(item=>item.id===row.id);
                          assertCurrent();
                          if(!fresh)throw new Error("This ticket was closed at another register. Refresh Saved tickets.");
                          let next:typeof recovery;
                          if(fresh.revision===current.draft.sharedDraft.revision) {
                            next=await loadSharedRecovery({...fresh,payload:sharedRecoveryPayload(current)});
                            assertCurrent();
                            applySharedRecovery(next);
                          } else {
                            next=await loadSharedRecovery(fresh);
                            assertCurrent();
                            archiveClosedHeldEdits(portableWorkspaceState.scope,current,`Edits · ${current.draft.customerName}`);
                            setClosedNotice("This ticket changed at another register. Its latest version is open; your unsent edits are kept in Saved tickets · Read only.");
                          }
                          return open(async()=>next,{currentPreserved:true});
                        }
                        return open(async()=>{
                          const fresh=(await refreshSharedRows()).find(item=>item.id===row.id);
                          if(!fresh) throw new Error("This ticket was closed at another register. Refresh Saved tickets.");
                          return await loadSharedRecovery(fresh);
                        });
                      }}
                      remove={async row=>{
                        sharedEpochRef.current++;
                        let result;
                        try{result=await sharedDraftActions.cancel({id:row.id,revision:row.revision});}
                        finally{sharedEpochRef.current++;}
                        if(result.error || !result.draft) throw new Error(result.error ?? "Could not remove this saved ticket.");
                        await refreshSharedRows();return true;
                      }}
                    />
                    {heldTicketLoad && staffRealtimeSalonId && portableLegacyDraftCount>0 && <DeskRelay salonId={staffRealtimeSalonId} embedded draftsOnly timezone={portableWorkspaceState.timezone} load={loadLegacySavedTickets} cancel={heldTicketCancel}
                      onOpen={async ticket=>{await open(async()=>{const latest=await loadLegacySavedTickets();const found=latest.data?.tickets.find(item=>item.visitId===ticket.visitId);if(!found)throw new Error(latest.error ?? "This ticket is already closed.");return recoveryFromHeld(found);});}}/>}
                  </> : heldTicketLoad && staffRealtimeSalonId
                    ? (open) => (
                        <DeskRelay
                          salonId={staffRealtimeSalonId}
                          embedded
                          load={() => heldTicketLoad(true)}
                          cancel={heldTicketCancel}
                          onOpen={async (ticket) => {
                            await open(async () => {
                              const latest = await heldTicketLoad(true),
                                found = latest.data?.tickets.find(
                                  (t) => t.visitId === ticket.visitId,
                                );
                              if (!found)
                                throw new Error(
                                  latest.error ??
                                    "This ticket is already closed.",
                                );
                              return recoveryFromHeld(found);
                            });
                          }}
                        />
                      )
                    : undefined
                }
                parkShared={
                  sharedDraftActions ? async()=>{
                    try {
                      const next=await saveSharedRecovery(recovery,"saved");
                      applySharedRecovery(next);
                      showToast({title:"Draft saved",detail:"Saved across all devices",tone:"success"});
                      return {value:next};
                    } catch(error) {showError(error instanceof Error ? error.message : "Could not sync this ticket. Your work is kept.");return false;}
                  } : holdSharedDraft
                    ? async () => {
                        if (!draft.customerId) return null;
                        if (isSubmitting || isResetting) return false;
                        if (submitLockedRef.current || resetInFlightRef.current)
                          return false;
                        if (
                          draft.giftCardInput ||
                          draftStaffLines.some(
                            (line) =>
                              !line.staff_id ||
                              !line.service_id ||
                              !Number.isFinite(line.amount) ||
                              line.amount <= 0,
                          )
                        ) {
                          if (!draft.heldTicket) return null;
                          setError(
                            "Select staff, services and amounts before sharing this ticket.",
                          );
                          return false;
                        }
                        if (!draftStaffLines.length && !draft.heldTicket)
                          return null;
                        submitLockedRef.current = true;
                        setIsSubmitting(true);
                        try {
                          if (draft.heldTicket) {
                            if (!heldTicketUpdate) {
                              setError(
                                "Shared ticket connection is unavailable. Your edits are kept.",
                              );
                              return false;
                            }
                            const result = await heldTicketUpdate({
                              ...draft.heldTicket,
                              note: draft.note,
                              lines: draftStaffLines.map((line) => ({
                                id: line.id,
                                staffId: line.staff_id,
                                serviceId: line.service_id!,
                                amount: String(line.amount),
                              })),
                              tip: totals.tip_amount,
                              discount: totals.discount_amount,
                              finalize: false,
                            });
                            if (result.error || !result.ticket) {
                              setHeldConflict(
                                result.error ?? "Could not save held ticket.",
                              );
                              setError(
                                result.error ?? "Could not save held ticket.",
                              );
                              return false;
                            }
                            const next = {
                              ...recovery,
                              draft: {
                                ...recovery.draft,
                                heldTicket: {
                                  visitId: result.ticket.visitId,
                                  revision: result.ticket.revision,
                                },
                              },
                            };
                            if (
                              !persistLocalPortableDraft(
                                JSON.parse(liveDraftPayloadKey),
                                next,
                              )
                            )
                              return false;
                            restorePortableDraft(next);
                            return { value: next };
                          }
                          const result = await holdSharedDraft({
                            note: draft.note,
                            requestId:
                              localCartId.current ??
                              (localCartId.current = crypto.randomUUID()),
                            customerId: draft.customerId,
                            visitId: draft.customerVisitId,
                            lines: draftStaffLines.map((line) => ({
                              id: line.id,
                              staffId: line.staff_id,
                              serviceId: line.service_id!,
                              amount: String(line.amount),
                            })),
                            tip: totals.tip_amount,
                            discount: totals.discount_amount,
                          });
                          if (result.error) {
                            setError(result.error);
                            return false;
                          }
                          if (result.shared && result.ticket) {
                            const next = recoveryFromHeld(result.ticket);
                            if (
                              !persistLocalPortableDraft(
                                JSON.parse(liveDraftPayloadKey),
                                next,
                              )
                            )
                              return false;
                            restorePortableDraft(next);
                            return { value: next };
                          }
                          return result.shared ? false : null;
                        } finally {
                          submitLockedRef.current = false;
                          setIsSubmitting(false);
                        }
                      }
                    : undefined
                }
                onSavedChange={(values) =>
                  setParkedVisitIds(
                    values
                      .map((item) => item.draft.customerVisitId)
                      .filter((id): id is string => Boolean(id)),
                  )
                }
                leading={isPortableSurface ? waitingButton : undefined}
                scope={portableWorkspaceState.scope}
                active={hasUnsavedDraftWork && !isSubmitting && !isResetting && !isSharingDraft}
                activity={`${idleResetKey}:${posActivityTick}`}
                value={recovery}
                label={__vt(
                  `${selectedCustomer?.name ?? "Ticket"} · $${totals.total.toFixed(2)}`,
                )}
                reset={() => resetReceipt("saved")}
                restore={(saved) => {
                  if(submitLockedRef.current || resetInFlightRef.current || sharedMutationRef.current || sharedHandlers.current.financialPending)return false;
                  if (
                    !persistLocalPortableDraft(
                      JSON.parse(liveDraftPayloadKey),
                      saved,
                    )
                  )
                    return false;
                  localCartId.current = saved.draft.sharedDraft?.id ?? crypto.randomUUID();
                  receiptRequestRef.current = saved.draft.sharedDraft?.id ?? null;
                  completedLocalReceipt.current = null;
                  restorePortableDraft(saved);
                  return true;
                }}
              />
            )}
            </div>
            <GiftDeliveryReceipt
              session={giftDelivery}
              onClose={() => setGiftDelivery(null)}
            />

            {!isPortableSurface && rewardsControl}
            <div className="contents" data-pos-customer-selector>
            {selectedCustomer && !editingCustomer ? (
              <div className="flex items-center justify-between gap-2 rounded border border-emerald-200 bg-emerald-50 px-2 py-1.5" data-pos-selected-customer>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-zinc-950" data-pos-selected-customer-name>
                    <CustomerName customer={selectedCustomer} />
                  </p>
                  {selectedCustomer.phone ? (
                    <p className="truncate text-xs text-zinc-600">
                      {selectedCustomer.phone}
                    </p>
                  ) : null}
                </div>
                <button
                  className="shrink-0 rounded border border-emerald-300 bg-white px-2 py-1 text-xs font-medium text-zinc-800"
                  disabled={receiptLocked}
                  onClick={isPortableSurface && !twoPaneLayout ? editSelectedCustomer : clearSelectedCustomer}
                  aria-label={isPortableSurface && !twoPaneLayout ? __vt("Change customer") : undefined}
                  title={isPortableSurface && !twoPaneLayout ? __vt("Change customer") : undefined}
                  data-pos-change-customer
                  type="button"
                >
                  {isPortableSurface && !twoPaneLayout ? <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="m15 4 5 5M4 20l4-1L20 7a3 3 0 0 0-4-4L4 15v5Z" /></svg> : <WorkspaceText text="Change" />}
                </button>
              </div>
            ) : (
              <div className="relative" data-pos-customer-search>
                <input
                  ref={customerSearchInput}
                  data-touch-keyboard={twoPaneLayout ? "off" : undefined}
                  inputMode={twoPaneLayout ? "search" : undefined}
                  className="w-full rounded border border-zinc-300 px-3 py-2 text-sm"
                  disabled={receiptLocked}
                  onChange={(event) => changeCustomerLookup(event.target.value)}
                  onKeyDown={event => { if (editingCustomer && event.key === "Escape") { event.preventDefault(); event.stopPropagation(); cancelCustomerSearch(); } }}
                  onFocus={() => setKeypadMode("customer_search")}
                  placeholder={__vt(isPortableSurface && !twoPaneLayout ? "Phone or name" : "Phone, email, account, name")}
                  aria-label={isPortableSurface && !twoPaneLayout ? __vt("Find customer") : undefined}
                  type="search"
                  name="pos-customer-query"
                  autoComplete="off"
                  data-lpignore="true"
                  data-1p-ignore
                  value={customerLookup}
                />
                {editingCustomer && <button type="button" data-pos-cancel-customer-search aria-label={__vt("Cancel customer search")} disabled={receiptLocked} onClick={cancelCustomerSearch}>×</button>}
                {editingCustomer || customerLookup.trim().length >= 2 ? (
                  <div className="absolute left-0 right-0 top-full z-20 mt-1 overflow-hidden rounded border border-zinc-200 bg-white shadow-lg">
                    {customerResults.length > 0 ? (
                      customerResults.map((customer) => (
                        <button
                          className="block w-full px-3 py-2 text-left text-sm hover:bg-zinc-50"
                          key={customer.id}
                          onClick={() => saveCustomerToSession(customer)}
                          type="button"
                        >
                          <span className="block font-medium">
                            <CustomerName customer={customer} />
                          </span>
                          {customer.phone ? (
                            <span className="block text-xs text-zinc-500">
                              {customer.phone}
                            </span>
                          ) : null}
                        </button>
                      ))
                    ) : customerLookup.trim().length >= 2 ? (
                      <div className="px-3 py-2 text-sm text-zinc-500">
                        <WorkspaceText
                          text={
                            customerSearchComplete
                              ? "No match yet"
                              : "Searching"
                          }
                        />
                      </div>
                    ) : null}
                    {canOfferCustomerCreate(customerLookup) ? (
                      <button
                        className="block w-full border-t border-zinc-200 px-3 py-2 text-left text-sm font-medium text-emerald-700 hover:bg-emerald-50"
                        onClick={openCustomerCreateFromLookup}
                        type="button"
                      >
                        <WorkspaceText text="Create new customer" />
                      </button>
                    ) : null}
                    {editingCustomer && <button type="button" className="block w-full border-t border-zinc-200 px-3 py-2 text-left text-sm font-medium text-zinc-700" disabled={receiptLocked} onClick={() => void handleWalkInCustomer()}><WorkspaceText text="Use as walk-in" /></button>}
                  </div>
                ) : null}
              </div>
            )}
            </div>
          </div>

          {isPortableSurface && historyClaimControl}
          <div
            className={
              isPortableSurface
                ? "min-h-0 flex-1 overflow-auto py-2 pr-1"
                : "min-h-0 flex-1 space-y-2 overflow-auto py-3 pr-1"
            }
            data-pos-receipt-lines
          >
            {staffLines.length === 0 && !(giftSession?.status === "open" && giftSession.purchase>0) ? (
              <p className="rounded border border-dashed border-zinc-300 p-4 text-sm text-zinc-500">
                <WorkspaceText text="No receipt lines yet." />
              </p>
            ) : (
              staffLines.map((line, index) => {
                const member = staff.find((item) => item.id === line.staff_id);
                const serviceLabel = defaults.showServiceName
                  ? line.service_label
                  : `Service ${index + 1}`;
                const staffLabel = defaults.showStaffName
                  ? (member?.display_name ?? "Assigned staff")
                  : "Assigned";
                const quantity =
                  line.amount_parts.length > 1
                    ? line.amount_parts.length
                    : null;
                const rowTitle = `${staffLabel} - ${serviceLabel}${
                  quantity ? ` x${quantity}` : ""
                }`;

                if (isPortableSurface) {
                  return (
                    <div
                      className="grid min-h-12 grid-cols-[minmax(0,1fr)_max-content_2.5rem] items-center gap-1 border-b border-zinc-200 px-1 py-1.5 last:border-b-0"
                      data-pos-receipt-line
                      data-pos-receipt-line-id={line.id}
                      data-pos-receipt-line-active={draft.editingLineId === line.id || undefined}
                      key={line.id}
                      title={__vt(`${rowTitle} ${formatMoney(line.amount)}`)}
                    >
                      <button
                        className="min-w-0 rounded px-1 py-2 text-left transition hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-950"
                        data-pos-receipt-line-item
                        disabled={twoPaneLayout ? receiptLocked : undefined}
                        onClick={() => editLine(line)}
                        type="button"
                      >
                        <span className="block min-w-0 text-sm leading-snug">
                          <span
                            className="block whitespace-normal break-words font-semibold text-zinc-950"
                            data-pos-receipt-line-staff={twoPaneLayout ? undefined : ""}
                            data-pos-receipt-line-service={twoPaneLayout ? "" : undefined}
                          >
                            {twoPaneLayout ? serviceLabel : staffLabel}
                          </span>
                          <span
                            className="mt-0.5 block whitespace-normal break-words text-xs text-zinc-600"
                            data-pos-receipt-line-service={twoPaneLayout ? undefined : ""}
                            data-pos-receipt-line-staff={twoPaneLayout ? "" : undefined}
                          >
                            {twoPaneLayout ? staffLabel : serviceLabel}
                          </span>
                          {quantity ? (
                            <span
                              className="block text-xs font-semibold text-zinc-500"
                              data-pos-receipt-line-quantity
                            >
                              <WorkspaceText text="&times;" />
                              {quantity}
                            </span>
                          ) : null}
                        </span>
                      </button>
                      {twoPaneLayout ? <label className="flex items-center gap-1 text-right text-sm font-semibold tabular-nums text-zinc-950" data-pos-two-line-price>
                        <span aria-hidden="true">$</span><input
                          ref={input => { if (input) amountInputs.current.set(line.id, input); else amountInputs.current.delete(line.id); }}
                          type="text" inputMode="none" data-touch-keyboard={supplementalKeyboard ? undefined : "off"} data-touch-keyboard-type="numeric" autoComplete="off" spellCheck={false}
                          aria-label={`${__vt("Amount")} ${staffLabel} - ${serviceLabel}`}
                          data-pos-line-amount={line.id} disabled={receiptLocked}
                          value={line.amount_input}
                          aria-invalid={Boolean(line.amount_input && !parsePosAmountInput(line.amount_input).isValid)}
                          onFocus={() => { if (draft.editingLineId !== line.id) editLine(line); else { replaceAmountLineRef.current = line.id; setKeypadMode("amount"); } }}
                          onPointerDown={event => { if (event.button === 0 && !event.ctrlKey && !event.metaKey && !event.altKey) event.preventDefault(); }}
                          onMouseDown={event => { if (event.button === 0 && !event.ctrlKey && !event.metaKey && !event.altKey) event.preventDefault(); }}
                          onClick={event => { editLine(line); event.currentTarget.focus({ preventScroll: true }); event.currentTarget.select(); }}
                          onKeyDown={event => handleTwoPaneAmountKey(event, line.id)}
                          onChange={event => changeTwoPaneAmount(line.id, event.target.value)}
                        />
                      </label> : <p
                        className="whitespace-nowrap text-right text-sm font-semibold tabular-nums text-zinc-950"
                        data-pos-receipt-line-price
                      >
                        {formatMoney(line.amount)}
                      </p>}
                      <button
                        aria-label={__vt(`Remove ${rowTitle}`)}
                        className="grid h-10 w-10 shrink-0 place-items-center rounded-md text-lg font-semibold text-red-600 transition hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700"
                        data-pos-receipt-line-remove
                        onClick={() => removeLine(line.id)}
                        type="button"
                      >
                        <WorkspaceText text="&times;" />
                      </button>
                    </div>
                  );
                }

                return (
                  <div
                    className="rounded border border-zinc-200 p-3"
                    key={line.id}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <button
                        className="text-left"
                        onClick={() => editLine(line)}
                        type="button"
                      >
                        <p className="font-medium">{serviceLabel}</p>
                        <p className="text-sm text-zinc-600">{staffLabel}</p>
                        <p className="text-xs text-zinc-500">
                          <WorkspaceText text="Parts:" /> {line.amount_input}
                        </p>
                      </button>
                      <div className="text-right">
                        <p className="font-semibold">
                          {formatMoney(line.amount)}
                        </p>
                        <button
                          className="mt-2 text-xs font-medium text-red-600"
                          onClick={() => removeLine(line.id)}
                          type="button"
                        >
                          <WorkspaceText text="Remove" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
            {giftSession?.status === "open" && giftSession.purchase>0 && <div className="flex items-center justify-between gap-3 rounded-md border border-amber-100 bg-amber-50/60 px-3 py-3 text-sm" data-pos-gift-receipt-line><div><strong><WorkspaceText text="Gift card" /></strong><p className="mt-0.5 text-xs text-zinc-500"><WorkspaceText text="Gift purchase" /></p></div><span className="font-semibold tabular-nums">{formatMoney(giftSession.purchase/100)}</span></div>}
          </div>

          <div
            className={
              isPortableSurface
                ? "shrink-0 space-y-1.5 border-t border-zinc-200 pt-2 text-sm"
                : "shrink-0 space-y-2 border-t border-zinc-200 pt-3 text-sm"
            }
            data-pos-receipt-totals
            data-touch-keyboard="off"
          >
            {isPortableSurface ? (
              <>
                {showSubtotalRow ? (
                  <div className="flex justify-between text-zinc-500">
                    <span>
                      <WorkspaceText text="Subtotal" />
                    </span>
                    <span className="tabular-nums">
                    {formatMoney(totals.subtotal+(giftSession?.status === "open" ? giftSession.purchase/100 : 0))}
                    </span>
                  </div>
                ) : null}
                {totals.discount_amount > 0 ? (
                  <div
                    className="flex items-center justify-between gap-3 rounded-md px-1 py-1 text-zinc-500"
                    data-pos-receipt-adjustment="discount"
                  >
                    <button
                      className="text-left font-medium"
                      disabled={receiptLocked}
                      onClick={() => focusReceiptMoneyInput("discount")}
                      type="button"
                    >
                      <WorkspaceText text="Discount" />
                    </button>
                    {keypadMode === "discount" ? (
                      <label className="flex min-w-0 items-center justify-end gap-1 font-semibold text-zinc-950">
                        {draft.discountType === "fixed_amount" ? (
                          <span>$</span>
                        ) : null}
                        <input
                          className="w-20 bg-transparent text-right outline-none caret-emerald-700"
                          disabled={receiptLocked}
                          inputMode="decimal"
                          onChange={(event) =>
                            updateDraft({ discountInput: event.target.value })
                          }
                          ref={discountInputRef}
                          value={draft.discountInput}
                        />
                        {draft.discountType === "percentage" ? (
                          <span>%</span>
                        ) : null}
                      </label>
                    ) : (
                      <button
                        className="font-semibold tabular-nums"
                        disabled={receiptLocked}
                        onClick={() => focusReceiptMoneyInput("discount")}
                        type="button"
                      >
                        {formatMoney(-totals.discount_amount)}
                      </button>
                    )}
                  </div>
                ) : null}
                {totals.tax_amount !== 0 ? (
                  <div
                    className="flex justify-between text-zinc-500"
                    data-pos-receipt-adjustment="tax"
                  >
                    <span>
                      <WorkspaceText text="Tax" />
                    </span>
                    <span className="tabular-nums">
                      {formatMoney(totals.tax_amount)}
                    </span>
                  </div>
                ) : null}
                {totals.tip_amount > 0 ? (
                  <div
                    className="flex items-center justify-between gap-3 rounded-md px-1 py-1 text-zinc-500"
                    data-pos-receipt-adjustment="tip"
                  >
                    <button
                      className="text-left font-medium"
                      disabled={receiptLocked}
                      onClick={() => focusReceiptMoneyInput("tip")}
                      type="button"
                    >
                      <WorkspaceText text="Tip" />
                    </button>
                    {keypadMode === "tip" ? (
                      <label className="flex min-w-0 items-center justify-end gap-1 font-semibold text-zinc-950">
                        <span>$</span>
                        <input
                          className="w-20 bg-transparent text-right outline-none caret-emerald-700"
                          disabled={receiptLocked}
                          inputMode="decimal"
                          onBlur={(event) =>
                            saveTipToSession(event.target.value)
                          }
                          onChange={(event) =>
                            updateDraft({ tipInput: event.target.value })
                          }
                          ref={tipInputRef}
                          value={draft.tipInput}
                        />
                      </label>
                    ) : (
                      <button
                        className="font-semibold tabular-nums"
                        disabled={receiptLocked}
                        onClick={() => focusReceiptMoneyInput("tip")}
                        type="button"
                      >
                        {formatMoney(totals.tip_amount)}
                      </button>
                    )}
                  </div>
                ) : null}
              </>
            ) : (
              <>
                <div
                  className={[
                    "flex items-center justify-between gap-3 rounded-md px-1 py-1",
                    keypadMode === "discount" ? "bg-emerald-50" : "",
                  ].join(" ")}
                >
                  <button
                    className="text-left font-medium"
                    disabled={receiptLocked}
                    onClick={() => focusReceiptMoneyInput("discount")}
                    type="button"
                  >
                    <WorkspaceText text="Discount" />
                  </button>
                  {keypadMode === "discount" ? (
                    <label className="flex min-w-0 items-center justify-end gap-1 font-semibold">
                      {draft.discountType === "fixed_amount" ? (
                        <span>$</span>
                      ) : null}
                      <input
                        className="w-24 bg-transparent text-right outline-none caret-emerald-700"
                        disabled={receiptLocked}
                        inputMode="decimal"
                        onChange={(event) =>
                          updateDraft({ discountInput: event.target.value })
                        }
                        ref={discountInputRef}
                        value={draft.discountInput}
                      />
                      {draft.discountType === "percentage" ? (
                        <span>%</span>
                      ) : null}
                    </label>
                  ) : (
                    <button
                      className="font-semibold"
                      disabled={receiptLocked}
                      onClick={() => focusReceiptMoneyInput("discount")}
                      type="button"
                    >
                      {draft.discountType === "percentage" &&
                      draft.discountInput
                        ? `${draft.discountInput}%`
                        : formatMoney(totals.discount_amount)}
                    </button>
                  )}
                </div>
                <div className="flex justify-between">
                  <span>
                    <WorkspaceText text="Tax" />
                  </span>
                  <span>{formatMoney(totals.tax_amount)}</span>
                </div>
                <div className="flex justify-between text-zinc-500">
                  <span>
                    <WorkspaceText text="Gift card" />
                  </span>
                  <span>{formatMoney(0)}</span>
                </div>
                <div
                  className={[
                    "flex items-center justify-between gap-3 rounded-md px-1 py-1",
                    keypadMode === "tip" ? "bg-emerald-50" : "",
                  ].join(" ")}
                >
                  <button
                    className="text-left font-medium"
                    disabled={receiptLocked}
                    onClick={() => focusReceiptMoneyInput("tip")}
                    type="button"
                  >
                    <WorkspaceText text="Tip" />
                  </button>
                  {keypadMode === "tip" ? (
                    <label className="flex min-w-0 items-center justify-end gap-1 font-semibold">
                      <span>$</span>
                      <input
                        className="w-24 bg-transparent text-right outline-none caret-emerald-700"
                        disabled={receiptLocked}
                        inputMode="decimal"
                        onBlur={(event) => saveTipToSession(event.target.value)}
                        onChange={(event) =>
                          updateDraft({ tipInput: event.target.value })
                        }
                        ref={tipInputRef}
                        value={draft.tipInput}
                      />
                    </label>
                  ) : (
                    <button
                      className="font-semibold"
                      disabled={receiptLocked}
                      onClick={() => focusReceiptMoneyInput("tip")}
                      type="button"
                    >
                      {formatMoney(totals.tip_amount)}
                    </button>
                  )}
                </div>
              </>
            )}
            {giftSession?.status === "open" && giftSession.amount>0 && <div className="flex justify-between gap-3 text-sm text-teal-800" data-pos-gift-payment><span><WorkspaceText text="Paid with Gift card" /></span><span>−{formatMoney(giftSession.amount/100)}</span></div>}
            {isPortableSurface ? (
              <div className="flex items-end justify-between gap-2 border-t border-zinc-200 pt-2" data-pos-receipt-footer>
                {localFirstDraft && portableWorkspaceState && (
                  <div ref={setSaveActionTarget} className="shrink-0" data-pos-save-action-outlet />
                )}
                {receiptTotal}
              </div>
            ) : receiptTotal}
            {!isPortableSurface || draft.heldTicket ? (
              <textarea
                className="mt-2 w-full rounded border border-zinc-300 px-3 py-2"
                onChange={(event) => updateDraft({ note: event.target.value })}
                maxLength={2000}
                disabled={receiptLocked}
                aria-label={__vt("Note")}
                placeholder={__vt("Note")}
                rows={2}
                value={draft.note}
              />
            ) : null}
            {defaults.adsFooter ? (
              <p className="text-xs text-zinc-500">{defaults.adsFooter}</p>
            ) : null}
          </div>
        </section>

        <AdaptivePosWorkspace
          staffCount={sortedStaff.length}
          serviceCount={services.length}
          className={[
            "flex min-h-0 flex-col overflow-y-auto overflow-x-hidden rounded-lg border border-white/70 bg-white/80 shadow-[0_18px_46px_rgba(24,24,27,0.10)] backdrop-blur",
            isPortableSurface ? "p-3" : "p-4",
          ].join(" ")}
        >
          <div className="mb-3 flex shrink-0 items-center justify-between gap-3" data-pos-board-heading>
            <h2 className="text-base font-semibold text-zinc-950">
              <WorkspaceText text={twoPaneLayout ? "Staff turn board" : "Staff Turn Board"} />
              {twoPaneLayout && getActiveLine() && <span data-pos-two-active-line> – {staff.find(member => member.id === getActiveLine()?.staff_id)?.display_name ?? getActiveLine()?.staff_name} – {formatMoney(getActiveLine()!.amount)}</span>}
            </h2>
            <p className="rounded-full border border-teal-100 bg-teal-50/80 px-2.5 py-1 text-xs font-semibold text-teal-900">
              <WorkspaceText text="Large turn:" />{" "}
              {formatMoney(defaults.largeTurnThreshold)}
            </p>
          </div>
          {isPortableSurface && sortedStaff.length === 0 ? (
            <p
              role="status"
              className="shrink-0 rounded-lg border border-dashed border-zinc-200 bg-zinc-50 px-3 py-4 text-sm text-zinc-600"
              data-pos-staff-empty
            >
              <span className="block font-semibold text-zinc-800">
                <WorkspaceText
                  text={
                    defaults.staffCheckInEnabled
                      ? "No staff checked in yet"
                      : "No staff available"
                  }
                />
              </span>
              {defaults.staffCheckInEnabled ? (
                <span className="mt-1 block">
                  <WorkspaceText text="Check in a staff member to show them here." />
                </span>
              ) : null}
            </p>
          ) : null}
          <div
            data-pos-staff-grid
            className="grid max-h-[min(42dvh,390px)] min-h-0 shrink-0 grid-cols-[repeat(auto-fill,minmax(90px,104px))] content-start justify-start gap-2 overflow-y-auto overflow-x-hidden pr-1"
          >
            {sortedStaff.map((member) => {
              const selected = draft.selectedStaffId === member.id;
              const unavailable =
                member.today_status === "checked_out" ||
                member.today_status === "auto_checked_out" ||
                member.today_status === "unavailable" ||
                !member.is_active;
              const staffTurnCount =
                member.turns.queueTurns ?? member.turns.largeTurns;
              const turnToneLevel = getStaffTurnToneLevel(
                staffTurnCount,
                staffTurnToneCounts,
              );
              const colorClass = getStaffCardToneClass(turnToneLevel, selected);
              const holdActive = turnHoldStaffId === member.id;
              const staffStatusLabel =
                member.service_status === "working"
                  ? "Working"
                  : member.today_status.replaceAll("_", " ");
              const turnCounts = <>
                <span className="relative z-10 mt-1 block text-[34px] font-bold leading-none tabular-nums" data-pos-staff-large-count>
                  {member.turns.queueTurns ?? member.turns.largeTurns}
                </span>
                <span className="relative z-10 mt-1 block text-sm font-semibold leading-none opacity-80" data-pos-staff-small-count>
                  {member.turns.smallTurns}
                </span>
              </>;

              return (
                <button
                  aria-label={__vt(
                    `${member.display_name}, ${staffTurnCount} large turns, ${member.turns.smallTurns} small turns. ${staffStatusLabel}`,
                  )}
                  aria-pressed={selected}
                  className={`relative aspect-square overflow-hidden rounded-lg border p-2 text-center transition duration-150 ease-out hover:-translate-y-0.5 hover:shadow-[0_18px_36px_rgba(35,25,22,0.14)] active:translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-950 focus-visible:ring-offset-2 ${colorClass} ${
                    unavailable ? "opacity-60" : ""
                  }`}
                  data-pos-staff-large-turns={staffTurnCount}
                  data-pos-staff-tone={turnToneLevel}
                  disabled={receiptLocked}
                  key={member.id}
                  onClick={() => handleStaffCardClick(member.id)}
                  onContextMenu={(event) => {
                    if (adjustStaffTurnAction && isPortableSurface) {
                      event.preventDefault();
                      openTurnAdjustment(member);
                    }
                  }}
                  onKeyDown={(event) => handleStaffCardKeyDown(event, member)}
                  onPointerCancel={handleStaffPointerEnd}
                  onPointerDown={(event) =>
                    handleStaffPointerDown(event, member)
                  }
                  onPointerMove={handleStaffPointerMove}
                  onPointerUp={handleStaffPointerEnd}
                  type="button"
                  title={__vt(
                    `${member.display_name}: ${staffTurnCount} large turns, ${member.turns.smallTurns} small turns. ${staffStatusLabel}`,
                  )}
                >
                  {member.avatar_url ? (
                    <StaffAvatar
                      className="absolute inset-0 h-full w-full object-cover opacity-20"
                      src={member.avatar_url}
                    />
                  ) : null}
                  {holdActive ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-1 rounded-md opacity-95"
                      style={{
                        background: `conic-gradient(rgba(20, 184, 166, 0.72) ${Math.round(
                          turnHoldProgress * 360,
                        )}deg, transparent 0deg)`,
                      }}
                    />
                  ) : null}
                  <span
                    data-pos-staff-name
                    className={
                      isPortableSurface
                        ? "relative z-10 block whitespace-normal break-words text-[15px] font-semibold leading-tight"
                        : "relative z-10 block truncate text-[15px] font-semibold leading-tight"
                    }
                  >
                    {getFirstName(member.display_name)}
                  </span>
                  {member.service_status === "working" && (
                    <span className="relative z-10 block text-[10px]">
                      <WorkspaceText text="Working" />
                      {(member.turns.holdingTurns ?? 0) > 0 ? (
                        <>
                          {" "}
                          · <WorkspaceText text="Holding" />
                        </>
                      ) : null}
                    </span>
                  )}
                  {isPortableSurface && !twoPaneLayout ? <span className="contents" data-pos-staff-counts>{turnCounts}</span> : turnCounts}
                </button>
              );
            })}
          </div>
          <div
            className="mt-3 shrink-0 border-t border-white/70 pt-3"
            data-pos-service-workspace
          >
            {!isPortableSurface && (
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-zinc-950">
                    <WorkspaceText text="Services" />
                  </h2>
                </div>
                <button
                  className="min-h-8 shrink-0 rounded-lg border border-zinc-200 bg-white/70 px-2.5 text-xs font-semibold text-zinc-700 shadow-sm transition hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-950 focus-visible:ring-offset-2"
                  disabled={receiptLocked}
                  onClick={() => {
                    setShowCustomService(true);
                    setKeypadMode("amount");
                  }}
                  type="button"
                >
                  <WorkspaceText text="Custom services" />
                </button>
              </div>
            )}

            {draft.heldTicket && !draftStaffLines.length && (
              <p className="mb-2 text-sm text-zinc-500">
                {draft.heldRequestedServices?.map((s) => s.name).join(" · ") ||
                  "Services not selected"}{" "}
                · Not priced
              </p>
            )}
            {draft.heldTicket && (
              <p className="mb-2 text-xs text-zinc-500">
                Custom services and gift cards are unavailable for shared
                tickets.
              </p>
            )}
            {draft.customServiceName && (
              <p className="mb-2 text-sm font-medium text-orange-800">
                {draft.customServiceName}
              </p>
            )}
            {services.length > 0 || isPortableSurface ? (
              <ServiceCatalog
                twoPane={twoPaneLayout}
                showCategories={layoutPreferences.showCategories}
                onSearch={twoPaneLayout ? () => { setServiceSearch(""); setShowServicePicker(true); } : undefined}
                services={services.map((service) => ({
                  ...service,
                  requested: requestedServices.some(
                    (requested) => requested.id === service.id,
                  ),
                }))}
                preferences={catalogPreferences}
                selectedId={draft.selectedServiceId}
                disabled={receiptLocked}
                onSelect={selectService}
                compact={isPortableSurface}
                customServiceDisabled={Boolean(draft.heldTicket)}
                onSelectAddOn={selectAddOn}
                onCustomService={
                  isPortableSurface
                    ? () => {
                        setShowCustomService(true);
                        setKeypadMode("amount");
                      }
                    : undefined
                }
              />
            ) : (
              <p className="text-sm text-zinc-500">
                <WorkspaceText text="Service catalog empty. Custom price entry stays available." />
              </p>
            )}

            {unpricedRequestedServices.length > 0 ? (
              <p className="mt-2 truncate text-xs font-medium text-teal-800">
                <WorkspaceText text="Next requested:" />{" "}
                {unpricedRequestedServices[0].name}
              </p>
            ) : null}
          </div>
        </AdaptivePosWorkspace>

        <section
          className={panelClass}
          data-pos-keypad-mode={keypadMode}
          data-pos-amount-panel
        >
          <div
            className="min-h-0 flex-1 overflow-auto pr-1"
            data-pos-amount-scroll
          >
            {!isPortableSurface && historyClaimControl}

            <div
              className="mb-3 rounded-lg border border-white/80 bg-gradient-to-br from-white/90 via-zinc-50/80 to-teal-50/60 px-3 py-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_10px_24px_rgba(24,24,27,0.08)]"
              data-pos-current-input
              role={keypadMode === "amount" ? "button" : undefined}
              tabIndex={keypadMode === "amount" ? 0 : undefined}
              aria-label={
                keypadMode === "amount" ? __vt("Replace amount") : undefined
              }
              onClick={() => {
                if (keypadMode === "amount")
                  replaceAmountLineRef.current = draft.editingLineId;
              }}
              onKeyDown={(event) => {
                if (
                  keypadMode === "amount" &&
                  (event.key === "Enter" || event.key === " ")
                ) {
                  event.preventDefault();
                  replaceAmountLineRef.current = draft.editingLineId;
                }
              }}
            >
              <p className="text-[11px] font-semibold uppercase text-zinc-500">
                <WorkspaceText text="Current input" />
              </p>
              <p className="mt-1 min-h-10 text-3xl font-semibold tabular-nums text-zinc-950">
                <WorkspaceText
                  text={
                    keypadMode === "amount"
                      ? draft.amountInput
                        ? `$${draft.amountInput}`
                        : "$0"
                      : keypadMode === "tip"
                        ? `Tip ${draft.tipInput ? `$${draft.tipInput}` : "$0"}`
                        : keypadMode === "discount"
                          ? `Discount ${
                              draft.discountType === "percentage"
                                ? `${draft.discountInput || "0"}%`
                                : draft.discountInput
                                  ? `$${draft.discountInput}`
                                  : "$0"
                            }`
                          : customerLookup || "$0"
                  }
                />
              </p>
            </div>

            <div className="grid grid-cols-3 gap-2" data-pos-fixed-number-keys>
              {["7", "8", "9", "4", "5", "6", "1", "2", "3", ".", "0", "/"].map(
                (key) => (
                  <button
                    className="min-h-14 rounded-lg border border-zinc-800 bg-gradient-to-b from-zinc-800 to-zinc-950 text-xl font-semibold text-white shadow-[0_10px_22px_rgba(24,24,27,0.18)] transition hover:-translate-y-0.5 active:translate-y-px disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-950 focus-visible:ring-offset-2"
                    disabled={receiptLocked}
                    key={key}
                    onClick={() => handleKeypadKey(key)}
                    type="button"
                  >
                    {key}
                  </button>
                ),
              )}
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2" data-pos-keypad-edit>
              <button
                className="min-h-12 rounded-lg border border-zinc-200 bg-white/75 font-semibold text-zinc-700 shadow-sm transition hover:bg-white active:translate-y-px disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-950 focus-visible:ring-offset-2"
                disabled={receiptLocked}
                onClick={handleKeypadBack}
                type="button"
              >
                <WorkspaceText text="Back" />
              </button>
              <button
                className="min-h-12 rounded-lg border border-zinc-200 bg-white/75 font-semibold text-zinc-700 shadow-sm transition hover:bg-white active:translate-y-px disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-950 focus-visible:ring-offset-2"
                data-pos-keypad-clear
                disabled={receiptLocked}
                onClick={handleKeypadClear}
                type="button"
              >
                <WorkspaceText text="Clear" />
              </button>
            </div>

            <div
              className="mt-4 rounded-xl border border-zinc-200 bg-zinc-50/70 p-3"
              data-pos-adjustments
            >
              <div className="grid grid-cols-2 gap-3">
                <button
                  className={[
                    "min-h-11 rounded-lg border px-3 py-2 text-sm font-semibold shadow-sm transition active:translate-y-px disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-950 focus-visible:ring-offset-2",
                    keypadMode === "discount"
                      ? "border-teal-500 bg-teal-50 text-teal-950 ring-2 ring-teal-600/20"
                      : "border-zinc-200 bg-white/75 text-zinc-800 hover:bg-white",
                  ].join(" ")}
                  disabled={receiptLocked}
                  onClick={() => focusReceiptMoneyInput("discount")}
                  type="button"
                >
                  <WorkspaceText text="Discount" />
                </button>
                <button
                  className={[
                    "min-h-11 rounded-lg border px-3 py-2 text-sm font-semibold shadow-sm transition active:translate-y-px disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-950 focus-visible:ring-offset-2",
                    keypadMode === "tip"
                      ? "border-teal-500 bg-teal-50 text-teal-950 ring-2 ring-teal-600/20"
                      : "border-zinc-200 bg-white/75 text-zinc-800 hover:bg-white",
                  ].join(" ")}
                  disabled={receiptLocked}
                  onClick={() => focusReceiptMoneyInput("tip")}
                  type="button"
                >
                  <WorkspaceText text="Tip" />
                </button>
              </div>

              <div className="mt-2 grid grid-cols-2 gap-3">
                <div className="grid grid-cols-2 overflow-hidden rounded-lg border border-zinc-200 bg-white/75 text-sm shadow-sm">
                  <button
                    className={`px-3 py-2 font-semibold transition ${
                      draft.discountType === "fixed_amount"
                        ? "bg-zinc-950 text-white"
                        : "text-zinc-700 hover:bg-white"
                    }`}
                    onClick={() => {
                      updateDraft({ discountType: "fixed_amount" });
                      focusReceiptMoneyInput("discount");
                    }}
                    type="button"
                  >
                    $
                  </button>
                  <button
                    className={`px-3 py-2 font-semibold transition ${
                      draft.discountType === "percentage"
                        ? "bg-zinc-950 text-white"
                        : "text-zinc-700 hover:bg-white"
                    }`}
                    onClick={() => {
                      updateDraft({ discountType: "percentage" });
                      focusReceiptMoneyInput("discount");
                    }}
                    type="button"
                  >
                    %
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {tipSuggestions.map((amount, index) => (
                    <button
                      className="rounded-lg border border-zinc-200 bg-white/75 px-2 py-2 text-sm font-semibold text-zinc-700 shadow-sm transition hover:bg-white active:translate-y-px disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-950 focus-visible:ring-offset-2"
                      disabled={receiptLocked}
                      key={`${amount}-${index}`}
                      onClick={() => {
                        updateDraft({ tipInput: String(amount) });
                        focusReceiptMoneyInput("tip");
                        saveTipToSession(String(amount));
                      }}
                      type="button"
                    >
                      ${amount}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            {!isPortableSurface && giftControl}
            {isPortableSurface && !twoPaneLayout && adjustmentsControl}
          </div>
          <div
            className="shrink-0 border-t border-zinc-100 pt-2"
            data-pos-checkout-footer
          >

            <div
              className="grid grid-cols-[1fr_2fr] gap-2"
              data-pos-checkout-actions
            >
              <button
                className="rounded-lg border border-zinc-200 bg-white/80 px-3 py-3 font-semibold text-zinc-700 shadow-sm transition hover:bg-white active:translate-y-px disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-950 focus-visible:ring-offset-2"
                disabled={
                  (!localFirstDraft && isPending) ||
                  isResetting ||
                  isSubmitting ||
                  (localFirstDraft && !portableDraftReady)
                }
                onClick={cancelActiveSession}
                aria-busy={isResetting}
                type="button"
              >
                <ActionFeedback pending={isResetting} pendingLabel="Resetting…">
                  <WorkspaceText text="Reset" />
                </ActionFeedback>
              </button>
              <button
                className="rounded-lg border border-brand-orange bg-gradient-to-b from-brand-orange via-[#ef5d28] to-brand-orange-hover px-3 py-3 font-bold text-white shadow-[0_16px_30px_rgba(242,111,61,0.28)] transition hover:-translate-y-0.5 hover:shadow-[0_18px_34px_rgba(242,111,61,0.34)] active:translate-y-px disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-orange focus-visible:ring-offset-2"
                disabled={
                  (!localFirstDraft && isPending) ||
                  isResetting ||
                  isSubmitting ||
                  (localFirstDraft && !portableDraftReady) || incompleteTwoPaneAmount
                }
                onClick={submitReceipt}
                title={incompleteTwoPaneAmount ? __vt("Complete the amount before submitting.") : undefined}
                aria-busy={isSubmitting}
                type="button"
              >
                <ActionFeedback
                  pending={isSubmitting}
                  pendingLabel="Submitting…"
                >
                  <WorkspaceText text="Submit" />
                </ActionFeedback>
              </button>
            </div>
          </div>
        </section>
        {isPortableSurface && <div data-pos-benefits-strip data-compact={compactWorkspace || twoPaneLayout}>{giftControl}{rewardsControl}{twoPaneLayout && adjustmentsControl}</div>}
      </div>
    </div>
  );
}
