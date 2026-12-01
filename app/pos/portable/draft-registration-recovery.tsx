"use client";
import {useState} from 'react';
import {WorkspaceText} from '@/components/workspace-language';
export function DraftRegistrationRecovery({required,candidates,recover,choose}:{required:boolean;candidates:{key:string;savedAt:number}[];recover:()=>Promise<void>;choose:(key:string)=>void}){
 const [busy,setBusy]=useState(false),[confirm,setConfirm]=useState(false),[error,setError]=useState('');
 if(!required&&!candidates.length)return null;
 return <section role="status" className="absolute inset-x-2 top-2 z-[80] rounded-xl border border-amber-400 bg-white p-4 text-zinc-900 shadow-xl"><h2><WorkspaceText text="Saved work needs registration review"/></h2>
 <p><WorkspaceText text="Your saved draft has been kept. Review it before allowing this device registration to send it."/></p>
 {candidates.map(c=><button key={c.key} className="m-1 min-h-11 rounded border px-3" onClick={()=>{try{choose(c.key);}catch(e){setError(e instanceof Error?e.message:'The saved draft could not be opened. Its original copy has been kept.');}}}><WorkspaceText text="Open saved draft"/> · {new Date(c.savedAt).toLocaleString()}</button>)}
 {required&&!confirm&&<button className="min-h-11 rounded border px-3" onClick={()=>setConfirm(true)}><WorkspaceText text="Review this saved draft"/></button>}
 {confirm&&<><p><WorkspaceText text="Authorize the retained draft shown in POS for this registration? Its original request ID and receipt values will be kept."/></p><button disabled={busy} className="min-h-11 rounded border px-3" onClick={()=>{setBusy(true);setError('');void recover().then(()=>setConfirm(false)).catch(e=>setError(e instanceof Error?e.message:'Recovery failed. Your draft has been kept.')).finally(()=>setBusy(false));}}><WorkspaceText text="Authorize this draft"/></button> <button disabled={busy} onClick={()=>setConfirm(false)}><WorkspaceText text="Keep saved without sending"/></button></>}
 {error&&<p role="alert">{error}</p>}
 </section>;
}
