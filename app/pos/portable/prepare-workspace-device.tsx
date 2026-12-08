"use client";
import { WorkspaceText } from "@/components/workspace-language";
import {useEffect,useState} from 'react';
import {preparePortableDevice} from '@/lib/portable-device-preparation';
import {reopenPortableSession} from '@/lib/portable-session-reentry';
export function PrepareWorkspaceDevice(){
 const [failed,setFailed]=useState(false);
 useEffect(()=>{let active=true;void preparePortableDevice().then(()=>{if(active)return reopenPortableSession();}).catch(()=>{if(active)setFailed(true);});return()=>{active=false;};},[]);
 return <section className="grid h-full place-items-center p-6">{failed?<div><p><WorkspaceText text="Connect to prepare this POS for its first use." /></p><button className="mt-3 min-h-12 rounded-lg border px-5" onClick={()=>void reopenPortableSession().catch(()=>setFailed(true))}><WorkspaceText text="Try again" /></button></div>:<p><WorkspaceText text="Preparing this POS…" /></p>}</section>;
}
