import "server-only";
import { createAuthenticatedSupabaseServerClient } from "@/lib/supabase/server";
import { getAppNotificationScopeForContext } from "@/lib/workspace-pending";
import type { CurrentBusinessContext } from "@/lib/current-context";
import { appNotificationToFeedItem } from "@/lib/notification-feed-items";
import { getSalonProfileMediaUrl } from "@/lib/salon-profile";
import { getBeautyMediaPublicUrl } from "@/lib/beauty-media";
import { getSupabaseConfig } from "@/lib/supabase/server";
import type { AppNotification, AppNotificationQueryScope } from "@/lib/app-notifications";
export type NotificationCursor = { at: string; id: string };
export async function loadNotificationDigest(id: string) {
  const client = await createAuthenticatedSupabaseServerClient();
  if (!client || !/^[0-9a-f-]{36}$/i.test(id)) throw Error("This summary is no longer available.");
  const { data, error } = await client.rpc("notification_digest_feed", { p_id: id });
  if (error || !Array.isArray(data?.items)) throw Error("This summary could not be loaded.");
  const rows = data.items as AppNotification[];
  return { items: rows.map(row => appNotificationToFeedItem(row)), unreadCount: rows.filter(row => !row.read_at).length, cursor: null };
}
export async function loadNotificationPage(
  context: CurrentBusinessContext,
  input: { cursor?: NotificationCursor; unread?: boolean; limit?: number; strictSalonScope?: boolean } = {},
) {
  const client = await createAuthenticatedSupabaseServerClient();
  if (!context.user || !client) throw new Error("Please sign in again.");
  return readFeedPage(client, getAppNotificationScopeForContext(context), input);
}

type InboxClient = NonNullable<Awaited<ReturnType<typeof createAuthenticatedSupabaseServerClient>>>;

// The bell and inbox use the actor-wide notification_feed. Do not use this
// projection for Today, which deliberately filters a specific managed salon.
export async function readAccountNotificationPage(
  client: InboxClient,
  input: { cursor?: NotificationCursor; unread?: boolean; limit: number },
) {
  return readFeedPage(client, { recipientKind: "customer" }, input);
}

async function readFeedPage(client: InboxClient, scope: AppNotificationQueryScope,
  input: { cursor?: NotificationCursor; unread?: boolean; limit?: number; strictSalonScope?: boolean }) {
  const limit = Math.min(Math.max(input.limit ?? 10, 1), 50);
  if(input.strictSalonScope&&(!scope.salonId||scope.recipientKind!=="owner_manager"))throw new Error("Salon notification access required.");
  let cursor=input.cursor;
  let data:{items?:AppNotification[];unreadCount?:unknown}|null=null;
  let rows:AppNotification[]=[];
  for(let page=0;page<20;page++){
  const response = await client.rpc("notification_feed", {
    p_kind: scope.recipientKind as string,
    p_salon: scope.salonId ?? null,
    p_account: scope.accountId ?? null,
    p_unread: input.unread ?? false,
    p_before: cursor?.at ?? null,
    p_before_id: cursor?.id ?? null,
    p_limit: input.strictSalonScope?51:limit + 1,
  });
  if (response.error||!Array.isArray(response.data?.items)) throw new Error("Could not load notifications. Please try again.");
  data=response.data;
  const raw=response.data.items as AppNotification[];
  if(!input.strictSalonScope){rows=raw;break;}
  // The shared feed is actor-wide. Owner Today deliberately retains its earlier
  // strict salon/recipient scope, after the same suppression used by the badge.
  rows.push(...raw.filter(row=>row.salon_id===scope.salonId&&row.recipient_kind==="owner_manager"&&(!input.unread||!row.read_at)));
  if(rows.length>limit||raw.length<51)break;
  const last=raw.at(-1);
  if(page===19||!last||!Number.isFinite(Date.parse(last.created_at))||cursor&&cursor.at===last.created_at&&cursor.id===last.id)throw new Error("Salon notifications could not be fully checked. Please retry.");
  cursor={at:last.created_at,id:last.id};
  }
  const visible = rows.slice(0, limit);
  const last = visible.at(-1);
  const thumbnails = await loadThumbnails(client, visible);
  return {
    items: visible.map((row, index) => {
      const thumbnail_url = thumbnails[index];
      return appNotificationToFeedItem(thumbnail_url ? { ...row, thumbnail_url } : row);
    }),
    unreadCount: Number(data?.unreadCount ?? 0),
    cursor:
      rows.length > limit && last ? { at: last.created_at, id: last.id } : null,
  };
}

// One authorized lookup per media table on this page. A missing, private or
// malformed media reference cannot suppress the notification itself.
async function loadThumbnails(client: InboxClient, rows: AppNotification[]) {
  const refs = rows.map(row => {
    const href = row.href.split(/[?#]/)[0];
    const match = href.match(/\/(looks|updates|posts)\/([0-9a-f-]{36})$/i);
    const request = row.notification_type === "beauty_salon_publication_request"
      ? row.event_key?.match(/^beauty_salon_publication_request:([0-9a-f-]{36}):/i) : null;
    const id = (match?.[2] ?? request?.[1])?.toLowerCase();
    if (!id || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) return null;
    return { type: match?.[1].toLowerCase() ?? "posts", id };
  });
  const urls = new Map<string, string | null>();
  await Promise.all((["posts", "looks", "updates"] as const).map(async type => {
    const ids = [...new Set(refs.flatMap(ref => ref?.type === type ? [ref.id] : []))];
    if (!ids.length) return;
    if (type === "posts") {
      const config = getSupabaseConfig();
      if (!config) return;
      const { data } = await client.from("beauty_post_media").select("post_id,object_path")
        .in("post_id", ids).order("display_order").limit(ids.length === 1 ? 1 : 1000);
      for (const row of data ?? []) {
        const key = type + ":" + row.post_id;
        if (!urls.has(key)) urls.set(key, getBeautyMediaPublicUrl({ path: row.object_path, supabaseUrl: config.supabaseUrl }));
      }
    } else {
      const { data } = await client.from(type === "looks" ? "salon_profile_looks" : "salon_profile_updates")
        .select("id,media_path").in("id", ids);
      for (const row of data ?? []) urls.set(type + ":" + row.id, getSalonProfileMediaUrl(row.media_path));
    }
  }));
  return refs.map(ref => ref ? urls.get(ref.type + ":" + ref.id) : undefined);
}
