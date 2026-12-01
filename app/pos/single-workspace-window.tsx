"use client";
import {WorkspaceText} from '@/components/workspace-language';
import {useEffect,useState,type ReactNode} from 'react';
import {flushSync} from 'react-dom';
export function SingleWorkspaceWindow({id,children}:{id:string;children:ReactNode}){
 const portable=id==='portable-pos';
 const [state,setState]=useState<'opening'|'ready'|'occupied'|'unsupported'>('opening');
 const [attempt,setAttempt]=useState(0),[takeover,setTakeover]=useState(false),[message,setMessage]=useState('');
 useEffect(()=>{
  let active=true,release:(()=>void)|undefined,answered=false;
  const requestId=crypto.randomUUID();
  const channel=portable&&typeof BroadcastChannel!=='undefined'?new BroadcastChannel('kingpos:window-handoff:'+id):null;
  channel?.addEventListener('message',event=>{
   if(event.data?.kind==='handoff-result'&&event.data.requestId===requestId){answered=true;if(active)setMessage(event.data.message??'');return;}
   if(event.data?.kind!=='takeover'||!release)return;
   if(!Number.isFinite(event.data.expiresAt)||event.data.expiresAt<Date.now())return;
   const reply=(value:string)=>channel?.postMessage({kind:'handoff-result',requestId:event.data.requestId,message:value});
   const transfer={allowed:true};window.dispatchEvent(new CustomEvent('kingpos:window-can-transfer',{detail:transfer}));
   if(!transfer.allowed){reply('The other POS window is busy. Finish its current operation before transferring.');return;}
   const checkpoint={saved:true,busy:false,operationBusy:false};window.dispatchEvent(new CustomEvent('kingpos:desktop-flush',{detail:checkpoint}));
   if(!checkpoint.saved||checkpoint.busy||checkpoint.operationBusy){reply(!checkpoint.saved?'The other window could not save its work. Keep it open and restore device storage.':'The other window is still processing. Wait for it to finish.');return;}
   flushSync(()=>setState('occupied'));release();release=undefined;reply('Saved work was handed over.');
  });
  if(takeover)channel?.postMessage({kind:'takeover',requestId,expiresAt:Date.now()+1500});
  if(!navigator.locks){queueMicrotask(()=>{if(active)setState('unsupported');});return()=>{active=false;channel?.close();};}
  void(async()=>{
   for(let round=0;round<20&&active;round++){
    let acquired=false;
    await navigator.locks.request('kingpos:workspace-window:'+id,{ifAvailable:true},async lock=>{
     if(!active||!lock)return;acquired=true;setState('ready');await new Promise<void>(resolve=>{release=resolve;});
    });
    if(acquired||!active)return;
    if(round<19)await new Promise(resolve=>setTimeout(resolve,100));
   }
   if(active){setState('occupied');if(takeover&&!answered)setMessage('The other window is not responding. Open it and finish or close it. If it cannot be restored, ask the owner to release this device; its saved work will be kept.');}
  })().catch(()=>{if(active)setState('unsupported');});
  return()=>{active=false;release?.();channel?.close();};
 },[id,attempt,takeover,portable]);
 if(state==='ready')return children;
 return <section className="grid min-h-64 place-items-center p-6 text-center"><div><h2 className="text-lg font-semibold"><WorkspaceText text={state==='opening'?'Opening POS…':state==='occupied'?'POS is active in another window on this device':'Open POS in a supported browser'}/></h2>
 {state==='occupied'&&<>{message&&<p role="status" className="mt-3 text-sm"><WorkspaceText text={message}/></p>}<p className="mt-2 text-sm text-zinc-600"><WorkspaceText text={portable?'Use this window to pause the other window. Saved receipts stay on this device.':'Continue in that window, or close it before opening POS here. Your saved work stays on this device.'}/></p><button className="mt-4 min-h-12 rounded-xl bg-orange-600 px-5 font-semibold text-white" onClick={()=>{if(portable){setTakeover(true);setMessage('Waiting for the other window to save its work…');}setAttempt(v=>v+1);}}><WorkspaceText text={portable?'Use POS here':'Open here'}/></button></>}
 </div></section>;
}
