import { NextResponse, type NextRequest } from "next/server";
import { EXPLORE_REQUEST_ID_HEADER } from "@/lib/explore-error-diagnostics";
export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.set(EXPLORE_REQUEST_ID_HEADER, crypto.randomUUID());
  return NextResponse.next({ request: { headers } });
}
