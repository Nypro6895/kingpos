import {build} from 'esbuild';
import {readFileSync} from 'node:fs';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import {releaseIsolatedActions} from './release-isolated-actions.mjs';

export async function bundle(){
 const contents=`import React,{useEffect,useRef}from'react';import{createRoot}from'react-dom/client';import{GuestManageClient}from'./app/booking/manage/[token]/guest-manage-client';import{BookingDetailActions}from'./app/my-bookings/[bookingId]/booking-detail-actions';import{HistoryDetailsDrawer}from'./app/activity/history-details-drawer';
 window.calls=[];window.nav=[];window.fail=false;
 const startAt='2099-10-02T15:00:00Z',endAt='2099-10-02T15:45:00Z';
 const line={serviceId:'full',serviceName:'Full Set',staffId:'anna',staffName:'Anna',durationMinutes:45,unitPrice:40,startAt,endAt};
 window.slot={startAt,endAt,label:'10:00 AM',lines:[line]};
 const booking={id:'booking',salon_id:'salon',cancellation_reason:window.scenario==='staff-cancelled'?'Staff requested another date or time.':null,status:window.scenario==='staff-cancelled'?'cancelled':'confirmed',start_at:startAt,end_at:endAt,salon_timezone_snapshot:'America/Chicago',salon:{displayName:'King Nails Spa LLC',phone:'4145550100',email:'salon@example.test',addressLine1:'8333 W Appleton Ave, Suite 10',city:'Milwaukee',state:'WI'},lines:window.scenario==='staff-cancelled'?[{id:'main',service_name_snapshot:'Full Set',duration_minutes:45,line_total:40,quantity:1,currentServiceBookable:true}]:[],payment_status:null};
 const data={ok:true,slots:[],booking:{booking:{salonId:'salon',status:'confirmed',canChange:true,startAt,endAt,timezone:'America/Chicago',publicNotes:'Sample booking note'},lines:[line],salon:{name:'King Nails Spa LLC',addressLine1:'8333 W Appleton Ave, Suite 10',city:'Milwaukee',state:'WI',phone:'4145550100'},customer:{name:'Jamie Sample',phone:'4145550100',email:'jamie@example.test'}}};
 function App(){const dialog=useRef(null);useEffect(()=>{if(window.scenario==='nested')dialog.current.showModal()},[]);
 const actions=<BookingDetailActions embedded={window.scenario==='nested'} booking={booking} canChange canBookAgain={false} canViewSalon onChanged={()=>window.calls.push('changed')}/>;
 return ['history','staff-cancelled'].includes(window.scenario)?<HistoryDetailsDrawer activity={{type:'booking',id:'activity',bookingId:'booking',occurredAt:startAt,currency:'USD',status:'confirmed',salon:{id:'salon',name:'King Nails Spa LLC',location:'Milwaukee, WI'},services:[]}} initialDetails={{booking,receipt:null}} onClose={()=>{}}/>:window.scenario==='guest'?<GuestManageClient data={data} token='fixture-token' currentUser={null} claimIntent={false}/>:window.scenario==='nested'?<dialog ref={dialog} style={{width:'min(640px,95vw)',maxHeight:'90dvh',padding:16,overflow:'auto'}}><h1>Booking details</h1>{actions}</dialog>:<main style={{padding:16,maxWidth:720,margin:'auto'}}><h1>Booking details</h1>{actions}</main>;
 }createRoot(document.getElementById('root')).render(<App/>);`;
 const built=await build({stdin:{contents,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,outdir:'fixture',jsx:'automatic',plugins:[releaseIsolatedActions,{name:'offline',setup(b){
 b.onResolve({filter:/^next\/navigation$|^next\/link$|history-link-control$|booking-reward-pending$|^@\/app\/(book\/actions|my-bookings\/actions)$/},a=>({path:a.path,namespace:'stub'}));
 b.onLoad({filter:/.*/,namespace:'stub'},a=>({resolveDir:process.cwd(),loader:'tsx',contents:a.path.endsWith('history-link-control')?'export const HistoryLinkControl=()=>null;':a.path.endsWith('booking-reward-pending')?'export const BookingRewardPending=()=>null;':a.path==='next/navigation'?`export const useSearchParams=()=>new URLSearchParams();export const usePathname=()=>'/my-bookings';export const useRouter=()=>({replace:p=>window.nav.push(p),refresh(){}});`:a.path==='next/link'?`import React from'react';export default function Link({prefetch,...p}){return <a {...p}/>}`:`
 const pause=()=>new Promise(r=>setTimeout(r,80));
 export async function loadGuestManageSlotsAction(){await pause();return [window.slot]}
 export async function loadCustomerRescheduleSlotsAction(){await pause();return {ok:true,data:{date:'2099-10-02',slots:[window.slot]}}}
 export async function rescheduleGuestBookingAction(p){window.calls.push(p);return {ok:!window.fail,message:window.fail?'Time unavailable':'Appointment updated',status:'confirmed'}}
 export const rescheduleCustomerBookingAction=rescheduleGuestBookingAction;
 export async function cancelGuestBookingAction(p){window.calls.push(p);return {ok:!window.fail,message:window.fail?'Please retry':'Appointment cancelled'}}
 export const cancelCustomerBookingAction=cancelGuestBookingAction;
 export async function claimGuestBookingAction(){throw Error('Not part of UI audit')}
 `}));
 }}]});
 const globals=(await postcss([tailwind()]).process(readFileSync('app/globals.css','utf8'),{from:'app/globals.css'})).css;
 return {js:built.outputFiles.find(f=>f.path.endsWith('.js')).text,css:globals+built.outputFiles.find(f=>f.path.endsWith('.css')).text};
}
