// Isolated local integration harness: real React components + real migration RPCs
// in PGlite. No Next session, live database, provider or dispatch worker is used.
import { build } from 'esbuild';
import { PGlite } from '@electric-sql/pglite';
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
const root=process.cwd(),out=resolve(process.env.ADMIN_QA_OUT??'artifacts','membership-desktop');mkdirSync(out,{recursive:true});
await build({entryPoints:{app:'tests/fixtures/membership-browser-entry.tsx','admin-shared':resolve('app/(app)/admin/admin.css')},bundle:true,outdir:out,jsx:'automatic',tsconfig:'tsconfig.json',alias:{'@':root},plugins:[{name:'local-actions',setup(b){b.onResolve({filter:/^\.\/actions$/},args=>args.importer.includes('/membership/')||args.importer.includes('\\membership\\')?{path:resolve('tests/fixtures/membership-browser-actions.ts')}:null);}}]});
const db=new PGlite();
await db.exec(`create role anon;create role authenticated;
create table users(id uuid primary key);insert into users values('00000000-0000-4000-8000-000000000001');
create table locations(id uuid primary key,name text,phone text,city text,status text);insert into locations values('00000000-0000-4000-8000-000000000010','Test Salon','5551234567','Madison','active');
create table platform_admin_permissions(id uuid default gen_random_uuid() primary key,code text unique,name text,description text,category text);
create table platform_admin_roles(id uuid default gen_random_uuid() primary key,slug text);
create table platform_admin_role_permissions(role_id uuid,permission_id uuid,unique(role_id,permission_id));
create table platform_admin_audit_logs(actor_user_id uuid,action text,target_type text,target_id uuid,reason text,after_data jsonb);
create function platform_admin_has_permission(p text) returns boolean language sql as $$select true$$;
create function platform_admin_require_permission(p text) returns table(actor_user_id uuid) language sql as $$select '00000000-0000-4000-8000-000000000001'::uuid$$;`);
for(const file of ['202611030001_reylumi_membership_admin.sql','202611030002_membership_desktop_settings.sql','202611040001_membership_salon_badge.sql'])await db.exec(readFileSync('supabase/migrations/'+file,'utf8'));
const call=async(name,args=[]) => (await db.query(`select ${name}(${args.map((_,i)=>'$'+(i+1)).join(',')}) value`,args)).rows[0].value;
const allowed=new Set(['reylumi_membership_workspace','reylumi_membership_detail','reylumi_membership_salons','reylumi_membership_command','reylumi_membership_activity']);
const server=createServer(async(req,res)=>{try{if(req.url==='/app.js'||req.url==='/app.css'||req.url==='/admin-shared.css'){res.setHeader('Content-Type',req.url.endsWith('.css')?'text/css':'text/javascript');res.end(readFileSync(out+req.url));return;}if(req.url==='/website-copy'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(await call('reylumi_membership_website_public')));return;}if(req.url==='/admin-data'||req.url==='/public-data'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(await call(req.url==='/admin-data'?'reylumi_membership_workspace':'reylumi_membership_public')));return;}if(req.url==='/rpc'){let body='';for await(const c of req)body+=c;if(body.length>50000)throw Error('Payload too large');const {name,args}=JSON.parse(body);if(!allowed.has(name))throw Error('Invalid RPC');res.setHeader('Content-Type','application/json');try{res.end(JSON.stringify({data:await call(name,args)}));}catch(e){res.end(JSON.stringify({error:e.message}));}return;}res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/admin-shared.css"><link rel="stylesheet" href="/app.css"><style>body{margin:0;background:#f9fafb;font-family:system-ui}#root{max-width:1260px;margin:auto;padding:16px}button,input,textarea,select{font:inherit}[hidden]{display:none!important}</style><div id="root"></div><script src="/app.js"></script></html>');}catch(e){res.statusCode=500;res.end(String(e));}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({channel:'msedge',headless:true});
const page=await browser.newPage({viewport:{width:1440,height:1000}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
try{
 await page.goto(url);await page.getByRole('heading',{name:'Membership',exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:'Manage',exact:true}).getAttribute('aria-pressed'),'true');
 await page.getByRole('button',{name:'Settings',exact:true}).click();
 const memberChecks=page.getByRole('row',{name:/Reylumi member blue check/}).getByRole('checkbox');assert.equal(await memberChecks.count(),3);for(const checkbox of await memberChecks.all())assert.equal(await checkbox.isChecked(),true);
 await page.getByLabel('growth monthly price',{exact:true}).fill('49.00');await page.getByLabel('growth annual price',{exact:true}).fill('490.00');
 await page.getByLabel('growth training sessions',{exact:true}).fill('2');await page.getByLabel('Growth initial setup',{exact:true}).selectOption('included');await page.getByLabel('Growth setup delivery',{exact:true}).selectOption('remote');
 await page.getByRole('row').filter({has:page.getByRole('rowheader',{name:'Enrollment',exact:true})}).getByRole('checkbox').nth(1).check();
 await page.getByRole('button',{name:'SMS & credit',exact:true}).click();await page.getByLabel('growth sms allowance',{exact:true}).fill('100');await page.getByLabel('growth campaign allowance',{exact:true}).fill('50');
 await page.getByRole('button',{name:'Plans & pricing',exact:true}).click();assert.equal(await page.getByLabel('growth monthly price',{exact:true}).inputValue(),'49.00');
 await page.getByRole('button',{name:'Website',exact:true}).click();await page.getByLabel('Main headline',{exact:true}).fill('One membership for your salon');
 await page.getByRole('button',{name:'Preview website ↗',exact:true}).click();await page.getByRole('dialog').getByRole('heading',{name:'One membership for your salon',exact:true}).waitFor();assert.match(await page.getByRole('dialog').innerText(),/2 training sessions/);await page.getByRole('button',{name:'Close preview',exact:true}).click();
 await page.getByRole('button',{name:'Save draft',exact:true}).click();await page.getByRole('status').getByText(/Saved/).waitFor();assert.equal((await call('reylumi_membership_public')).length,0);assert.equal(await call('reylumi_membership_website_public'),null);
 await Promise.all([page.waitForResponse(r=>r.url().endsWith('/rpc')&&r.request().method()==='POST'&&r.request().postDataJSON().name==='reylumi_membership_command'),page.getByRole('button',{name:'Save & publish',exact:true}).click()]);
 await page.getByRole('status').getByText(/Saved/).waitFor();
 assert.equal((await call('reylumi_membership_public')).length,3);assert.equal((await call('reylumi_membership_website_public')).title,'One membership for your salon');
 await page.getByRole('button',{name:'Plans & pricing',exact:true}).click();assert.ok((await page.locator('#root').boundingBox()).height<900,'desktop plan page should stay compact');await page.screenshot({path:out+'/settings-plans-desktop.png',fullPage:true});
 assert.doesNotMatch(await page.locator('body').innerText(),/Setup minutes|Training minutes|Completed minutes/);
 await page.getByRole('button',{name:'Manage',exact:true}).click();await page.getByRole('button',{name:'+ Assign plan',exact:true}).click();await page.getByRole('combobox',{name:/^Find active salon/}).fill('Test');await page.getByRole('listbox',{name:'Matching active salons'}).getByRole('option',{name:/Test Salon/}).click();await page.getByRole('button',{name:'Confirm membership',exact:true}).click();
 const salon=page.getByRole('region',{name:'Salon memberships'}).getByRole('row').filter({has:page.getByRole('button',{name:'Test Salon',exact:true})});await salon.waitFor();assert.match(await salon.innerText(),/100/);
 await salon.getByRole('button',{name:'Adjust balance',exact:true}).click();await page.getByLabel('Credit adjustment',{exact:true}).fill('25');await page.getByLabel('Reason',{exact:true}).fill('Local adjustment check');await page.getByRole('button',{name:'Apply adjustment',exact:true}).click();await salon.getByRole('cell',{name:'125',exact:true}).waitFor();
 for(const width of [320,360,375,390,414,430,568,768,820,1024,1280,1366,1440,1920]){
   await page.setViewportSize({width,height:840});
   const overflow=await page.locator('[aria-label="Salon memberships"] table').evaluate(el=>el.scrollWidth-el.parentElement.clientWidth);
   assert.ok(overflow<=1,`Membership table overflow at ${width}px: ${overflow}`);
 }
 await page.setViewportSize({width:320,height:780});
 await page.screenshot({path:out+'/membership-mobile.png'});
 await page.getByRole('button',{name:'Settings',exact:true}).click();
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'membership settings phone overflow');
 await page.screenshot({path:out+'/settings-mobile.png'});
 await page.getByRole('button',{name:'Manage',exact:true}).click();
 await page.setViewportSize({width:1440,height:1000});
 await page.screenshot({path:out+'/manage-salons-desktop.png',fullPage:true});
 assert.equal(await page.getByRole('button',{name:'SMS & credit',exact:true}).count(),0);await salon.getByRole('button',{name:'Adjust balance',exact:true}).click();await page.getByLabel('Credit service',{exact:true}).selectOption('campaign');await page.getByLabel('Credit adjustment',{exact:true}).fill('20');await page.getByLabel('Reason',{exact:true}).fill('Local adjustment check');await page.getByRole('button',{name:'Apply adjustment',exact:true}).click();await salon.getByRole('cell',{name:'70',exact:true}).waitFor();await page.screenshot({path:out+'/manage-credit-desktop.png',fullPage:true});
 // A successful debit with a failed read must never be submitted twice.
 let writes=0, failedRead=false;
 await page.route('**/rpc',async route=>{
   const body=route.request().postDataJSON();
   if(body.name==='reylumi_membership_command')writes++;
   if(writes && !failedRead && body.name==='reylumi_membership_workspace'){
     failedRead=true;
     return route.fulfill({json:{error:'Simulated refresh failure'}});
   }
   return route.continue();
 });
 await salon.getByRole('button',{name:'Adjust balance',exact:true}).click();
 await page.getByLabel('Adjustment type',{exact:true}).selectOption('remove');
 await page.getByLabel('Credit adjustment',{exact:true}).fill('150');
 assert.equal(await page.getByRole('button',{name:'Apply adjustment',exact:true}).isDisabled(),true);
 await page.getByLabel('Credit adjustment',{exact:true}).fill('10');
 await page.getByLabel('Reason',{exact:true}).fill('Test correction');
 await page.getByRole('button',{name:'Apply adjustment',exact:true}).click();
 await page.getByText(/Saved, but the latest data could not load/).waitFor();
 await page.getByRole('button',{name:'Refresh data',exact:true}).click();
 await salon.getByRole('cell',{name:'115',exact:true}).waitFor();
 assert.equal(writes,1,'refresh must not apply the adjustment twice');
 await page.unroute('**/rpc');
 // A failed filter change must never enable adjustments on the previous result.
 await page.route('**/rpc',async route=>{
   if(route.request().postDataJSON().name==='reylumi_membership_workspace')return route.fulfill({json:{error:'Offline search'}});
   return route.continue();
 });
 const search=page.getByLabel('Find salon membership',{exact:true});
 await search.fill('Different salon');
 await page.getByRole('button',{name:'Search',exact:true}).click();
 await page.getByText('Offline search',{exact:true}).waitFor();
 assert.equal(await salon.getByRole('button',{name:'Adjust balance',exact:true}).isDisabled(),true);
 await page.unroute('**/rpc');
 await search.fill('');
 await page.getByRole('button',{name:'Search',exact:true}).click();
 await salon.getByRole('button',{name:'Adjust balance',exact:true}).click();
 await page.getByRole('region',{name:'Balance adjustment'}).waitFor();
 assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('aria-label')),'Balance adjustment');
 await page.getByRole('region',{name:'Balance adjustment'}).getByRole('button',{name:'Close'}).click();
 await page.waitForFunction(()=>document.activeElement?.textContent==='Adjust balance');
 await salon.getByRole('button',{name:'Test Salon',exact:true}).click();await page.getByRole('button',{name:'Create service request',exact:true}).click();await page.getByLabel('Request',{exact:true}).fill('Initial remote setup');await page.getByLabel('Reason',{exact:true}).fill('Initial salon setup');await page.getByRole('button',{name:'Create request',exact:true}).click();
 await page.getByRole('button',{name:'History & support',exact:true}).click();await page.getByRole('button',{name:'Update',exact:true}).click();await page.getByLabel('Status',{exact:true}).selectOption('completed');await page.getByLabel('Assigned technician',{exact:true}).fill('Technician A');await page.getByRole('button',{name:'Save service update',exact:true}).click();await page.getByRole('dialog').waitFor({state:'hidden'});
 await page.getByRole('button',{name:'Settings',exact:true}).click();await page.getByRole('button',{name:'Website',exact:true}).click();await page.screenshot({path:out+'/settings-website-desktop.png',fullPage:true});
 await page.goto(url+'/membership');await page.getByRole('heading',{name:'One membership for your salon',exact:true}).waitFor();assert.match(await page.locator('body').innerText(),/100 sms segments/);assert.match(await page.locator('body').innerText(),/2 training sessions/);assert.doesNotMatch(await page.locator('body').innerText(),/Setup minutes|Training minutes/);await page.screenshot({path:out+'/public-desktop.png',fullPage:true});
 await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'public phone overflow');await page.screenshot({path:out+'/public-phone.png',fullPage:true});
 await page.goto(url+'/?readonly');await page.getByRole('button',{name:'Settings',exact:true}).click();assert.equal(await page.getByLabel('growth monthly price',{exact:true}).isDisabled(),true);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'admin phone document overflow');
 assert.deepEqual(errors,[]);console.log('PASS: desktop Settings/Manage, atomic draft/publication, persisted website copy, practical service benefits, direct balance adjustments, setup completion without minutes, readonly controls; desktop/phone layout.');
}catch(error){console.error((await page.locator('body').innerText()).slice(-7000));console.error('Browser errors:',errors);await page.screenshot({path:out+'/failure.png',fullPage:true});throw error;}finally{await browser.close();await new Promise(r=>server.close(r));await db.close();}
