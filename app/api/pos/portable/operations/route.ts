import { isSameOriginMutation } from "@/lib/request-origin";
import { NextRequest, NextResponse } from "next/server";
import { replayPortableOperation, authorizePortableOperationRecovery } from "@/app/pos/portable/actions";
export async function POST(request: NextRequest) {
  if (!isSameOriginMutation(request)) return new NextResponse(null,{status:403});
  const text = await request.text();
  if (text.length > 128000) return new NextResponse(null,{status:413});
  let input;
  try { input = JSON.parse(text); } catch { return new NextResponse(null,{status:400}); }
  if (!input || !["receipt","attendance","booking","visit",...(input.action==='authorizeRecovery'?['draft']:[])].includes(input.kind) || typeof input.scope !== "string" ||
      !/^[0-9a-f-]{36}$/i.test(input.id ?? "") || !Number.isFinite(Date.parse(input.occurredAt)) ||
      !input.payload || typeof input.payload !== "object" || Array.isArray(input.payload) || (input.action!==undefined&&input.action!=='authorizeRecovery')) return new NextResponse(null,{status:400});
  if(input.action==='authorizeRecovery')return NextResponse.json(await authorizePortableOperationRecovery(input),{headers:{'Cache-Control':'no-store'}});
  return NextResponse.json(await replayPortableOperation(input),{headers:{"Cache-Control":"no-store"}});
}
