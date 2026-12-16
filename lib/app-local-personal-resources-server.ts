import { effectiveRequestOrigin, isSameOriginMutation } from "@/lib/request-origin";
import { loadPersonalQr } from "@/app/qr/actions";
import "server-only";
import {getAccountSavedPosts} from "./account-social";
import { getMyReviewsData } from "./customer-reviews";
import { createHash } from "node:crypto";
import { headers } from "next/headers";
import { getRequestBusinessContext } from "./request-business-context";
import { getExperienceContext } from "./experience-context";
import { getSelfBeautyProfilePage } from "./beauty";
import { getPostCommentViewer } from "./post-comments";
import { getCustomerBookingDetail, listCustomerBookings } from "./customer-bookings";
import { getSupabaseAuthUser } from "./supabase/server";
import { postBookingSelection } from "./post-booking-account";
import { loadNotificationPage, loadNotificationDigest } from "./notification-center";
import { getWorkspacePendingSummary } from "./workspace-pending";
import { GET as notificationGET, POST as notificationPOST } from "@/app/api/notifications/route";
import { GET as notificationPreviewGET } from "@/app/api/notifications/preview/route";
import { isNotificationPreviewRequestBinding, NOTIFICATION_PREVIEW_REQUEST_HEADER, NOTIFICATION_PREVIEW_ORIGIN_SCOPE_HEADER, NOTIFICATION_PREVIEW_VIEWER_HEADER } from "./notification-presentation";
import { POST as preferencesPOST } from "@/app/api/notifications/preferences/route";
import { POST as devicesPOST, DELETE as devicesDELETE } from "@/app/api/notifications/devices/route";
import { APP_LOCAL_PERSONAL_READS } from "./app-local-personal-metadata";
import type { AppLocalRead } from "./app-local-host";
import type { AppLocalHttpResponse } from "./app-local-http-client";
function fail(status:number,message:string):never{throw Object.assign(new Error(message),{status});}
async function authority(scope:string){
  if((await headers()).get("x-reylumi-auth-unavailable")==="1")fail(503,"Please reconnect and try again.");
  const context=await getRequestBusinessContext();if(!context.user)fail(401,"Please sign in again.");
  if(getExperienceContext(context).scope!==scope)fail(409,"Your workspace changed.");return context;
}
async function wire(response:Response):Promise<AppLocalHttpResponse>{return{status:response.status,headers:{"content-type":response.headers.get("content-type")??"application/json"},body:await response.text()};}
export async function readAppLocalPersonalResource(name:string,args:Record<string,unknown>,options:{scope:string;etag?:string;signal?:AbortSignal}):Promise<AppLocalRead|null>{
  if(!Object.hasOwn(APP_LOCAL_PERSONAL_READS,name))return null;
  const rule=APP_LOCAL_PERSONAL_READS[name as keyof typeof APP_LOCAL_PERSONAL_READS],allowed:readonly string[]=rule.argumentKeys;
  if(Object.entries(args).some(([key,value])=>!allowed.includes(key)||typeof value!=="string"||value.length>512))fail(400,"Invalid page filters.");
  if(name==="page.beauty"&&!postBookingSelection(args))fail(400,"Invalid appointment selection.");
  const context=await authority(options.scope);if(options.signal?.aborted)throw options.signal.reason;
  if(name==="http.notifications.preview"){
    const binding={id:args.requestId,originScope:args.originScope};
    if(typeof args.id!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(args.id)
      ||args.v!=="2"||!isNotificationPreviewRequestBinding(binding)||binding.originScope!==options.scope
      ||args.ifNoneMatch!==undefined&&(typeof args.ifNoneMatch!=="string"||!/^"[A-Za-z0-9_-]{1,96}"$/.test(args.ifNoneMatch)))fail(400,"Invalid notification request.");
    const forwarded=new Headers({[NOTIFICATION_PREVIEW_REQUEST_HEADER]:binding.id,[NOTIFICATION_PREVIEW_ORIGIN_SCOPE_HEADER]:binding.originScope});
    if(typeof args.ifNoneMatch==="string")forwarded.set("If-None-Match",args.ifNoneMatch);
    const url=new URL("/api/notifications/preview","https://reylumi.com");url.search=new URLSearchParams({id:args.id,v:"2"}).toString();
    const response=await notificationPreviewGET(new Request(url,{headers:forwarded,signal:options.signal}));
    const responseHeaders:Record<string,string>={};
    for(const key of["content-type","cache-control","vary","etag",NOTIFICATION_PREVIEW_VIEWER_HEADER,NOTIFICATION_PREVIEW_REQUEST_HEADER,NOTIFICATION_PREVIEW_ORIGIN_SCOPE_HEADER]){
      const value=response.headers.get(key);if(value!==null)responseHeaders[key]=value;
    }
    const data:AppLocalHttpResponse={status:response.status,headers:responseHeaders,body:await response.text()};
    if(options.signal?.aborted)throw options.signal.reason;
    // Always deliver this request's fresh inner proof, including an inner304.
    // Metadata disables native persistence; an outer304 would discard nonce/actor.
    const etag='"'+createHash("sha256").update(JSON.stringify(data)).digest("hex")+'"';
    return{schemaVersion:1,status:200,scope:options.scope,etag,updatedAt:Date.now(),data};
  }
  let data:unknown;
  if(name==="page.personal-qr"){
    const result=await loadPersonalQr(context.user!.id);
    if(!result.data)fail(503,result.error ?? "My QR could not be loaded.");
    data=result.data;
  }else if(name==="customer.reviews"){
    const reviews=await getMyReviewsData({page:Number(args.page??1),experienceId:typeof args.experience==="string"?args.experience:undefined});
    if(reviews.error)fail(503,reviews.error);
    data=reviews;
  }else if(name==="page.beauty"){
    const [profile,commentViewer,selected,favorites,authUser]=await Promise.all([getSelfBeautyProfilePage(),getPostCommentViewer(),typeof args.booking==="string"?getCustomerBookingDetail(args.booking):null,getAccountSavedPosts({limit:3}).catch(()=>null),getSupabaseAuthUser().catch(()=>null)]);
    if(!profile.ok)fail(profile.code==="sign_in_required"?401:503,"Your profile could not be loaded.");
    const exact=selected?.ok?selected.data:null;
    const upcoming=exact?null:await listCustomerBookings({scope:"upcoming",limit:1});
    if(upcoming&&!upcoming.ok)fail(503,"Your next appointment could not be loaded.");
    data={profile:profile.data,commentViewer,booking:exact??(upcoming?.ok?upcoming.data[0]:null)??null,favorites,bookingIsSaved:Boolean(exact),showPhoneVerification:authUser?.user_metadata.signup_context==="post_booking"&&!authUser.phone_confirmed_at};
  }else if(name==="page.notifications"){
    const filter=args.filter==="unread"?"unread":"all";
    const [feed,pending]=await Promise.all([
      args.digest ? loadNotificationDigest(String(args.digest)) : loadNotificationPage(context,{unread:filter==="unread"}),
      args.digest ? null : getWorkspacePendingSummary(context, "actions-only"),
    ]);
    data={initialFilter:filter,initialItems:feed.items,initialCursor:feed.cursor,initialError:"",digestId:args.digest,actionItems:pending?.previewItems.filter(item=>item.source!=="app") ?? []};

  }else{
    const url=new URL("/api/notifications","https://reylumi.com");url.search=new URLSearchParams(args as Record<string,string>).toString();
    // The named feed has already passed its existing scope authority above.
    // Select the account inbox internally, including for installed clients that
    // do not forward HTTP headers. Digest requests retain their original path.
    const inboxHeaders=url.searchParams.has("digest")?undefined:{"x-reylumi-inbox":"actor-v1"};
    data=await wire(await notificationGET(new Request(url,{signal:options.signal,headers:inboxHeaders})));
  }
  if(options.signal?.aborted)throw options.signal.reason;
  const etag='"'+createHash("sha256").update(JSON.stringify([options.scope,name,Object.entries(args).sort(),data])).digest("hex")+'"';
  return{schemaVersion:1,status:options.etag===etag?304:200,scope:options.scope,etag,updatedAt:Date.now(),...(options.etag===etag?{}:{data})};
}
export async function runAppLocalPersonalCommand(name:string,args:Record<string,unknown>,request:Request,scope:string){
  if(!["http.notifications.viewed","http.notifications.preferences.save","http.notifications.device.register","http.notifications.device.remove"].includes(name))return{handled:false};
  const origin=effectiveRequestOrigin(request);if(!isSameOriginMutation(request))fail(403,"Invalid origin.");
  await authority(scope);
  if(Object.keys(args).some(key=>key!=="input")||!args.input||typeof args.input!=="object"||Array.isArray(args.input)||JSON.stringify(args.input).length>16384)fail(400,"Invalid notifications.");
  const forwarded=new Headers({"Content-Type":"application/json",Origin:origin,Host:new URL(origin).host});const cookie=request.headers.get("cookie");if(cookie)forwarded.set("cookie",cookie);
  const device=name.startsWith("http.notifications.device."),remove=name==="http.notifications.device.remove",preferences=name==="http.notifications.preferences.save";
  const handler=device?(remove?devicesDELETE:devicesPOST):preferences?preferencesPOST:notificationPOST;
  return{handled:true,data:await wire(await handler(new Request(new URL(device?"/api/notifications/devices":preferences?"/api/notifications/preferences":"/api/notifications",origin),{method:remove?"DELETE":"POST",headers:forwarded,body:JSON.stringify(args.input)})))};
}
