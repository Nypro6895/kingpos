"use client";
import { getAppLocalHost } from "./app-local-host";
import type { AppLocalHttpResponse } from "./app-local-http-client";
import { isNotificationPreviewRequestBinding, NOTIFICATION_PREVIEW_REQUEST_HEADER, NOTIFICATION_PREVIEW_ORIGIN_SCOPE_HEADER } from "./notification-presentation";
export function installAppLocalPersonalHttpClient(scope:()=>string|undefined){
  if(typeof window==="undefined"||!getAppLocalHost().isNative)return()=>{};
  const original=window.fetch;
  const bridged:typeof fetch=async(input,init)=>{
    const request=input instanceof Request?input:undefined,value=request?.url??String(input),base=new URL(location.href);let url:URL;
    try{url=new URL(value,base);}catch{return original(input,init);}
    const notificationPath=url.pathname==="/api/notifications",previewPath=url.pathname==="/api/notifications/preview",preferencePath=url.pathname==="/api/notifications/preferences",devicePath=url.pathname==="/api/notifications/devices";
    if(!(notificationPath||previewPath||preferencePath||devicePath)||url.hash||url.username||url.password||!(url.origin==="https://reylumi.com"||url.protocol===base.protocol&&url.hostname===base.hostname&&url.port===base.port))return original(input,init);
    const identity=scope();if(!identity)throw new Error("Connect to verify your account.");
    const method=(init?.method??request?.method??"GET").toUpperCase(),host=getAppLocalHost(),signal=init?.signal??request?.signal;
    if(previewPath&&method!=="GET")return original(input,init);
    if(signal?.aborted)throw signal.reason;
    let result:AppLocalHttpResponse;
    if(method==="GET"&&previewPath){
      const headers=new Headers(init?.headers??request?.headers),binding={id:headers.get(NOTIFICATION_PREVIEW_REQUEST_HEADER),originScope:headers.get(NOTIFICATION_PREVIEW_ORIGIN_SCOPE_HEADER)};
      if([...url.searchParams].some(([key])=>!["id","v"].includes(key)||url.searchParams.getAll(key).length!==1)
        ||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(url.searchParams.get("id")??"")
        ||url.searchParams.get("v")!=="2"||!isNotificationPreviewRequestBinding(binding)||binding.originScope!==identity)throw new Error("Invalid notification request.");
      const etag=headers.get("if-none-match");if(etag&&(etag.length>512||/[\r\n]/.test(etag)))throw new Error("Invalid notification version.");
      const response=await host.read<AppLocalHttpResponse>("http.notifications.preview",{id:url.searchParams.get("id")!,v:"2",requestId:binding.id,originScope:binding.originScope,...(etag?{ifNoneMatch:etag}:{})},{scope:identity,signal:signal??undefined}).catch((error: unknown) => {
        // An outer named-read denial arrives before an inner HTTP response.
        // Preserve its status through the bounded GET without exposing a body.
        const status = (error as { status?: unknown } | null)?.status;
        if (signal?.aborted || identity !== scope() || typeof status !== "number" ||
            ![400, 401, 403, 404, 409].includes(status)) throw error;
        return { scope: identity, data: { status, body: "", headers: {} } };
      });
      // Keep the conditional result inside the named read envelope so its
      // fresh actor/nonce/scope proof headers survive native304 transport.
      if(response.scope!==identity||!response.data)throw new Error("Could not load this notification.");result=response.data;
    }else if(method==="GET"&&notificationPath){
      const allowed=new Set(["filter","limit","before","id","digest"]);if([...url.searchParams].some(([key,value])=>!allowed.has(key)||value.length>512||url.searchParams.getAll(key).length>1))throw new Error("Invalid notification filters.");
      const response=await host.read<AppLocalHttpResponse>("http.notifications.feed",Object.fromEntries(url.searchParams),{scope:identity,signal:signal??undefined});
      if(!response.data)throw new Error("Could not load notifications.");result=response.data;
    }else if(method==="GET"&&preferencePath&&!url.search){
      const response=await host.read<AppLocalHttpResponse>("http.notifications.preferences",{},{scope:identity,signal:signal??undefined});
      if(!response.data)throw new Error("Could not load notification settings.");result=response.data;
    }else if((method==="POST"||method==="DELETE"&&devicePath)&&!url.search){
      const text=typeof init?.body==="string"?init.body:request?await request.clone().text():"";if(text.length>16384)throw new Error("Invalid notifications.");
      const value=JSON.parse(text);if(signal?.aborted)throw signal.reason;
      // Marking an item read is never placed in a financial/offline retry queue.
      const command=devicePath?(method==="DELETE"?"http.notifications.device.remove":"http.notifications.device.register"):preferencePath?"http.notifications.preferences.save":"http.notifications.viewed";
      result=await host.command<AppLocalHttpResponse>(command,{input:value},{scope:identity});
    }else return original(input,init);
    if(signal?.aborted)throw signal.reason;
    if(identity!==scope())throw new Error("Your account has changed.");
    return new Response([204,205,304].includes(result.status)?null:result.body,{status:result.status,headers:result.headers});
  };
  window.fetch=bridged;return()=>{if(window.fetch===bridged)window.fetch=original;};
}
