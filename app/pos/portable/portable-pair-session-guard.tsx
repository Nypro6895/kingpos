"use client";
import {useEffect,useState,type ReactNode} from 'react';
import {WorkspaceText} from '@/components/workspace-language';
import {workstationRequest} from '@/lib/portable-workstation-client';
import {getAppLocalHost} from '@/lib/app-local-host';

/** Fence revoked input immediately; keep in-flight work mounted until it settles. */
export function PortablePairSessionGuard({scope,generation,children}:{scope:string;generation?:string;children:ReactNode}){
 const [revoked,setRevoked]=useState(false),[message,setMessage]=useState(''),[confirmLeave,setConfirmLeave]=useState(false);
 useEffect(()=>{
  let active=true,checking=false,denied=false,retired=false;
  const retire=()=>{
   if(!active||!denied||retired)return;
   const saved={saved:true,busy:false,operationBusy:false};window.dispatchEvent(new CustomEvent('kingpos:desktop-flush',{detail:saved}));
   if(saved.busy||saved.operationBusy)return;
   // Server authority is already revoked. Local storage failure must not keep
   // a dead writer reserved; any remaining bytes stay in the old ID's scope.
   retired=true;window.dispatchEvent(new CustomEvent('kingpos:pair-writer-retired',{detail:{ownershipScope:scope+':'+generation}}));
  };
  const check=async()=>{if(!active||checking||denied||!navigator.onLine||document.visibilityState==='hidden')return;checking=true;try{await workstationRequest({action:'staffAdmission',scope,generation});}catch(e){if(active&&[401,409].includes((e as {status?:number}).status??0)){denied=true;setRevoked(true);retire();}}finally{checking=false;}};
  const visible=()=>{if(document.visibilityState!=='hidden')void check();};
  void check();const timer=setInterval(()=>void check(),10000),retirement=setInterval(retire,250);
  window.addEventListener('online',check);window.addEventListener('focus',check);window.addEventListener('pageshow',check);document.addEventListener('visibilitychange',visible);
  return()=>{active=false;clearInterval(timer);clearInterval(retirement);window.removeEventListener('online',check);window.removeEventListener('focus',check);window.removeEventListener('pageshow',check);document.removeEventListener('visibilitychange',visible);};
 },[scope,generation]);
 // A fresh document validates cookies and cannot replay the retained POS view.
 // eslint-disable-next-line @next/next/no-location-assign-relative-destination
 async function signIn(acceptLoss=false){const detail={saved:true,busy:false,operationBusy:false};window.dispatchEvent(new CustomEvent('kingpos:desktop-flush',{detail}));if(detail.busy||detail.operationBusy){setMessage('An operation is finishing. Wait a moment, then sign in again.');return;}if(!detail.saved&&!acceptLoss){setConfirmLeave(true);setMessage('Device storage is unavailable. Continuing may lose unsaved work from the old ID. Synced tickets are kept.');return;}try{const host=getAppLocalHost();if(host.isNative)await host.openOnline('/pos/portable');else window.location.assign('/pos/portable');}catch{setMessage('Connect to sign in again.');}}
 return <>{revoked&&<section className="fixed inset-0 z-[9999] grid place-items-center bg-white/95 p-6 text-center" role="alertdialog" aria-label="Pair signed out"><div className="max-w-md"><h1 className="text-xl font-semibold"><WorkspaceText text="This pair is no longer authorized"/></h1><p className="mt-3"><WorkspaceText text="This pair was signed out, or its ID was changed, deleted or locked. Sign in with a valid ID and current passcode. Work from the old ID is not transferred to a different ID."/></p><button className="mt-5 min-h-12 rounded-xl border px-5 font-semibold" onClick={()=>void signIn()}><WorkspaceText text="Sign in again"/></button>{message&&<p role="status" className="mt-3"><WorkspaceText text={message}/></p>}{confirmLeave&&<button className="mt-3 min-h-12 rounded-xl bg-orange-700 px-5 font-semibold text-white" onClick={()=>void signIn(true)}><WorkspaceText text="Accept loss & go to sign in"/></button>}</div></section>}<div style={{display:'contents'}} inert={revoked||undefined}>{children}</div></>;
}
