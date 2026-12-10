import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {build} from 'esbuild';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import {chromium} from 'playwright-core';

const out='artifacts/ipad-explore-two-fixes-20261118';
const sid='11111111-1111-4111-8111-111111111111';
const fixture=`
import React,{useState,Activity} from 'react';import{createRoot}from'react-dom/client';
import{ContentViewer}from'@/components/content-viewer';
import{useSalonFollowState}from'@/components/use-salon-follow-state';
import{ExploreSocialProvider,useSalonSocial}from'@/components/explore-social';
import{publishSalonFollowChange}from'@/lib/salon-follow-state';
window.requests=[];window.fetch=(url,init)=>new Promise(resolve=>window.requests.push({url,init,reply:(following)=>resolve({ok:true,json:async()=>({states:{'${sid}':{following,loved:true,saved:true,hidden:false}}})})}));
window.replyAll=(following)=>{for(const r of window.requests.splice(0))r.reply(following)};
function Profile({actor}){const s=useSalonFollowState('${sid}',actor,false);return <><output id='profile'>{String(s.following)}</output><output id='loading'>{String(s.loading)}</output><button id='commit' onClick={()=>s.commit(false)}>Commit unfollow</button></>}
function Card(){const s=useSalonSocial('${sid}');return <><output id='card'>{JSON.stringify(s.state)}</output><button id='card-follow' onClick={()=>s.change('${sid}','following',true)}>Follow from Explore</button><button id='card-unfollow' onClick={()=>s.change('${sid}','following',false)}>Unfollow from Explore</button></>}
function App(){const[open,setOpen]=useState(false),[actor,setActor]=useState('actor-a'),[visible,setVisible]=useState(true);window.actor=setActor;window.visible=setVisible;window.publish=publishSalonFollowChange;return <><button id='open' onClick={()=>setOpen(true)}>Open</button><Activity mode={visible?'visible':'hidden'}><ExploreSocialProvider viewerId={actor}><Card/></ExploreSocialProvider><Profile actor={actor}/></Activity><ContentViewer open={open} onClose={()=>setOpen(false)} aria-label='Post preview'><article className='panel'><div className='media'>Photo</div><div className='body'><h2>Salon</h2><p style={{height:160}}>Post metadata and actions</p><textarea aria-label='Comment as viewer' style={{height:52,width:'100%'}}/><button id='close' onClick={()=>setOpen(false)}>Close</button></div></article></ContentViewer></>};createRoot(document.getElementById('root')).render(<App/>);`;

async function assets(){
 const stubs={
  '@/components/overlay-dismissal':`export const useTransientOverlay=()=>{};`,
  '@/components/auth-intent-prompt':`export const AuthIntentPrompt=()=>null;`,
  '@/components/reylumi-icons':`export const ReylumiIcon=()=>null;`,
  '@/components/workspace-language':`export const WorkspaceText=({text})=>text;`,
  '@/components/action-feedback':`export const ActionFeedback=({children})=>children;`,
  '@/components/explore-account-actions':`export const ExploreBookButton=()=>null;`,
  '@/app/salon-profile/post-actions':`export const PostActions=()=>null;`,
  '@/app/saved-post/save-post-button':`export const SavePostButton=()=>null;`,
  '@/app/explore/social-actions':`export const setExploreSalonPreferenceAction=async(id,field,active)=>{(window.exploreWrites??=[]).push({id,field,active});if(window.holdExploreWrite)await new Promise(resolve=>window.releaseExploreWrite=resolve);return {error:window.failExploreWrite?'Synthetic follow rejected':null};};`,
  '@/lib/post-share':`export const sharePostLink=async()=>{};`,
  'next/link':`export default function Link(){return null;}`,
 };
 const bundle=await build({stdin:{contents:fixture,loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,jsx:'automatic',format:'iife',alias:{'@':process.cwd()},plugins:[{name:'fixture',setup(b){b.onResolve({filter:/.*/},args=>stubs[args.path]?{path:args.path,namespace:'stub'}:args.path.endsWith('.module.css')?{path:args.path,namespace:'css'}:null);b.onLoad({filter:/.*/,namespace:'stub'},args=>({contents:stubs[args.path],loader:'js'}));b.onLoad({filter:/.*/,namespace:'css'},()=>({contents:'export default {}',loader:'js'}));}}]});
 const source=fs.readFileSync('app/globals.css','utf8').replace('@import "tailwindcss";','@import "tailwindcss" source(none);\n@source "../components/content-viewer.tsx";');
 const {css}=await postcss([tailwind()]).process(source,{from:path.resolve('app/globals.css')});
 return {js:bundle.outputFiles[0].text,css:css+'\n'+fs.readFileSync('components/salon-post-preview.module.css','utf8')};
}

test('actual viewer keeps the focused composer inside the resized viewport without moving the feed; actor-scoped follow state survives stale reads and account changes',{timeout:90000},async()=>{
 fs.mkdirSync(out,{recursive:true});const {js,css}=await assets();const browser=await chromium.launch({headless:true,executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});const results=[];
 try{
  for(const [width,height,keyboard] of [[1024,768,400],[768,1024,690],[390,844,450]]){
   const p=await browser.newPage({viewport:{width,height}});const errors=[];p.on('pageerror',e=>errors.push(e.message));
   await p.setContent(`<meta name='viewport' content='width=device-width,initial-scale=1'><style>${css}</style><div id='root'></div><script>${js}</script>`);
   await p.waitForFunction(()=>window.requests.length===2);await p.evaluate(()=>window.replyAll(true));await p.waitForFunction(()=>document.querySelector('#profile').textContent==='true');
   assert.equal(JSON.parse(await p.locator('#card').textContent()).following,true,'Profile overrides stale public false with actor-scoped state used by Explore');
   await p.locator('#open').click();await p.getByLabel('Comment as viewer').focus();
   await p.evaluate(h=>{Object.defineProperty(visualViewport,'height',{configurable:true,get:()=>h});visualViewport.dispatchEvent(new Event('resize'));},keyboard);
   await p.waitForFunction(h=>{const r=document.querySelector('textarea').getBoundingClientRect();return r.top>=0&&r.bottom<=h;},keyboard,{timeout:5000}).catch(async error=>{throw Error(error.message+' '+JSON.stringify({width,height,keyboard,field:await p.locator('textarea').evaluate(e=>e.getBoundingClientRect().toJSON())}))});
   const visible=await p.locator('textarea').evaluate(field=>{const r=field.getBoundingClientRect();const panel=field.closest('.panel').getBoundingClientRect();const overlay=field.closest('.content-viewer').getBoundingClientRect();return r.top>=Math.max(panel.top,overlay.top)&&r.bottom<=Math.min(panel.bottom,overlay.bottom)&&field.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));});
   assert.equal(visible,true,'Composer must be inside the actual clipping panel and receive touches, not just above the keyboard');
   assert.equal(await p.evaluate(()=>window.scrollY),0,'The underlying feed stays in place');
   await p.screenshot({path:`${out}/keyboard-${width}.png`});
   if(width===1024){
    await p.evaluate(()=>{Object.defineProperty(window,'innerHeight',{configurable:true,get:()=>496});Object.defineProperty(visualViewport,'offsetTop',{configurable:true,get:()=>252.5});Object.defineProperty(visualViewport,'height',{configurable:true,get:()=>395});visualViewport.dispatchEvent(new Event('resize'));});
    await p.waitForFunction(()=>document.querySelector('.content-viewer').style.getPropertyValue('--content-viewer-height')==='395px');
    assert.equal(await p.locator('.content-viewer').evaluate(e=>e.getBoundingClientRect().height),395,'iPad keyboard pan must not subtract visualViewport.offsetTop twice');
    await p.evaluate(()=>{Object.defineProperty(window,'innerHeight',{configurable:true,get:()=>768});Object.defineProperty(visualViewport,'offsetTop',{configurable:true,get:()=>0});});
   }
   await p.evaluate(()=>{Object.defineProperty(visualViewport,'height',{configurable:true,get:()=>innerHeight});visualViewport.dispatchEvent(new Event('resize'));});
   await p.locator('#close').click();
   await p.evaluate(()=>window.dispatchEvent(new Event('focus')));await p.waitForFunction(()=>window.requests.length>0);await p.locator('#commit').click();await p.evaluate(()=>window.replyAll(true));
   await p.waitForFunction(()=>document.querySelector('#profile').textContent==='false');assert.equal(JSON.parse(await p.locator('#card').textContent()).following,false,'Stale in-flight profile response cannot undo a completed action');
   if(width===1024){await p.evaluate(()=>window.holdExploreWrite=true);await p.locator('#card-follow').click();assert.equal(await p.locator('#profile').textContent(),'false','unacknowledged write cannot publish follow');await p.evaluate(()=>{window.holdExploreWrite=false;window.releaseExploreWrite()});await p.waitForFunction(()=>document.querySelector('#profile').textContent==='true'&&JSON.parse(document.querySelector('#card').textContent).following);await p.evaluate(()=>window.failExploreWrite=true);await p.locator('#card-unfollow').click();await p.waitForFunction(()=>window.exploreWrites.length===2);assert.equal(await p.locator('#profile').textContent(),'true','failed Explore write cannot publish unfollow');assert.equal(JSON.parse(await p.locator('#card').textContent()).following,true);await p.evaluate(salonId=>{window.failExploreWrite=false;window.publish({viewerId:'actor-a',salonId,following:false})},sid);await p.waitForFunction(()=>document.querySelector('#profile').textContent==='false');}
   await p.evaluate(()=>window.visible(false));await p.waitForFunction(()=>document.querySelector('#profile').getClientRects().length===0);await p.evaluate(()=>window.replyAll(false));
   await p.evaluate(()=>window.visible(true));await p.waitForFunction(()=>window.requests.length>=2);await p.evaluate(()=>window.replyAll(true));
   await p.waitForFunction(()=>document.querySelector('#profile').textContent==='true');await p.waitForFunction(()=>JSON.parse(document.querySelector('#card').textContent).following===true);
   await p.evaluate(()=>window.actor('actor-b'));await p.waitForFunction(()=>document.querySelector('#loading').textContent==='true');assert.equal(await p.locator('#profile').textContent(),'false','Previous actor follow does not leak during new read');
   await p.evaluate(salonId=>window.publish({viewerId:'actor-a',salonId,following:true}),sid);assert.equal(await p.locator('#profile').textContent(),'false');await p.evaluate(()=>window.replyAll(false));
   await p.waitForFunction(()=>document.querySelector('#loading').textContent==='false');
   await p.evaluate(()=>window.actor(null));await p.waitForFunction(()=>document.querySelector('#profile').textContent==='false');assert.deepEqual(errors,[]);results.push({width,height,keyboard,passed:true});await p.close();
  }
  const p=await browser.newPage();await p.setContent(`<style>${css}</style><div id='root'></div><script>${js}</script>`);await p.waitForFunction(()=>window.requests.length===2);
  await p.evaluate(salonId=>window.publish({viewerId:'actor-a',salonId,following:false}),sid);await p.evaluate(()=>window.replyAll(true));await p.waitForFunction(()=>JSON.parse(document.querySelector('#card').textContent).loved);
  assert.deepEqual(JSON.parse(await p.locator('#card').textContent()),{following:false,loved:true,saved:true,hidden:false},'A late initial Explore read preserves other preferences and the newer follow event');await p.close();
  const sizes=[[320,568],[360,640],[375,667],[390,844],[414,896],[430,932],[568,320],[640,360],[667,375],[844,390],[896,414],[932,430],[768,1024],[820,1180],[1024,1366],[1024,768],[1180,820],[1366,1024],[1280,800],[1366,768],[1440,900],[1920,1080],[900,600]];
  for(const[width,height]of sizes){
   const p=await browser.newPage({viewport:{width,height}}),errors=[];p.on('pageerror',e=>errors.push(e.message));
   await p.setContent(`<meta name='viewport' content='width=device-width,initial-scale=1'><style>${css}</style><div id='root'></div><script>${js}</script>`);
   await p.locator('#open').click();const viewer=p.getByRole('dialog',{name:'Post preview',exact:true});await viewer.waitFor();
   assert.equal(await viewer.getAttribute('aria-modal'),'true');assert.equal(await p.evaluate(()=>document.body.style.overflow),'hidden');
   const panTop=Math.round(height*.2),panHeight=Math.round(height*.6);
   await p.evaluate(({panTop,panHeight,height})=>{Object.defineProperty(window,'innerHeight',{configurable:true,get:()=>Math.round(height*.65)});Object.defineProperty(visualViewport,'offsetTop',{configurable:true,get:()=>panTop});Object.defineProperty(visualViewport,'height',{configurable:true,get:()=>panHeight});visualViewport.dispatchEvent(new Event('resize'));},{panTop,panHeight,height});
   await p.waitForFunction(h=>document.querySelector('.content-viewer').style.getPropertyValue('--content-viewer-height')===h+'px',panHeight);
   assert.equal(await viewer.evaluate(e=>e.getBoundingClientRect().height),panHeight,'no-nav pan retains full visual height '+width+'x'+height);
   await p.evaluate(height=>{Object.defineProperty(window,'innerHeight',{configurable:true,get:()=>height});Object.defineProperty(visualViewport,'offsetTop',{configurable:true,get:()=>0});Object.defineProperty(visualViewport,'height',{configurable:true,get:()=>height});visualViewport.dispatchEvent(new Event('resize'));},height);
   await p.waitForFunction(h=>document.querySelector('.content-viewer').style.getPropertyValue('--content-viewer-height')===h+'px',height);
   assert.equal(await p.evaluate(()=>window.scrollY),0);assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   await p.keyboard.press('Escape');await viewer.waitFor({state:'hidden'});assert.equal(await p.evaluate(()=>document.body.style.overflow),'');assert.equal(await p.locator('#open').evaluate(e=>document.activeElement===e),true);
   await p.evaluate(height=>{const nav=document.createElement('nav');nav.className='workspace-mobile-nav';nav.id='fixture-nav';Object.assign(nav.style,{position:'fixed',top:(height-56)+'px',left:'0',right:'0',height:'56px',zIndex:'101'});const button=document.createElement('button');button.textContent='Open workspace navigation';nav.append(button);document.body.append(nav);},height);
   await p.locator('#open').click();await viewer.waitFor();assert.equal(await viewer.getAttribute('aria-modal'),'false');assert.equal(await viewer.evaluate(e=>e.getBoundingClientRect().height),height-56,'visible navigation bounds viewer '+width+'x'+height);
   await p.evaluate(({panTop,panHeight})=>{document.querySelector('#fixture-nav').style.top=(panTop+panHeight-44)+'px';Object.defineProperty(visualViewport,'offsetTop',{configurable:true,get:()=>panTop});Object.defineProperty(visualViewport,'height',{configurable:true,get:()=>panHeight});visualViewport.dispatchEvent(new Event('resize'));},{panTop,panHeight});
   await p.waitForFunction(h=>document.querySelector('.content-viewer').style.getPropertyValue('--content-viewer-height')===h+'px',panHeight-44);
   await p.getByRole('button',{name:'Open workspace navigation',exact:true}).click();await viewer.waitFor({state:'hidden'});assert.equal(await p.evaluate(()=>document.body.style.overflow),'');assert.equal(await p.getByRole('button',{name:'Open workspace navigation',exact:true}).evaluate(e=>document.activeElement===e),true,'navigation dismissal retains navigation focus');
   assert.deepEqual(errors,[]);results.push({width,height,phase:'no-nav pan, keyboard close, visible-nav clamp and navigation dismissal',passed:true});await p.close();
  }
  fs.writeFileSync(out+'/runtime-results.json',JSON.stringify(results,null,2));
 }finally{await browser.close();}
});
