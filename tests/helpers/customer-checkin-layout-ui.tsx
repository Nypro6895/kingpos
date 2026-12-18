// eslint-disable-next-line @typescript-eslint/ban-ts-comment -- Synthetic transport fixtures are separate from production DTO validation.
// @ts-nocheck -- Synthetic service boundaries; the production customer components run unchanged.
import React from 'react';
import {createRoot} from 'react-dom/client';
import {CustomerDisplayClient} from '@/app/pos/customer-display/customer-display-client';

const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const now=new Date().toISOString();
const long=new URLSearchParams(location.search).has('long');
const settings={appDownloadUrl:'https://example.invalid',customerBackgroundImageUrl:null,customerLeftAdImageUrl:null,customerRightAdImageUrl:null,customerLeftAdText:'',customerRightAdText:'',customerPromoTitle:'Welcome',customerPromoBody:'',salonLogoUrl:null,salonName:long?'Synthetic Salon With A Very Long Display Name For Responsive Acceptance':'Local QA Salon',customerShowSalonName:true,customerShowCustomerName:true,customerShowServiceName:true,customerShowStaffName:true,customerShowReceiptStatus:true,customerShowBarcode:false,tipSuggestions:[10,15,20]};
const snapshot={id:id(1),salon_id:id(2),token:'customer-layout-fixture',status:'draft',completed_at:null,reset_at:null,customer:null,customer_handoff_started_at:null,customer_version:0,receipt_version:0,selected_staff_id:null,server_now:now,staff_lines:[],subtotal:0,tax:0,discount:0,tip:0,total:0,total_before_tip:0,last_customer_action_id:null,last_tip_action_id:null,updated_at:now,version:1};
const services=Array.from({length:18},(_,index)=>({id:id(100+index),name:index===0?'Manicure':index===17?'Synthetic service with a very long description to verify wrapping without clipped controls':`Service ${index+1}`,basePrice:25+index,category:index%2?'Feet':'Hands',durationMinutes:30,sortOrder:index}));
const visit={id:id(20),customerId:id(21),firstName:long?'Alexandramariatheresawithaverylongcustomername':'Maya',checkedInAt:now,status:'waiting',source:'customer_screen',appointmentId:null,ticketId:null,requestedServices:[]};
window.customerLayoutFixture={commands:[],holdPhone:false,holdServices:false,errorPhone:false,errorServices:false,releasePhone:null,releaseServices:null};
const transport={subscribe(receive,status){queueMicrotask(()=>{receive(null);status('connected')});return()=>{}},getScopeKey:()=> 'customer-layout-fixture',subscribeBenefits:()=>()=>{},tip:async()=>false,customer:async()=>false,dismiss(){},command:async(name,input)=>{
 const fixture=window.customerLayoutFixture;fixture.commands.push({name,input});
 if(name==='settings')return settings;
 if(name==='phone'){
  if(fixture.holdPhone)await new Promise(resolve=>fixture.releasePhone=resolve);
  if(fixture.errorPhone)return{ok:false,error:'Synthetic connection failure. Please try again.'};
  return !input.name?{ok:false,code:'profile_required',error:'Enter your name to continue.'}:{ok:true,data:{mode:'check_in',state:'checked_in',visit}};
 }
 if(name==='services'){
  if(fixture.holdServices)await new Promise(resolve=>fixture.releaseServices=resolve);
  return fixture.errorServices?{ok:false,error:'Synthetic save failed. Please try again.'}:{ok:true,data:{mode:'check_in',state:'checked_in',visit:{...visit,requestedServices:services.filter(service=>input.serviceIds.includes(service.id))}}};
 }
 if(name==='rewards')return{view:{enabled:false}};
 if(name==='checkin.receipt.issue')return{receipt:null};
 return{ok:true,data:[]};
}};
createRoot(document.getElementById('root')).render(<CustomerDisplayClient token="customer-layout-fixture" settings={settings} initialSnapshot={snapshot} serviceCatalog={services} transport={transport}/>);
