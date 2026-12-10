import { getContextBusinessDate } from "@/lib/salon-business-clock";
import "server-only";
import { isAnonymousWalkInCustomer } from "@/lib/customer-identity";

import {
  getCurrentBusinessContext,
  isSalonManageContext,
  type CurrentBusinessContext,
} from "@/lib/current-context";
import { getCustomerVisitQueueForSalonOrEmpty } from "@/lib/customer-visits";
import { requirePermission } from "@/lib/permissions";
import {
  getCurrentSalonPosSettings,
  getPosDeskDefaults,
  normalizePosSettingsPayload,
} from "@/lib/pos-settings";
import {
  getStaffPresentationBeautyIdentityForStaff,
  getStaffPresentationUserForStaff,
  getStaffProfileAvatarUrl,
  getStaffProfileDisplayName,
  loadStaffPresentationUsers,
} from "@/lib/staff-profile";
import { POS_TICKET_PERMISSIONS } from "@/lib/pos-tickets";
import { calculateTicketTotals } from "@/lib/pos-ticket-calculations";
import { isMissingSupabaseColumnError } from "@/lib/supabase/postgrest-errors";
import { createAuthenticatedSupabaseServerClient } from "@/lib/supabase/server";
import { getTodayDate } from "@/lib/staff-workdays";
import type {
  PosDeskCustomer,
  PosDeskService,
  PosDeskStaff,
  PosDeskTurnSummary,
} from "@/types/pos-desk";
import type { Staff } from "@/types/staff";
import type { StaffWorkdayStatus } from "@/types/staff-workday";

export const POS_DESK_DEFAULTS = getPosDeskDefaults(
  normalizePosSettingsPayload(null),
);
const POS_DESK_WORKDAYS_SELECT =
  "staff_id, status, queue_turn_count, check_in_sequence, check_in_at";
const POS_DESK_LEGACY_WORKDAYS_SELECT = "staff_id, status, check_in_at";

type PosDeskSupabaseClient = NonNullable<
  Awaited<ReturnType<typeof createAuthenticatedSupabaseServerClient>>
>;
type PosDeskWorkdayRow = {
  check_in_at: string | null;
  check_in_sequence?: number | null;
  queue_turn_count?: number | null;
  staff_id: string;
  status: StaffWorkdayStatus;
};
type PosDeskStaffRow = Pick<
  Staff,
  | "account_user_id"
  | "display_name"
  | "id"
  | "is_active"
  | "job_title"
  | "public_profile_photo_path"
  | "user_id"
>;

async function loadPosDeskWorkdays(
  supabase: PosDeskSupabaseClient,
  input: {
    salonId: string;
    workDate: string;
  },
) {
  let result = await supabase
    .from("staff_workdays")
    .select(POS_DESK_WORKDAYS_SELECT)
    .eq("salon_id", input.salonId)
    .eq("work_date", input.workDate)
    .returns<PosDeskWorkdayRow[]>();

  if (
    result.error &&
    (isMissingSupabaseColumnError(result.error, "queue_turn_count") ||
      isMissingSupabaseColumnError(result.error, "check_in_sequence"))
  ) {
    result = await supabase
      .from("staff_workdays")
      .select(POS_DESK_LEGACY_WORKDAYS_SELECT)
      .eq("salon_id", input.salonId)
      .eq("work_date", input.workDate)
      .returns<PosDeskWorkdayRow[]>();
  }

  return result;
}

function requireCurrentAccountAndSalon(context: CurrentBusinessContext) {
  if (!isSalonManageContext(context)) {
    throw new Error("Open POS Desk from a Business workspace.");
  }

  if (!context.currentAccount) {
    throw new Error("Choose a salon workspace before using POS Desk.");
  }

  if (!context.currentSalon) {
    throw new Error("Please select a salon first.");
  }

  return {
    Account: context.currentAccount,
    salon: context.currentSalon,
  };
}

export async function getCurrentSalonPosDeskData({includeCustomers=true,includeWaitingVisits=true,context:providedContext}:{includeCustomers?:boolean;includeWaitingVisits?:boolean;context?:CurrentBusinessContext} = {}) {
  const context = providedContext ?? await getCurrentBusinessContext();

  if (!context.user) {
    return {
      context,
      customers: [],
      defaults: POS_DESK_DEFAULTS,
      services: [],
      staff: [],
      today: getTodayDate(),
      waitingVisits: [],
    };
  }

  await requirePermission(POS_TICKET_PERMISSIONS.manage, context);

  const { salon } = requireCurrentAccountAndSalon(context);
  const supabase = await createAuthenticatedSupabaseServerClient();

  if (!supabase) {
    throw new Error("This feature is temporarily unavailable. Please try again later.");
  }

  const { data: businessDate } = await supabase.rpc("get_salon_business_date", { p_salon_id: salon.id });
  const today = typeof businessDate === "string" ? businessDate : await getContextBusinessDate(context);
  const [
    settings,
    customersResult,
    servicesResult,
    staffResult,
    waitingVisits,
    workdaysResult,
    turnsResult,
  ] = await Promise.all([
      getCurrentSalonPosSettings(context),
      includeCustomers ? supabase
        .rpc("get_salon_selectable_customers", { p_salon_id: salon.id })
        .select("id, customer_user_id, name, phone, email")
        .eq("location_id", salon.id)
        .eq("status", "active")
        .order("created_at", { ascending: false })
        .limit(25)
        .returns<PosDeskCustomer[]>() : Promise.resolve({data:[] as PosDeskCustomer[],error:null}),
      supabase
        .from("services")
        .select("id, name, category, base_price, booking_parent_service_id, booking_add_on_group, image_enabled, image_path, price_is_starting, add_on_links:service_add_on_links!service_add_on_links_parent_service_id_fkey(add_on_service_id,is_active)")
        .eq("salon_id", salon.id)
        .eq("is_active", true)
        .order("name", { ascending: true })
        .returns<PosDeskService[]>(),
      supabase
        .from("staff")
        .select(
          "id, account_user_id, user_id, display_name, job_title, is_active, public_profile_photo_path",
        )
        .eq("salon_id", salon.id)
        .eq("is_active", true)
        .eq("pos_enabled", true)
        .order("display_name", { ascending: true })
        .returns<PosDeskStaffRow[]>(),
      includeWaitingVisits ? getCustomerVisitQueueForSalonOrEmpty({
        limit: 25,
        salonId: salon.id,
        supabase,
      }) : Promise.resolve([]),
      loadPosDeskWorkdays(supabase, {
        salonId: salon.id,
        workDate: today,
      }),
      supabase
        .from("pos_ticket_item_turn_parts")
        .select("staff_id, turn_type")
        .eq("salon_id", salon.id)
        .eq("work_date", today)
        .returns<Array<{ staff_id: string; turn_type: "large" | "small" }>>(),
    ]);

  for (const result of [
    customersResult,
    servicesResult,
    staffResult,
    workdaysResult,
    turnsResult,
  ]) {
    if (result.error) {
      throw new Error(result.error.message);
    }
  }

  const settingsView = settings;
  const workdayByStaffId = new Map(
    (workdaysResult.data ?? []).map((workday) => [workday.staff_id, workday]),
  );
  const staffPresentationUsers = await loadStaffPresentationUsers({
    staff: staffResult.data ?? [],
    supabase,
  });
  const turnsByStaffId = new Map<string, PosDeskTurnSummary>();

  for (const member of staffResult.data ?? []) {
    turnsByStaffId.set(member.id, {
      largeTurns: 0,
      queueTurns: 0,
      receiptLargeTurns: 0,
      smallTurns: 0,
      totalTurns: 0,
    });
  }

  for (const part of turnsResult.data ?? []) {
    const summary = turnsByStaffId.get(part.staff_id);

    if (!summary) {
      continue;
    }

    if (part.turn_type === "large") {
      summary.largeTurns += 1;
      summary.receiptLargeTurns += 1;
    } else {
      summary.smallTurns += 1;
    }

    summary.totalTurns += 1;
  }

  const staff = (staffResult.data ?? [])
    .map<PosDeskStaff>((member) => {
      const workday = workdayByStaffId.get(member.id);
      const connectedUser = getStaffPresentationUserForStaff(
        member,
        staffPresentationUsers,
      );
      const beautyIdentity = getStaffPresentationBeautyIdentityForStaff(
        member,
        staffPresentationUsers,
      );
      const turns = turnsByStaffId.get(member.id) ?? {
        largeTurns: 0,
        queueTurns: 0,
        receiptLargeTurns: 0,
        smallTurns: 0,
        totalTurns: 0,
      };
      const queueTurns =
        typeof workday?.queue_turn_count === "number"
          ? Math.max(0, workday.queue_turn_count)
          : turns.receiptLargeTurns;

      return {
        avatar_url: getStaffProfileAvatarUrl({
          accountAvatarUrl: connectedUser?.avatar_url,
          beautyAvatarUrl: beautyIdentity?.avatar_url,
          staffProfilePhotoPath: member.public_profile_photo_path,
        }),
        check_in_at: workday?.check_in_at ?? null,
        check_in_sequence: workday?.check_in_sequence ?? null,
        display_name: getStaffProfileDisplayName(
          member,
          connectedUser,
          beautyIdentity,
        ),
        id: member.id,
        is_active: member.is_active,
        job_title: member.job_title,
        today_status: workday?.status ?? "not_checked_in",
        turns: {
          ...turns,
          largeTurns: queueTurns,
          queueTurns,
          totalTurns: queueTurns,
        },
      };
    })
    .filter(
      (member) =>
        !settingsView.staffCheckInEnabled || member.today_status === "working",
    )
    .sort((left, right) => {
      const leftUnavailable =
        left.today_status === "checked_out" ||
        left.today_status === "auto_checked_out" ||
        left.today_status === "unavailable";
      const rightUnavailable =
        right.today_status === "checked_out" ||
        right.today_status === "auto_checked_out" ||
        right.today_status === "unavailable";

      if (leftUnavailable !== rightUnavailable) {
        return leftUnavailable ? 1 : -1;
      }

      return (
        left.turns.queueTurns - right.turns.queueTurns ||
        (left.check_in_sequence ?? Number.MAX_SAFE_INTEGER) -
          (right.check_in_sequence ?? Number.MAX_SAFE_INTEGER) ||
        left.display_name.localeCompare(right.display_name)
      );
    });

  // Read the same POS projection used by Portable and subsequent staff refreshes.
  // The database keeps pending service turns separate from submitted turn parts.
  const projected = await supabase.rpc("get_owner_workspace_staff", { p_salon: salon.id, p_ids: null });
  const projectedById = new Map<string, { turns: PosDeskTurnSummary; service_status?: "working" | "ready" }>(
    (projected.data?.staff ?? []).map((member: PosDeskStaff) => [member.id, member]),
  );
  const projectedStaff = staff.map(member => {
    const current = projectedById.get(member.id);
    const pending = current?.turns.pendingTurns ?? 0;
    const holding = current?.turns.holdingTurns ?? 0;
    const smallPending = current?.turns.pendingSmallTurns ?? 0;
    return current ? { ...member, service_status: current.service_status, turns: { ...member.turns, pendingTurns: pending, pendingSmallTurns: smallPending, holdingTurns: holding, queueTurns: member.turns.queueTurns + pending + holding, largeTurns: member.turns.largeTurns + pending, smallTurns: member.turns.smallTurns + smallPending, totalTurns: member.turns.totalTurns + pending + smallPending } } : member;
  }).sort((a, b) => a.turns.queueTurns - b.turns.queueTurns || (a.check_in_sequence ?? Number.MAX_SAFE_INTEGER) - (b.check_in_sequence ?? Number.MAX_SAFE_INTEGER));
  return {
    context,
    customers: ((customersResult.data ?? []) as PosDeskCustomer[]).filter(customer => !isAnonymousWalkInCustomer(customer)),
    defaults: getPosDeskDefaults(settingsView),
    services: servicesResult.data ?? [],
    staff: projectedStaff,
    today,
    totalsPreview: calculateTicketTotals({ items: [] }),
    waitingVisits,
  };
}
