"use client";
import {WorkspaceText} from '@/components/workspace-language';
import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {flushSync} from 'react-dom';

export type WorkspaceCheckpoint={saved:boolean;busy:boolean};
export function SingleWorkspaceWindow({id,children,active:visible=true,checkpoint,onAcquired}:{id:string;children:ReactNode;active?:boolean;checkpoint?:()=>WorkspaceCheckpoint;onAcquired?:()=>void}){
 const portable=id==='portable-pos';
 const [state,setState]=useState<'opening'|'ready'|'occupied'|'unsupported'>('opening');
 const [message,setMessage]=useState(''),[confirmed,setConfirmed]=useState(false);
 const visibleRef=useRef(visible),checkpointRef=useRef(checkpoint),acquiredRef=useRef(onAcquired),commands=useRef<{request:(transfer:boolean)=>void;visibility:()=>void}|null>(null);
 useLayoutEffect(()=>{visibleRef.current=visible;checkpointRef.current=checkpoint;acquiredRef.current=onAcquired;},[visible,checkpoint,onAcquired]);
 useEffect(()=>{
  let mounted=true,release:(()=>void)|undefined,checking=false,epoch=0,requestId='',answered=false,hiddenTimer:ReturnType<typeof setInterval>|undefined;
  const channel=typeof BroadcastChannel!=='undefined'?new BroadcastChannel('kingpos:window-handoff:'+id):null;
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
   flushSync(()=>setState('occupied'));release?.();release=undefined;return null;
  };
  const onMessage=(event:MessageEvent)=>{
   const data=event.data;if(!mounted||!data)return;
   if(data.kind==='presence'&&release){channel?.postMessage({kind:'present',requestId:data.requestId});return;}
   if(data.requestId===requestId&&data.kind==='present'){setConfirmed(true);return;}
   if(data.requestId===requestId&&data.kind==='handoff-result'){answered=true;setConfirmed(true);setMessage(data.message??'');return;}
   if(data.kind!=='takeover'||!release||!Number.isFinite(data.expiresAt)||data.expiresAt<Date.now())return;
   const failure=pause();channel?.postMessage({kind:'handoff-result',requestId:data.requestId,message:failure??'Saved work was handed over.'});
  };
  channel?.addEventListener('message',onMessage);
  const request=async(transfer:boolean)=>{
   if(!mounted||!visibleRef.current||release||checking)return;
   checking=true;const ticket=++epoch;requestId=crypto.randomUUID();answered=false;setConfirmed(false);setState('opening');
   setMessage(transfer?'Waiting for the other window to save its work…':'');
   channel?.postMessage({kind:'presence',requestId});
   if(transfer)channel?.postMessage({kind:'takeover',requestId,expiresAt:Date.now()+1500});
   try{
    if(!navigator.locks){setState('unsupported');return;}
    for(let round=0;round<20&&mounted&&visibleRef.current&&ticket===epoch;round++){
     // Report availability independently of the held Web Lock's lifetime.
     const acquired=await new Promise<boolean>((resolve,reject)=>{
      void navigator.locks.request('kingpos:workspace-window:'+id,{ifAvailable:true},async lock=>{
       if(!mounted||!visibleRef.current||ticket!==epoch||!lock){resolve(false);return;}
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
  return()=>{mounted=false;epoch++;release?.();if(hiddenTimer)clearInterval(hiddenTimer);commands.current=null;channel?.close();window.removeEventListener('focus',resume);window.removeEventListener('pageshow',resume);window.removeEventListener('pagehide',pagehide);document.removeEventListener('visibilitychange',resume);};
 },[id,portable]);
 useEffect(()=>{commands.current?.visibility();},[visible]);
 if(state==='ready')return children;
 if(!visible)return null;
 return <section className="grid min-h-64 place-items-center p-6 text-center"><div className="max-w-xl"><h2 className="text-lg font-semibold"><WorkspaceText text={state==='opening'?'Opening POS…':state==='occupied'?(confirmed?'Another POS window responded':'POS could not confirm window access'):'Open POS in a supported browser'}/></h2>
 {state==='occupied'&&<><p className="mt-2 text-sm text-zinc-600"><WorkspaceText text="This is a saved-work lock in this browser or app, separate from your POS ID registration. Your saved work stays on this device."/></p>{message&&<p role="status" className="mt-3 text-sm"><WorkspaceText text={message}/></p>}<div className="mt-4 flex flex-wrap justify-center gap-3"><button className="min-h-12 rounded-xl bg-orange-600 px-5 font-semibold text-white" onClick={()=>commands.current?.request(true)}><WorkspaceText text="Use POS here"/></button><button className="min-h-12 rounded-xl border px-5" onClick={()=>commands.current?.request(false)}><WorkspaceText text="Check again"/></button></div></>}
 </div></section>;
}
