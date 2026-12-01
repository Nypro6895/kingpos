import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';

test('Booking service photos reuse exact public salon/service links without new reads or unrelated thumbnails',async()=>{
 const source=readFileSync('lib/public-booking.ts','utf8');
 const fn=source.slice(source.indexOf('async function loadRawContext('),source.indexOf('function unavailablePage('));
 const built=await build({stdin:{loader:'ts',contents:`
 const MAX_PUBLIC_SLOT_DAYS=45;
 const cleanDate=()=>null;const addDays=(date,n)=>new Date(+date+n*86400000);
 const createSupabaseServerClient=()=>({rpc:async(name,args)=>{globalThis.mediaCalls.push({name,args});return{data:globalThis.mediaContext,error:null}}});
 const parseContextPayload=value=>value;
 const loadPublicContentBookingOptions=async()=>globalThis.mediaOptions;
 ${fn}
 export{loadRawContext};`},write:false,platform:'node',format:'esm'});
 const {loadRawContext}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
 globalThis.mediaCalls=[];
 globalThis.mediaContext={services:[{id:'mani',name:'Manicure',basePrice:25,durationMinutes:25},{id:'full',name:'Full Set',basePrice:40,durationMinutes:45},{id:'fill',name:'Fill-in',basePrice:35,durationMinutes:40},{id:'wax',name:'Wax',basePrice:10,durationMinutes:10}],looks:[{serviceId:'mani',imageUrl:null},{serviceId:'full',imageUrl:'https://media.example/full.jpg'},{serviceId:'unrelated',imageUrl:'https://media.example/unrelated.jpg'}]};
 globalThis.mediaOptions=[{salonId:'other',primaryServiceId:'mani',sourceType:'salon_profile_look',imageUrl:'https://media.example/foreign.jpg'},{salonId:'salon',primaryServiceId:'mani',sourceType:'beauty_post',imageUrl:'https://media.example/attributed.jpg'},{salonId:'salon',primaryServiceId:'mani',sourceType:'salon_profile_update',imageUrl:'https://media.example/mani.jpg'},{salonId:'salon',primaryServiceId:'full',sourceType:'salon_profile_update',imageUrl:'https://media.example/older-full.jpg'},{salonId:'salon',primaryServiceId:'other',additionalServices:[{serviceId:'fill'}],sourceType:'salon_profile_update',imageUrl:'https://media.example/different-primary.jpg'}];
 try{
  const data=await loadRawContext('salon');
  assert.deepEqual(data.services.map(s=>s.imageUrl),['https://media.example/mani.jpg','https://media.example/full.jpg',null,null]);
  assert.deepEqual(data.services.map(({imageUrl,...s})=>s),[{id:'mani',name:'Manicure',basePrice:25,durationMinutes:25},{id:'full',name:'Full Set',basePrice:40,durationMinutes:45},{id:'fill',name:'Fill-in',basePrice:35,durationMinutes:40},{id:'wax',name:'Wax',basePrice:10,durationMinutes:10}]);
  assert.equal(mediaCalls.length,1,'uses the existing context and content reads');
 }finally{delete globalThis.mediaCalls;delete globalThis.mediaContext;delete globalThis.mediaOptions;}
});
