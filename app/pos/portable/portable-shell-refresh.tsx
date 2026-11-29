"use client";
import {useEffect,useState} from "react";
import {desktopDevice} from "@/lib/portable-device-storage";
import {createPortableWebUpdater,type PortableWebUpdateStatus} from "@/lib/portable-web-update";
import {usePortableWorkspaceState} from "./portable-workspace-state";
import {WorkspaceText} from "@/components/workspace-language";

export function PortableShellRefresh({deploymentId}:{deploymentId?:string}) {
 const workspace=usePortableWorkspaceState();const scope=workspace?.scope;
 const [status,setStatus]=useState<PortableWebUpdateStatus|null>(null);
 useEffect(()=>{
  const device=desktopDevice();if(!device?.offline?.prepareUpdate||!scope)return;
  const loaded=deploymentId||Array.from(document.scripts).map(s=>{try{return new URL(s.src).searchParams.get("dpl");}catch{return null;}}).find(Boolean);
  if(!loaded)return;
  let lastInput=Date.now(),active=true,preparedGeneration:string|null=null;const input=()=>{lastInput=Date.now();};
  const updater=createPortableWebUpdater({loadedDeployment:loaded,
   latest:async()=>{
    if(!navigator.onLine)return null;
    const response=await fetch("/api/experience/offline-assets",{cache:"no-store",signal:AbortSignal.timeout(10000)});
    if(!response.ok)return null;const value=await response.json();
    return typeof value.deploymentId==="string"&&/^[\w-]{1,64}$/.test(value.deploymentId)?value.deploymentId:null;
   },
   prepare:async expected=>{const result=await device.offline!.prepareUpdate!(scope,expected);preparedGeneration=result.deploymentId;return preparedGeneration===expected;},
   preparedDeployment:async()=>preparedGeneration,
   canApply:()=>{
    if(!active||!navigator.onLine||document.visibilityState!=="visible"||location.pathname!=="/pos/portable"||Date.now()-lastInput<15000||document.querySelector('dialog[open], [role="dialog"]'))return false;
    const focused=document.activeElement;
    if(focused instanceof HTMLElement && focused.matches('input,textarea,select,[contenteditable=true]') && ((focused instanceof HTMLInputElement||focused instanceof HTMLTextAreaElement||focused instanceof HTMLSelectElement)?focused.value.trim():focused.textContent?.trim()))return false;
    const detail={saved:false,busy:true,operationBusy:true};window.dispatchEvent(new CustomEvent("kingpos:desktop-flush",{detail}));
    return detail.saved&&!detail.busy&&!detail.operationBusy;
   },
   apply:()=>window.location.reload(),status:value=>{if(active)setStatus(value);}
  });
  const check=()=>{void updater.check();};
  const timer=setTimeout(check,20000),interval=setInterval(check,60000);
  for(const event of ["pointerdown","keydown","input"])window.addEventListener(event,input,true);
  window.addEventListener("online",check);
  return()=>{active=false;updater.stop();clearTimeout(timer);clearInterval(interval);window.removeEventListener("online",check);for(const event of ["pointerdown","keydown","input"])window.removeEventListener(event,input,true);};
 },[deploymentId,scope]);
 return status==="waiting"?<div className="portable-web-update-note" role="status"><WorkspaceText text="POS update downloaded. It will apply automatically when this checkout is empty and idle." /></div>:null;
}
