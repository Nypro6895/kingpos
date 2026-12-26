import { NextRequest, NextResponse } from "next/server";
import { getCurrentPlatformAdminContext } from "@/lib/platform-admin/auth";
import { callPlatformAdminRpc } from "@/lib/platform-admin/rpc";
import { assertUuid } from "@/lib/platform-admin/validation";
import { canReadListing, isListingSource, type ListingContext } from "../model";

const headers = { "Cache-Control": "private, no-store" };
function failure(status: number, error: string) {
  return NextResponse.json({ error }, { status, headers });
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const source = params.get("source");
  const page = Number(params.get("page") ?? 1);
  const id = params.get("id");
  if (!isListingSource(source) || !Number.isSafeInteger(page) || page < 1 || page > 100000) {
    return failure(400, "Invalid listing request.");
  }
  try { assertUuid(id); } catch { return failure(400, "Invalid record ID."); }
  try {
    const actor = await getCurrentPlatformAdminContext();
    if (!actor || !canReadListing(source, actor.permissions)) return failure(403, "Access denied.");
    const data = await callPlatformAdminRpc<ListingContext>("get_admin_listing_review", {
      p_source: source, p_source_id: id, p_page: page,
    });
    if (!data || !Array.isArray(data.items) || !Array.isArray(data.history)) {
      return failure(503, "Listing details are unavailable.");
    }
    return NextResponse.json(data, { headers });
  } catch {
    return failure(503, "Listing details could not be loaded. Please retry.");
  }
}
