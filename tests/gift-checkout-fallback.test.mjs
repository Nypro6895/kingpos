import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),mobile='a'.repeat(64),sessionId='00000000-0000-4000-8000-000000000001',visitId='00000000-0000-4000-8000-000000000002';
async function load(entry,stubs={}){
  const built=await build({entryPoints:[entry],bundle:true,write:false,platform:'node',format:'cjs',plugins:[{name:'isolated',setup(b){b.onResolve({filter:/.*/},a=>Object.hasOwn(stubs,a.path)?{path:a.path,namespace:'fixture'}:undefined);b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:stubs[a.path]}));}}]});
  const module={exports:{}};new Function('require','module','exports',built.outputFiles[0].text)(require,module,module.exports);return module.exports;
}
test('Gift public QR and checkout fallback use configured public HTTPS, never a terminal origin',async()=>{
  const env=process.env.NEXT_PUBLIC_APP_URL,mode=process.env.NODE_ENV;
  try{
    delete process.env.NEXT_PUBLIC_APP_URL;
    const {giftPublicLink}=await load('lib/gift-public-link.ts');
    for(const page of [{protocol:'http:',origin:'http://127.0.0.1:3000'},{protocol:'http:',origin:'http://localhost:3000'},{protocol:'reylumi-app:',origin:'null'},{protocol:'https:',origin:'https://arbitrary.invalid'}])assert.equal(giftPublicLink('mobile',mobile,page),'https://reylumi.com/gift-cards#mobile='+mobile);
    process.env.NEXT_PUBLIC_APP_URL='https://configured-preview.example.invalid';assert.equal(giftPublicLink('card',mobile),'https://configured-preview.example.invalid/gift-cards#card='+mobile);
    process.env.NODE_ENV='development';process.env.NEXT_PUBLIC_APP_URL='http://localhost:3000';assert.equal(giftPublicLink('mobile',mobile),'https://reylumi.com/gift-cards#mobile='+mobile);
    process.env.NEXT_PUBLIC_APP_URL='https://localhost';assert.equal(giftPublicLink('mobile',mobile),'https://reylumi.com/gift-cards#mobile='+mobile);
  }finally{if(env===undefined)delete process.env.NEXT_PUBLIC_APP_URL;else process.env.NEXT_PUBLIC_APP_URL=env;if(mode===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=mode;}
});
test('fallback keeps only an open unexpired checkout mobile fragment and rejects external, card, query and encoded paths',async()=>{
  const {giftCheckoutUrl,readGiftCheckoutUrl,giftCheckoutPath}=await load('lib/gift-checkout-fallback.ts');
  const s={mobile,status:'open',expires:new Date(Date.now()+600000).toISOString(),total:2500};
  const href='https://reylumi.com/gift-cards#mobile='+mobile;
  assert.equal(giftCheckoutUrl(s),href);assert.equal(giftCheckoutPath(mobile),'/gift-cards#mobile='+mobile);assert.equal(readGiftCheckoutUrl(href),href);
  for(const bad of [{...s,status:'completed'},{...s,status:'cancelled'},{...s,expires:new Date(Date.now()-1).toISOString()},{...s,mobile:'bad'},{...s,total:0}])assert.equal(giftCheckoutUrl(bad),null);
  for(const bad of ['https://other.invalid/gift-cards#mobile='+mobile,'http://reylumi.com/gift-cards#mobile='+mobile,'https://reylumi.com/gift-cards#card='+mobile,'https://reylumi.com/gift-cards?next=bad#mobile='+mobile,'https://reylumi.com/gift-cards#mobile=%61'+mobile.slice(1)])assert.equal(readGiftCheckoutUrl(bad),null);
});

test('actual native role adapter opens the same HTTPS checkout before a quote-less approval, without repeating a mutation',async()=>{
  const previousWindow=globalThis.window,previousFetch=globalThis.fetch;
  const trace=[],s={id:sessionId,mobile,status:'open',expires:new Date(Date.now()+600000).toISOString(),total:2500};
  const transport={request:async request=>{trace.push(structuredClone(request));return request.kind==='online'?{ok:true}:{status:200,body:JSON.stringify({session:s}),headers:{'Content-Type':'application/json'}};}};
  globalThis.window={__reylumiAppLocalContext:{version:1,nonce:'synthetic-nonce',scopeEpoch:1,generation:'synthetic-generation'},__reylumiAppLocalTransport:transport,dispatchEvent(){}};
  globalThis.fetch=async()=>{throw Error('Network forbidden in native fixture');};
  try{
    const {createAppLocalRoleHttpFetch}=await load('lib/app-local-role-http-client.ts',{
      './bounded-get':'export const fetchBoundedGet=()=>{throw Error("No network")};export const fetchWithDeadline=fetchBoundedGet;',
      './experience-persistent-cache':'export const acceptExperienceOfflineGrant=()=>{};export const clearExperienceSnapshots=()=>{};export const getExperienceDeviceGeneration=()=>"fixture";',
      './read-request-trace-protocol':'export const APP_LOCAL_READ_REQUEST_ID="fixture";export const captureAppLocalReadTrace=v=>v;export const newReadRequestId=()=>null;export const responseReadTrace=()=>({});',
    });
    let scope='scope-a';const request=createAppLocalRoleHttpFetch({scope:()=>scope});
    const call=body=>request('https://reylumi.com'+(body.scope==='wallet'?'/api/gift-cards':'/api/rewards'),{method:'POST',body:JSON.stringify(body),headers:{'Content-Type':'application/json'}});
    let response=await call({scope:'wallet',op:'approve',args:{mobile,cardId:sessionId}});assert.equal(response.status,409);assert.equal((await response.json()).checkoutUrl,'https://reylumi.com/gift-cards#mobile='+mobile);
    assert.deepEqual(trace.map(r=>[r.kind,r.name]),[['command','http.benefits.gift-cards'],['online','open']]);assert.equal(trace[0].args.input.op,'mobile');assert.equal(trace[1].args.path,'/gift-cards#mobile='+mobile);assert.ok(trace.every(r=>r.nonce==='synthetic-nonce'&&r.scopeEpoch===1));
    trace.length=0;response=await call({scope:'personal',op:'gift-approve',args:{visitId,cardId:sessionId}});assert.equal(response.status,409);assert.equal(trace[0].args.input.op,'gift-load');assert.equal(trace[0].args.input.args.visitId,visitId);assert.equal(trace[1].args.path,'/gift-cards#mobile='+mobile);
    trace.length=0;s.expires=new Date(Date.now()-1).toISOString();response=await call({scope:'wallet',op:'approve',args:{mobile,cardId:sessionId}});assert.equal(response.status,400);assert.equal(trace.length,1);assert.equal((await response.json()).checkoutUrl,undefined);
    trace.length=0;s.expires=new Date(Date.now()+600000).toISOString();transport.request=async request=>{trace.push(request);scope='scope-b';return{status:200,body:JSON.stringify({session:s}),headers:{}};};
    await assert.rejects(call({scope:'wallet',op:'approve',args:{mobile,cardId:sessionId}}),/account has changed/i);assert.equal(trace.length,1);
  }finally{globalThis.window=previousWindow;globalThis.fetch=previousFetch;}
});

test('native adapter preserves valid quote requests and refuses an untrusted destination without handoff',async()=>{
  const {createAppLocalRoleHttpFetch}=await load('lib/app-local-role-http-client.ts',{'./app-local-host':'export const getAppLocalHost=()=>{throw Error("Explicit host required")};'});
  const calls=[],opened=[],original=[];
  const host={isNative:true,command:async(name,args)=>{calls.push({name,args});return{status:200,body:'{}',headers:{}};},openOnline:async path=>opened.push(path)};
  const request=createAppLocalRoleHttpFetch({scope:()=> 'scope-a',host:()=>host,fetch:async(input)=>{original.push(input);return new Response(null,{status:418});}});
  const args={mobile,cardId:sessionId,expectedSessionId:sessionId,expectedRevision:0,expectedTotal:2500};
  assert.equal((await request('https://reylumi.com/api/gift-cards',{method:'POST',body:JSON.stringify({scope:'wallet',op:'approve',args})})).status,200);assert.equal(calls.length,1);assert.equal(calls[0].args.input.op,'approve');assert.deepEqual(calls[0].args.input.args,args);assert.equal(opened.length,0);
  assert.equal((await request('https://other.invalid/api/gift-cards',{method:'POST',body:'{}'})).status,418);assert.equal(calls.length,1);assert.equal(original.length,1);
});
