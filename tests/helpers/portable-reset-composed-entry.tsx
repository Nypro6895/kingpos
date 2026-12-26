import React,{useCallback,useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {PortableReentryMarker} from '@/app/pos/portable/portable-reentry-marker';
import {PortablePairSettings} from '@/app/pos/settings/portable-pair-settings';
import {PortableEntry} from '@/app/pos/portable/portable-entry';
import {PortableWorkspaceStateProvider,usePortableWorkspaceState} from '@/app/pos/portable/portable-workspace-state';
import {PortableSessionBoundary} from '@/app/pos/portable/portable-session-boundary';
import {PortableWorkspaceWindow} from '@/app/pos/portable/portable-workspace-window';
import {PairedWorkstationBridge} from '@/app/pos/portable/paired-workstation-bridge';
import {usePortableDraft} from '@/app/pos/portable/use-portable-draft';
import {DraftRegistrationRecovery} from '@/app/pos/portable/draft-registration-recovery';
import {PairedCustomerDisplay} from '@/app/pos/customer-display/paired-customer-display';
import {workstationRequest} from '@/lib/portable-workstation-client';

type StaffBoot = {
  mode: 'staff';
  accessId: string;
  draft: {token: string};
  boundary: Omit<React.ComponentProps<typeof PortableSessionBoundary>, 'children'>;
  provider: Omit<React.ComponentProps<typeof PortableWorkspaceStateProvider>, 'children'>;
};
type Boot = StaffBoot
  | {mode:'owner'; salonId:string; canManage:boolean}
  | {mode:'customer'; session:React.ComponentProps<typeof PairedCustomerDisplay>['session']}
  | {mode:'login'; rememberedAccessId?:string; customerRoute?:boolean};
type Composed = {
  boot: Boot;
  request: typeof workstationRequest;
  ready: boolean;
  draftKey?: string | null;
  retired: unknown[];
  errors: string[];
};
const host = window as Window & typeof globalThis & {__COMPOSED_BOOTSTRAP__:Boot; composed:Composed};
const boot=host.__COMPOSED_BOOTSTRAP__;
host.composed={boot,request:workstationRequest,ready:false,retired:[],errors:[]};
window.addEventListener('kingpos:pair-writer-retired',event=>{
  if(event instanceof CustomEvent) host.composed.retired.push(event.detail);
});
function Desk({boot}:{boot:StaffBoot}){
 const workspace=usePortableWorkspaceState()!;
 const[value,setValue]=useState({amount:0}),[version,setVersion]=useState(0),[busy,setBusy]=useState(false);
 const restore=useCallback((saved:typeof value)=>setValue(saved),[]);
 const draft=usePortableDraft({scope:workspace.scope.split(':')[0]+':'+boot.draft.token,operationScope:workspace.scope,version,recovery:value,emptyRecovery:{amount:0},restore,onVersion:setVersion,paired:true,legacyTokens:workspace.legacyDraftTokens,registrationGeneration:workspace.enrollmentGeneration,registeredDeviceId:workspace.deviceId,busy});
 const payload=(amount:number)=>({token:boot.draft.token,selectedStaffId:null,customer:null,staffLines:[],discount:0,subtotal:amount,tax:0,tip:0,total:amount,totalBeforeTip:amount});
 useEffect(()=>{host.composed.ready=draft.ready;host.composed.draftKey=draft.recoveryKey.current;},[draft.ready,draft.recoveryKey]);
 return <section aria-label="Composed POS"><output aria-label="Current ID">{boot.accessId}</output><output aria-label="Current generation">{workspace.enrollmentGeneration}</output><output aria-label="Draft ready">{String(draft.ready)}</output><output aria-label="Draft status">{draft.status}</output><label>Unsynced amount<input aria-label="Unsynced amount" value={value.amount} disabled={!draft.ready||busy} onChange={event=>{const amount=Number(event.target.value);setValue({amount});draft.persistLocal(payload(amount),{amount});}}/></label><button onClick={()=>setBusy(v=>!v)}>Toggle operation busy</button><DraftRegistrationRecovery required={draft.registrationReview} candidates={draft.legacyCandidates} recover={draft.recoverRegistration} choose={draft.chooseLegacy}/></section>;
}
const root=createRoot(document.getElementById('root')!);
if(boot.mode==='owner')root.render(<PortablePairSettings salonId={boot.salonId} canManage={boot.canManage}/>);
else if(boot.mode==='staff')root.render(<PortableSessionBoundary {...boot.boundary}><PortableWorkspaceStateProvider {...boot.provider}><PairedWorkstationBridge/><PortableWorkspaceWindow><Desk boot={boot}/></PortableWorkspaceWindow></PortableWorkspaceStateProvider></PortableSessionBoundary>);
else if(boot.mode==='customer')root.render(<PairedCustomerDisplay session={boot.session}/>);
else root.render(<><PortableReentryMarker/><PortableEntry rememberedAccessId={boot.rememberedAccessId??''} initialRole={boot.customerRoute?'customer':'staff'}/></>);
