"use client";
import {useRef,useState} from 'react';
import {WorkspaceText,useWorkspaceTranslation} from '@/components/workspace-language';
import {useNativeDialogNavigation} from '@/components/overlay-dismissal';
import {workstationRequest} from '@/lib/portable-workstation-client';
import type {PortableWorkstationSession} from '@/types/portable-workstation';
import styles from './portable-devices.module.css';
/** Pair ownership is managed in one Owner list; this view only reports status. */
export function WorkstationDevices(){
 const t=useWorkspaceTranslation(),dialog=useRef<HTMLDialogElement>(null);useNativeDialogNavigation(dialog);
 const [session,setSession]=useState<PortableWorkstationSession|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 async function refresh(){setBusy(true);setError('');try{setSession(await workstationRequest<PortableWorkstationSession>(undefined,'staff'));}catch(e){setError(e instanceof Error?e.message:'Reconnect to check this pair.');}finally{setBusy(false);}}
 return <><button type="button" className={styles.trigger} aria-label={t('Device pair')} onClick={()=>{dialog.current?.showModal();void refresh();}}><svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><rect x="2" y="3" width="14" height="11" rx="2"/><path d="M9 14v6m-4 0h8"/><rect x="18" y="8" width="4" height="12" rx="1"/></svg></button>
 <dialog ref={dialog} className={styles.dialog} aria-label={t('Device pair')}><header className={styles.header}><h2><WorkspaceText text="Device pair"/></h2><button type="button" aria-label={t('Close')} onClick={()=>dialog.current?.close()}>×</button></header><div className={styles.content} aria-busy={busy}>
 {error&&<p role="alert">{t(error)}</p>}
 {session?.current&&<><p><WorkspaceText text="Pair ID"/>: {session.pairId??session.current.label}</p><p><WorkspaceText text="POS session in use"/></p><p><WorkspaceText text={session.current.connections?.length?'Customer screen connected':'No customer screen connected'}/></p></>}
 <p><WorkspaceText text="On the customer device, choose Customer screen and enter the same pair ID and 4-digit passcode."/></p>
 <a className={styles.secondary} href="/pos/portable/display"><WorkspaceText text="Use this device as customer screen"/></a>
 <p><WorkspaceText text="Manage this ID in the Owner app. Sign out the ID, change its passcode or delete it to disconnect all its POS and customer sessions. Create another ID for another pair."/></p>
 <button type="button" className={styles.secondary} disabled={busy} onClick={()=>void refresh()}><WorkspaceText text={busy?'Checking…':'Refresh status'}/></button>
 </div></dialog></>;
}
