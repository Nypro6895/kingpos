import {buildMarketingFixture,marketingShellImports,marketingShellSource} from './today-support.mjs';

// Historical approved OwnerPOS04 Demo fixture, rebound to the actual final V renderer.
// Only external/local data-read adapters are synthetic. No target UI, CSS, calculation or callback is rebuilt.
export async function buildPosFixture({root,data}) {
 const staff=data.staff.map((s,i)=>{const items=data.closedTickets.flatMap(t=>t.ticket_items).filter(item=>!item.is_removed&&item.performed_by_staff_id===s.id);const large=items.filter(item=>item.line_total>=25).length,small=items.length-large;return {...s,check_in_at:'2026-11-21T15:00:00Z',check_in_sequence:i+1,turns:{largeTurns:large,queueTurns:large,receiptLargeTurns:large,smallTurns:small,totalTurns:large+small}};});
 const cart={id:'marketing-owned-cart',lines:data.posDraft.lines.map((l,i)=>({...l,id:'marketing-line-'+i,staffName:staff.find(s=>s.id===l.staffId)?.display_name??''})),amount:'',staffId:null,serviceId:null,customer:{id:data.posDraft.customerId,name:data.posDraft.customerName,phone:null,email:null},tip:String(data.posDraft.tipAmount),discount:''};
 const initial={today:data.clock.date,staff,services:data.services,defaults:{staffCheckInEnabled:false,largeTurnThreshold:25}};
 const entry=`import React from'react';import{createRoot}from'react-dom/client';
 import{OwnerPosClient}from'@/app/pos/owner-pos-client';import'@/app/pos/owner-pos.css';
 ${marketingShellImports}
 ${marketingShellSource({salonId:data.salon.id,salonName:data.salon.name})}
 window.__marketingPos={cart:${JSON.stringify(cart)},initial:${JSON.stringify(initial)}};
 createRoot(document.getElementById('root')).render(<MarketingShell><div data-owner-pos-shell="true"><OwnerPosClient scope="marketing-owned-pos" salonId=${JSON.stringify(data.salon.id)} salonName=${JSON.stringify(data.salon.name)} initial={window.__marketingPos.initial} preferences={{showStaff:true,showServices:true,showCustomer:true,showTip:true,showDiscount:true,idleMinutes:30,idleWarningSeconds:60}}/></div></MarketingShell>);installMobileViewport();`;
 const extraMocks={
  '@/lib/owner-cart-startup':`export const ownerCartStartupDiagnostic=()=>'';export const openOwnerCart=async()=>JSON.parse(JSON.stringify(window.__marketingPos.cart));`,
  '@/app/pos/owner-local-workspace':`export const useOwnerLocalWorkspace=()=>null;`,
  '@/lib/pos-workspace-sync':`export const usePosResourceRefresh=()=>{};export const subscribePosChanges=()=>()=>{};export const POS_WORKSPACE_CHANGE='fixture:pos-change';export const notifyPosResourceChanged=()=>{};`,
  '@/lib/owner-workspace-client':`export const fetchOwnerWorkspace=async()=>window.__marketingPos.initial;`,
  '@/lib/app-local-host':`export const getAppLocalHost=()=>({isNative:false});export const appLocalRequestId=()=>crypto.randomUUID();`,
  '@/lib/portable-operations':`export const PORTABLE_OPERATIONS_CHANGED='marketing:portable';export const listPortableOperations=async()=>[];const deny=async()=>{throw Error('Marketing fixture cannot submit or mutate durable operations')};export const portableCheckpoint=deny,savePortableOperation=deny,cancelPortableOperation=deny,retryPortableOperation=deny,recoverPortableOperation=deny,syncPortableOperations=deny;export const canCancelPortableOperation=()=>false;export const subscribePortableOperations=()=>()=>{};`,
  '@/app/service-relay/desk-relay':`export const DeskRelay=()=>null;`,
  '@/app/service-relay/actions':`export const loadServiceRelay=async()=>({data:{tickets:[],staff:[]}});export const getPosHeldTicketState=async()=>({error:'No held ticket in marketing fixture'});const deny=async()=>{throw Error('Marketing write blocked')};export const holdPosDraft=deny,updatePosHeldTicket=deny,respondServiceRelay=deny;`,
 };
 const reads={'/api/pos/connection':{available:true},'/api/pos/owner/waiting':{ok:true,data:[],timezone:data.clock.timeZone,ownerScope:'marketing-owned-pos'},'/api/rewards':{view:null}};
 return {...await buildMarketingFixture({root,entry,extraMocks,reads}),route:'/pos?capture=pos',markers:[data.posDraft.customerName,'$108.00','Gel Manicure'],cart,initial};
}
