import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

export type BookingAvailabilityLine = { serviceId: string; staffId?: string | null; parentServiceId?: string | null };
export type BookingAvailabilitySlot = {
  startLocal: string; startAt: string; endAt: string;
  lines: Array<{serviceId: string; staffId: string; startAt: string; endAt: string; staffName?: string; durationMinutes?: number; bufferMinutes?:number;price?: number}>;
};
export type BookingAvailabilityResult = {
  timezone: string; checkedAt: string; slots: BookingAvailabilitySlot[];
  requested?: BookingAvailabilitySlot | null;
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function readBookingAvailability(input: {
  supabase: SupabaseClient; salonId: string; date: string; lines: BookingAvailabilityLine[];
  ignoreBookingId?: string | null; requestedStartAt?: string | null;
}): Promise<BookingAvailabilityResult> {
  if (!uuid.test(input.salonId) || !/^\d{4}-\d{2}-\d{2}$/.test(input.date)
    || !input.lines.length || input.lines.length > 20
    || input.lines.some(line => !uuid.test(line.serviceId) || (line.staffId && !uuid.test(line.staffId)) || (line.parentServiceId && !uuid.test(line.parentServiceId)))
    || (input.ignoreBookingId && !uuid.test(input.ignoreBookingId))) throw new Error("Choose valid services, professionals and a date.");
  const {data,error} = await input.supabase.rpc("read_booking_availability", {
    p_salon: input.salonId, p_date: input.date,
    p_lines: input.lines.map(line => ({serviceId:line.serviceId,staffId:line.staffId||null,parentServiceId:line.parentServiceId||null})),
    p_ignore_booking: input.ignoreBookingId ?? null, p_requested_start: input.requestedStartAt ?? null,
  });
  if (error) throw new Error(error.message);
  if (!data || typeof data.timezone !== "string" || typeof data.checkedAt !== "string" || !Array.isArray(data.slots)) throw new Error("Could not verify appointment availability. Try again.");
  return data as BookingAvailabilityResult;
}
