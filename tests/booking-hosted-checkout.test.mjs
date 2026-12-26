import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';

const good='https://checkout.stripe.com/c/pay/cs_synthetic?locale=en#opaque%2Fvalue';
const invalid=['https://checkout.stripe.com.example.invalid/pay','https://checkout.stripe.com@malicious.invalid/pay',
  'https://user:pass@checkout.stripe.com/pay','https://checkout.stripe.com:443/pay','https://checkout.stripe.com:8443/pay',
  'https://billing.stripe.com/pay','https://connect.stripe.com/pay','https://checkout.stripe.com./pay',
  'http://checkout.stripe.com/pay','//checkout.stripe.com/pay','javascript:alert(1)',' https://checkout.stripe.com/pay',
  'https://checkout.stripe.com\\@malicious.invalid/pay','https://check\nout.stripe.com/pay',''];
const token='00000000-0000-4000-8000-000000000abc';
const order={id:'00000000-0000-4000-8000-000000000def',token,checkout:'hosted',status:'pending',stripe_session:'cs_synthetic',stripe_account:'acct_fixture',amount_cents:2000};
const localRequire=createRequire(import.meta.url);

async function compile(file,globals,plugins=[]){
  const out=await build({entryPoints:[file],bundle:true,write:false,platform:'node',format:'cjs',plugins});
  const mod={exports:{}};
  new Function('module','exports','require',...Object.keys(globals),out.outputFiles[0].text)(mod,mod.exports,localRequire,...Object.values(globals));
  return mod.exports;
}

test('booking links use exact Stripe Checkout, preserve normal browser navigation and limit native handoff to the existing bridge',async()=>{
  const state={assigned:[],messages:[],alerts:[]};
  const window={location:{assign:url=>state.assigned.push(url)},alert:v=>state.alerts.push(v),__reylumiNativePayments:1,
    webkit:{messageHandlers:{reylumi:{postMessage:m=>state.messages.push(m)}}}};
  const navigator={userAgent:'iPhone Safari'};
  const api=await compile('lib/open-market-payment.ts',{window,navigator});
  for(const v of invalid)assert.throws(()=>api.openBookingPayment(v),/invalid/);
  assert.equal(api.openBookingPayment(good),'browser');
  navigator.userAgent='Mozilla/5.0 ReylumiIOS/1.0';
  for(const v of invalid)assert.throws(()=>api.openBookingPayment(v),/invalid/);
  assert.equal(api.openBookingPayment(good),'native');
  assert.deepEqual(state.assigned,[good]);assert.deepEqual(state.messages,[{action:'open-payment',url:good}]);
  assert.equal(api.openMarketPayment('https://billing.stripe.com/p/session/synthetic'),true);
  assert.equal(api.openMarketPayment('https://connect.stripe.com/oauth/authorize'),true);
  assert.deepEqual(state.messages.slice(1),[{action:'open-payment',url:'https://billing.stripe.com/p/session/synthetic'},{action:'open-market-website'}]);
  delete window.__reylumiNativePayments;
  assert.equal(api.openBookingPayment(good),'native');assert.equal(state.alerts.length,0);
  assert.equal(api.openMarketPayment(good),false);assert.equal(state.alerts.length,1);
  assert.equal(state.messages.length,3);assert.equal(state.assigned.length,1);
});

test('the same existing deposit session is used for initial and retry links, with no new payment request',async()=>{
  const calls=[];
  let session={id:order.stripe_session,mode:'payment',livemode:true,client_reference_id:order.id,url:good,status:'open',metadata:{booking_deposit_order:order.id},currency:'usd',amount_total:2000,payment_status:'unpaid'};
  const fetch=async (url,init)=>{calls.push({url,method:init.method});return Response.json(session)};
  const stubs={
    'server-only':'',
    '@/lib/market-access':'export function marketAccessActive(){} export function marketPaidActive(){}',
    '@/lib/reylumi-membership-runtime':'export function membershipPluginAccess(){} export function reylumiMembershipRuntime(){}',
    '@/lib/market-payments':`export function marketPaymentSettings(){} export function marketServiceClient(){return{from(table){if(table!=="booking_deposit_orders")throw Error("unexpected table");return{select(){return this},eq(){return this},single:async()=>({data:${JSON.stringify(order)},error:null})}}}}`,
    '@/lib/market-plugins':'export function marketPluginContext(){}',
    '@/lib/supabase/server':'export function createSupabaseServerClient(){}',
    '@/lib/reylumi-config':'export const REYLUMI_METADATA_BASE="https://example.invalid"'
  };
  const api=await compile('lib/booking-deposit.ts',{fetch,process:{env:{BOOKING_STRIPE_SECRET_KEY:'synthetic'}}},[{name:'isolated-appointment-payment',setup(b){
    b.onResolve({filter:/.*/},args=>Object.hasOwn(stubs,args.path)?{path:args.path,namespace:'qa'}:null);
    b.onLoad({filter:/.*/,namespace:'qa'},args=>({contents:stubs[args.path]}));
  }}]);
  const start=()=>api.checkoutBookingDepositOrder(order,{},'demo@example.invalid');
  assert.equal((await start()).payment.url,good);
  assert.equal((await api.bookingDepositStatus(token)).payment.url,good);
  for(const url of invalid){
    session={...session,url};
    await assert.rejects(start(),/Secure checkout could not open/);
    assert.equal((await api.bookingDepositStatus(token)).payment,undefined);
  }
  session={...session,status:'expired',url:good};
  const expired=await api.bookingDepositStatus(token);
  assert.equal(expired.code,'expired');assert.equal(expired.payment,undefined);
  session={...session,status:'complete'};
  assert.equal((await start()).payment.url,undefined);
  assert(calls.length>0);
  assert(calls.every(c=>c.method==='GET'&&c.url.split('?')[0]==='https://api.stripe.com/v1/checkout/sessions/cs_synthetic'));
});
