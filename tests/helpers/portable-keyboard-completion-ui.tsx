// eslint-disable-next-line @typescript-eslint/ban-ts-comment -- Synthetic boundary data is deliberately separate from hosted DTO validation.
// @ts-nocheck -- Isolated transport data; production keyboard/customer components run unchanged.
import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {CustomerDisplayClient} from '@/app/pos/customer-display/customer-display-client';
import {DeviceInputSettings} from '@/app/pos/portable/keyboard-settings';
import {PortableTouchKeyboard} from '@/app/pos/portable/touch-keyboard';
import {dismissPortableKeyboard} from '@/lib/portable-touch-input';
import '@/app/pos/portable/device-input-settings.css';
const now=new Date().toISOString();
const snapshot={id:'fixture-customer-draft',salon_id:'fixture-salon',token:'fixture',status:'draft',completed_at:null,reset_at:null,customer:null,customer_handoff_started_at:null,customer_version:0,receipt_version:0,selected_staff_id:null,server_now:now,staff_lines:[],subtotal:0,tax:0,discount:0,tip:0,total:0,total_before_tip:0,last_customer_action_id:null,last_tip_action_id:null,updated_at:now,version:1};
window.keyboardFixture={commands:[]};
const transport={subscribe(receive,status){queueMicrotask(()=>{receive(null);status('connected')});return()=>{}},getScopeKey:()=> 'keyboard-fixture',subscribeBenefits:()=>()=>{},tip:async()=>false,customer:async()=>false,dismiss(){},command:async(name,input)=>{
 window.keyboardFixture.commands.push({name,input});
 if(name==='settings')return{appDownloadUrl:'https://example.invalid',customerBackgroundImageUrl:null,customerLeftAdImageUrl:null,customerRightAdImageUrl:null,customerLeftAdText:'Welcome',customerRightAdText:'',customerPromoTitle:'Welcome',customerPromoBody:'',salonLogoUrl:null,salonName:'Keyboard QA Salon',customerShowSalonName:true,customerShowCustomerName:true,customerShowServiceName:true,customerShowStaffName:true,customerShowReceiptStatus:true,customerShowBarcode:false,tipSuggestions:[10,15,20]};
 if(name==='phone')return !input.name?{ok:false,code:'profile_required',error:'Enter your name to continue.'}:{ok:true,data:{mode:'checkout',visit:null,snapshot:{...snapshot,customer:{id:'fixture-customer',name:input.name,phone:input.phone},version:2,customer_version:1}}};
 return{ok:false,error:'Local keyboard QA has no backend'};
}};
function Minimal(){const[value,setValue]=useState('');return <><main data-portable-shell style={{height:'100dvh',padding:8,boxSizing:'border-box',overflow:'auto'}}><DeviceInputSettings/><DeviceInputSettings role="customer"/><label>POS field<input aria-label="POS field" maxLength={12} value={value} onChange={e=>setValue(e.target.value)}/></label><output>{value}</output><button onClick={dismissPortableKeyboard}>Dismiss from Book</button><PortableTouchKeyboard/></main><section data-customer-keyboard-scope><label>Customer field<input aria-label="Customer field" data-touch-keyboard-type="name" maxLength={12}/></label><PortableTouchKeyboard role="customer" scopeSelector="[data-customer-keyboard-scope]"/></section></>}
createRoot(document.getElementById('root')).render(new URLSearchParams(location.search).has('minimal')?<Minimal/>:<CustomerDisplayClient token="fixture" settings={{appDownloadUrl:'https://example.invalid',customerBackgroundImageUrl:null,customerLeftAdImageUrl:null,customerRightAdImageUrl:null,customerLeftAdText:'Welcome',customerRightAdText:'',customerPromoTitle:'Welcome',customerPromoBody:'',salonLogoUrl:null,salonName:'Keyboard QA Salon',customerShowSalonName:true,customerShowCustomerName:true,customerShowServiceName:true,customerShowStaffName:true,customerShowReceiptStatus:true,customerShowBarcode:false,tipSuggestions:[10,15,20]}} initialSnapshot={snapshot} serviceCatalog={[]} transport={transport}/>);
