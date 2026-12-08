"use client";
import {WorkspaceText} from '@/components/workspace-language';
import {useCallback,useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {flushSync} from 'react-dom';
import {recordPortableWindowOwnership,signalPortableDraftReadmission} from '@/lib/portable-session-lifecycle';

export type WorkspaceCheckpoint={saved:boolean;busy:boolean};
export function SingleWorkspaceWindow({id,children,active:visible=true,checkpoint,onAcquired,ownershipScope,allowHandoff=true}:{id:string;children:ReactNode;active?:boolean;checkpoint?:()=>WorkspaceCheckpoint;onAcquired?:()=>void;ownershipScope?:string;allowHandoff?:boolean}){
 const portable=id==='portable-pos';
 const retainPortable=portable&&!allowHandoff;
 const lockId=portable&&ownershipScope?id+':'+ownershipScope:id;
 const [state,setState]=useState<'opening'|'ready'|'occupied'|'unsupported'>('opening');
 const [openedOnce,setOpenedOnce]=useState(false);
 const everAcquired=useRef(false),ownsWindow=useRef(false),portableBody=useRef<HTMLDivElement>(null);
 const ownership=useCallback((owned:boolean)=>{
  if(!retainPortable)return;
  ownsWindow.current=owned;
  if(!owned&&portableBody.current){portableBody.current.inert=true;portableBody.current.hidden=true;portableBody.current.style.display='none';}
  if(ownershipScope&&everAcquired.current)recordPortableWindowOwnership(ownershipScope,owned);
 },[retainPortable,ownershipScope]);
 const [message,setMessage]=useState(''),[confirmed,setConfirmed]=useState(false);
 const visibleRef=useRef(visible),checkpointRef=useRef(checkpoint),acquiredRef=useRef(onAcquired),commands=useRef<{request:(transfer:boolean)=>void;visibility:()=>void}|null>(null);
 useLayoutEffect(()=>{visibleRef.current=visible;checkpointRef.current=checkpoint;acquiredRef.current=onAcquired;},[visible,checkpoint,onAcquired]);
 useLayoutEffect(()=>{
  if(!retainPortable)return;
  // Activity may reconnect effects before the previous Web Lock is reacquired.
  if(everAcquired.current&&!ownsWindow.current)setState('opening');
  return()=>ownership(false);
 },[retainPortable,ownership]);
 useEffect(()=>{
  let mounted=true,release:(()=>void)|undefined,checking=false,epoch=0,requestId='',answered=false,hiddenTimer:ReturnType<typeof setInterval>|undefined,retired=false;
  const retire=(event:Event)=>{if(!portable||!ownershipScope||(event as CustomEvent).detail?.ownershipScope!==ownershipScope)return;retired=true;epoch++;ownership(false);if(retainPortable)setState('occupied');release?.();release=undefined;};
  window.addEventListener('kingpos:pair-writer-retired',retire);
  const channel=typeof BroadcastChannel!=='undefined'?new BroadcastChannel('kingpos:window-handoff:'+lockId):null;
  const snapshot=():WorkspaceCheckpoint=>{
   if(checkpointRef.current)return checkpointRef.current();
   // Owner handoff needs its explicit current-cart checkpoint. Old/hidden
   // clients with no checkpoint must not be treated as empty workspaces.
   if(!portable)return{saved:false,busy:false};
   const transfer={allowed:true};window.dispatchEvent(new CustomEvent('kingpos:window-can-transfer',{detail:transfer}));
   const saved={saved:false,busy:false,operationBusy:false};window.dispatchEvent(new CustomEvent('kingpos:desktop-flush',{detail:saved}));
   return{saved:saved.saved,busy:!transfer.allowed||saved.busy||saved.operationBusy};
  };
  const pause=()=>{
   const saved=snapshot();if(saved.busy)return 'The other window is still processing. Wait for it to finish.';
   if(!saved.saved)return 'The other window could not save its work. Keep it open and restore device storage.';
   ownership(false);flushSync(()=>setState('occupied'));release?.();release=undefined;return null;
  };
  const onMessage=(event:MessageEvent)=>{
   const data=event.data;if(!mounted||retired||!data)return;
   if(data.kind==='presence'&&release){channel?.postMessage({kind:'present',requestId:data.requestId});return;}
   if(data.requestId===requestId&&data.kind==='present'){setConfirmed(true);return;}
   if(data.requestId===requestId&&data.kind==='handoff-result'){answered=true;setConfirmed(true);setMessage(data.message??'');return;}
   if(!allowHandoff||data.kind!=='takeover'||!release||!Number.isFinite(data.expiresAt)||data.expiresAt<Date.now())return;
   const failure=pause();channel?.postMessage({kind:'handoff-result',requestId:data.requestId,message:failure??'Saved work was handed over.'});
  };
  channel?.addEventListener('message',onMessage);
  const request=async(transfer:boolean)=>{
   if(!mounted||retired||!visibleRef.current||release||checking)return;
   checking=true;const ticket=++epoch;requestId=crypto.randomUUID();answered=false;setConfirmed(false);setState('opening');
   transfer=transfer&&allowHandoff;
   setMessage(transfer?'Waiting for the other window to save its work…':'');
   channel?.postMessage({kind:'presence',requestId});
   if(transfer)channel?.postMessage({kind:'takeover',requestId,expiresAt:Date.now()+1500});
   try{
    if(!navigator.locks){setState('unsupported');return;}
    for(let round=0;round<20&&mounted&&visibleRef.current&&ticket===epoch;round++){
     // Report availability independently of the held Web Lock's lifetime.
     const acquired=await new Promise<boolean>((resolve,reject)=>{
      void navigator.locks.request('kingpos:workspace-window:'+lockId,{ifAvailable:true},async lock=>{
       if(!mounted||retired||!visibleRef.current||ticket!==epoch||!lock){resolve(false);return;}
       if(retainPortable){const reacquired=everAcquired.current;everAcquired.current=true;ownership(true);setOpenedOnce(true);if(reacquired&&ownershipScope)signalPortableDraftReadmission(ownershipScope);}
       acquiredRef.current?.();checking=false;setState('ready');setMessage('');
       const held=new Promise<void>(done=>{release=done;});resolve(true);await held;
      }).catch(reject);
     });
     if(acquired)return;
     if(round<19)await new Promise(resolve=>setTimeout(resolve,100));
    }
    if(mounted&&ticket===epoch){setState('occupied');if(transfer&&!answered)setMessage('The saved-work lock is still held, but no other window responded. Reopen or close the previous POS view, then check again. Releasing a registered device will not clear this local lock.');}
   }catch{if(mounted)setState('unsupported');}finally{if(ticket===epoch)checking=false;}
  };
  const visibility=()=>{
   if(hiddenTimer){clearInterval(hiddenTimer);hiddenTimer=undefined;}
   if(visibleRef.current){if(!release)void request(false);return;}
   // A retained Owner checkout can finish an in-flight request while hidden.
   // Keep its writer until its own checkpoint confirms the cart is durable.
   const releaseHidden=()=>{if(!mounted||visibleRef.current||!release)return;if(!pause()&&hiddenTimer){clearInterval(hiddenTimer);hiddenTimer=undefined;}};
   if(release)hiddenTimer=setInterval(releaseHidden,100);
  };
  commands.current={request:transfer=>void request(transfer),visibility};
  const resume=()=>{if(document.visibilityState!=='hidden'&&visibleRef.current&&!release)void request(false);};
  // A history-cached page is no longer a usable POS window. Release only after
  // its checkpoint succeeds; pageshow must reacquire before mounting the desk.
  const pagehide=()=>{if(release)pause();};
  window.addEventListener('focus',resume);window.addEventListener('pageshow',resume);window.addEventListener('pagehide',pagehide);document.addEventListener('visibilitychange',resume);
  void request(false);
  return()=>{window.removeEventListener('kingpos:pair-writer-retired',retire);mounted=false;epoch++;ownership(false);release?.();if(hiddenTimer)clearInterval(hiddenTimer);commands.current=null;channel?.close();window.removeEventListener('focus',resume);window.removeEventListener('pageshow',resume);window.removeEventListener('pagehide',pagehide);document.removeEventListener('visibilitychange',resume);};
 },[lockId,portable,retainPortable,ownershipScope,allowHandoff,ownership]);
 useEffect(()=>{commands.current?.visibility();},[visible]);
 if(!retainPortable&&state==='ready')return children;
 if(!retainPortable&&!visible)return null;
 const status=<section className="grid min-h-64 place-items-center p-6 text-center"><div className="max-w-xl"><h2 className="text-lg font-semibold"><WorkspaceText text={state==='opening'?'Opening POS…':state==='occupied'?(confirmed?'Another POS window responded':'POS could not confirm window access'):'Open POS in a supported browser'}/></h2>
 {state==='occupied'&&<><p className="mt-2 text-sm text-zinc-600"><WorkspaceText text={allowHandoff?"This is a saved-work lock in this browser or app, separate from your POS ID registration. Your saved work stays on this device.":"POS is open in another window of this session. Continue there or close that window, then check again. To end this ID's session, use the Owner app."}/></p>{message&&<p role="status" className="mt-3 text-sm"><WorkspaceText text={message}/></p>}<div className="mt-4 flex flex-wrap justify-center gap-3">{allowHandoff&&<button className="min-h-12 rounded-xl bg-orange-600 px-5 font-semibold text-white" onClick={()=>commands.current?.request(true)}><WorkspaceText text="Use POS here"/></button>}<button className="min-h-12 rounded-xl border px-5" onClick={()=>commands.current?.request(false)}><WorkspaceText text="Check again"/></button></div></>}
 </div></section>;
 if(retainPortable){const admitted=state==='ready'&&visible;return <>{openedOnce&&<div ref={portableBody} style={{display:admitted?'contents':'none'}} hidden={!admitted} inert={!admitted}>{children}</div>}{state!=='ready'&&visible?status:null}</>;}
 return status;
}
