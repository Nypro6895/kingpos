import {readFileSync} from 'node:fs';
import {transformSync} from 'esbuild';
export const bookingReadId=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const load=(source,require)=>{const module={exports:{}};new Function('module','exports','require',transformSync(source,{loader:'ts',format:'cjs',target:'es2022'}).code)(module,module.exports,require);return module.exports;};
const source=path=>readFileSync(path,'utf8');
const status=load(source('types/booking.ts'),()=>({})),search=load(source('lib/search-normalization.ts'),()=>({}));
export function bookingReadFixture({count=3,hold=[],fail={},rich=false,bookingSource=source('lib/bookings.ts'),beautySource=source('lib/beauty-relationship.ts')}={}){
 const events=[],pending=new Map(),clients=[],permissions=[];
 const context={user:{id:bookingReadId(1)},currentSalon:{id:bookingReadId(10)},currentAccount:{id:bookingReadId(11)}};
 const rows=Array.from({length:count},(_,n)=>({id:bookingReadId(40+n),salon_id:bookingReadId(10),customer_id:bookingReadId(600+n),customer_user_id:bookingReadId(800+n),pos_ticket_id:null,start_at:'2026-12-15T16:00:00Z',end_at:'2026-12-15T16:45:00Z',status:'confirmed',source:'owner_manual',staff_id:bookingReadId(30),customer:{id:bookingReadId(600+n),name:'Synthetic customer '+n},staff:{id:bookingReadId(30),display_name:'Synthetic staff'},booking_lines:[{service_id:bookingReadId(90),service_name_snapshot:'Synthetic service',assigned_staff_id:bookingReadId(30),display_order:0}]}));
 const profile=customerId=>({ok:true,state:'public',profile:{id:bookingReadId(900+Number(customerId.slice(-3))),displayName:'Synthetic profile',visibility:'public',bio:'Synthetic profile bio',coverMediaPath:null,avatarUrl:null,createdAt:'2026-12-01T12:00:00Z',access:'public'}});
 const fixtures={booking_settings:{timezone_iana:'America/Chicago'},bookings:rows,booking_lines:rows.map((b,n)=>({id:bookingReadId(100+n),booking_id:b.id,assigned_staff_id:bookingReadId(30),service_name_snapshot:'Synthetic service',display_order:0,line_total:45,quantity:1})),staff:[{id:bookingReadId(30),display_name:'Synthetic staff',is_active:true}],services:[],get_salon_selectable_customers:[],get_booking_no_show_counts:{}};
 if(rich&&rows.length){
  rows[0].pos_ticket_id=bookingReadId(500);
  fixtures.pos_tickets=[{id:bookingReadId(500),source_booking_id:rows[0].id,ticket_number:51,status:'closed',closed_at:'2026-12-15T17:00:00Z',opened_at:'2026-12-15T16:00:00Z',ticket_items:[{line_total:45}],payments:[{amount:50,payment_method:'cash',created_at:'2026-12-15T17:00:00Z'}],tax_rate:5,discount_type:'fixed_amount',discount_value:5,tip_type:'fixed_amount',tip_value:8}];
  fixtures.ticket_financial_sources={[bookingReadId(500)]:{giftSales:[{amountCents:1000,paymentMethod:'cash',createdAt:'2026-12-15T17:00:00Z'}],giftRedeemedCents:0,rewardDiscount:5}};
  fixtures.booking_status_events=[{id:bookingReadId(501),booking_id:rows[0].id,event_type:'confirmed',created_at:'2026-12-15T15:00:00Z',metadata:{source:'synthetic'}}];
  fixtures.booking_inspirations=[{id:bookingReadId(502),booking_id:rows[0].id,source_title_snapshot:'Synthetic reference',source_media_path:'synthetic.jpg'}];
  fixtures.salon_profile_booking_requests=[{id:bookingReadId(503),customer_user_id:bookingReadId(800),service_id:bookingReadId(90),staff_id:bookingReadId(30),status:'pending',created_at:'2026-12-15T15:00:00Z',requested_start_at:rows[0].start_at,private_note:'Synthetic private request'}];
  fixtures.users=[{id:bookingReadId(800),display_name:'Synthetic request customer',email:'synthetic@example.invalid',phone:'5550000000'}];
  fixtures.services=[{id:bookingReadId(90),name:'Synthetic service',is_active:true,online_booking_enabled:true}];
  fixtures.get_booking_no_show_counts={[rows[0].id]:2};
 }
 function query(name,args){
  const resolve=async()=>{
   events.push({phase:'start',name,args});
   if(hold.includes(name))await new Promise(release=>pending.set(name,release));
   await new Promise(setImmediate);
   events.push({phase:'end',name,args});
   const data=name==='resolve_beauty_profile_for_salon_customer'?profile(args.p_customer_id):name==='resolve_beauty_profiles_for_salon_customers'?args.p_customer_ids.map(customer_id=>({customer_id,payload:profile(customer_id)})):fixtures[name]??[];
   return{data,error:fail[name]?{message:'Synthetic '+name+' unavailable',code:'XX000'}:null};
  };
  const chain={then:(yes,no)=>resolve().then(yes,no)};
  for(const method of ['select','eq','lt','gt','in','or','order','limit','returns'])chain[method]=()=>chain;
  chain.maybeSingle=resolve;return chain;
 }
 const db={from:query,rpc:query};
 const dependencies={'server-only':{},'@/lib/current-context':{isSalonManageContext:()=>true},'@/lib/permissions':{requirePermission:async name=>permissions.push(name),hasPermission:async name=>{permissions.push(name);return true;}},'@/lib/supabase/server':{createAuthenticatedSupabaseServerClient:async()=>{clients.push('client');return db;},getSupabaseConfig:()=>null},'@/lib/beauty-media':{normalizeBeautyMediaPath:value=>value??null,getBeautyMediaPublicUrl:()=>null},'@/types/booking':status,'@/lib/search-normalization':search,'@/lib/salon-profile':{getSalonProfileMediaUrl:path=>path?'https://example.invalid/'+path:null}};
 dependencies['@/lib/pos-ticket-calculations']=load(source('lib/pos-ticket-calculations.ts'),()=>({}));
 dependencies['@/lib/pos-ticket-financial-view']=load(source('lib/pos-ticket-financial-view.ts'),name=>dependencies[name]??{});
 dependencies['@/lib/booking-inspirations']=load(source('lib/booking-inspirations.ts'),name=>dependencies[name]??{});
 dependencies['@/lib/beauty-relationship']=load(beautySource,name=>dependencies[name]??{});
 dependencies['@/lib/pos-ticket-financial-sources']=load(source('lib/pos-ticket-financial-sources.ts'),name=>dependencies[name]??{});
 const module=load(bookingSource,name=>dependencies[name]??{});
 return{events,pending,clients,permissions,fixtures,context,release:name=>{pending.get(name)?.();pending.delete(name);},read:({detailOnly=false,ids,...params}={})=>module.getCurrentSalonBookingWorkspace({date:'2026-12-15',...params},context,{detailOnly,ids}),glance:()=>module.getCurrentSalonBookingGlance({date:'2026-12-15'},context)};
}
