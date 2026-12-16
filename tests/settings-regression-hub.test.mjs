import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import {chromium} from 'playwright-core';
import {createServer} from 'node:http';
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';

const out='qa-evidence/settings-regression-audit/hub';
const chrome=process.env.TEST_BROWSER_PATH??['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
const probe=String.raw`
import React,{useEffect,useState}from'react';
import Link from'next/link';
import{SettingsChildPage}from'./app/settings/settings-child-pages';
import{InlineForm,Field}from'./app/settings/direct-settings-ui';
export function Probe({kind='profile'}){const[token]=useState(()=>++window.qaTokens);useEffect(()=>{window.qaMounts.push({kind,token});return()=>window.qaUnmounts.push({kind,token})},[kind,token]);return <><p data-probe={kind}>Probe {kind} {token}</p><SettingsChildPage inline id={kind+'-edit'} title={'Edit '+kind}><InlineForm save={async form=>{window.qaCalls.push({kind,values:Object.fromEntries(form)});return{ok:false,error:'Synthetic save failed'}}} onSaved={()=>{}}><Field name="draft" label={'Draft '+kind} value="Initial" required/></InlineForm></SettingsChildPage>{kind==='salon-profile'&&<Link href="/settings?section=salon-a-services#services-edit">Open Services deep link</Link>}</>}
export const AccountProfileEditor=()=> <Probe/>;export const PersonalPublicProfilePanel=()=> <Probe kind="public"/>;export const DeferredPersonalSection=({kind})=><Probe kind={kind}/>;export const NotificationPreferencesPanel=()=> <Probe kind="notifications"/>;export const ConnectionsPanel=()=> <Probe kind="connections"/>;export const SalonListPanel=()=> <Probe kind="create"/>;export const BlockedUsersPanel=()=> <Probe kind="blocked"/>;export const DirectSettingsPanel=({kind})=><Probe kind={kind}/>;export const LanguageSetting=()=> <Probe kind="language"/>;
`;
const fixture=String.raw`
import React from'react';import{createRoot}from'react-dom/client';import{SettingsHubClient}from'./app/settings/settings-hub-client';import'./components/settings-style.css';import'./app/settings/direct-settings.css';
window.qaCalls=[];window.qaTokens=0;window.qaMounts=[];window.qaUnmounts=[];
const user={id:'user-a',display_name:'Synthetic Owner',email:'qa@example.invalid',first_name:'Synthetic',last_name:'Owner',created_at:'2026-01-01'};
const index={managed:[{id:'a',accountId:'account-a',name:'Synthetic salon',address:'Test address',status:'active',owner:true,role:'Owner',permissions:{},owners:[],ownersError:null},{id:'limited',accountId:'account-a',name:'Limited salon',address:'',status:'active',owner:false,role:'Manager',permissions:{'services.view':true},owners:[],ownersError:null}],staff:[],hasBusinessWorkspace:true,accounts:[]};
const params=new URLSearchParams(location.search);
createRoot(document.getElementById('root')).render(<SettingsHubClient user={user} createdAtLabel="Jan 1" index={index} initialSection={params.get('section')||''} initialGuidedSetup={params.get('setup')==='1'}/>);
`;
const stubs={
 '@/components/workspace-language':`export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>s=>s;export const useWorkspaceLocale=()=>'en-US';`,
 'next/image':`export default function Image({src,alt}){return <img src={src} alt={alt}/>}`,
 'salon-setup-read':`export const loadSalonSetupStatus=async salonId=>({salonId,name:'Synthetic salon',next:'staff',checks:[true,false,false,false,false],count:1,complete:false})`,
 'next/link':`export default function Link({children,href,onClick,...props}){return <a {...props} href={href} onClick={event=>{
   onClick?.(event);
   if(event.defaultPrevented||event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
   event.preventDefault();
   window.qaLinkNavigations=(window.qaLinkNavigations||0)+1;
   window.history.pushState(null,'',href);
   window.dispatchEvent(new PopStateEvent('popstate'));
 }}>{children}</a>}`,
 '@/app/settings/settings-hub-actions':`export const loadSettingsHub=async()=>{throw new Error('Synthetic reload failure')}`,
 './settings-hub-actions':`export const loadSettingsHub=async()=>{throw new Error('Synthetic reload failure')}`,
 'next/navigation':`export const usePathname=()=>'/settings';export const useSearchParams=()=>new URLSearchParams(location.search);export const useRouter=()=>({refresh(){}});`,
 '@/components/contextual-support':`export const ContextualSupport=()=>null;`,
};
const leaves=['@/components/salon-language-preferences','@/app/account/account-profile-editor','./personal-public-profile-panel','./deferred-personal-section','./notification-preferences-panel','./connections-panel','./salon-list-panel','./direct-settings-panel','./blocked-users-panel'];

test('actual SettingsHub retains ordinary drafts, resets protected panes, respects section permissions and handles deep links',{timeout:120000},async()=>{
 mkdirSync(out,{recursive:true});
 const bundle=await build({stdin:{contents:fixture,loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,outdir:'fixture',jsx:'automatic',plugins:[{name:'hub-no-write-boundaries',setup(b){b.onResolve({filter:/^\.\/actions$/},a=>a.importer.endsWith('setup-status.tsx')?{path:'salon-setup-read',namespace:'stub'}:undefined);b.onResolve({filter:/.*/},a=>a.path in stubs?{path:a.path,namespace:'stub'}:leaves.includes(a.path)?{path:'probe',namespace:'probe'}:undefined);b.onLoad({filter:/.*/,namespace:'stub'},a=>({contents:stubs[a.path],loader:'jsx',resolveDir:process.cwd()}));b.onLoad({filter:/.*/,namespace:'probe'},()=>({contents:probe,loader:'jsx',resolveDir:process.cwd()}));}}]});
 const global=(await postcss([tailwind()]).process(readFileSync('app/globals.css','utf8'),{from:'app/globals.css'})).css;
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=global+'\n'+bundle.outputFiles.find(f=>f.path.endsWith('.css')).text+'\n*{box-sizing:border-box}body{margin:0;font:14px Arial,sans-serif;background:white}';
 const server=createServer((req,res)=>{res.setHeader('Content-Type',req.url==='/bundle.js'?'text/javascript':req.url==='/bundle.css'?'text/css':'text/html; charset=utf-8');res.end(req.url==='/bundle.js'?js:req.url==='/bundle.css'?css:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/bundle.css"><div id="root"></div><script src="/bundle.js"></script>')});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const url=`http://127.0.0.1:${server.address().port}`;const browser=await chromium.launch({executablePath:chrome,headless:true});const results=[];
 try{for(const width of [320,390,1440]){const context=await browser.newContext({viewport:{width,height:900}}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
 await page.goto(url+'/settings?section=personal-profile');await page.getByRole('button',{name:'Edit profile',exact:true}).click();const draft=page.getByLabel('Draft profile',{exact:true});await draft.fill('Retained across hub panes');
 await page.getByRole('button',{name:'Save changes',exact:true}).click();await page.getByRole('alert').filter({hasText:'Synthetic save failed'}).waitFor();assert.equal(await draft.inputValue(),'Retained across hub panes');
 await page.locator('.settings-back').click();const sectionRow=page.locator('.settings-category-rows button').filter({hasText:'Notifications'});await sectionRow.click();await page.getByRole('button',{name:'Edit notifications',exact:true}).waitFor();await page.goBack();await page.locator('.settings-category-rows').first().waitFor();await page.locator('.settings-category-rows button').filter({hasText:'Profile & contact'}).click();if(!await draft.isVisible())await page.getByRole('button',{name:'Edit profile',exact:true}).click();await draft.waitFor({state:'visible'});assert.equal(await draft.inputValue(),'Retained across hub panes');
 await page.locator('.settings-back').click();await page.locator('.settings-category-rows button').filter({hasText:'Login & security'}).click();await page.getByRole('button',{name:'Edit security',exact:true}).click();await page.getByLabel('Draft security',{exact:true}).fill('Sensitive draft');const token=await page.locator('[data-probe="security"]').textContent();await page.locator('.settings-back').click();await page.locator('.settings-category-rows button').filter({hasText:'Login & security'}).click();await page.getByRole('button',{name:'Edit security',exact:true}).click();assert.equal(await page.getByLabel('Draft security',{exact:true}).inputValue(),'Initial');assert.notEqual(await page.locator('[data-probe="security"]').textContent(),token);
 await page.locator('.settings-back').click();await page.locator('.settings-back').click();await page.getByRole('button',{name:'Refresh salon list',exact:true}).click();await page.getByRole('alert').filter({hasText:'Synthetic reload failure'}).waitFor();assert.equal(await page.getByRole('button',{name:'Refresh salon list',exact:true}).isEnabled(),true);
 const search=page.getByRole('searchbox',{name:'Find a setting or salon'});await search.fill('Limited salon');await page.locator('.settings-results button').first().waitFor();const limited=await page.locator('.settings-results button').allTextContents();assert.equal(limited.length,2,'Limited manager only sees permitted services and shortcuts');assert.ok(limited.every(t=>/Services|shortcuts/i.test(t)));await search.fill('No such setting qa');await page.getByText('No matching settings',{exact:true}).waitFor();await search.fill('');
 await page.goto(url+'/settings?section=salon-a-salon-profile');
 await page.getByRole('button',{name:'Edit salon-profile',exact:true}).click();
 const profileDraft=page.getByLabel('Draft salon-profile',{exact:true});
 const servicesLink=page.getByRole('link',{name:'Open Services deep link',exact:true});
 await profileDraft.fill('Keep this draft when the link is cancelled');
 const cancelled=page.waitForEvent('dialog',{timeout:5000}).then(dialog=>dialog.dismiss());
 await Promise.all([cancelled,servicesLink.click()]);
 assert.equal(new URL(page.url()).searchParams.get('section'),'salon-a-salon-profile');
 assert.equal(await profileDraft.inputValue(),'Keep this draft when the link is cancelled');
 const accepted=page.waitForEvent('dialog',{timeout:5000}).then(dialog=>dialog.accept());
 await Promise.all([accepted,servicesLink.click()]);
 assert.equal(await page.evaluate(()=>window.qaLinkNavigations||0),0,'Settings owns the link navigation once');
 await page.getByLabel('Draft services',{exact:true}).waitFor();assert.equal(new URL(page.url()).searchParams.get('section'),'salon-a-services');assert.equal(new URL(page.url()).hash,'#services-edit');await page.getByLabel('Draft services',{exact:true}).fill('Service draft');await page.locator('.settings-back').click();await page.goBack();await page.getByLabel('Draft services',{exact:true}).waitFor();assert.equal(await page.getByLabel('Draft services',{exact:true}).inputValue(),'Service draft');
 await page.locator('.settings-hub[data-focused-editor=true]').waitFor();
 assert.equal(await page.locator('.settings-accounts').isVisible(),false,'the dedicated catalog replaces the all-salon rail');
 assert.match(await page.locator('.settings-focused-scope').textContent(),/Synthetic salon.*Owner/);
 assert.equal(await page.getByRole('navigation',{name:'Set up your salon'}).isVisible(),false);
 await page.goto(url+'/settings?section=salon-a-services&setup=1');
 const guide=page.getByRole('navigation',{name:'Set up your salon'});
 await guide.waitFor();
 const next=guide.getByRole('link',{name:/Next/});
 assert.equal(new URL(await next.getAttribute('href'),url).searchParams.get('setup'),'1');
 await next.click();
 await page.getByRole('button',{name:'Edit staff-team',exact:true}).waitFor();
 assert.equal(await guide.isVisible(),true,'the guide carries its intent across Staff and Services');
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assert.deepEqual(errors,[]);await page.screenshot({path:`${out}/hub-${width}.png`,fullPage:true});results.push({width,status:'passed',errors});await context.close();}
 writeFileSync(`${out}/results.json`,JSON.stringify({status:'passed',scope:'Actual SettingsHub, child navigation, form and Activity; leaf probes and synthetic no-write data/actions',results},null,2));
 }finally{await browser.close();await new Promise(r=>server.close(r));}
});
