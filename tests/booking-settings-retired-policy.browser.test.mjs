import {isolatedServerActions} from './helpers/isolated-client-boundaries.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createServer} from 'node:http';
import ts from 'typescript';
import {build} from 'esbuild';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import {chromium} from 'playwright-core';
import {ownerEditorFixtureData} from './owner-appointment-editor-fixture.mjs';

const browserPath=process.env.TEST_BROWSER_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe';
const sizes=[[320,568],[360,640],[375,667],[390,844],[414,896],[430,932],[568,320],[640,360],[667,375],[844,390],[896,414],[932,430],[768,1024],[820,1180],[1024,1366],[1024,768],[1180,820],[1366,1024],[1280,800],[1366,768],[1440,900],[1920,1080],[900,600],[900,650]];
const output='work/booking-settings-policy-qa';

// Select actual declarations and their transitive local dependencies. The
// product component bodies, shared fields, modal and CSS are never replaced.
function extract(file,roots){
 const text=fs.readFileSync(file,'utf8'),source=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX),declarations=new Map();
 for(const node of source.statements){
  if(ts.isFunctionDeclaration(node)&&node.name)declarations.set(node.name.text,node);
  if(ts.isVariableStatement(node))for(const decl of node.declarationList.declarations)if(ts.isIdentifier(decl.name))declarations.set(decl.name.text,node);
 }
 const selected=new Set(),names=new Set(roots),visit=node=>{if(ts.isIdentifier(node))names.add(node.text);ts.forEachChild(node,visit);};
 let count=-1;while(count!==names.size){count=names.size;for(const name of names){const node=declarations.get(name);if(node&&!selected.has(node)){selected.add(node);visit(node);}}}
 const imports=[];
 for(const node of source.statements.filter(ts.isImportDeclaration)){
  const clause=node.importClause;if(!clause)continue;
  const binding=clause.namedBindings,parts=[];
  if(clause.name&&names.has(clause.name.text))parts.push(clause.name.getText(source));
  if(binding&&ts.isNamedImports(binding)){const specs=binding.elements.filter(spec=>names.has(spec.name.text));if(specs.length)parts.push('{'+specs.map(spec=>spec.getText(source)).join(',')+'}');}
  else if(binding&&names.has(binding.name.text))parts.push(binding.getText(source));
  if(parts.length)imports.push(`import ${clause.isTypeOnly?'type ':''}${parts.join(',')} from ${node.moduleSpecifier.getText(source)};`);
 }
 const bodies=source.statements.filter(node=>selected.has(node)).map(node=>node.getText(source).replace(/^export\s+/,''));
 for(const name of roots)assert.ok(declarations.has(name),'actual component '+name);
 return {code:imports.join('\n')+'\n'+bodies.join('\n')+'\nexport{'+roots.join(',')+'};',resolveDir:path.dirname(path.resolve(file)),declarations:selected.size};
}

test('actual booking settings preserve inactive legacy values and apply only explicit online limits across 24 viewports',{skip:!fs.existsSync(browserPath),timeout:180000},async()=>{
 const bookingEntry=fs.readFileSync('app/bookings/booking-workspace-client.tsx','utf8');assert.doesNotMatch(bookingEntry,/function BookingRulesQuickSetupDrawer\(/,'retired duplicate rules form stays removed');assert.match(bookingEntry,/salonSetupHref\(salonId,\s*"booking",\s*"booking-access"\)/,'Book delegates rules to central Settings');
 const salon=extract('app/settings/salon-settings-panels.tsx',['BookingSettingsPanel']);
 fs.mkdirSync(output,{recursive:true});fs.writeFileSync(output+'/salon-extracted.tsx',salon.code);
 const existingSource=ts.createSourceFile('qa.mjs',fs.readFileSync('tests/settings-salon-compact-ui.test.mjs','utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
 const stubsNode=existingSource.statements.filter(ts.isVariableStatement).flatMap(statement=>statement.declarationList.declarations).find(declaration=>declaration.name.getText(existingSource)==='stubs');
 const stubs=vm.runInNewContext('('+stubsNode.initializer.getText(existingSource)+')');
 delete stubs['@/components/overlay-dismissal'];
 stubs['@/app/bookings/actions']=`export const updateBookingSettingsAction=async input=>{window.qaCalls.push({kind:'owner',input});return{ok:true,message:'Settings saved.'}};`;
 const fixture=ownerEditorFixtureData(),settings={...fixture.settings,same_day_booking_enabled:false,minimum_lead_time_minutes:75,maximum_advance_window_days:47};
 const setup={staff:[],services:[],assignments:[],availabilityRules:[],timeBlocks:[],timezone:'America/Chicago',readinessByStaffId:{},permissions:{canManageAvailability:true,canManageStaff:true,canManageAssignments:true,canManageBooking:true,canManageServices:true}};
 const built=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React from'react';import{createRoot}from'react-dom/client';import{BookingSettingsPanel}from'qa-salon';
 import{SettingsChildPages}from'./app/settings/settings-child-pages';import'./app/bookings/booking-workspace.css';import'./app/settings/settings-compact-complete.css';
 const settings=${JSON.stringify(settings)},options=${JSON.stringify(fixture.options)},setup=${JSON.stringify(setup)};window.qaCalls=[];window.qaCall=async(kind,args)=>{window.qaCalls.push({kind,input:args[1]});return{ok:true}};
 const root=createRoot(document.getElementById('root'));let sequence=0;window.render=kind=>{window.qaCalls=[];root.render(<main key={++sequence} className='settings-style settings-compact-v2'><SettingsChildPages label='Settings' resetKey='booking'><BookingSettingsPanel data={{kind:'booking',salonId:'synthetic',settings,setup,canManage:true,canManagePlugins:false,canManageStaffOnlineBooking:true}} onSaved={async()=>{}}/></SettingsChildPages></main>)};window.render('salon');
 `},bundle:true,write:false,outdir:'fixture',jsx:'automatic',define:{'process.env':'{}'},plugins:[{name:'actual-settings-boundaries',setup(b){
  b.onResolve({filter:/^qa-salon$/},args=>({path:args.path,namespace:'actual'}));b.onLoad({filter:/.*/,namespace:'actual'},()=>({resolveDir:salon.resolveDir,contents:salon.code,loader:'tsx'}));
  b.onResolve({filter:/.*/},args=>{const key=args.path.startsWith('.')?'@/'+path.relative(process.cwd(),path.resolve(args.resolveDir,args.path)).replaceAll('\\','/').replace(/\.tsx?$/,''):args.path;
   if(!(key in stubs)&&key.startsWith('@/')){
    const file=['.ts','.tsx'].map(extension=>path.resolve(key.slice(2)+extension)).find(fs.existsSync);
    if(file&&/^\s*["']use server["'];/.test(fs.readFileSync(file,'utf8'))){
     const text=fs.readFileSync(file,'utf8'),source=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true),names=[];
     for(const node of source.statements)if(node.modifiers?.some(modifier=>modifier.kind===ts.SyntaxKind.ExportKeyword)){
      if(ts.isFunctionDeclaration(node)&&node.name)names.push(node.name.text);
      if(ts.isVariableStatement(node))for(const declaration of node.declarationList.declarations)if(ts.isIdentifier(declaration.name))names.push(declaration.name.text);
     }
     stubs[key]=names.map(name=>`export const ${name}=async(...args)=>window.qaCall('${name}',args);`).join('\n');
    }
   }
   return key in stubs?{path:key,namespace:'boundary'}:undefined;});
  b.onLoad({filter:/.*/,namespace:'boundary'},args=>({contents:stubs[args.path],loader:'jsx',resolveDir:process.cwd()}));
 }},isolatedServerActions()]});
 const js=built.outputFiles.find(file=>file.path.endsWith('.js')).text;
 const global=(await postcss([tailwind()]).process(fs.readFileSync('app/globals.css','utf8'),{from:'app/globals.css'})).css;
 const css=global+'\n'+fs.readFileSync('app/settings/settings-salon-compact.css','utf8')+'\n'+fs.readFileSync('components/settings-style.css','utf8')+'\n'+fs.readFileSync('app/settings/compact-settings.css','utf8')+'\n'+built.outputFiles.find(file=>file.path.endsWith('.css')).text+'\nbody{margin:0;background:#fff}*{box-sizing:border-box}';
 const server=createServer((req,res)=>{res.setHeader('Content-Type',req.url==='/app.js'?'text/javascript':req.url==='/app.css'?'text/css':'text/html');res.end(req.url==='/app.js'?js:req.url==='/app.css'?css:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({executablePath:browserPath,headless:true});fs.mkdirSync(output,{recursive:true});const evidence=[];
 try{
  const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true}),errors=[];page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(8000);
  await page.goto('http://127.0.0.1:'+server.address().port);await page.getByRole('button',{name:/^Online booking/}).waitFor();
  for(const kind of ['salon']){
   await page.evaluate(kind=>window.render(kind),kind);
   const saveName=kind==='quick'?'Save rules':kind==='salon'?'Save booking rules':'Save settings';
   if(kind==='salon')await page.getByRole('button',{name:/^Online booking/}).click();
   if(kind!=='salon')await page.getByRole('button',{name:saveName,exact:true}).waitFor().catch(async error=>{fs.writeFileSync(output+'/render-failure.html',await page.content());throw Error(error.message+' '+JSON.stringify({kind,errors,text:(await page.locator('body').innerText()).slice(0,1800)}));});
   assert.equal(await page.getByLabel(/Same.day|Minimum lead|Maximum advance|Advance window/i).count(),0,'retired controls absent '+kind);
   const slot=page.getByRole('combobox',{name:kind==='salon'?/^Time slot interval/:/^Slot interval/});await slot.selectOption('20');await page.getByRole('button',{name:saveName,exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.qaCalls.length),0,'no autosave '+kind);
   const limits=page.getByRole('switch',{name:'Limit how far ahead customers can book'});
   assert.equal(await limits.isChecked(),false);
   await limits.locator('..').click();
   await page.getByLabel('Minimum notice',{exact:true}).fill('3');
   assert.equal(await page.getByLabel('Notice unit',{exact:true}).inputValue(),'60');
   await page.getByLabel('Book up to (days ahead)',{exact:true}).fill('21');
   for(const[width,height]of sizes){await page.setViewportSize({width,height});await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const check=await page.evaluate(()=>({overflow:document.documentElement.scrollWidth>innerWidth,clipped:Array.from(document.querySelectorAll('input:not([type=checkbox]),select')).filter(node=>node.getClientRects().length).some(node=>{const r=node.getBoundingClientRect();return r.left<-.5||r.right>innerWidth+.5;}),targets:Array.from(document.querySelectorAll('input:not([type=checkbox]),select')).filter(node=>node.getClientRects().length).map(node=>({name:node.getAttribute('name')||node.getAttribute('aria-label'),height:node.getBoundingClientRect().height}))}));
    if(check.overflow||check.clipped){fs.writeFileSync(output+'/layout-failure.json',JSON.stringify({kind,width,height,check,fields:await page.locator('input:not([type=checkbox]),select').evaluateAll(nodes=>nodes.map(node=>({html:node.outerHTML.slice(0,240),rect:node.getBoundingClientRect().toJSON()})))},null,2));await page.screenshot({path:output+'/layout-failure.png',fullPage:true});}assert.equal(check.overflow,false,kind+' body fits '+width+'x'+height);if(kind!=='advanced'){assert.equal(check.clipped,false,kind+' fields fit '+width+'x'+height);const tiny=await page.evaluate(()=>Array.from(document.querySelectorAll('input,select,button,a[href]')).filter(node=>node.getClientRects().length).map(node=>{const hit=node.matches('input,select')?node.closest('label')||node:node;const r=hit.getBoundingClientRect();return{tag:node.tagName,text:hit.textContent?.slice(0,65),width:r.width,height:r.height};}).filter(hit=>hit.width<43.9||hit.height<43.9));assert.deepEqual(tiny,[],kind+' effective touch targets '+width+'x'+height);}evidence.push({kind,width,height,...check});
   }
   await page.setViewportSize({width:390,height:844});
   await page.screenshot({path:output+'/'+kind+'-limits-390.png',fullPage:true});
   await limits.locator('..').click();
   await page.getByRole('button',{name:saveName,exact:true}).click();await page.waitForFunction(()=>window.qaCalls.length===1);
   const call=await page.evaluate(()=>window.qaCalls[0]);assert.equal(call.input.slotIntervalMinutes,20);assert.equal(call.input.sameDayBookingEnabled,false);assert.equal(call.input.minimumLeadTimeMinutes,75);assert.equal(call.input.maximumAdvanceWindowDays,47);
   assert.equal(call.input.onlineBookingWindowEnabled,undefined);
   await page.screenshot({path:output+'/'+kind+'-390.png',fullPage:true});
   await page.evaluate(kind=>window.render(kind),kind);
   await page.getByRole('button',{name:/^Online booking/}).click();
   await limits.locator('..').click();
   await page.getByLabel('Minimum notice',{exact:true}).fill('3');
   await page.getByLabel('Book up to (days ahead)',{exact:true}).fill('21');
   await page.getByRole('button',{name:saveName,exact:true}).click();
   await page.waitForFunction(()=>window.qaCalls.length===1);
   const saved=await page.evaluate(()=>window.qaCalls[0].input);
   assert.equal(saved.onlineBookingWindowEnabled,true);assert.equal(saved.minimumLeadTimeMinutes,180);
   assert.equal(saved.maximumAdvanceWindowDays,21);assert.equal(saved.sameDayBookingEnabled,false);
  }
  assert.deepEqual(errors,[]);fs.writeFileSync(output+'/result.json',JSON.stringify({passed:true,retiredBookingEntry:'Book delegates rules to the actual central Settings panel',actualComponents:['BookingSettingsPanel'],declarationCounts:{salon:salon.declarations},viewports:sizes,legacyDtoPreserved:true,boundaries:'Only action, routing and language adapters; actual component bodies/shared fields/modal/CSS',evidence},null,2));
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});
