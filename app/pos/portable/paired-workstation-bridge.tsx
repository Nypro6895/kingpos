"use client";

import { useEffect } from "react";
import { workstationChanged, workstationRequest } from "@/lib/portable-workstation-client";
import type { PortableWorkstationSession } from "@/types/portable-workstation";

/** Session lifecycle only. The desk owns its original durable cart and callbacks. */
export function PairedWorkstationBridge() {
  useEffect(() => {
    let active=true,checking=false;
    const check=async()=>{
      if(!active||checking||!navigator.onLine||document.visibilityState!=="visible")return;
      checking=true;
      try{
        const state=await workstationRequest<PortableWorkstationSession>(undefined,"staff");
        if(active&&(state.role!=="staff"||!state.current)){
          window.dispatchEvent(new Event("kingpos:portable-lock"));
          // Revocation removes authority, never local pending receipts.
          // A full reload also drops retained authenticated panels and workers.
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination
          window.location.assign("/pos/portable");
        }
      }catch{/* A network failure keeps offline work on its original device. */}
      finally{checking=false;}
    };
    const lock = () => { void workstationRequest({ action: "heartbeat", online: false }).catch(() => {}); };
    const resume = () => { if (document.visibilityState === "visible") {workstationChanged();void check();} };
    const admission=setInterval(()=>void check(),10000);
    window.addEventListener("kingpos:portable-lock", lock);
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online",resume);
    return () => { active=false;clearInterval(admission);window.removeEventListener("online",resume);window.removeEventListener("kingpos:portable-lock", lock); document.removeEventListener("visibilitychange", resume); };
  }, []);
  return null;
}
