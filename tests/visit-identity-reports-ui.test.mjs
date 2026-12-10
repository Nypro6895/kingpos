import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';

const widths = [
  ...[[320,568],[360,800],[375,812],[390,844],[414,896],[430,932]].flatMap(([w,h]) => [[w,h],[h,w]]),
  [768,1024],[1024,768],[820,1180],[1180,820],[1024,1366],[1366,1024],
  [1280,800],[1366,768],[1440,900],[1920,1080],[800,600],
];
const fixture = `import React,{useState} from 'react';
  import {createRoot} from 'react-dom/client';
  import {VisitIdentityReportControl} from './app/activity/visit-identity-report-control';
  window.calls={reads:0,reports:[]};
  window.scenario=new URLSearchParams(location.search).get('scenario');
  function Fixture(){
    const [booking,setBooking]=useState(false);
    window.switchRecord=()=>setBooking(true);
    return <main className="mx-auto grid max-w-lg gap-4 bg-surface p-5" aria-label="Visit details">
      <h1 className="text-xl font-semibold">{booking?'Appointment details':'Visit details'}</h1>
      <div className="rounded-xl bg-surface-muted p-4 text-sm"><strong>Sample Nails</strong><p>Manicure · December 9</p></div>
      <VisitIdentityReportControl kind={booking?'booking':'purchase'} recordId={booking?'00000000-0000-4000-8000-000000000300':'00000000-0000-4000-8000-000000000200'} />
    </main>;
  }
  createRoot(document.getElementById('root')).render(<Fixture/>);`;
const actions = `const report=status=>({id:'00000000-0000-4000-8000-000000000900',status,reportedAt:'2026-12-10T03:00:00Z',nameVerifiedAt:null,resolutionNote:'Old private feedback'});
  export async function loadVisitIdentityReportAction(input){
    const call=++window.calls.reads;
    if(window.scenario==='read-error'&&call===1)return{error:'Your report could not be loaded. Please try again.'};
    if(window.scenario==='late-load'&&input.kind==='purchase'){await new Promise(resolve=>window.finishLoad=resolve);return{report:report('pending_name_check'),error:null};}
    const status=['name_verified','app_verified','needs_review','reviewed'].includes(window.scenario)?window.scenario:null;
    return {report:status?report(status):null,error:null};
  }
  export async function reportVisitIdentityAction(input){
    const call=window.calls.reports.push(input);
    if(window.scenario==='lost'&&call===1)return{error:'Please try again.'};
    if(window.scenario==='late-submit')await new Promise(resolve=>window.finishSubmit=resolve);
    return {report:report('pending_name_check'),error:null};
  }`;

test('History reports one specific record and shows the automatic check-in rule without salon review or reply', {timeout: 180000}, async () => {
  const bundle = await build({stdin:{contents:fixture,loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'fixture',setup(builder){
    builder.onResolve({filter:/visit-identity-report-actions$/},()=>({path:'actions',namespace:'fixture'}));
    builder.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:actions}));
  }}]});
  const cssPath=resolve('app/globals.css');
  const css=(await postcss([tailwind()]).process(await readFile(cssPath,'utf8'),{from:cssPath})).css;
  const server=createServer((request,response)=>{
    if(request.url==='/fixture.js'){
      response.setHeader('Content-Type','text/javascript; charset=utf-8');
      response.end(bundle.outputFiles[0].text);
    }else if(request.url==='/fixture.css'){
      response.setHeader('Content-Type','text/css; charset=utf-8');
      response.end(css);
    }else{
      response.setHeader('Content-Type','text/html; charset=utf-8');
      response.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script>');
    }
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin=`http://127.0.0.1:${server.address().port}`;
  const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  const output='artifacts/reported-check-in-automation/history';
  await mkdir(output,{recursive:true});
  const button=(page,name)=>page.getByRole('button',{name,exact:true});
  const saved=(page)=>page.getByText('Report saved',{exact:true});
  const matrix=[];
  try {
    for(const [width,height] of widths){
      const page=await browser.newPage({viewport:{width,height}});
      const errors=[], external=[];
      page.on('pageerror',error=>errors.push(error.message));
      page.on('request',request=>{if(!request.url().startsWith(origin)) external.push(request.url());});
      await page.goto(origin);
      await button(page,'I didn’t visit this salon').click();
      await page.getByText(/If this visit matches your verified number/).waitFor();
      const confirm=button(page,'Report visit');
      assert.ok((await confirm.boundingBox()).height>=44);
      if(width===390) await page.screenshot({path:`${output}/report-action-390.png`,fullPage:true});
      await confirm.click();
      await saved(page).waitFor();
      await page.getByText('The next check-in with this number at this salon will need confirmation.').waitFor();
      assert.doesNotMatch(await page.locator('main').innerText(),/Review report|Contact support|Wait for the salon/);
      assert.equal(await page.evaluate(()=>window.calls.reports.length),1);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      assert.deepEqual(errors,[]); assert.deepEqual(external,[]);
      await page.screenshot({path:`${output}/report-saved-${width}x${height}.png`,fullPage:true});
      matrix.push({width,height}); await page.close();
    }
    const page=await browser.newPage({viewport:{width:390,height:844}});
    for(const scenario of ['name_verified','app_verified','needs_review','reviewed']){
      await page.goto(`${origin}/?scenario=${scenario}`); await saved(page).waitFor();
      if(scenario.endsWith('verified')) await page.getByText(/A later check-in was confirmed/).waitFor();
      assert.doesNotMatch(await page.locator('main').innerText(),/Old private feedback|The salon reviewed|confirmed this report/);
    }
    await page.goto(`${origin}/?scenario=lost`);
    await button(page,'I didn’t visit this salon').click(); await button(page,'Report visit').click();
    await page.getByRole('alert').waitFor(); await button(page,'Report visit').click(); await saved(page).waitFor();
    const ids=await page.evaluate(()=>window.calls.reports.map(call=>call.requestId)); assert.equal(ids[0],ids[1]);
    await page.goto(`${origin}/?scenario=read-error`);
    await page.getByRole('alert').waitFor(); await button(page,'Try again').click(); await button(page,'I didn’t visit this salon').waitFor();
    for(const scenario of ['late-load','late-submit']){
      await page.goto(`${origin}/?scenario=${scenario}`);
      if(scenario==='late-submit'){await button(page,'I didn’t visit this salon').click();await button(page,'Report visit').click();}
      await page.waitForFunction(which=>typeof window[which]==='function',scenario==='late-load'?'finishLoad':'finishSubmit');
      await page.evaluate(()=>window.switchRecord()); await button(page,'This isn’t my appointment').waitFor();
      await page.evaluate(which=>window[which](),scenario==='late-load'?'finishLoad':'finishSubmit');
      assert.equal(await saved(page).count(),0);
    }
    await page.close();
    await writeFile(`${output}/results.json`,JSON.stringify({passed:true,matrix,states:['name and app confirmation','unverified or legacy report','lost reply idempotency','read retry','record switch'],scope:'Real History report control and project CSS with synthetic authenticated actions'},null,2));
  } finally { await browser.close(); await new Promise(resolve=>server.close(resolve)); }
});
