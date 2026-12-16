import { NextResponse } from "next/server";
import { isSameOriginMutation } from "@/lib/request-origin";
import { handlePortableNativeCustomerRequest, PortableWorkstationError } from "@/lib/portable-workstation-server";

export async function POST(request: Request) {
  if (!isSameOriginMutation(request)) return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  const raw = await request.text();
  if (raw.length > 4096) return NextResponse.json({ error: "Native request is too large." }, { status: 413 });
  try { return NextResponse.json(await handlePortableNativeCustomerRequest(request, raw), { headers: { "Cache-Control": "no-store" } }); }
  catch (error) { return NextResponse.json({ error: error instanceof PortableWorkstationError ? error.message : "The Windows customer screen could not be prepared." }, { status: error instanceof PortableWorkstationError ? error.status : 503, headers: { "Cache-Control": "no-store" } }); }
}
