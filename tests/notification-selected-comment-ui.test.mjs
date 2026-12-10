import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createServer} from 'node:http';
import {chromium} from 'playwright-core';
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const target={sourceType:'beauty_post',sourceId:id(30),title:'Fixture post'};
const comment=(n,patch={})=>({id:id(n),targetType:'beauty_post',targetId:id(30),beautyPostId:id(30),lookId:null,updateId:null,salonId:null,parentCommentId:null,rootCommentId:null,replyDepth:0,authorUserId:id(2),authorDisplayName:'Fixture Author',body:'Comment '+n,createdAt:'2026-12-01T10:00:00Z',updatedAt:'2026-12-01T10:00:00Z',editedAt:null,isSalonReply:false,...patch});
const root=comment(100,{body:'Old root'}),parent=comment(200,{body:'Visible parent',parentCommentId:id(100),rootCommentId:id(100),replyDepth:1}),selected=comment(201,{body:'Selected reply',parentCommentId:id(200),rootCommentId:id(100),replyDepth:2});
const page=(items,patch={})=>({error:null,items,hasMore:true,nextOffset:10,rootCount:30,totalCount:33,...patch});
let bundle;
async function fixture(run){
  bundle??=await build({stdin:{loader:'tsx',resolveDir:process.cwd(),contents:`import React,{useState}from'react';import{createRoot}from'react-dom/client';import{PostCommentThread}from'./app/post-comments/post-comment-thread';
    window.requests=[];window.resolvers=[];window.mutations=[];window.scrolls=[];window.fixtureQuery='comment=${id(201)}';
    Element.prototype.scrollIntoView=function(){window.scrolls.push(this.id)};
    window.fetch=(url,options)=>new Promise(resolve=>{window.requests.push({url:String(url),credentials:options.credentials});window.resolvers.push(resolve);});
    window.respond=(index,page,status=200)=>window.resolvers[index](new Response(JSON.stringify(page),{status,headers:{'Content-Type':'application/json'}}));
    const original={target:${JSON.stringify(target)},viewer:{userId:'${id(1)}',isAuthenticated:true,canModerate:false,canReplyAsSalon:false}};
    function Fixture(){const[state,setState]=useState(original);window.changeFixture=patch=>{if(patch.query!==undefined)window.fixtureQuery=patch.query;setState(current=>({...current,...patch}));};return<PostCommentThread target={state.target} viewer={state.viewer} initialCount={33}/>};createRoot(document.getElementById('root')).render(<Fixture/>);`},bundle:true,write:false,format:'iife',jsx:'automatic',plugins:[{name:'component-boundaries',setup(builder){
      builder.onResolve({filter:/^(?:next\/|@\/components\/|@\/lib\/supabase\/browser$|@\/app\/post-comments\/actions$)|^\.\/(?:inline-comment-composer|comment-avatar)$/},args=>({path:args.path,namespace:'fixture'}));
      builder.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({loader:'tsx',resolveDir:process.cwd(),contents:
        path==='next/navigation'?`export const useSearchParams=()=>new URLSearchParams(window.fixtureQuery);`:
        path==='next/link'?`import React from'react';export default function Link(p){return<a {...p}/>}`:
        path.endsWith('/workspace-language')?`import React from'react';export const WorkspaceText=({text})=><span>{text}</span>;export const useWorkspaceTranslation=()=>x=>x;`:
        path.endsWith('/supabase/browser')?`export const createSupabaseBrowserClient=()=>null;`:
        path.endsWith('/actions')?`export const createPostCommentAction=async input=>{window.mutations.push(input);throw Error('Unexpected mutation')};export const updatePostCommentAction=createPostCommentAction;export const hidePostCommentAction=createPostCommentAction;export const deletePostCommentAction=createPostCommentAction;`:
        path.endsWith('/salon-member-badge')?`import React from'react';export const SalonName=({name})=><span>{name}</span>;`:
        path.endsWith('/block-user-button')?`export const BlockUserButton=()=>null;`:
        path.endsWith('/social-text-report-button')?`export const SocialTextReportButton=()=>null;`:
        path.endsWith('/use-comment-composer-visibility')?`export const useCommentComposerVisibility=()=>{};`:
        path==='./comment-avatar'?`export const CommentAvatar=()=>null;`:
        path==='./inline-comment-composer'?`export const InlineCommentComposer=()=>null;`:
        (()=>{throw Error('Unexpected boundary '+path)})()
      }));
    }}]});
  const server=createServer((request,response)=>{response.setHeader('Content-Type','text/html');response.end(`<html><body><div id="root"></div><script>${bundle.outputFiles[0].text}</script></body></html>`);});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const browser=await chromium.launch({channel:'msedge',headless:true});
  try{const p=await browser.newPage({viewport:{width:390,height:844}});const errors=[];p.on('pageerror',error=>errors.push(error.message));await p.goto(`http://127.0.0.1:${server.address().port}`);await p.waitForFunction(()=>window.requests.length===1);await run(p);assert.deepEqual(errors,[]);}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
}
const respond=(p,index,data,status=200)=>p.evaluate(({index,data,status})=>window.respond(index,data,status),{index,data,status});

test('actual comment thread loads exact old reply, scrolls once and preserves draft, reply context and pagination',{timeout:60000},async()=>fixture(async p=>{
  const request=await p.evaluate(()=>window.requests[0]);assert.equal(new URL(request.url,'http://fixture.invalid').searchParams.get('commentId'),id(201));assert.equal(request.credentials,'same-origin');
  await respond(p,0,page([comment(129),root,parent,selected]));await p.getByText('Selected reply',{exact:true}).waitFor();await p.waitForFunction(()=>window.scrolls.length===1);
  await p.locator(`#comment-${id(201)}`).getByRole('button',{name:'Reply',exact:true}).click();const input=p.getByRole('textbox');await input.fill('Unsaved reply draft');
  await p.getByRole('button',{name:'Load more',exact:true}).click();await p.waitForFunction(()=>window.requests.length===2);
  const second=await p.evaluate(()=>window.requests[1].url);assert.equal(new URL(second,'http://fixture.invalid').searchParams.get('offset'),'10');assert.equal(new URL(second,'http://fixture.invalid').searchParams.has('commentId'),false);
  await respond(p,1,page([comment(128)],{nextOffset:20}));await p.getByText('Comment 128',{exact:true}).waitFor();assert.equal(await input.inputValue(),'Unsaved reply draft');assert.equal(await p.locator('form').getByText('Replying to',{exact:false}).count(),1);assert.deepEqual(await p.evaluate(()=>window.scrolls),['comment-'+id(201)]);
  await p.evaluate(()=>window.dispatchEvent(new Event('focus')));await p.waitForFunction(()=>window.requests.length===3);await respond(p,2,page([comment(129),root,parent,selected]));await p.waitForFunction(()=>window.requests.length===4);await respond(p,3,page([comment(128)],{nextOffset:20}));await p.waitForTimeout(50);
  assert.equal(await input.inputValue(),'Unsaved reply draft');assert.equal(await p.getByText('Selected reply',{exact:true}).count(),1);assert.equal(await p.evaluate(()=>window.scrolls.length),1);assert.equal(await p.evaluate(()=>window.mutations.length),0);
}));
test('query-only notification changes invalidate older pending response without resetting the draft',{timeout:60000},async()=>fixture(async p=>{
  await p.getByRole('textbox').fill('Keep this draft');await p.evaluate(query=>window.changeFixture({query}),'comment='+id(202));
  await respond(p,0,page([root,parent,selected]));await p.waitForFunction(()=>window.requests.length===2);assert.equal(await p.getByText('Selected reply',{exact:true}).count(),0);
  await respond(p,1,page([root,comment(202,{body:'New selected reply',parentCommentId:id(100),rootCommentId:id(100),replyDepth:1})]));await p.getByText('New selected reply',{exact:true}).waitFor();await p.waitForFunction(()=>window.scrolls.length===1);
  assert.equal(await p.getByRole('textbox').inputValue(),'Keep this draft');assert.deepEqual(await p.evaluate(()=>window.scrolls),['comment-'+id(202)]);
}));
test('old-account response cannot reveal the selected row after viewer and target switch',{timeout:60000},async()=>fixture(async p=>{
  await p.evaluate(({target,viewer})=>window.changeFixture({target,viewer}),{target:{...target,sourceId:id(31)},viewer:{userId:id(4),isAuthenticated:true,canModerate:false,canReplyAsSalon:false}});await p.waitForFunction(()=>window.requests.length===2);
  await respond(p,0,page([root,parent,selected]));await respond(p,1,page([],{error:'Comment could not be found.',hasMore:false,nextOffset:null}),503);
  await p.getByRole('button',{name:'Retry loading comments'}).waitFor();assert.equal(await p.getByText('Selected reply',{exact:true}).count(),0);assert.equal(await p.evaluate(()=>window.scrolls.length),0);
}));
test('revoked selected branch is removed on refresh, keeps composer and uses existing retry state',{timeout:60000},async()=>fixture(async p=>{
  await respond(p,0,page([root,parent,selected]));await p.getByText('Selected reply',{exact:true}).waitFor();await p.getByRole('textbox').fill('Draft survives revocation');
  await p.evaluate(()=>window.dispatchEvent(new Event('reylumi:user-blocks-changed')));await p.waitForFunction(()=>window.requests.length===2);await respond(p,1,page([],{error:'Comment could not be found.',hasMore:false,nextOffset:null}),503);
  await p.getByRole('button',{name:'Retry loading comments'}).waitFor();assert.equal(await p.getByText('Selected reply',{exact:true}).count(),0);assert.equal(await p.getByRole('textbox').inputValue(),'Draft survives revocation');assert.equal(await p.evaluate(()=>window.mutations.length),0);
}));
