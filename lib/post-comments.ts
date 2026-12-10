import { getCurrentBusinessContext } from "@/lib/current-context";
import { exploreCommentIdentity, commentIdentityKey } from "@/lib/explore-comment-identity";
import { assertAbuseRequest } from "@/lib/abuse-server";
import "server-only";

import { commentDisplayName } from "@/lib/comment-identity";
import { normalizeSalonProfileMediaPath, SALON_PROFILE_MEDIA_BUCKET } from "@/lib/salon-profile-media";
import {
  createAuthenticatedSupabaseServerClient,
  createSupabaseServerClient,
} from "@/lib/supabase/server";
import { getCurrentKingUser } from "@/lib/users/current-user";
import {
  POST_COMMENT_TARGET_TYPES,
  type PostComment,
  type PostCommentPage,
  type PostCommentTarget,
  type PostCommentTargetType,
  type PostCommentViewer,
} from "@/types/post-comments";
import type { KingUser } from "@/types/user";

export { POST_COMMENT_TARGET_TYPES };
export type {
  PostComment,
  PostCommentPage,
  PostCommentTarget,
  PostCommentTargetType,
  PostCommentViewer,
};

type CommentRow = {
  acting_role?: "personal" | "staff" | "salon" | null;
  acting_salon_id?: string | null;
  salon_name?: string | null;
  author_display_name: string | null;
  author_avatar_url?: string | null;
  author_user_id: string | null;
  beauty_post_id?: string | null;
  body: string;
  status?: string;
  created_at: string;
  edited_at?: string | null;
  id: string;
  is_salon_reply: boolean | null;
  look_id: string | null;
  parent_comment_id: string | null;
  reply_depth?: number | string | null;
  root_comment_id?: string | null;
  root_count?: number | string | null;
  salon_id: string | null;
  total_count?: number | string | null;
  updated_at: string;
  update_id: string | null;
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const POST_COMMENT_PAGE_SIZE = 10;
const MAX_POST_COMMENT_PAGE_SIZE = 24;

function cleanUuid(value: string | null | undefined) {
  const trimmed = value?.trim() ?? "";

  return UUID_PATTERN.test(trimmed) ? trimmed : null;
}

function cleanBody(value: string | null | undefined) {
  return value?.trim().replace(/\r\n/g, "\n") ?? "";
}

function cleanTitle(value: string | null | undefined) {
  return value?.trim().replace(/\s+/g, " ") || "this post";
}

function readCount(value: number | string | null | undefined) {
  if (typeof value === "number") {
    return Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
  }

  if (typeof value === "string") {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
  }

  return 0;
}

function normalizePageSize(value: number | null | undefined) {
  if (!value || !Number.isFinite(value)) {
    return POST_COMMENT_PAGE_SIZE;
  }

  return Math.max(1, Math.min(MAX_POST_COMMENT_PAGE_SIZE, Math.floor(value)));
}

function displayNameForUser(user: KingUser) {
  const fullName = [user.first_name, user.last_name]
    .filter(Boolean)
    .join(" ")
    .trim();

  return user.display_name?.trim() || fullName || "Reylumi customer";
}

export function isPostCommentTargetType(
  value: string | null | undefined,
): value is PostCommentTargetType {
  return POST_COMMENT_TARGET_TYPES.includes(value as PostCommentTargetType);
}

export function normalizePostCommentTarget(
  input: PostCommentTarget,
): PostCommentTarget | null {
  const sourceId = cleanUuid(input.sourceId);

  if (!sourceId || !isPostCommentTargetType(input.sourceType)) {
    return null;
  }

  return {
    profileId: cleanUuid(input.profileId ?? null),
    salonId: cleanUuid(input.salonId ?? null),
    sourceId,
    sourceType: input.sourceType,
    title: cleanTitle(input.title),
  };
}

export function emptyPostCommentPage(
  error: string | null = null,
): PostCommentPage {
  return {
    error,
    hasMore: false,
    items: [],
    nextOffset: null,
    rootCount: 0,
    totalCount: 0,
  };
}

function commentTargetColumns(target: PostCommentTarget) {
  return {
    beauty_post_id:
      target.sourceType === "beauty_post" ? target.sourceId : null,
    look_id:
      target.sourceType === "salon_profile_look" ? target.sourceId : null,
    update_id:
      target.sourceType === "salon_profile_update" ? target.sourceId : null,
  };
}

function commentTargetKey(target: PostCommentTarget) {
  return `${target.sourceType}:${target.sourceId}`;
}

function rowTargetType(row: CommentRow): PostCommentTargetType {
  if (row.beauty_post_id) {
    return "beauty_post";
  }

  return row.update_id ? "salon_profile_update" : "salon_profile_look";
}

function rowTargetId(row: CommentRow) {
  return row.beauty_post_id ?? row.update_id ?? row.look_id ?? "";
}

function mapCommentRow(row: CommentRow): PostComment {
  const targetType = rowTargetType(row);

  return {
    actingRole: row.acting_role ?? null,
    actingSalonId: row.acting_salon_id ?? null,
    salonName: row.salon_name ?? null,
    authorDisplayName: commentDisplayName({ authorName: row.author_display_name, isSalonReply: row.is_salon_reply === true, salonName: row.salon_name }),
    authorUserId: row.author_user_id,
    authorAvatarUrl: row.author_avatar_url ?? null,
    beautyPostId: row.beauty_post_id ?? null,
    body: row.body,
    moderationPending: row.status === "reported",
    createdAt: row.created_at,
    editedAt: row.edited_at ?? null,
    id: row.id,
    isSalonReply: row.is_salon_reply === true,
    lookId: row.look_id,
    parentCommentId: row.parent_comment_id,
    replyDepth: readCount(row.reply_depth),
    rootCommentId: row.root_comment_id ?? null,
    salonId: row.salon_id,
    targetId: rowTargetId(row),
    targetType,
    updatedAt: row.updated_at,
    updateId: row.update_id,
  };
}

async function getReadableSupabaseClient() {
  return (await createAuthenticatedSupabaseServerClient()) ?? createSupabaseServerClient();
}

export async function getPostCommentViewer(
  options: {
    canModerate?: boolean;
    canReplyAsSalon?: boolean;
  } = {},
): Promise<PostCommentViewer> {
  const user = await getCurrentKingUser();

  return {
    canModerate: options.canModerate === true,
    canReplyAsSalon: options.canReplyAsSalon === true,
    isAuthenticated: Boolean(user),
    userId: user?.id ?? null,
    identity: { name: user ? displayNameForUser(user) : "Guest", role: "personal", salonId: null, avatarUrl: user?.avatar_url ?? null },
  };
}

async function mapCommentRows(rows: CommentRow[]) {
  const client = createSupabaseServerClient();
  const names = new Map<string, string>();
  const readable = await getReadableSupabaseClient();
  // Resolve from the comment's immutable persona, never from the viewer or target salon.
  // This bounded RPC exposes only identities of readable comments, including for guests.
  if (readable && rows.length) {
    try {
      const batches = await Promise.all(Array.from({ length: Math.ceil(rows.length / 256) }, (_, index) =>
        readable.rpc("get_post_comment_identities", { p_comment_ids: rows.slice(index * 256, (index + 1) * 256).map(row => row.id) })));
      if (batches.every(batch => !batch.error && Array.isArray(batch.data))) {
        const data = batches.flatMap(batch => batch.data);
        const identities = new Map(data.map(identity => [identity.id, identity]));
        return rows.map(row => {
          const identity = identities.get(row.id);
          const avatarPath = normalizeSalonProfileMediaPath(identity?.salon_logo_path ?? identity?.staff_avatar_path);
          const avatar = avatarPath && client
            ? client.storage.from(SALON_PROFILE_MEDIA_BUCKET).getPublicUrl(avatarPath).data.publicUrl
            : identity?.author_avatar_url ?? null;
          return mapCommentRow({ ...row, ...(identity ?? {}), author_avatar_url: avatar });
        });
      }
    } catch {
      // A missing migration or temporary identity lookup failure must not hide comments.
    }
  }
  if (readable && rows.length) {
    const metadata = await readable.from("salon_profile_comments").select("id,acting_role,acting_salon_id").in("id", rows.map(row => row.id));
    const byId = new Map((metadata.data ?? []).map(row => [row.id, row]));
    rows = rows.map(row => ({ ...row, ...byId.get(row.id) }));
  }
  if (client) await Promise.all([...new Set(rows.filter(row => row.is_salon_reply && row.salon_id).map(row => row.salon_id!))].map(async id => {
    try {
      const { data, error } = await client.rpc("get_public_salon_profile", { target_salon_id: id });
      const name = !error && Array.isArray(data) ? data[0]?.salon_name : null;
      if (typeof name === "string" && name.trim()) names.set(id, name);
    } catch {
      // A profile lookup failure must not erase comments or expose the actor as the salon.
    }
  }));
  return rows.map(row => mapCommentRow({ ...row, salon_name: row.salon_id ? names.get(row.salon_id) : null }));
}

export async function loadPostCommentsPage(input: {
  commentId?: string | null;
  offset?: number | null;
  pageSize?: number | null;
  target: PostCommentTarget;
}): Promise<PostCommentPage> {
  const target = normalizePostCommentTarget(input.target);

  if (!target) {
    return emptyPostCommentPage("Comment target is not valid.");
  }

  const commentId = cleanUuid(input.commentId)?.toLowerCase() ?? null;
  if (input.commentId != null && !commentId) {
    return emptyPostCommentPage("Comment target is not valid.");
  }

  const supabase = await getReadableSupabaseClient();

  if (!supabase) {
    return emptyPostCommentPage("Comments are unavailable right now.");
  }

  const pageSize = normalizePageSize(input.pageSize);
  const offset =
    typeof input.offset === "number" && Number.isFinite(input.offset)
      ? Math.max(0, Math.floor(input.offset))
      : 0;
  const { data, error } = await supabase.rpc("get_public_post_comments", {
    p_limit: pageSize,
    p_offset: offset,
    p_target_id: target.sourceId,
    p_target_type: target.sourceType,
  });

  if (error) {
    console.error("Supabase load post comments failed", {
      code: error.code,
      details: error.details,
      hint: error.hint,
      message: error.message,
      target: commentTargetKey(target),
    });

    return emptyPostCommentPage("Comments could not be loaded.");
  }

  const rows = Array.isArray(data) ? (data as CommentRow[]) : [];
  const first = rows[0];
  const rootCount = readCount(first?.root_count);
  const totalCount = readCount(first?.total_count);
  const rootItems = rows.filter((row) => !row.parent_comment_id);
  const nextOffset = offset + rootItems.length;
  const hasMore = nextOffset < rootCount;

  // The supplemental branch must never advance the ordinary root cursor or
  // change its counts. Fetch it again on refresh so revoked content disappears.
  let focusedRows: CommentRow[] = [];
  if (commentId && offset === 0) {
    const focused = await supabase.rpc("get_public_post_comment_thread", {
      p_target_type: target.sourceType,
      p_target_id: target.sourceId,
      p_comment_id: commentId,
    });
    if (focused.error) return emptyPostCommentPage("Comments could not be loaded.");
    focusedRows = Array.isArray(focused.data) ? focused.data as CommentRow[] : [];
    if (!focusedRows.some(row => row.id === commentId)) return emptyPostCommentPage("Comment could not be found.");
  }
  const mergedRows = Array.from(new Map([...rows, ...focusedRows].map(row => [row.id, row])).values());

  return {
    error: null,
    hasMore,
    items: await mapCommentRows(mergedRows),
    nextOffset: hasMore ? nextOffset : null,
    rootCount,
    totalCount,
  };
}

async function countForTarget(
  target: PostCommentTarget,
  client?: Awaited<ReturnType<typeof getReadableSupabaseClient>>,
) {
  const normalized = normalizePostCommentTarget(target);
  const supabase = client === undefined ? await getReadableSupabaseClient() : client;

  if (!normalized || !supabase) {
    return 0;
  }

  const { data, error } = await supabase.rpc("count_public_post_comments", {
    p_target_id: normalized.sourceId,
    p_target_type: normalized.sourceType,
  });

  if (error) {
    return 0;
  }

  return readCount(data as number | string | null);
}

export async function getPostCommentCounts(targets: PostCommentTarget[]) {
  const normalizedTargets = targets
    .map(normalizePostCommentTarget)
    .filter((target): target is PostCommentTarget => Boolean(target));
  const uniqueTargets = Array.from(
    new Map(normalizedTargets.map((target) => [commentTargetKey(target), target])).values(),
  );
  const counts = new Map<string, number>();
  if (uniqueTargets.length === 0) return counts;
  const client = await getReadableSupabaseClient();

  await Promise.all(
    uniqueTargets.map(async (target) => {
      counts.set(commentTargetKey(target), await countForTarget(target, client));
    }),
  );

  return counts;
}

export function getPostCommentCount(
  counts: Map<string, number>,
  target: PostCommentTarget,
) {
  return counts.get(commentTargetKey(target)) ?? 0;
}

async function ensureCommentBelongsToTarget(input: {
  commentId: string;
  supabase: NonNullable<Awaited<ReturnType<typeof createAuthenticatedSupabaseServerClient>>>;
  target: PostCommentTarget;
}) {
  const columns = commentTargetColumns(input.target);
  let query = input.supabase
    .from("salon_profile_comments")
    .select("id, author_user_id, salon_id, look_id, update_id, beauty_post_id, parent_comment_id, root_comment_id, reply_depth")
    .eq("id", input.commentId);

  if (columns.look_id) {
    query = query.eq("look_id", columns.look_id);
  }

  if (columns.update_id) {
    query = query.eq("update_id", columns.update_id);
  }

  if (columns.beauty_post_id) {
    query = query.eq("beauty_post_id", columns.beauty_post_id);
  }

  const { data, error } = await query.maybeSingle<{
    author_user_id: string | null;
    beauty_post_id: string | null;
    id: string;
    look_id: string | null;
    parent_comment_id: string | null;
    reply_depth?: number | string | null;
    root_comment_id?: string | null;
    salon_id: string | null;
    update_id: string | null;
  }>();

  if (error || !data) {
    throw new Error("Comment could not be found.");
  }

  return data;
}

export async function createPostComment(input: {
  workspaceIdentityKey?: string;
  requestId?: string;
  asSalonReply?: boolean;
  body: string;
  parentCommentId?: string | null;
  target: PostCommentTarget;
}): Promise<{ comment: PostComment; totalCount: number }> {
  const target = normalizePostCommentTarget(input.target);
  const [supabase, user] = await Promise.all([
    createAuthenticatedSupabaseServerClient(),
    getCurrentKingUser(),
  ]);

  if (!target || !supabase || !user) {
    throw new Error("Sign in to comment.");
  }

  const body = cleanBody(input.body);

  if (!body) {
    throw new Error("Write a comment before posting.");
  }

  if (body.length > 1000) {
    throw new Error("Keep comments under 1000 characters.");
  }

  const parentCommentId = cleanUuid(input.parentCommentId ?? null);
  const requestId = input.requestId ? cleanUuid(input.requestId) : null;
  if (input.requestId && !requestId) throw new Error("Comment request is not valid.");
  const persona = input.workspaceIdentityKey ? exploreCommentIdentity(await getCurrentBusinessContext()) : null;
  if (persona && commentIdentityKey(persona) !== input.workspaceIdentityKey) throw new Error("Your commenting identity changed. Refresh before posting.");
  if (requestId) {
    const { data: existing, error: readError } = await supabase
      .from("salon_profile_comments")
      .select("id, salon_id, look_id, update_id, beauty_post_id, parent_comment_id, root_comment_id, reply_depth, author_user_id, author_display_name, body, is_salon_reply, status, created_at, updated_at, edited_at, acting_role, acting_salon_id")
      .eq("id", requestId).eq("author_user_id", user.id).maybeSingle<CommentRow>();
    if (readError) throw new Error("Comment could not be checked. Please try again.");
    if (existing) {
      if (rowTargetType(existing) === target.sourceType && rowTargetId(existing) === target.sourceId &&
          existing.body === body && existing.parent_comment_id === parentCommentId &&
          Boolean(existing.is_salon_reply) === (!persona && input.asSalonReply === true) &&
          (existing.acting_role ?? null) === (persona?.role ?? null) &&
          (existing.acting_salon_id ?? null) === (persona?.salonId ?? null)) {
        return { comment: (await mapCommentRows([existing]))[0], totalCount: await countForTarget(target) };
      }
      throw new Error("This comment request has already been used. Refresh the thread before continuing.");
    }
  }
  await assertAbuseRequest("comment");
  const insertPayload = {
    ...(persona ? { acting_role: persona.role, acting_salon_id: persona.salonId } : {}),
    ...(requestId ? { id: requestId } : {}),
    author_display_name: persona?.name ?? displayNameForUser(user),
    author_user_id: user.id,
    body,
    is_salon_reply: !persona && input.asSalonReply === true,
    parent_comment_id: parentCommentId,
    salon_id: target.salonId ?? null,
    status: "visible",
    ...commentTargetColumns(target),
  };

  const { data, error } = await supabase
    .from("salon_profile_comments")
    .insert(insertPayload)
    .select(
      "id, salon_id, look_id, update_id, beauty_post_id, parent_comment_id, root_comment_id, reply_depth, author_user_id, author_display_name, body, is_salon_reply, status, created_at, updated_at, edited_at, acting_role, acting_salon_id",
    )
    .single<CommentRow>();

  if (error?.code === "23505" && requestId) {
    const { data: existing, error: readError } = await supabase
      .from("salon_profile_comments")
      .select("id, salon_id, look_id, update_id, beauty_post_id, parent_comment_id, root_comment_id, reply_depth, author_user_id, author_display_name, body, is_salon_reply, status, created_at, updated_at, edited_at, acting_role, acting_salon_id")
      .eq("id", requestId)
      .eq("author_user_id", user.id)
      .maybeSingle<CommentRow>();
    if (!readError && existing && rowTargetType(existing) === target.sourceType &&
        rowTargetId(existing) === target.sourceId && existing.body === body &&
        existing.parent_comment_id === parentCommentId &&
        Boolean(existing.is_salon_reply) === (!persona && input.asSalonReply === true) &&
        (existing.acting_role ?? null) === (persona?.role ?? null) && (existing.acting_salon_id ?? null) === (persona?.salonId ?? null)) {
      return { comment: (await mapCommentRows([existing]))[0], totalCount: await countForTarget(target) };
    }
    throw new Error("This comment request has already been used. Refresh the thread before continuing.");
  }

  if (error || !data) {
    console.error("Supabase create post comment failed", {
      code: error?.code,
      details: error?.details,
      hint: error?.hint,
      message: error?.message,
      target: commentTargetKey(target),
      userId: user.id,
    });
    throw new Error(error?.message ?? "Comment could not be posted.");
  }

  return {
    comment: (await mapCommentRows([data]))[0],
    totalCount: await countForTarget(target),
  };
}

export async function updatePostComment(input: {
  body: string;
  commentId: string;
  target: PostCommentTarget;
}): Promise<{ comment: PostComment; totalCount: number }> {
  const target = normalizePostCommentTarget(input.target);
  const commentId = cleanUuid(input.commentId);
  const [supabase, user] = await Promise.all([
    createAuthenticatedSupabaseServerClient(),
    getCurrentKingUser(),
  ]);

  if (!target || !commentId || !supabase || !user) {
    throw new Error("Sign in to edit this comment.");
  }

  const body = cleanBody(input.body);

  if (!body) {
    throw new Error("Write a comment before saving.");
  }

  if (body.length > 1000) {
    throw new Error("Keep comments under 1000 characters.");
  }

  const current = await ensureCommentBelongsToTarget({
    commentId,
    supabase,
    target,
  });

  if (current.author_user_id !== user.id) {
    throw new Error("Only the author can edit this comment.");
  }

  await assertAbuseRequest("comment");
  const { data, error } = await supabase
    .from("salon_profile_comments")
    .update({ body })
    .eq("id", commentId)
    .select(
      "id, salon_id, look_id, update_id, beauty_post_id, parent_comment_id, root_comment_id, reply_depth, author_user_id, author_display_name, body, is_salon_reply, status, created_at, updated_at, edited_at, acting_role, acting_salon_id",
    )
    .single<CommentRow>();

  if (error || !data) {
    throw new Error(error?.message ?? "Comment could not be saved.");
  }

  return {
    comment: (await mapCommentRows([data]))[0],
    totalCount: await countForTarget(target),
  };
}

export async function deletePostComment(input: {
  commentId: string;
  target: PostCommentTarget;
}): Promise<{ totalCount: number }> {
  const target = normalizePostCommentTarget(input.target);
  const commentId = cleanUuid(input.commentId);
  const [supabase, user] = await Promise.all([
    createAuthenticatedSupabaseServerClient(),
    getCurrentKingUser(),
  ]);

  if (!target || !commentId || !supabase || !user) {
    throw new Error("Sign in to delete this comment.");
  }

  const current = await ensureCommentBelongsToTarget({
    commentId,
    supabase,
    target,
  });

  if (current.author_user_id !== user.id) {
    throw new Error("Only the author can delete this comment.");
  }

  const { error } = await supabase
    .from("salon_profile_comments")
    .update({ status: "deleted" })
    .eq("id", commentId);

  if (error) {
    throw new Error(error.message);
  }

  return {
    totalCount: await countForTarget(target),
  };
}

export async function hidePostComment(input: {
  commentId: string;
  target: PostCommentTarget;
}): Promise<{ totalCount: number }> {
  const target = normalizePostCommentTarget(input.target);
  const commentId = cleanUuid(input.commentId);
  const supabase = await createAuthenticatedSupabaseServerClient();

  if (!target || !commentId || !supabase) {
    throw new Error("Sign in to update this comment.");
  }

  await ensureCommentBelongsToTarget({
    commentId,
    supabase,
    target,
  });

  const { error } = await supabase
    .from("salon_profile_comments")
    .update({ status: "hidden" })
    .eq("id", commentId);

  if (error) {
    throw new Error(error.message);
  }

  return {
    totalCount: await countForTarget(target),
  };
}
