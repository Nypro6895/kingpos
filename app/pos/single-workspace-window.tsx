"use client";
import { WorkspaceText } from "@/components/workspace-language";
import { useEffect,useState,type ReactNode } from 'react';
import { flushSync } from 'react-dom';
// Web Locks are released by the browser even after a tab/process crashes.
// Different browser profiles/native app stores remain independent workspaces.
export function SingleWorkspaceWindow({id,children}:{id:string;children:ReactNode}){
  const transferable=id==='portable-pos';
  const [state,setState]=useState<'opening'|'ready'|'occupied'|'unsupported'>('opening');
  const [attempt,setAttempt]=useState(0);
  const [takeover,setTakeover]=useState(false);
  useEffect(()=>{
    let active=true,release:(()=>void)|undefined;
    const channel = !transferable||typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('kingpos:window-handoff:'+id);
    channel?.addEventListener('message',event=>{
      if(event.data?.kind!=='takeover'||!release)return;
      const transfer={allowed:true};
      window.dispatchEvent(new CustomEvent('kingpos:window-can-transfer',{detail:transfer}));
      if(!transfer.allowed)return;
      const checkpoint={saved:true,busy:false,operationBusy:false};
      window.dispatchEvent(new CustomEvent('kingpos:desktop-flush',{detail:checkpoint}));
      if(!checkpoint.saved||checkpoint.busy||checkpoint.operationBusy)return;
      // Unmount operational effects before releasing the lock to the new window.
      flushSync(()=>setState('occupied'));release();release=undefined;
    });
    if(takeover)channel?.postMessage({kind:'takeover'});
    if(!navigator.locks){queueMicrotask(()=>{if(active)setState('unsupported');});return()=>{active=false;};}
    void (async()=>{
      // A responsive slot can mount before the previous slot's lock promise
      // settles. Give that same-window handoff a brief opportunity to finish.
      for(let round=0;round<20&&active;round++){
        let acquired=false;
        await navigator.locks.request('kingpos:workspace-window:'+id,{ifAvailable:true},async lock=>{
          if(!active||!lock)return;
          acquired=true;setState('ready');await new Promise<void>(resolve=>{release=resolve;});
        });
        if(acquired||!active)return;
        if(round<19)await new Promise(resolve=>setTimeout(resolve,100));
      }
      if(active)setState('occupied');
    })().catch(()=>{if(active)setState('unsupported');});
    return()=>{active=false;release?.();channel?.close();};
  },[id,attempt,takeover,transferable]);
  if(state==='ready')return children;
  return <section className="grid min-h-64 place-items-center p-6 text-center"><div><h2 className="text-lg font-semibold"><WorkspaceText text={state==='opening'?'Opening POS…':state==='occupied'?'POS is active in another window on this device':'Open POS in a supported browser'} /></h2>{state==='occupied'?<><p className="mt-2 text-sm text-zinc-600"><WorkspaceText text={transferable?"Use this window to pause the other window. Saved receipts stay on this device.":"Continue in that window, or close it before opening POS here. Your saved work stays on this device."} /></p><button className="mt-4 min-h-12 rounded-xl bg-orange-600 px-5 font-semibold text-white" onClick={()=>{if(transferable)setTakeover(true);setAttempt(v=>v+1);}}><WorkspaceText text={transferable?"Use POS here":"Open here"} /></button></>:null}</div></section>;
}
