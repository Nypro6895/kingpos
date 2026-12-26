// Isolated synthetic service boundaries; render production components unchanged.
import React from 'react';
import { defaultGiftDesign } from '@/types/gift-card';
import type { PosDeskStaff, PosLiveDraftView } from '@/types/pos-desk';
import type { PortableTicketData, PortableReportData } from '@/app/pos/portable/actions';
import { createRoot } from 'react-dom/client';
import { usePathname } from 'next/navigation';
import { PortableGlassTheme } from '@/components/portable-glass-theme';
import { PortableWorkspaceTabs } from '@/app/pos/portable/portable-workspace-tabs';
import { PortableWorkspaceStateProvider } from '@/app/pos/portable/portable-workspace-state';
import { PosDeskClient } from '@/app/pos/pos-desk-client';
import { PortableBookWorkspace } from '@/app/pos/portable/book/portable-book-workspace';
import { PortableTicketClient } from '@/app/pos/portable/ticket/portable-ticket-client';
import { PortableCheckInClient } from '@/app/pos/portable/check-in/portable-check-in-client';
import { PortableReportClosingForm } from '@/app/pos/portable/report/portable-report-closing-form';
import { PORTABLE_POS_ROUTE_LINKS } from '@/lib/pos-portable-routes';
import { CustomerDisplayClient } from '@/app/pos/customer-display/customer-display-client';

import { GiftDialog } from "@/components/gift-card/pos-gift-card";
const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago'}).format(new Date());
const preparedAt=Date.now();
const now=new Date(preparedAt).toISOString();
const walletExpires=new Date(preparedAt+3600000).toISOString();
const staff:PosDeskStaff[]=['Anna','Lily','Mia','Alex'].map((name,i)=>({id:id(500+i),display_name:name,job_title:'Specialist',is_active:true,avatar_url:null,today_status:'working',service_status:'ready',check_in_at:now,check_in_sequence:i+1,turns:{largeTurns:3-i,queueTurns:3-i,receiptLargeTurns:3-i,smallTurns:0,totalTurns:3-i}}));
const services=([['Callus Express',30],['Deep Detox Pedicure',50],['Express Pedicure',25],['Eyebrow-Wax',10],['Full Set',40],['King Luxury Pedicure',0],['Manicure',25],['Nail-Fill',35],['Spa-Pedicure',40],['Strip Lashes',15],['Extra long service name with multiple descriptive words',55]] as const).map(([name,price],i)=>({id:id(800+i),name,base_price:price,is_active:true,duration_minutes:30,category:i===10?'Add-ons':i<3?'Pedicure':i===3||i===9?'Beauty':'Nails',image_enabled:i===4||i===6,image_path:`${id(1)}/${id(800+i)}.webp`,price_is_starting:i===4,booking_parent_service_id:null}));
const unavailable=async()=>({ok:false as const,error:'Local UI fixture: no backend'});
const book={appointments:[{id:id(900),customerId:id(400),customerName:'Emily',customerPhone:'2025550142',customerEmail:null,startAt:today+'T17:00:00Z',endAt:today+'T17:45:00Z',serviceNames:['Full Set'],serviceIds:[id(804)],staffName:'Anna',staffId:id(500),status:'confirmed',total:40,lines:[{id:id(901),serviceId:id(804),serviceName:'Full Set',staffId:id(500),staffName:'Anna',durationMinutes:45,price:40}]}],canCancel:true,canCreate:true,canCreateTicket:true,date:today,salonName:'Local QA Salon',services,staff,timezone:'America/Chicago',setupMessage:null};
const report:PortableReportData={closingScope:'glass-fixture',closingInputs:{cashAmount:0,creditCardAmount:0,otherAmount:0,note:null,status:'draft'},lock:{isLocked:false,status:'open'},reportDate:today,salonName:'Local QA Salon',setupMessage:null,timezone:'America/Chicago',totals:{actualTotal:0,discounts:0,difference:-55,expectedTotal:55,finalizedTicketCount:1,reconciliationStatus:'short',serviceCount:2,taxes:0,ticketCount:1,tips:8.25}};
const tickets:PortableTicketData={canEdit:true,date:today,isBusinessDateLocked:false,salonName:'Local QA Salon',setupMessage:null,services,staff,timezone:'America/Chicago',tickets:[{id:id(1042),ticketNumber:'1042',ticketSequence:1042,status:'closed',openedAt:now,closedAt:now,createdAt:now,customerId:id(400),customerName:'Emily',customerPhone:'2025550142',customerEmail:null,discountAmount:0,discountType:'fixed_amount',discountValue:0,subtotal:40,total:48.25,paid:48.25,remaining:0,taxAmount:0,taxRate:0,tipAmount:8.25,tipType:'fixed_amount',tipValue:8.25,sourceBookingId:null,serviceCount:1,staffEarnings:[],adjustments:[],items:[{id:id(1043),posTicketId:id(1042),serviceId:id(804),serviceName:'Full Set',staffId:id(500),staffName:'Anna',lineTotal:40,createdAt:now,runningTurnBig:3,runningTurnSmall:0,turnParts:[]}]}]};
const settings={appDownloadUrl:'https://example.invalid',customerBackgroundImageUrl:null,customerLeftAdImageUrl:null,customerRightAdImageUrl:null,customerLeftAdText:'',customerRightAdText:'',customerPromoTitle:'Welcome',customerPromoBody:'',customerShowBarcode:false,customerShowCustomerName:true,customerShowReceiptStatus:true,customerShowSalonName:true,customerShowServiceName:true,customerShowStaffName:true,salonLogoUrl:null,salonName:'Local QA Salon',tipSuggestions:[10,15,20]};
type GlassFixture = {
  services: typeof services;
  staff: typeof staff;
  tickets: typeof tickets;
  book: typeof book;
  report: typeof report;
  events: { op:string; args:unknown }[];
  customerSnapshot?: PosLiveDraftView | null;
};
const host = window as Window & typeof globalThis & {
  glassFixture: GlassFixture;
  __walletMode?: 'error' | 'cards';
  __glassAction: (name: string, args: unknown[]) => Promise<unknown>;
};
host.glassFixture={services,staff,tickets,book,report,events:[]};
const actions: React.ComponentProps<typeof PosDeskClient>['actions'] = {
  getPosLiveDraft: async () => ({ok:true,data:null}),
  submitPosDeskReceipt: async () => { throw Error('No real receipt submission in UI QA'); },
  updatePosActiveDraft: unavailable,
  updatePosLiveDraftCustomer: unavailable,
  searchPosDeskCustomers: async () => [],
};
// Install the synthetic transport before the first child read, outside React render.
const state=location.pathname.includes('customer-display') ? new URLSearchParams(location.search).get('state') : null;
const snapshot: PosLiveDraftView | null=state==='checkout'||state==='completed'||state==='polish'?{id:id(1100),token:'local-glass-fixture',salon_id:id(1),status:state==='completed'?'closed':'draft',completed_at:state==='completed'?now:null,reset_at:state==='completed'?new Date(preparedAt+60000).toISOString():null,customer:state==='polish'?null:{id:id(400),name:'Emily',phone:'2025550142'},customer_handoff_started_at:state==='polish'?null:now,customer_version:1,receipt_version:1,selected_staff_id:id(500),server_now:now,staff_lines:state==='polish'?[]:[{id:id(1101),amount:40,label:'Full Set',staffId:id(500),staffName:'Anna'}],subtotal:state==='polish'?0:40,tax:0,discount:0,tip:0,total:state==='polish'?0:40,total_before_tip:state==='polish'?0:40,last_customer_action_id:null,last_tip_action_id:null,updated_at:now,version:1}:null;
host.glassFixture.customerSnapshot=snapshot;
if(snapshot) {
  let current = snapshot;
  host.__glassAction=async(name,args)=>{
    if(name==='getPosLiveDraft') return {ok:true,data:current};
    if(name==='getCustomerDisplayLiveDraftTipOptions') {
      return {ok:true,data:[{percentage:15,amount:6},{percentage:20,amount:8},{percentage:25,amount:10}]};
    }
    const input=args[0];
    if(name==='confirmCustomerDisplayLiveDraftTip' && input && typeof input==='object' &&
       'tipAmount' in input && typeof input.tipAmount==='number') {
      current={...current,tip:input.tipAmount,total:40+input.tipAmount,last_tip_action_id:'fixture-tip',version:current.version+1};
      host.glassFixture.customerSnapshot=current;
      return {ok:true,data:current};
    }
    return unavailable();
  };
}
function Customer(){
  return <CustomerDisplayClient token="local-glass-fixture" settings={settings} initialSnapshot={snapshot} serviceCatalog={services.map(s=>({id:s.id,name:s.name,category:s.category,basePrice:s.base_price,durationMinutes:30,sortOrder:1}))}/>
}
function App(){const path=usePathname();const customer=path.includes('customer-display');if(customer)return <Customer/>;let content;
if(path.endsWith('/wallet'))content=<GiftDialog staff session={{id:'wallet-fixture',revision:1,mode:'use',entry:'code',status:'open',amount:0,total:4000,purchase:0,card:null,approved:false,qrVisible:false,mobile:'fixture',expires:walletExpires}} wallet={async()=>{await new Promise(r=>setTimeout(r,350));if(host.__walletMode==='error')throw Error('Wallet could not connect. Please retry.');return host.__walletMode==='cards'?[{id:'card-fixture',last4:'2468',balance:5000,salonName:'Local QA Salon',salonId:id(1),status:'active',generation:1,design:defaultGiftDesign('Local QA Salon')}]:[]}} action={async(op,args)=>{host.glassFixture.events.push({op,args});}} onClose={()=>{}}/>;
else if(path.endsWith('/book'))content=<PortableBookWorkspace data={book} action={async()=>({ok:false,error:'Isolated visual QA'})} manageAction={async input=>{const data=book.appointments.find(x=>x.id===input.bookingId);return data?{ok:true,data}:unavailable()}} searchCustomersAction={async()=>[{id:id(400),name:'Emily',phone:'2025550142',email:null}]}/>;
else if(path.endsWith('/ticket'))content=<PortableTicketClient initialData={tickets} searchQuery="" followToday={false}/>;
else if(path.endsWith('/check-in'))content=<PortableCheckInClient managedRead data={{checkInEnabled:true,salonId:id(1),salonLogoUrl:null,salonName:'Local QA Salon',today,timezone:'America/Chicago',staff:staff.map((s,i)=>({id:s.id,displayName:s.display_name,jobTitle:'Specialist',avatarUrl:null,checkInAt:now,checkInSequence:i+1,isPasscodeDefault:false,queueTurnCount:3-i,status:'working'}))}} action={async()=>({ok:false,error:'Isolated visual QA'})}/>;
else if(path.endsWith('/report'))content=<section data-portable-pos-page="report" className="h-full overflow-auto p-4"><PortableReportClosingForm data={report}/></section>;
else content=<section data-portable-pos-page="pos" className="h-full min-h-0 overflow-hidden p-2"><PosDeskClient offlineDraftSyncEnabled={new URLSearchParams(location.search).has('drafts')} surface="portable" activeSession={null} salonName="Local QA Salon" services={services} staff={staff} today={today} liveDraft={null} actions={actions} defaults={{adsFooter:'',largeTurnThreshold:25,showServiceName:true,showStaffName:true,staffCheckInEnabled:false,taxEnabled:false,tipSuggestions:[10,15,20]}}/></section>;
return <><PortableGlassTheme/><main className="portable-kiosk-surface relative flex h-dvh w-dvw flex-col overflow-hidden bg-zinc-100 text-zinc-950" data-portable-pos-shell data-portable-shell><PortableWorkspaceStateProvider scope={`${id(1)}:${id(10)}`} preparedAt={preparedAt} timezone="America/Chicago" offlineEnabled={false}><PortableWorkspaceTabs localPanels salonLogoUrl={null} items={PORTABLE_POS_ROUTE_LINKS} salonId={id(1)} salonName="Local QA Salon" salonTimezone="America/Chicago" canConfirmBookings/><div className="min-h-0 flex-1 overflow-hidden">{content}</div></PortableWorkspaceStateProvider></main></>}
createRoot(document.getElementById('root')!).render(<App/>);
