"use server";

import {
  cancelGuestBooking,
  createPublicBooking,
  loadGuestManageSlots,
  loadPublicBookingAvailabilityHints,
  loadPublicBookingSlots,
  rescheduleGuestBooking,
  type PublicBookingAvailabilityHint,
  type PublicBookingAvailabilityScope,
  type PublicBookingActionResult,
  type PublicBookingCreateInput,
  type PublicBookingSlot,
  type PublicBookingSlotRequest,
} from "@/lib/public-booking";
import { claimGuestBooking } from "@/lib/customer-bookings";
import { getCurrentKingUser } from "@/lib/users/current-user";
import { revalidatePath } from "next/cache";

export async function loadPublicBookingSlotsAction(input: {
  salonId: string;
  selection: PublicBookingSlotRequest;
}): Promise<PublicBookingSlot[]> {
  return loadPublicBookingSlots(input);
}

export async function loadPublicBookingAvailabilityHintsAction(input: {
  salonId: string;
  scopes: PublicBookingAvailabilityScope[];
  selection: PublicBookingSlotRequest;
}): Promise<PublicBookingAvailabilityHint[]> {
  return loadPublicBookingAvailabilityHints(input);
}

export async function createPublicBookingAction(
  input: PublicBookingCreateInput,
): Promise<PublicBookingActionResult> {
  const result = await createPublicBooking(input);

  if (result.ok) {
    revalidatePath(`/book/${input.salonId}`);
    revalidatePath("/bookings");
    revalidatePath("/my-bookings");
    revalidatePath("/notifications");
    if (result.bookingId) {
      revalidatePath(`/my-bookings/${result.bookingId}`);
    }
  }

  return result;
}

export async function loadGuestManageSlotsAction(input: {
  findEarliest?: boolean;
  date?: string | null;
  token: string;
}): Promise<PublicBookingSlot[]> {
  return loadGuestManageSlots(input);
}

export async function rescheduleGuestBookingAction(input: {
  startAt?: string | null;
  token: string;
}): Promise<PublicBookingActionResult> {
  const result = await rescheduleGuestBooking(input);

  if (result.ok) {
    revalidatePath(`/booking/manage/${input.token}`);
  }

  return result;
}

export async function cancelGuestBookingAction(input: {
  reason?: string | null;
  token: string;
}): Promise<PublicBookingActionResult> {
  const result = await cancelGuestBooking(input);

  if (result.ok) {
    revalidatePath(`/booking/manage/${input.token}`);
  }

  return result;
}

export async function claimGuestBookingAction(input: { token: string; expectedAccountId?: string }) {
  if (input.expectedAccountId && (await getCurrentKingUser())?.id !== input.expectedAccountId) {
    return { ok: false as const, code: "account_session_changed", message: "Your signed-in account changed. Reload this page before saving the appointment." };
  }
  const result = await claimGuestBooking(input);

  if (result.ok) {
    revalidatePath(`/booking/manage/${input.token}`);
    revalidatePath("/beauty");
    revalidatePath("/my-bookings");
    revalidatePath("/activity");
  }

  return result;
}
