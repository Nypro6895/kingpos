import { NextResponse } from "next/server";
import { portableGetWaitingQueue } from "@/app/pos/portable/actions";
export async function GET(request: Request) {
  const protocol=new URL(request.url).searchParams.get("protocol")==="2" ? 2 : 1;
  const result = await portableGetWaitingQueue(protocol);
  return NextResponse.json(result, { status: result.ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
