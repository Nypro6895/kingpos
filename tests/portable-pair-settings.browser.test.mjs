import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createServer} from 'node:http';
import {chromium} from 'playwright-core';

const bundle=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React,{useState}from'react';import{createRoot}from'react-dom/client';
 import{PortablePairSettings}from'./app/pos/settings/portable-pair-settings';
 window.calls=[];window.receipts={};window.pins={'first-key':'1234'};
 window.pairs=[{id:'first-key',accessId:'front-counter',isActive:true,pairMode:false,legacy:true,pos:{label:'POS',lastSeenAt:null},customer:{label:'Customer',lastSeenAt:null},legacyCustomerCount:2}];
 if(new URL(location.href).searchParams.has('multiple')){window.pairs.push({id:'second-key',accessId:'second-counter',pairMode:true,pos:{label:'Other POS',lastSeenAt:null},customer:{label:'Other customer',lastSeenAt:null}});window.pins['second-key']='4567';}
 function App(){const[salon,setSalon]=useState('first-salon');const[allowed,setAllowed]=useState(!new URL(location.href).searchParams.has('denied'));const[visible,setVisible]=useState(true);window.switchSalon=()=>setSalon('second-salon');window.changePermission=setAllowed;window.changeVisibility=setVisible;return <><button onClick={()=>setSalon('second-salon')}>Switch salon</button><React.Activity mode={visible?'visible':'hidden'}><PortablePairSettings salonId={salon} canManage={allowed}/></React.Activity></>;}createRoot(document.getElementById('root')).render(new URL(location.href).searchParams.has('strict')?<React.StrictMode><App/></React.StrictMode>:<App/>);
`},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',plugins:[{name:'isolated-owner-id-actions',setup(b){
 b.onResolve({filter:/^(?:@\/(?:components\/workspace-language|app\/pos\/portable-pairs-actions)|next\/navigation)$/},({path})=>({path,namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:path==='next/navigation'?`export const usePathname=()=>'/pos/settings';export const useSearchParams=()=>new URLSearchParams();`:path.endsWith('workspace-language')?`export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>x=>x;`:`
 export async function managePortablePairAction(salonId,input){
  window.calls.push({salonId,...input});
  if(input.action==='list'){
   if(window.holdNextList){window.holdNextList=false;const snapshot={pairs:structuredClone(window.pairs)};return new Promise(resolve=>window.releaseHeldList=()=>resolve(snapshot));}
   if(window.listFailure)return{error:'Fixture refresh failure'};
   if(salonId==='first-salon'&&new URL(location.href).searchParams.has('slow'))return new Promise(resolve=>window.resolveOldList=()=>resolve({pairs:structuredClone(window.pairs)}));
   return{pairs:salonId==='second-salon'?[{id:'next-salon-key',accessId:'next-salon-counter',pairMode:true,pos:null,customer:null}]:structuredClone(window.pairs)};
  }
  if(!['create','signout','passcode','delete'].includes(input.action))return{error:'Unexpected action'};
  if(window.holdAction===input.action){window.holdAction=null;await new Promise(resolve=>window.releaseHeldMutation=resolve);}
  if(!/^[a-f0-9-]{36}$/.test(input.requestId??''))return{error:'A request ID is required'};
  const body=JSON.stringify(input);const previous=window.receipts[input.requestId];
  if(previous){if(previous.body!==body)return{error:'Request ID reused for different values'};return{pairs:structuredClone(window.pairs),replayed:true};}
  const p=window.pairs.find(x=>x.id===input.keyId);
  if(input.action==='create'){
   if(window.pairs.some(x=>x.accessId===input.accessId))return{error:'That ID is already in use.'};
   window.pairs.push({id:'new-'+input.accessId,accessId:input.accessId,pairMode:true,isActive:true,pos:null,customer:null});window.pins['new-'+input.accessId]=input.passcode;
  }else{
   if(!p)return{error:'ID not found'};
   if(p.permanentlyLocked&&input.action!=='delete')return{error:'Permanently locked'};
   if(input.action==='signout'){p.pos=null;p.customer=null;}
   if(input.action==='passcode'){
    if(window.pins[p.id]===input.passcode)return{error:'New passcode must be different.'};
    window.pins[p.id]=input.passcode;p.pos=null;p.customer=null;p.pairMode=true;p.legacy=false;p.isActive=true;p.lockRounds=0;p.lockedUntil=null;p.legacyCustomerCount=0;
   }
   if(input.action==='delete')window.pairs=window.pairs.filter(x=>x.id!==input.keyId);
  }
  window.receipts[input.requestId]={body};
  if(window.loseAction===input.action){window.loseAction=null;return{error:'Connection lost after apply'};}
  return{pairs:structuredClone(window.pairs)};
 }`}));
}}]});

async function fixture(work,query=''){
 const server=createServer((req,res)=>{res.setHeader('Content-Type',req.url==='/bundle.js'?'text/javascript':'text/html');res.end(req.url==='/bundle.js'?bundle.outputFiles[0].text:'<div id="root"></div><script src="/bundle.js"></script>');});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 try{const page=await browser.newPage({viewport:{width:390,height:844}}),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.addInitScript(()=>{localStorage.setItem('unsubmitted-receipt','original-id-and-values');const interval=window.setInterval.bind(window);window.setInterval=(handler,ms,...args)=>{if(ms===30000)window.fixturePoll=handler;return interval(handler,ms,...args);};});await page.goto(`http://127.0.0.1:${server.address().port}${query}`);await work(page);assert.deepEqual(errors,[]);}finally{await browser.close();await new Promise(r=>server.close(r));}
}
const settleDialogEvents=page=>page.evaluate(()=>new Promise(resolve=>{let frames=0;const next=()=>++frames===6?resolve():requestAnimationFrame(next);next();}));
const card=(page,id='front-counter')=>page.getByRole('article',{name:'Portable ID '+id});
const createSheet=page=>page.getByRole('dialog',{name:'Create Portable ID',exact:true});
const createForm=page=>createSheet(page).getByRole('form',{name:'Create Portable ID',exact:true});
const manageSheet=page=>page.getByRole('dialog',{name:'Manage Portable ID',exact:true});
async function openCreate(page){await page.getByRole('button',{name:'Create ID',exact:true}).click();await createSheet(page).waitFor();return createForm(page);}
async function openManage(page,id='front-counter'){await card(page,id).getByRole('button',{name:'Manage',exact:true}).click();await manageSheet(page).waitFor();await manageSheet(page).getByRole('heading',{name:id,exact:true}).waitFor();return manageSheet(page);}
async function openAction(page,action,id='front-counter'){const sheet=await openManage(page,id);await sheet.getByRole('button',{name:action,exact:true}).click();const confirm=page.getByRole('alertdialog',{name:action,exact:true});await confirm.waitFor();return confirm;}

test('Portable ID HTML validation blocks malformed IDs and accepts the existing character and length boundaries',{timeout:30000},async()=>fixture(async page=>{
 const patternErrors=[];page.on('console',message=>{if(message.type()==='error'&&/pattern|regular expression|character class/i.test(message.text()))patternErrors.push(message.text());});
 await card(page).waitFor();const form=await openCreate(page),id=form.getByLabel('ID',{exact:true});
 await form.getByLabel('4-digit passcode',{exact:true}).fill('0123');
 for(const value of ['ab','bad id','bad/id','café']){
  await id.fill(value);assert.equal(await id.evaluate(element=>element.checkValidity()),false,value);
  await form.getByRole('button',{name:'Create ID',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.calls.filter(call=>call.action==='create').length),0,`Invalid ID must not reach the action: ${value}`);
 }
 for(const value of ['Ab3','a.b','a_b','a-b','a'.repeat(48)]){
  await id.fill(value);assert.equal(await id.evaluate(element=>element.checkValidity()),true,value);
 }
 // Programmatic assignment bypasses maxLength typing truncation; the pattern
 // still rejects an overlong value rather than silently losing its constraint.
 assert.equal(await id.evaluate(element=>{element.value='a'.repeat(49);return element.checkValidity();}),false);
 await id.fill('valid._-id');await form.getByRole('button',{name:'Create ID',exact:true}).click();
 await createSheet(page).waitFor({state:'hidden'});await card(page,'valid._-id').waitFor();
 const calls=await page.evaluate(()=>window.calls.filter(call=>call.action==='create'));
 assert.equal(calls.length,1);assert.equal(calls[0].accessId,'valid._-id');assert.equal(calls[0].passcode,'0123');
 assert.deepEqual(patternErrors,[],'The browser must compile the HTML pattern without a console SyntaxError');
}));

test('compact Owner list shows only Manage; creation opens two fields and retries a leading-zero PIN with one request ID',{timeout:30000},async()=>fixture(async page=>{
 const id=card(page);await id.waitFor();assert.equal(await id.getByRole('button').count(),1);assert.equal(await id.getByRole('button',{name:'Manage',exact:true}).count(),1);assert.equal(await page.getByRole('form').count(),0);assert.equal(await page.getByRole('alertdialog').count(),0);
 const form=await openCreate(page);assert.equal(await form.locator('input').count(),2);assert.equal(await page.locator('input[type=checkbox]').count(),0);
 await form.getByLabel('ID',{exact:true}).fill('back-counter');await form.getByLabel('4-digit passcode',{exact:true}).fill('123');await form.getByRole('button',{name:'Create ID',exact:true}).click();assert.equal(await page.evaluate(()=>window.calls.some(x=>x.action==='create')),false);
 await form.getByLabel('4-digit passcode',{exact:true}).fill('0123');await page.evaluate(()=>window.loseAction='create');await form.getByRole('button',{name:'Create ID',exact:true}).click();await createSheet(page).getByRole('alert').getByText('Connection lost after apply',{exact:true}).waitFor();await form.getByRole('button',{name:'Create ID',exact:true}).click();await createSheet(page).waitFor({state:'hidden'});await card(page,'back-counter').waitFor();
 const attempts=await page.evaluate(()=>window.calls.filter(x=>x.action==='create'));assert.equal(attempts.length,2);assert.match(attempts[0].requestId,/^[a-f0-9-]{36}$/);assert.equal(attempts[1].requestId,attempts[0].requestId);assert.equal(attempts[0].passcode,'0123');assert.equal(await page.getByRole('article').count(),2);
 await openCreate(page);assert.equal(await form.getByLabel('ID',{exact:true}).inputValue(),'');assert.equal(await form.getByLabel('4-digit passcode',{exact:true}).inputValue(),'');await form.getByLabel('ID',{exact:true}).fill('back-counter');await form.getByLabel('4-digit passcode',{exact:true}).fill('0099');await form.getByRole('button',{name:'Create ID',exact:true}).click();await createSheet(page).getByRole('alert').getByText('That ID is already in use.',{exact:true}).waitFor();assert.equal(await form.getByLabel('4-digit passcode',{exact:true}).inputValue(),'0099');assert.notEqual((await page.evaluate(()=>window.calls.filter(x=>x.action==='create').at(-1))).requestId,attempts[0].requestId);
}));

test('sign-out confirmation keeps PIN, targets one ID and retries without retiring a later session',{timeout:30000},async()=>fixture(async page=>{
 await card(page).waitFor();let dialog=await openAction(page,'Sign out ID');await dialog.getByText('The passcode stays the same. Anyone who knows it can sign in again.',{exact:false}).waitFor();await dialog.getByText('Old counter connections will be disconnected.',{exact:false}).waitFor();assert.equal(await dialog.locator('input').count(),0);assert.equal(await page.evaluate(()=>window.calls.some(x=>x.action==='signout')),false);await dialog.getByRole('button',{name:'Cancel',exact:true}).click();await dialog.waitFor({state:'hidden'});
 dialog=await openAction(page,'Sign out ID');await page.evaluate(()=>window.loseAction='signout');await dialog.getByRole('button',{name:'Sign out ID',exact:true}).click();await dialog.getByRole('alert').getByText('Connection lost after apply',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.calls.filter(x=>x.action==='signout').length),1);
 await page.evaluate(()=>window.pairs[0].pos={label:'New valid session',lastSeenAt:null});await dialog.getByRole('button',{name:'Sign out ID',exact:true}).click();await dialog.waitFor({state:'hidden'});await page.getByRole('status').getByText('Sign-out completed. The passcode is unchanged.',{exact:true}).waitFor();const attempts=await page.evaluate(()=>window.calls.filter(x=>x.action==='signout'));assert.equal(attempts.length,2);assert.equal(attempts[0].requestId,attempts[1].requestId);assert.equal(attempts[0].keyId,'first-key');assert.equal(await page.evaluate(()=>window.pins['first-key']),'1234');assert.equal(await page.evaluate(()=>window.pairs[0].pos.label),'New valid session');assert.equal(await card(page,'second-counter').getByText('Session assigned',{exact:true}).count(),2);assert.equal(await page.evaluate(()=>localStorage.getItem('unsubmitted-receipt')),'original-id-and-values');
},'/?multiple=1'));

test('PIN sheet preserves leading zeros and payload-bound retries, with a one-time old-ID migration warning',{timeout:30000},async()=>fixture(async page=>{
 await card(page).waitFor();const dialog=await openAction(page,'Change passcode');await dialog.getByText('This old ID will also move to one POS and one customer screen.',{exact:false}).waitFor();await dialog.getByLabel('New 4-digit passcode').fill('1234');await dialog.getByRole('button',{name:'Change passcode',exact:true}).click();await dialog.getByRole('alert').getByText('New passcode must be different.',{exact:true}).waitFor();
 await dialog.getByLabel('New 4-digit passcode').fill('0042');await page.evaluate(()=>window.loseAction='passcode');await dialog.getByRole('button',{name:'Change passcode',exact:true}).click();await dialog.getByRole('alert').getByText('Connection lost after apply',{exact:true}).waitFor();await dialog.getByRole('button',{name:'Change passcode',exact:true}).click();await dialog.waitFor({state:'hidden'});await page.getByRole('status').getByText('Passcode change completed. Previous sessions were signed out.',{exact:true}).waitFor();
 const attempts=await page.evaluate(()=>window.calls.filter(x=>x.action==='passcode'));assert.equal(attempts.length,3);assert.notEqual(attempts[0].requestId,attempts[1].requestId);assert.equal(attempts[1].requestId,attempts[2].requestId);assert.equal(attempts[2].passcode,'0042');assert.equal(await card(page).getByText('No session',{exact:true}).count(),2);assert.equal(await page.evaluate(()=>window.calls.some(x=>x.action==='reset')),false);
 const next=await openAction(page,'Change passcode');assert.equal(await next.getByText('This old ID will also move',{exact:false}).count(),0);assert.equal(await next.getByLabel('New 4-digit passcode').inputValue(),'');
}));

test('delete sheet warns about unrecoverable unsynced work and does not veto confirmed deletion because of pending state',{timeout:30000},async()=>fixture(async page=>{
 await card(page).waitFor();await page.evaluate(()=>Object.assign(window.pairs[0],{pending:true,dirty:true}));const dialog=await openAction(page,'Delete ID');await dialog.getByText('Unsynced saved tickets and offline work can be lost and cannot be recovered through this ID.',{exact:false}).waitFor();await dialog.getByText('Synced tickets and transaction history are kept.',{exact:false}).waitFor();assert.equal(await dialog.getByText('This ID cannot be reused.',{exact:false}).count(),0);assert.equal(await dialog.locator('input').count(),0);assert.equal(await page.evaluate(()=>window.calls.some(x=>x.action==='delete')),false);await dialog.getByRole('button',{name:'Delete ID',exact:true}).click();await dialog.waitFor({state:'hidden'});await page.getByText('No Portable IDs yet.',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.calls.filter(x=>x.action==='delete').length),1);assert.equal(await page.evaluate(()=>localStorage.getItem('unsubmitted-receipt')),'original-id-and-values');
}));

test('temporary lock permits PIN change while a new permanent lock replaces an open confirmation with delete-only management',{timeout:30000},async()=>fixture(async page=>{
 await card(page).waitFor();await page.evaluate(()=>{Object.assign(window.pairs[0],{lockRounds:1,lockedUntil:new Date(Date.now()+900000).toISOString()});window.fixturePoll();});await card(page).getByText('Sign-ins locked until',{exact:false}).waitFor();let dialog=await openAction(page,'Change passcode');await dialog.getByLabel('New 4-digit passcode').fill('0043');await dialog.getByRole('button',{name:'Change passcode',exact:true}).click();await dialog.waitFor({state:'hidden'});await page.getByRole('status').getByText('Passcode change completed.',{exact:false}).waitFor();assert.equal(await card(page).getByText('Sign-ins locked until',{exact:false}).count(),0);
 dialog=await openAction(page,'Change passcode');await page.evaluate(()=>{Object.assign(window.pairs[0],{lockRounds:2,lockedUntil:null,permanentlyLocked:true,isActive:false,pos:null,customer:null});window.fixturePoll();});await dialog.waitFor({state:'hidden'});await manageSheet(page).waitFor();assert.equal(await manageSheet(page).getByRole('button',{name:'Change passcode',exact:true}).count(),0);assert.equal(await manageSheet(page).getByRole('button',{name:'Sign out ID',exact:true}).count(),0);assert.equal(await manageSheet(page).getByRole('button',{name:'Delete ID',exact:true}).count(),1);assert.equal(await manageSheet(page).getByRole('button',{name:'Close',exact:true}).count(),1);assert.equal(await page.evaluate(()=>window.calls.filter(x=>x.action==='passcode').length),1);await manageSheet(page).getByRole('button',{name:'Delete ID',exact:true}).click();await page.getByRole('alertdialog',{name:'Delete ID'}).getByRole('button',{name:'Delete ID',exact:true}).click();await page.getByText('No Portable IDs yet.',{exact:true}).waitFor();
}));

test('late list responses from another salon cannot replace the current IDs',{timeout:30000},async()=>fixture(async page=>{
 await page.waitForFunction(()=>typeof window.resolveOldList==='function');await page.getByRole('button',{name:'Switch salon'}).click();await card(page,'next-salon-counter').waitFor();await page.evaluate(()=>window.resolveOldList());await page.getByRole('button',{name:'Refresh list',exact:true}).click();await card(page,'next-salon-counter').waitFor();assert.equal(await card(page).count(),0);
},'/?slow=1'));

test('background refresh preserves typed creation and its error; stale reads cannot overwrite successful creation',{timeout:30000},async()=>fixture(async page=>{
 await card(page).waitFor();const form=await openCreate(page);await form.getByLabel('ID',{exact:true}).fill('draft-id');await form.getByLabel('4-digit passcode',{exact:true}).fill('0034');await page.evaluate(()=>{window.pairs[0].pos=null;window.pairs[0].customer=null;window.fixturePoll();});assert.equal(await form.getByLabel('ID',{exact:true}).inputValue(),'draft-id');assert.equal(await form.getByLabel('4-digit passcode',{exact:true}).inputValue(),'0034');assert.equal(await form.getByLabel('ID',{exact:true}).isEnabled(),true);
 await form.getByLabel('ID',{exact:true}).fill('front-counter');await form.getByRole('button',{name:'Create ID',exact:true}).click();await createSheet(page).getByRole('alert').getByText('That ID is already in use.',{exact:true}).waitFor();await form.getByLabel('ID',{exact:true}).fill('next-id');await form.getByLabel('4-digit passcode',{exact:true}).fill('0078');const reads=await page.evaluate(()=>window.calls.filter(x=>x.action==='list').length);await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.waitForFunction(n=>window.calls.filter(x=>x.action==='list').length>n,reads);assert.equal(await createSheet(page).getByRole('alert').innerText(),'That ID is already in use.');assert.equal(await form.getByLabel('4-digit passcode',{exact:true}).inputValue(),'0078');
 await page.evaluate(()=>{window.holdNextList=true;document.dispatchEvent(new Event('visibilitychange'));});await page.waitForFunction(()=>typeof window.releaseHeldList==='function');assert.equal(await form.getByLabel('ID',{exact:true}).isEnabled(),true);await form.getByRole('button',{name:'Create ID',exact:true}).click();await createSheet(page).waitFor({state:'hidden'});await card(page,'next-id').waitFor();assert.equal(await page.getByRole('alert').count(),0);await page.evaluate(async()=>{window.releaseHeldList();await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});assert.equal(await card(page,'next-id').count(),1);assert.equal(await page.getByRole('alert').count(),0);assert.equal(await page.getByRole('button',{name:'Create ID',exact:true}).isEnabled(),true);
}));

test('a non-Owner view cannot load IDs or open creation/management sheets',{timeout:30000},async()=>fixture(async page=>{
 await page.getByText('You do not have permission to manage Portable IDs.',{exact:true}).waitFor();assert.equal(await page.getByRole('form').count(),0);assert.equal(await page.getByRole('dialog').count(),0);assert.equal(await page.evaluate(()=>window.calls.length),0);
},'/?denied=1'));

test('idle sheets trap focus, dismiss with Escape or Close, restore the opener and clear cancelled creation PIN',{timeout:30000},async()=>fixture(async page=>{
 await card(page).waitFor();const createOpener=page.getByRole('button',{name:'Create ID',exact:true});await createOpener.evaluate(el=>window.lastOpener=el);let form=await openCreate(page);await form.getByLabel('ID',{exact:true}).fill('cancelled-id');await form.getByLabel('4-digit passcode',{exact:true}).fill('0007');await page.evaluate(()=>window.lastOpener.focus());assert.equal(await page.evaluate(()=>Boolean(document.activeElement?.closest('dialog[open]'))),true);for(let i=0;i<7;i++){await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>Boolean(document.activeElement?.closest('dialog[open]'))||(document.activeElement===document.body&&!document.hasFocus())),true,'Tab traversal cannot reach a background control');}
 await page.keyboard.press('Escape');await createSheet(page).waitFor({state:'hidden'});assert.equal(await page.evaluate(()=>document.activeElement===window.lastOpener),true);form=await openCreate(page);assert.equal(await form.getByLabel('ID',{exact:true}).inputValue(),'');assert.equal(await form.getByLabel('4-digit passcode',{exact:true}).inputValue(),'');await createSheet(page).getByRole('button',{name:'Cancel',exact:true}).click();await createSheet(page).waitFor({state:'hidden'});assert.equal(await page.evaluate(()=>window.calls.some(x=>x.action==='create')),false);
 await card(page).getByRole('button',{name:'Manage',exact:true}).evaluate(el=>window.lastOpener=el);await openManage(page);await manageSheet(page).getByRole('button',{name:'Close',exact:true}).click();await manageSheet(page).waitFor({state:'hidden'});assert.equal(await page.evaluate(()=>document.activeElement===window.lastOpener),true);
}));

test('Escape and Close cannot dismiss an in-flight creation or cause a duplicate request',{timeout:30000},async()=>fixture(async page=>{
 await card(page).waitFor();const form=await openCreate(page);await form.getByLabel('ID',{exact:true}).fill('pending-id');await form.getByLabel('4-digit passcode',{exact:true}).fill('0039');await page.evaluate(()=>window.holdAction='create');await form.getByRole('button',{name:'Create ID',exact:true}).click();await page.waitForFunction(()=>typeof window.releaseHeldMutation==='function');await page.keyboard.press('Escape');assert.equal(await createSheet(page).isVisible(),true);assert.equal(await createSheet(page).getByRole('button',{name:'Close',exact:true}).isDisabled(),true);assert.equal(await createSheet(page).getByRole('button',{name:'Cancel',exact:true}).isDisabled(),true);assert.equal(await page.evaluate(()=>window.calls.filter(x=>x.action==='create').length),1);await page.evaluate(()=>window.releaseHeldMutation());await createSheet(page).waitFor({state:'hidden'});await card(page,'pending-id').waitFor();assert.equal(await page.evaluate(()=>window.calls.filter(x=>x.action==='create').length),1);
}));

test('external salon changes close the old sheet and cannot carry its PIN or action to another ID',{timeout:30000},async()=>fixture(async page=>{
 await card(page).waitFor();const form=await openCreate(page);await form.getByLabel('ID',{exact:true}).fill('old-salon-id');await form.getByLabel('4-digit passcode',{exact:true}).fill('0081');await page.evaluate(()=>window.switchSalon());await createSheet(page).waitFor({state:'hidden'});await card(page,'next-salon-counter').waitFor();const next=await openCreate(page);assert.equal(await next.getByLabel('ID',{exact:true}).inputValue(),'');assert.equal(await next.getByLabel('4-digit passcode',{exact:true}).inputValue(),'');assert.equal(await page.evaluate(()=>window.calls.some(x=>x.action!=='list')),false);assert.equal(await page.evaluate(()=>localStorage.getItem('unsubmitted-receipt')),'original-id-and-values');
}));

test('StrictMode effect replay leaves newly opened create and management sheets usable',{timeout:30000},async()=>fixture(async page=>{
 await card(page).waitFor();
 await page.getByRole('button',{name:'Create ID',exact:true}).click();
 await settleDialogEvents(page);
 assert.equal(await createSheet(page).count(),1,'Effect replay must not close the newly opened sheet');
 const form=createForm(page);await form.getByLabel('ID',{exact:true}).fill('strict-draft');await form.getByLabel('4-digit passcode',{exact:true}).fill('0062');
 await createSheet(page).getByRole('button',{name:'Close',exact:true}).click();
 await card(page).getByRole('button',{name:'Manage',exact:true}).click();await settleDialogEvents(page);
 assert.equal(await manageSheet(page).count(),1);await manageSheet(page).getByRole('button',{name:'Change passcode',exact:true}).click();
 const confirm=page.getByRole('alertdialog',{name:'Change passcode',exact:true});await confirm.getByLabel('New 4-digit passcode').fill('0074');await settleDialogEvents(page);
 assert.equal(await confirm.getByLabel('New 4-digit passcode').inputValue(),'0074');assert.equal(await page.evaluate(()=>window.calls.some(x=>x.action!=='list')),false);
},'/?strict=1'));

test('rapid Close and reopen cannot apply the previous native dialog close to the next sheet',{timeout:30000},async()=>fixture(async page=>{
 await card(page).waitFor();
 for(let i=0;i<6;i++){
  await openCreate(page);
  await page.evaluate(()=>{const opener=[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Create ID')&&!button.closest('dialog'));document.querySelector('dialog button').click();queueMicrotask(()=>opener.click());});
  await settleDialogEvents(page);assert.equal(await createSheet(page).count(),1);assert.equal(await createForm(page).getByLabel('4-digit passcode',{exact:true}).inputValue(),'');
  await createSheet(page).getByRole('button',{name:'Close',exact:true}).click();
 }
 assert.equal(await page.evaluate(()=>window.calls.some(x=>x.action!=='list')),false);
}));

test('an ID removed by a refresh retires its open confirmation and never carries its PIN to another ID',{timeout:30000},async()=>fixture(async page=>{
 await card(page).waitFor();const confirm=await openAction(page,'Change passcode');await confirm.getByLabel('New 4-digit passcode').fill('0061');
 await page.evaluate(()=>{window.pairs=window.pairs.filter(pair=>pair.id!=='first-key');window.fixturePoll();});await settleDialogEvents(page);
 assert.equal(await page.getByRole('alertdialog').count(),0);assert.equal(await page.getByRole('dialog').count(),0);assert.equal(await card(page).count(),0);
 const next=await openAction(page,'Change passcode','second-counter');assert.equal(await next.getByLabel('New 4-digit passcode').inputValue(),'');
 assert.equal(await page.evaluate(()=>window.calls.some(x=>x.action!=='list')),false);assert.equal(await page.evaluate(()=>localStorage.getItem('unsubmitted-receipt')),'original-id-and-values');
},'/?multiple=1'));

test('revoking Owner permission closes an open confirmation and a late list cannot restore access',{timeout:30000},async()=>fixture(async page=>{
 await card(page).waitFor();await openAction(page,'Delete ID');await page.evaluate(()=>{window.holdNextList=true;window.fixturePoll();});await page.waitForFunction(()=>typeof window.releaseHeldList==='function');
 await page.evaluate(()=>window.changePermission(false));await page.getByText('You do not have permission to manage Portable IDs.',{exact:true}).waitFor();await page.evaluate(()=>window.releaseHeldList());await settleDialogEvents(page);
 assert.equal(await page.getByRole('dialog').count(),0);assert.equal(await page.getByRole('alertdialog').count(),0);assert.equal(await card(page).count(),0);
 await page.evaluate(()=>window.changePermission(true));await card(page).waitFor();const form=await openCreate(page);assert.equal(await form.getByLabel('4-digit passcode',{exact:true}).inputValue(),'');
 assert.equal(await page.evaluate(()=>window.calls.some(x=>x.action!=='list')),false);assert.equal(await page.evaluate(()=>localStorage.getItem('unsubmitted-receipt')),'original-id-and-values');
}));

test('an Activity-hidden mutation completion cannot leave Portable ID settings permanently busy on reveal',{timeout:30000},async()=>fixture(async page=>{
 await card(page).waitFor();const form=await openCreate(page);await form.getByLabel('ID',{exact:true}).fill('activity-counter');await form.getByLabel('4-digit passcode',{exact:true}).fill('0057');
 await page.evaluate(()=>window.holdAction='create');await form.getByRole('button',{name:'Create ID',exact:true}).click();await page.waitForFunction(()=>typeof window.releaseHeldMutation==='function');
 await page.evaluate(()=>window.changeVisibility(false));await settleDialogEvents(page);await page.evaluate(()=>window.releaseHeldMutation());await settleDialogEvents(page);
 await page.evaluate(()=>window.changeVisibility(true));await settleDialogEvents(page);
 assert.equal(await page.getByRole('button',{name:'Create ID',exact:true}).isEnabled(),true,'Revealing the cached page must release busy controls');
 await card(page,'activity-counter').waitFor();assert.equal(await page.evaluate(()=>window.calls.filter(x=>x.action==='create').length),1);assert.equal(await page.evaluate(()=>localStorage.getItem('unsubmitted-receipt')),'original-id-and-values');
}));

test('an Activity-hidden manual refresh completion cannot leave the resumed ID list busy or stale',{timeout:30000},async()=>fixture(async page=>{
 await card(page).waitFor();await page.evaluate(()=>window.holdNextList=true);await page.getByRole('button',{name:'Refresh list',exact:true}).click();await page.waitForFunction(()=>typeof window.releaseHeldList==='function');
 assert.equal(await page.getByRole('button',{name:'Create ID',exact:true}).isDisabled(),true);
 await page.evaluate(()=>window.changeVisibility(false));await settleDialogEvents(page);
 await page.evaluate(()=>{window.pairs.push({id:'external-id',accessId:'external-counter',pairMode:true,pos:null,customer:null});window.releaseHeldList();});await settleDialogEvents(page);
 await page.evaluate(()=>window.changeVisibility(true));await settleDialogEvents(page);
 assert.equal(await page.getByRole('button',{name:'Create ID',exact:true}).isEnabled(),true,'A resumed initial read must release the old manual-refresh spinner');
 await card(page,'external-counter').waitFor();assert.equal(await page.evaluate(()=>window.calls.some(x=>x.action!=='list')),false);assert.equal(await page.evaluate(()=>localStorage.getItem('unsubmitted-receipt')),'original-id-and-values');
}));
