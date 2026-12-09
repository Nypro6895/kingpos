"use client";

import { useEffect } from "react";
import { workstationChanged, workstationRequest } from "@/lib/portable-workstation-client";
import type { PortableWorkstationSession } from "@/types/portable-workstation";
import {usePortableWorkspaceState} from './portable-workspace-state';
import {WorkspaceText} from '@/components/workspace-language';
import {boundedPortableRead,signalPortableSessionLoss} from '@/lib/portable-session-lifecycle';

/** Session lifecycle only. The desk owns its original durable cart and callbacks. */
export function PairedWorkstationBridge() {
  const workspace=usePortableWorkspaceState();
  const scope=workspace?.scope,generation=workspace?.enrollmentGeneration;
  useEffect(() => {
    if(!scope||!generation)return;
    const expectedStaff={keyId:scope.split(':')[1],generation};
    let active=true,checking=false,denied=false;
    let currentTopic:string|undefined;
    const retire=(reason:'revoked'|'update-required'='revoked')=>{
      if(!active||denied)return;
      denied=true;
      // The Guard owns fencing, pending-work preservation and explicit reentry.
      signalPortableSessionLoss({scope,generation,reason});
    };
    const check=async()=>{
      if(!active||denied||checking||!navigator.onLine||document.visibilityState!=="visible")return;
      checking=true;
      try{
        const state=await boundedPortableRead(workstationRequest<PortableWorkstationSession>(undefined,"staff",undefined,expectedStaff));
        if(!active||denied)return;
        if(state.role!=="staff"||!state.current||state.idSession?.keyId!==expectedStaff.keyId||state.idSession.generation!==expectedStaff.generation){
          // A stale bridge cannot navigate away from an in-flight ticket.
          retire();
          return;
        }
        if(typeof state.current.topic==="string"){
          const changed=currentTopic!==undefined&&currentTopic!==state.current.topic;
          currentTopic=state.current.topic;
          // A missed transfer notification must not strand the unchanged role
          // on its old private channel. Ordinary reads do not refetch the desk.
          if(changed)workstationChanged();
        }
      }catch(error){const status=(error as {status?:number}).status;if([401,403,409,426].includes(status??0))retire(status===426?'update-required':'revoked');/* Failed/timed-out reads keep offline work on its original device. */}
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
