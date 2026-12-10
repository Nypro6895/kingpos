import type { ContentBookingSourceType } from "@/types/content-booking";

const POST_UUID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
const UUID_PATTERN = new RegExp(`^${POST_UUID}$`);
const POST_HREF_PATTERN = new RegExp(
  `^https://reylumi\\.com/(?:explore/posts/(?:looks|updates)/${POST_UUID}|explore/beauty/${POST_UUID}/posts/${POST_UUID})$`,
);

/** Keep customer-written URLs as text unless they are a canonical Reylumi post. */
export function canonicalBookingPostHref(value: string): string | null {
  return value.match(POST_HREF_PATTERN)?.[0] === value ? value : null;
}

export function buildBookingPostHref(input: {
  contentId: string;
  sourceType: ContentBookingSourceType;
  profileId?: string | null;
}): string | null {
  if (input.contentId.length !== 36 || !UUID_PATTERN.test(input.contentId)) return null;
  const contentId = input.contentId.toLowerCase();
  if (input.sourceType === "salon_profile_look" || input.sourceType === "salon_profile_update") {
    const kind = input.sourceType === "salon_profile_look" ? "looks" : "updates";
    return `https://reylumi.com/explore/posts/${kind}/${contentId}`;
  }
  if (input.sourceType === "beauty_post" && input.profileId?.length === 36 && UUID_PATTERN.test(input.profileId)) {
    return `https://reylumi.com/explore/beauty/${input.profileId.toLowerCase()}/posts/${contentId}`;
  }
  return null;
}

export function appendBookingPostNote(
  publicNotes: string | null | undefined,
  postHref: string | null,
): string | null {
  const notes = publicNotes?.trim() || null;
  const href = postHref ? canonicalBookingPostHref(postHref) : null;
  if (!href || notes?.split(/\s+/u).includes(href)) return notes;
  return [notes, `Booked from post: ${href}`].filter(Boolean).join("\n\n");
}
