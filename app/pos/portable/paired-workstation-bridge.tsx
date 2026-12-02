"use client";

import { useEffect } from "react";
import { workstationChanged, workstationRequest } from "@/lib/portable-workstation-client";
import type { PortableWorkstationSession } from "@/types/portable-workstation";
import {usePortableWorkspaceState} from './portable-workspace-state';
import {WorkspaceText} from '@/components/workspace-language';

/** Session lifecycle only. The desk owns its original durable cart and callbacks. */
export function PairedWorkstationBridge() {
  const workspace=usePortableWorkspaceState();
  const scope=workspace?.scope,generation=workspace?.enrollmentGeneration;
  useEffect(() => {
    if(!scope||!generation)return;
    const expectedStaff={keyId:scope.split(':')[1],generation};
    let active=true,checking=false,denied=false;
    const retire=()=>{
      if(!active||denied)return;
      denied=true;
      window.dispatchEvent(new Event('kingpos:portable-lock'));
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign('/pos/portable');
    };
    const check=async()=>{
      if(!active||denied||checking||!navigator.onLine||document.visibilityState!=="visible")return;
      checking=true;
      try{
        const state=await workstationRequest<PortableWorkstationSession>(undefined,"staff",undefined,expectedStaff);
        if(active&&(state.role!=="staff"||!state.current||state.idSession?.keyId!==expectedStaff.keyId||state.idSession.generation!==expectedStaff.generation)){
          // Revocation removes authority, never local pending receipts.
          // A full reload also drops retained authenticated panels and workers.
          retire();
        }
      }catch(error){if((error as {status?:number}).status===401)retire();/* A network failure keeps offline work on its original device. */}
      finally{checking=false;}
    };
    const lock = () => { if(!denied)void workstationRequest({ action: "heartbeat", online: false },'staff',undefined,expectedStaff).catch(() => {}); };
    const resume = () => { if (!denied&&document.visibilityState === "visible") {workstationChanged();void check();} };
    const admission=setInterval(()=>void check(),10000);
    window.addEventListener("kingpos:portable-lock", lock);
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online",resume);
    void check();
    return () => { active=false;clearInterval(admission);window.removeEventListener("online",resume);window.removeEventListener("kingpos:portable-lock", lock); document.removeEventListener("visibilitychange", resume); };
  }, [scope,generation]);
  return workspace&&!generation?<p role="status"><WorkspaceText text="Sign in again to connect this POS and customer screen."/></p>:null;
}
