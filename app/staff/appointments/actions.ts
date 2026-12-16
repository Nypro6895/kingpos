"use server";

import { createAuthenticatedSupabaseServerClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";

function readString(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

type RpcActionPayload = { code?: string; message?: string; ok?: boolean } | null;

export async function cancelStaffBookingRequestAction(bookingId: string, expectedUpdatedAt?: string): Promise<{ ok: boolean; message?: string; noticeQueued?: boolean; already_cancelled?: boolean }> {
  const supabase = await createAuthenticatedSupabaseServerClient();
  if (!supabase) return { ok: false, message: "Sign in required." };
  const { data, error } = expectedUpdatedAt
    ? await supabase.rpc("respond_current_assigned_booking_request", { p_booking_id: bookingId, p_command: "cancel", p_expected_updated_at: expectedUpdatedAt, p_acknowledge_no_show: false })
    : await supabase.rpc("cancel_assigned_booking_request", { p_booking_id: bookingId });
  if (error) return { ok: false, message: "Unable to cancel this request. Refresh the schedule before trying again." };
  const result = data as { ok: boolean; message?: string; noticeQueued?: boolean; already_cancelled?: boolean } | null;
  if (!result?.ok) return { ok: false, message: result?.message ?? "Unable to cancel this request." };
  for (const path of ["/staff/appointments", "/bookings", "/my-bookings", `/my-bookings/${bookingId}`, "/notifications"]) revalidatePath(path);
  return result;
}

function readRpcPayload(data: unknown) {
  return data as RpcActionPayload;
}

function logRejected(action: string, payload: RpcActionPayload) {
  console.error(`${action} rejected`, {
    code: payload?.code,
    message: payload?.message,
  });
}

export async function startStaffAppointmentLineAction(formData: FormData) {
  const lineId = readString(formData, "booking_line_id");
  const note = readString(formData, "service_note");

  if (!lineId) {
    return;
  }

  const supabase = await createAuthenticatedSupabaseServerClient();

  if (!supabase) {
    return;
  }

  const { data, error } = await supabase.rpc("start_assigned_booking_line", {
    p_booking_line_id: lineId,
    p_service_note: note || null,
  });

  if (error) {
    console.error("Start staff appointment line failed", { message: error.message });
    return;
  }

  const payload = readRpcPayload(data);

  if (!payload?.ok) {
    logRejected("Start staff appointment line", payload);
    return;
  }

  revalidatePath("/staff/appointments");
  revalidatePath("/bookings");
}

export async function completeStaffAppointmentLineAction(formData: FormData) {
  const lineId = readString(formData, "booking_line_id");
  const note = readString(formData, "service_note");

  if (!lineId) {
    return;
  }

  const supabase = await createAuthenticatedSupabaseServerClient();

  if (!supabase) {
    return;
  }

  const { data, error } = await supabase.rpc("complete_assigned_booking_line", {
    p_booking_line_id: lineId,
    p_service_note: note || null,
  });

  if (error) {
    console.error("Complete staff appointment line failed", { message: error.message });
    return;
  }

  const payload = readRpcPayload(data);

  if (!payload?.ok) {
    logRejected("Complete staff appointment line", payload);
    return;
  }

  revalidatePath("/staff/appointments");
  revalidatePath("/bookings");
}

export async function confirmStaffBookingAction(formData: FormData) {
  const bookingId = readString(formData, "booking_id");

  if (!bookingId) {
    return;
  }

  const supabase = await createAuthenticatedSupabaseServerClient();

  if (!supabase) {
    return;
  }

  const { data, error } = await supabase.rpc("confirm_assigned_booking", {
    p_booking_id: bookingId,
  });

  if (error) {
    console.error("Confirm staff booking failed", { message: error.message });
    return;
  }

  const payload = readRpcPayload(data);

  if (!payload?.ok) {
    logRejected("Confirm staff booking", payload);
    return;
  }

  revalidatePath("/staff/appointments");
  revalidatePath("/bookings");
  revalidatePath("/my-bookings");
  revalidatePath(`/my-bookings/${bookingId}`);
  revalidatePath("/notifications");
}

export async function confirmStaffBookingWithReviewAction(input: {bookingId: string; acknowledgeNoShow?: boolean; expectedUpdatedAt?: string}): Promise<{ok:boolean;timings?:{auth:number;rpc:number};message?:string;noShowHistory?:import("@/lib/booking-no-show").NoShowHistoryItem[]}> {
  const started = performance.now();
  const supabase = await createAuthenticatedSupabaseServerClient();
  const authenticated = performance.now();
  if (!supabase) return {ok:false,message:"Sign in required."};
  const {data,error}= input.expectedUpdatedAt
    ? await supabase.rpc("respond_current_assigned_booking_request",{p_booking_id:input.bookingId,p_command:"confirm",p_expected_updated_at:input.expectedUpdatedAt,p_acknowledge_no_show:input.acknowledgeNoShow===true})
    : await supabase.rpc("confirm_pending_assigned_booking_request",{p_booking_id:input.bookingId,p_acknowledge_no_show:input.acknowledgeNoShow===true});
  const timings = { auth: authenticated - started, rpc: performance.now() - authenticated };
  if(error)return {ok:false,message:"Unable to confirm appointment. Refresh the schedule before trying again.",timings};
  const result=data as {ok:boolean;code?:string;message?:string;noShowHistory?:import("@/lib/booking-no-show").NoShowHistoryItem[]};
  if(!result?.ok)return {ok:false,message:result?.message ?? "Unable to confirm this appointment.",noShowHistory:result?.noShowHistory,timings};
  // The RPC has committed booking and notification changes. Cache failure must
  // not invite a second write by reporting that confirmed appointment failed.
  for(const path of ["/staff/appointments","/bookings","/my-bookings",`/my-bookings/${input.bookingId}`,"/notifications"]){
    try{revalidatePath(path);}catch{console.error("Confirmed staff appointment cache refresh failed",{bookingId:input.bookingId,path});}
  }
  return {ok:true,timings};
}
