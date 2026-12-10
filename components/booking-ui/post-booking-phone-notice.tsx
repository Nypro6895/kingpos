import { getSupabaseAuthUser } from "@/lib/supabase/server";
import { PostBookingPhoneNoticeView } from "./post-booking-phone-notice-view";

export async function PostBookingPhoneNotice({ returnPath }: { returnPath: string }) {
  const user = await getSupabaseAuthUser();
  if (!user || user.user_metadata.signup_context !== "post_booking" || user.phone_confirmed_at) return null;
  return <PostBookingPhoneNoticeView returnPath={returnPath} />;
}
