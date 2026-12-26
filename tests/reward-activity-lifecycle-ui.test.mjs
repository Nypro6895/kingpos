import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';

test('Reward reports and local discovery discard late responses across salon, transport and area changes',async t=>{
  const bundle=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
    import {createRoot} from 'react-dom/client';
    import {RewardActivity} from './components/rewardlumi/reward-activity';
    import {RewardDiscovery} from './components/rewardlumi/reward-discovery';
    const root=createRoot(document.getElementById('root'));
    const report=(timezone,day='2026-12-25')=>({timezone,day,summary:{netValueCents:500,activeUses:1,reversedValueCents:0,pointsSpent:10},entries:[]});
    window.jobs=[];
    const send=name=>day=>new Promise((resolve,reject)=>window.jobs.push({name,day,finish:()=>resolve(report(name,day)),fail:()=>reject(Error(name+' offline'))}));
    const transports={A:send('A'),B:send('B'),C:send('C')};
    window.activity=(name,salon='one')=>root.render(<RewardActivity key={salon} transport={transports[name]}/>);
    window.locate=(lat,lon)=>root.render(<RewardDiscovery latitude={lat} longitude={lon}/>);
    window.clear=()=>root.render(null);
    window.calls=[];
    window.fetch=(url,options)=>new Promise(resolve=>window.calls.push({url,signal:options.signal,body:options.body,finish:data=>resolve(Response.json(data))}));
    window.completeArea=(n,id)=>window.calls[n].finish({salons:[{id,distanceMiles:1}]});
    window.completeSalon=(n,id)=>window.calls[n].finish({salon:{id,name:'Salon '+id,spendPoints:10,spendCents:1000,
      welcomePoints:0,firstBookingPoints:0,visitPoints:0,conversionPoints:0,offers:[{id:'offer',points:10,title:'Reward',minimumCents:0,valueCents:100,serviceName:null}]}});
    window.activity('A');
  `},bundle:true,write:false,outdir:'synthetic',jsx:'automatic',plugins:[{name:'isolate',setup(b){
    b.onResolve({filter:/^(next\/(link|image)|@\/components\/(experience-scope|explore-social))$/},args=>({path:args.path,namespace:'fixture'}));
    b.onLoad({filter:/.*/,namespace:'fixture'},()=>({loader:'tsx',resolveDir:process.cwd(),contents:`
      export default function Link({href,children}){return <a href={href}>{children}</a>}
      export const useExperienceScope=()=>({context:{scope:'synthetic'}}),useExploreSocial=()=>({states:{}}),useSalonSocial=()=>null;
    `}));
  }}]});
  const browser=await chromium.launch(process.env.TEST_BROWSER_PATH?{executablePath:process.env.TEST_BROWSER_PATH}:{channel:process.platform==='win32'?'msedge':'chrome'});
  t.after(()=>browser.close());
  const p=await browser.newPage({viewport:{width:390,height:844}});
  const errors=[];p.on('pageerror',e=>errors.push(e.message));p.on('console',e=>{if(e.type()==='error')errors.push(e.text())});
  p.setDefaultTimeout(5000);
  await p.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({status:200,contentType:'text/html',body:'<!doctype html><style>body{margin:0;font:14px Arial}*{box-sizing:border-box}</style><div id="root"></div>'}):r.abort());
  await p.goto('https://fixture.invalid/');
  await p.addStyleTag({content:bundle.outputFiles.find(f=>f.path.endsWith('.css')).text});
  await p.addScriptTag({content:bundle.outputFiles.find(f=>f.path.endsWith('.js')).text});
  const jobs=n=>p.waitForFunction(n=>window.jobs.length===n,n);
  const calls=n=>p.waitForFunction(n=>window.calls.length===n,n);
  const date=p.getByLabel('Reward activity date');
  const view=p.getByRole('button',{name:'View activity'});
  await jobs(1);await p.evaluate(()=>window.activity('B'));await jobs(2);
  await p.evaluate(()=>window.jobs[1].finish());await p.getByText('Salon timezone: B').waitFor();
  await p.evaluate(()=>window.jobs[0].finish());
  assert.equal(await p.getByText('Salon timezone: A').count(),0);
  await date.fill('2026-12-20');await view.click();await jobs(3);
  assert.equal(await p.evaluate(()=>window.jobs[2].day),'2026-12-20');
  await p.evaluate(()=>window.activity('C'));await jobs(4);
  assert.equal(await date.inputValue(),'');assert.equal(await p.getByText('Salon timezone: B').count(),0);
  await p.evaluate(()=>window.jobs[2].fail());assert.equal(await p.getByRole('alert').count(),0);
  await p.evaluate(()=>window.jobs[3].finish());await p.getByText('Salon timezone: C').waitFor();
  await view.click();await jobs(5);await p.evaluate(()=>window.jobs[4].fail());
  await p.getByRole('alert').waitFor();await view.click();await jobs(6);await p.evaluate(()=>window.jobs[5].finish());
  await p.getByText('Salon timezone: C').waitFor();
  const portrait=[[320,568],[360,800],[375,812],[390,844],[414,896],[430,932],[768,1024],[820,1180],[1024,1366]];
  const sizes=[...portrait,...portrait.map(([w,h])=>[h,w]),[900,650],[1280,720],[1366,768],[1440,900],[1920,1080]];
  for(const [width,height] of sizes){
    await p.setViewportSize({width,height});
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'overflow at '+width+'x'+height);
  }
  await p.evaluate(()=>window.activity(null,'one'));await calls(1);
  assert.deepEqual(await p.evaluate(()=>JSON.parse(window.calls[0].body)),{scope:'owner',op:'report',args:{day:null}});
  await p.evaluate(()=>window.activity(null,'two'));await calls(2);
  assert.ok(await p.evaluate(()=>window.calls[0].signal.aborted));
  await p.evaluate(()=>window.clear());await p.waitForFunction(()=>window.calls[1].signal.aborted);
  await p.evaluate(()=>window.locate(31,-96));await calls(3);
  assert.match(await p.evaluate(()=>window.calls[2].url),/^\/api\/rewards\/discover\?.*lat=31&lon=-96/);
  await p.evaluate(()=>window.locate(32,-97));await calls(4);
  assert.ok(await p.evaluate(()=>window.calls[2].signal.aborted));
  await p.evaluate(()=>{window.completeArea(2,'old');window.completeArea(3,'new')});await calls(5);
  assert.match(await p.evaluate(()=>window.calls[4].url),/program\?salonId=new/);
  await p.evaluate(()=>window.completeSalon(4,'new'));await p.locator('[data-reward-discovery]').waitFor();
  await p.evaluate(()=>window.locate(null,null));await p.locator('[data-reward-discovery]').waitFor({state:'detached'});
  assert.ok(await p.evaluate(()=>window.calls[3].signal.aborted));
  assert.equal(await p.evaluate(()=>window.calls.length),5);
  assert.deepEqual(errors,[]);
});
