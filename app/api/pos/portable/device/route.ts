import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import {randomBytes} from 'node:crypto';
import { isSameOriginMutation } from '@/lib/request-origin';
export async function GET() {
  const store=await cookies();
  const device=store.get('kingpos-workspace-device')?.value;
  const secret=store.get('reylumi-portable-device-secret')?.value;
  return NextResponse.json({ok:Boolean(device&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(device)&&secret&&/^[a-f0-9]{64}$/.test(secret))},{headers:{'Cache-Control':'private, no-store'}});
}
export async function POST(request: Request) {
  const url=new URL(request.url);
  if(!isSameOriginMutation(request))return new NextResponse(null,{status:403});
  const response=NextResponse.json({ok:true},{headers:{'Cache-Control':'no-store'}});
  const existing=(await cookies()).get('kingpos-workspace-device')?.value;
  const secret=(await cookies()).get('reylumi-portable-device-secret')?.value;
  if(!existing||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(existing)) response.cookies.set('kingpos-workspace-device',crypto.randomUUID(),{httpOnly:true,sameSite:'lax',secure:url.protocol==='https:',path:'/',maxAge:31536000});
  if(!secret||!/^[a-f0-9]{64}$/.test(secret))response.cookies.set('reylumi-portable-device-secret',randomBytes(32).toString('hex'),{httpOnly:true,sameSite:'lax',secure:url.protocol==='https:',path:'/',maxAge:31536000});
  return response;
}
