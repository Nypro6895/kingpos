import "server-only";

import { buildBookingPostHref } from "@/lib/booking-post-note";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { ContentBookingSourceType } from "@/types/content-booking";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

/** Resolve only public content, independently of a customer's account privileges. */
export async function resolveBookingPostHref(input: {
  salonId: string;
  contentId: string | null;
  sourceType: ContentBookingSourceType | null;
}): Promise<string | null> {
  if (!input.contentId || !input.sourceType || input.contentId.length !== 36 || input.salonId.length !== 36 || !UUID_PATTERN.test(input.contentId) || !UUID_PATTERN.test(input.salonId)) return null;
  const salonId = input.salonId.toLowerCase();
  const contentId = input.contentId.toLowerCase();
  const supabase = createSupabaseServerClient();
  if (!supabase) throw new Error("Original post lookup is unavailable.");

  if (input.sourceType === "salon_profile_look" || input.sourceType === "salon_profile_update") {
    const { data, error } = await supabase.rpc("get_public_seo_salon_post", {
      p_kind: input.sourceType === "salon_profile_look" ? "looks" : "updates",
      p_id: contentId,
    });
    if (error) throw new Error("Original post lookup failed.");
    const post = record(data);
    return post.salon_id === salonId
      ? buildBookingPostHref({ contentId, sourceType: input.sourceType })
      : null;
  }

  if (input.sourceType === "beauty_post") {
    const { data, error } = await supabase.rpc("get_public_explore_beauty_posts", {
      p_cursor_created_at: null,
      p_cursor_post_id: null,
      p_page_size: 1,
      p_post_id: contentId,
      p_profile_id: null,
    });
    if (error) throw new Error("Original post lookup failed.");
    const post = (Array.isArray(data) ? data : []).map(record).find(row => row.post_id === contentId && row.salon_id === salonId);
    return post && typeof post.profile_id === "string"
      ? buildBookingPostHref({ contentId, sourceType: input.sourceType, profileId: post.profile_id })
      : null;
  }

  return null;
}
