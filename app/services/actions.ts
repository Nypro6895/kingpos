"use server";
import { after } from "next/server";
import { broadcastPosStaffChange } from "@/lib/pos-staff-realtime-server";
import { withSettingsTarget } from "@/lib/settings-target-context";


import { validateServiceConfig } from "@/lib/service-contract";
import { saveServiceConfigurations } from "@/lib/services";
import type {
  SaveServiceConfigsResult,
  ServiceConfigInput,
  ServiceOrderChange,
} from "@/types/service";
import { revalidatePath } from "next/cache";
import { getCurrentBusinessContext } from "@/lib/current-context";

function failedServiceResult(
  inputs: ServiceConfigInput[],
  message: string,
): SaveServiceConfigsResult {
  const serviceErrors = Object.fromEntries(
    inputs
      .map((input) => input.serviceId)
      .filter((serviceId): serviceId is string => Boolean(serviceId))
      .map((serviceId) => [serviceId, message]),
  );

  return {
    message,
    ok: false,
    ...(Object.keys(serviceErrors).length > 0 ? { serviceErrors } : {}),
  };
}

function revalidateServiceConsumers(salonId: string) {
  after(()=>broadcastPosStaffChange(salonId,"catalog"));
  revalidatePath("/services");
  revalidatePath("/bookings");
  revalidatePath("/salon-profile");
  revalidatePath("/explore");
  revalidatePath(`/book/${salonId}`);
}

export async function saveServiceConfigsAction(
  inputs: ServiceConfigInput[],
  expectedSalonId?: string,
  order?: ServiceOrderChange,
): Promise<SaveServiceConfigsResult> {
 return withSettingsTarget(expectedSalonId, async () => {
  if (!Array.isArray(inputs) || (!order && inputs.length === 0) || inputs.length > 100) {
    return {
      message: "Choose between 1 and 100 service drafts to save.",
      ok: false,
    };
  }

  if (order && (!Array.isArray(order.expected) || !Array.isArray(order.next) ||
    order.expected.length > 10000 || order.next.length > 10000)) {
    return failedServiceResult(inputs, "Invalid service order.");
  }

  for (const input of inputs) {
    const validation = validateServiceConfig(input);

    if (!validation.valid) {
      return failedServiceResult(
        inputs,
        Object.values(validation.fieldErrors)[0] ??
          "Review the highlighted service fields.",
      );
    }
  }

  try {
    if (expectedSalonId && (await getCurrentBusinessContext()).salonId !== expectedSalonId) throw new Error("The selected salon changed. Reload services before saving.");
    const result = await saveServiceConfigurations(inputs, order);
    revalidateServiceConsumers(result.salonId);

    return {
      message: order ? "Services and booking order saved." :
        inputs.length === 1
          ? "Service saved."
          : `${inputs.length} services saved.`,
      ok: true,
      serviceIds: result.serviceIds,
    };
  } catch (error) {
    return failedServiceResult(
      inputs,
      error instanceof Error ? error.message : "Services could not be saved.",
    );
  }

 }, "manage");
}

export async function createServiceAction(
  input: Omit<ServiceConfigInput, "serviceId">,
  expectedSalonId?: string,
): Promise<SaveServiceConfigsResult> {
  return saveServiceConfigsAction([
    {
      ...input,
      onlineBookingEnabled:
        input.isActive && input.onlineBookingEnabled,
      serviceId: null,
    },
  ], expectedSalonId);
}

/** Create a real booking staff record without requiring the service draft to be saved. */
export async function createServiceBookingStaffAction(displayName: string, expectedSalonId?: string) {
 return withSettingsTarget(expectedSalonId, async () => {
  try {
   const context = await getCurrentBusinessContext();
   const { requirePermission } = await import("@/lib/permissions");
   await requirePermission("services.manage", context);
   if (expectedSalonId && context.salonId !== expectedSalonId) throw new Error("The selected salon changed. Reload services before saving.");
   const name = typeof displayName === "string" ? displayName.trim() : "";
   if (!name || name.length > 120) throw new Error("Enter a staff display name of 1–120 characters.");
   const { createStaff } = await import("@/lib/staff");
   // createStaff enforces staff.manage separately. This action sends no invitation.
   const member = await createStaff({display_name:name,is_active:true,online_booking_enabled:true,pos_enabled:false,salon_profile_content_posting_enabled:false});
   revalidatePath("/services");revalidatePath("/staff");revalidatePath("/settings");
   return {ok:true as const,staff:{id:member.id,displayName:member.display_name,isActive:member.is_active,onlineBookingEnabled:member.online_booking_enabled,bookingReady:member.is_active && member.online_booking_enabled,avatarPath:null,avatarUrl:null}};
  } catch (error) {
   return {ok:false as const,error:error instanceof Error ? error.message : "Could not create staff. Try again."};
  }
 }, "manage");
}

export async function uploadServiceImageAction(form: FormData, expectedSalonId?: string) {
 return withSettingsTarget(expectedSalonId,async()=>{
  try{
   const context=await getCurrentBusinessContext();const {requirePermission}=await import("@/lib/permissions");await requirePermission("services.manage",context);
   if(!context.salonId || (expectedSalonId && context.salonId!==expectedSalonId))throw new Error("Choose the service salon before uploading.");
   const file=form.get("image");if(!(file instanceof File))throw new Error("Choose a service photo.");
   if(file.size>10*1024*1024)throw new Error("Choose an image under 10 MB.");
   const {normalizeServiceImage}=await import("@/lib/normalize-service-image");const data=await normalizeServiceImage(new Uint8Array(await file.arrayBuffer()));
   const {createAuthenticatedSupabaseServerClient}=await import("@/lib/supabase/server");const supabase=await createAuthenticatedSupabaseServerClient();if(!supabase)throw new Error("Sign in before uploading.");
   const path=`${context.salonId}/${crypto.randomUUID()}.webp`;
   const {error}=await supabase.storage.from("service-images").upload(path,data,{contentType:"image/webp",cacheControl:"31536000",upsert:false});if(error)throw new Error(error.message);
   return {ok:true as const,path};
  }catch(error){return {ok:false as const,error:error instanceof Error?error.message:"Could not upload the image."};}
 },"manage");
}
