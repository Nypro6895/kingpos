import type { PostCommentPage, PostCommentTarget } from "@/types/post-comments";

// Reads use fetch so they do not wait behind the Server Action mutation queue.
export async function fetchPostCommentsPage(input: {
  commentId?: string | null;
  offset: number;
  pageSize: number;
  target: PostCommentTarget;
}): Promise<PostCommentPage> {
  const params = new URLSearchParams({
    sourceType: input.target.sourceType,
    sourceId: input.target.sourceId,
    offset: String(input.offset),
    pageSize: String(input.pageSize),
  });
  if (input.commentId) params.set("commentId", input.commentId);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const read = () => fetch(`/api/post-comments?${params}`, {
      cache: "no-store", credentials: "same-origin", signal: controller.signal,
    });
    // Safari can interrupt a read when returning to the app. Retry the GET once
    // within the same timeout; mutations continue to use explicit idempotent sends.
    let response: Response;
    try {
      response = await read();
    } catch (error) {
      if (controller.signal.aborted || !(error instanceof TypeError)) throw error;
      response = await read();
    }
    const page = await response.json();
    if (!response.ok || page.error) {
      throw new Error(page.error || "Comments could not be loaded. Please try again.");
    }
    return page as PostCommentPage;
  } catch (error) {
    if (controller.signal.aborted) throw new Error("The request took too long. Please try again.");
    // An obsolete native read is transport bookkeeping, not customer-facing
    // copy. Do not replay it across an account/route boundary or lose a draft.
    if (error && typeof error === "object" && "name" in error && error.name === "AbortError") throw new Error("Comments could not be loaded. Please try again.");
    if (error instanceof TypeError) throw new Error("Comments could not be loaded. Please try again.");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
