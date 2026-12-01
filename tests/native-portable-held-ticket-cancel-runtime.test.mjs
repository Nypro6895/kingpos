import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import ts from 'typescript';
import {fixture,cancelId,ownerIds,id} from './helpers/portable-held-ticket-command-fixture.mjs';
import {nativeCommandBuildBoundary} from './helpers/native-command-build-boundary.mjs';

// The native wrapper is real. Unchanged register layout/providers are isolated
// at their existing callback boundary; both selected callbacks drive the real
// Saved-ticket Delete UI and the owning action proxy/client/AppLocalBridge.js.
// Standalone DeskRelay has no Delete UI today, so its callback is exposed in
// the embedded fixture for this contract check; this is not full-register QA.
test('installed Portable wrapper wires both Saved-ticket callbacks through the original bridge and fresh backend scope',{timeout:90000},async t=>{
  const pos=fs.readFileSync('app/pos/pos-desk-client.tsx','utf8');
  const ast=ts.createSourceFile('pos.tsx',pos,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
  let forwarding=false;
  function visit(node){
    if(ts.isJsxSelfClosingElement(node)&&node.tagName.getText(ast)==='DeskRelay')forwarding ||= node.attributes.properties.some(p=>ts.isJsxAttribute(p)&&p.name.text==='cancel'&&p.initializer&&ts.isJsxExpression(p.initializer)&&p.initializer.expression?.getText(ast)==='heldTicketCancel');
    ts.forEachChild(node,visit);
  }visit(ast);assert.ok(forwarding,'The unchanged register must forward its injected cancellation callback');
  const relayPath=path.resolve('app/service-relay/desk-relay.tsx').replaceAll('\\','/');
  const scope=id(1)+':'+id(2);
  const desk={salonId:id(1),defaults:{staffCheckInEnabled:false},services:[],staff:[],today:'2026-12-01',waitingVisits:[],liveDraft:null,pairedWorkstation:false};
  const mocks={
    '@/components/workspace-language':'export function WorkspaceText({text}){return text} export function useWorkspaceTranslation(){return text=>text}',
    '@/components/overlay-dismissal':'export function useNativeDialogNavigation(){};export function useTransientOverlay(){}',
    '@/components/use-overlay-viewport':'export function useOverlayViewport(){}',
    '@/components/rewardlumi/visit-rewards':'export function VisitRewards(){return null}',
    '@/lib/rewardlumi-client':'export function rewardTransport(){return {}}',
    '@/components/gift-card/pos-gift-card':'export function GiftPosControl(){return null}',
    '@/lib/pos-workspace-sync':'export function subscribePosChanges(){return ()=>{}}',
    '@/lib/staff-scan':'export function validScanLines(){return true}',
    '@/lib/app-local-resource':'export const useAppLocalResource=()=>({data:'+JSON.stringify(desk)+'})',
    '@/app/service-relay/desk-relay':`import {DeskRelay as Real} from ${JSON.stringify(relayPath)};export function DeskRelay(props){return <div data-fixture-branch="standalone"><Real {...props} embedded/></div>}`,
    '@/app/pos/pos-desk-client':`import {DeskRelay} from ${JSON.stringify(relayPath)};export function PosDeskClient(props){return <div data-fixture-branch="register"><DeskRelay embedded salonId=${JSON.stringify(id(1))} load={()=>props.heldTicketLoad(true)} cancel={props.heldTicketCancel}/></div>}`,
  };
  for(const [module,name]of [['@/app/pos/portable/portable-workspace-state','PortableWorkspaceStateProvider'],['@/app/pos/single-workspace-window','SingleWorkspaceWindow'],['@/components/receipt-print-context','ReceiptContextProvider'],['@/app/pos/portable/portable-native-storage-boundary','PortableNativeStorageBoundary']])mocks[module]=`export const ${name}=({children})=>children`;
  for(const [module,name]of [['@/app/pos/portable/portable-workspace-tabs','PortableWorkspaceTabs'],['@/app/pos/portable/touch-keyboard','PortableTouchKeyboard'],['@/app/pos/portable/check-in/portable-check-in-client','PortableCheckInClient'],['@/app/pos/portable/book/portable-book-workspace','PortableBookWorkspace'],['@/app/pos/portable/ticket/portable-ticket-client','PortableTicketClient'],['@/app/pos/pos-rapid-mobile-bridge','PosRapidMobileBridge'],['@/app/pos/portable/prepare-workspace-device','PrepareWorkspaceDevice'],['@/app/pos/portable/portable-native-preparation','PortableNativePreparation'],['./app-local-portable-report','AppLocalPortableReport']])mocks[module]=`export const ${name}=()=>null`;
  const boundary=await nativeCommandBuildBoundary();
  const context={context:{scope},grant:{kind:'portable',scope},portable:{scope,devicePrepared:true,capabilities:['portable.pos.use'],offlineEnabled:false,timeZone:'America/Chicago',salonId:id(1)}};
  const contents=`import React from 'react';import{createRoot}from'react-dom/client';import{AppLocalPortableWorkspace}from'./components/app-local-portable-workspace';import{setAppLocalCommandScope}from'./lib/app-local-command-client';setAppLocalCommandScope(${JSON.stringify(scope)});createRoot(document.getElementById('root')).render(<AppLocalPortableWorkspace path="/pos/portable" context={${JSON.stringify(context)}}/>);`;
  const built=await build({stdin:{contents,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,outdir:'fixture',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'isolated-layout-read-boundaries',setup(b){b.onResolve({filter:/.*/},args=>Object.hasOwn(mocks,args.path)?{path:args.path,namespace:'fixture'}:undefined);b.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:mocks[args.path],loader:'tsx',resolveDir:process.cwd()}));}},boundary.nextPlugin],loader:{'.css':'empty'}});
  const js=built.outputFiles.find(file=>file.path.endsWith('.js')).text;
  const bridge=fs.readFileSync('ios/Reylumi/AppLocalBridge.js','utf8');
  const loadId='action.'+createHash('sha256').update('app/pos/portable/actions.ts#portableLoadServiceRelay').digest('hex').slice(0,24);
  const scenarios=new Map(),records=[];
  const ticket={visitId:id(3),customerName:'Synthetic Customer',queueNumber:1,revision:7,status:'checkout',lines:[{id:id(8),serviceName:'Manicure',staffName:'Synthetic Staff',amount:40}],requestedServices:[],offers:[]};
  const server=createServer(async(req,res)=>{
    const url=new URL(req.url,'http://127.0.0.1');
    if(url.pathname==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(js);return}
    if(url.pathname==='/native-message'){
      try{
        let raw='';for await(const chunk of req)raw+=chunk;const {scenario,input}=JSON.parse(raw),state=scenarios.get(scenario);state.messages.push(input);
        let reply;
        if(input.name===loadId)reply={value:{data:{installed:true,tickets:state.visible?[ticket]:[]}}};
        else if(input.kind==='command'){
          const {scope,...args}=input.args;
          const result=await state.backend.send({name:input.name,scope,args});
          reply=result.status===200&&result.body.ok?result.body.data:{__hostError:{status:result.status,message:result.body.error}};
          if(reply?.value?.ok)state.visible=false;
        }else throw Error('Unexpected native request');
        res.setHeader('Content-Type','application/json');res.end(JSON.stringify(reply));
      }catch(error){res.statusCode=500;res.end(JSON.stringify({error:error.message}))}return;
    }
    const scenario=url.searchParams.get('scenario');
    const bootstrap=`window.__reylumiAppLocalContext={version:1,nonce:'synthetic-native-nonce',scopeEpoch:7,generation:'synthetic-native-generation'};window.webkit={messageHandlers:{appLocal:{postMessage:async input=>{const response=await fetch('/native-message',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({scenario:${JSON.stringify(scenario)},input})});return await response.json()}}}};(function(location){${bridge}\n})({protocol:'reylumi-app:',hostname:'bundle'});`;
    res.setHeader('Content-Type','text/html');res.end('<!doctype html><div id="root"></div><script>'+bootstrap+'</script><script src="/fixture.js"></script>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  try{for(const branch of ['standalone','register'])for(const denied of [false,true])await t.test(branch+(denied?' revoked scope':' fresh scope'),async()=>{
    const scenario=branch+'-'+denied,state={backend:fixture({sessionRevoked:denied}),messages:[],visible:true};scenarios.set(scenario,state);
    const page=await browser.newPage({viewport:{width:1000,height:800}});const errors=[];page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(5000);
    await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    try{
      await page.goto(origin+'/?scenario='+scenario);
      const panel=page.locator('[data-fixture-branch="'+branch+'"]');
      await panel.getByRole('button',{name:'Delete saved ticket Synthetic Customer',exact:true}).click();
      assert.equal(state.backend.calls.scopeReads,0,'Confirmation alone must not write');
      await panel.getByRole('button',{name:'Delete ticket',exact:true}).click();
      await page.waitForFunction(()=>!document.querySelector('[role="alertdialog"] button[disabled]'));
      const cancellations=state.messages.filter(message=>message.name===cancelId||ownerIds.includes(message.name));
      assert.equal(cancellations.length,1);assert.equal(cancellations[0].name,cancelId,'The native callback must never fall back to the Owner handler');
      assert.equal(cancellations[0].args.scope,scope);assert.equal(cancellations[0].nonce,'synthetic-native-nonce');assert.equal(cancellations[0].scopeEpoch,7);assert.equal(state.backend.calls.scopeReads,1);
      if(denied){await panel.getByRole('alert').waitFor();assert.equal(state.backend.calls.rpc.length,0);assert.equal(await panel.getByRole('button',{name:'Delete saved ticket Synthetic Customer',exact:true}).count(),1);}
      else{await panel.getByText('No held tickets',{exact:true}).waitFor();assert.equal(state.backend.calls.rpc.length,1);assert.equal(state.backend.calls.rpc[0].args.p_salon,id(1));assert.equal(state.backend.calls.rpc[0].args.p_expected,7);}
      assert.deepEqual(errors,[]);records.push({branch,denied,commandId:cancellations[0].name,freshScopeReads:state.backend.calls.scopeReads,cancellationRpcs:state.backend.calls.rpc.length,passed:true});
    }finally{await page.close()}
  });}finally{await browser.close();await new Promise(resolve=>server.close(resolve));fs.mkdirSync('artifacts/portable-native-cancel-r3-20261201',{recursive:true});fs.writeFileSync('artifacts/portable-native-cancel-r3-20261201/wrapper-bridge-results.json',JSON.stringify({actualWrapper:true,actualSavedTicketUi:true,actualActionProxy:true,actualCommandClient:true,actualAppLocalBridge:true,actualBackendScopeValidator:true,layoutForwardingBoundaryIsolated:true,standaloneCallbackExposedAsEmbeddedFixture:true,physicalDevice:false,records},null,2));}
});
