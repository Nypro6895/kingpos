import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
function moduleAt(path,dependencies){
  const js=ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const module={exports:{}};new Function('require','module','exports',js)(name=>{
    if(!(name in dependencies))throw Error('Unmocked boundary '+name);return dependencies[name];
  },module,module.exports);return module.exports;
}
function library(){
  const calls=[],state={focused:true,fail:false};
  const normal={id:id(100),beauty_post_id:id(30),look_id:null,update_id:null,salon_id:null,parent_comment_id:null,root_comment_id:null,reply_depth:0,author_user_id:id(2),author_display_name:'Author',body:'First page',created_at:'2026-12-01',updated_at:'2026-12-01',total_count:34,root_count:30};
  const focusRoot={...normal,id:id(101),body:'Old root'},reply={...normal,id:id(201),parent_comment_id:id(101),root_comment_id:id(101),reply_depth:1,body:'Selected reply'};
  const client={rpc:async(name,args)=>{calls.push({name,args});return name==='get_public_post_comments'?{data:[normal],error:null}:name==='get_public_post_comment_thread'?{data:state.focused?[focusRoot,reply]:[],error:state.fail?{message:'fixture'}:null}:{data:[],error:null};}};
  const dependencies={
    '@/lib/current-context':{},'@/lib/explore-comment-identity':{},'@/lib/abuse-server':{},'server-only':{},
    '@/lib/comment-identity':{commentDisplayName:x=>x.authorName},'@/lib/salon-profile-media':{normalizeSalonProfileMediaPath:()=>null},
    '@/lib/supabase/server':{createAuthenticatedSupabaseServerClient:async()=>client,createSupabaseServerClient:()=>client},
    '@/lib/users/current-user':{},'@/types/post-comments':{POST_COMMENT_TARGET_TYPES:['beauty_post','salon_profile_look','salon_profile_update']},
  };
  return{lib:moduleAt('lib/post-comments.ts',dependencies),calls,state};
}
test('actual loader merges selected context without changing normal cursor, count or persona enrichment',async()=>{
  const{lib,calls}=library();const result=await lib.loadPostCommentsPage({target:{sourceType:'beauty_post',sourceId:id(30)},commentId:id(201).toUpperCase()});
  assert.equal(result.error,null);assert.equal(result.nextOffset,1);assert.equal(result.rootCount,30);assert.equal(result.totalCount,34);assert.equal(result.items.length,3);
  assert.equal(calls[1].name,'get_public_post_comment_thread');assert.equal(calls[1].args.p_comment_id,id(201));
  assert.equal(calls[2].name,'get_post_comment_identities');assert.deepEqual(calls[2].args.p_comment_ids,[id(100),id(101),id(201)]);
});
test('optional focus is strict, initial-page-only, and unavailable/failing focus never widens a destination',async()=>{
  const{lib,calls,state}=library(),target={sourceType:'beauty_post',sourceId:id(30)};
  assert.equal((await lib.loadPostCommentsPage({target,commentId:'bad'})).error,'Comment target is not valid.');assert.equal(calls.length,0);
  await lib.loadPostCommentsPage({target,offset:10,commentId:id(201)});assert.ok(calls.every(call=>call.name!=='get_public_post_comment_thread'));
  state.focused=false;assert.equal((await lib.loadPostCommentsPage({target,commentId:id(201)})).error,'Comment could not be found.');
  state.fail=true;assert.equal((await lib.loadPostCommentsPage({target,commentId:id(201)})).error,'Comments could not be loaded.');
});
test('actual GET rejects malformed and duplicate focus before any domain read and retains legacy requests',async()=>{
  const{lib}=library(),inputs=[];
  const route=moduleAt('app/api/post-comments/route.ts',{'@/lib/post-comments':{...lib,loadPostCommentsPage:async input=>{inputs.push(input);return{error:null,items:[],nextOffset:null,rootCount:0,totalCount:0,hasMore:false};}}});
  const base=`http://fixture.invalid/api/post-comments?sourceType=beauty_post&sourceId=${id(30)}`;
  assert.equal((await route.GET(new Request(base+'&commentId=bad'))).status,400);
  assert.equal((await route.GET(new Request(base+`&commentId=${id(201)}&commentId=${id(201)}`))).status,400);assert.equal(inputs.length,0);
  const response=await route.GET(new Request(base+`&commentId=${id(201)}`));assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'private, no-store');assert.equal(inputs[0].commentId,id(201));
  assert.equal((await route.GET(new Request(base))).status,200);assert.equal(inputs[1].commentId,null);
});
test('native client and server keep the same optional UUID and old argument contract',async()=>{
  const requests=[],scope='person:scope';const oldLocation=globalThis.location;
  globalThis.location={href:'https://reylumi.com/explore'};
  try{
    const native=moduleAt('lib/app-local-explore-http-client.ts',{'./app-local-host':{},'./app-local-command-client':{},'./app-local-reward-query':{},'./app-local-explore-metadata':{}});
    const bridge=native.createAppLocalExploreHttpFetch({scope:()=>scope,host:()=>({isNative:true,read:async(name,args)=>{requests.push({name,args});return{scope,data:{status:200,headers:{},body:'{}'}};}}),fetch:()=>{throw Error('Unexpected network');}});
    const url=`/api/post-comments?sourceType=beauty_post&sourceId=${id(30)}`;
    await bridge(url);await bridge(url+`&commentId=${id(201)}`);assert.equal(requests[0].args.commentId,undefined);assert.equal(requests[1].args.commentId,id(201));
    await assert.rejects(bridge(url+'&commentId=bad'),/Unsupported Explore request/);assert.equal(requests.length,2);
    const deps={'server-only':{}};const source=readFileSync('lib/app-local-explore-server.ts','utf8');
    for(const match of source.matchAll(/from\s+["']([^"']+)["']/g))deps[match[1]]={};
    deps['next/headers']={headers:async()=>new Headers()};deps['next/server']={NextRequest:Request};
    deps['./request-business-context']={getRequestBusinessContext:async()=>({})};deps['./experience-context']={getExperienceContext:()=>({scope})};
    deps['@/app/api/post-comments/route']={GET:async request=>{requests.push({server:new URL(request.url).searchParams.get('commentId')});return Response.json({ok:true});}};
    deps['node:crypto']={createHash:()=>({update(){return this;},digest:()=> 'fixture'})};
    const server=moduleAt('lib/app-local-explore-server.ts',deps);
    await assert.rejects(server.readAppLocalExploreResource('http.explore.post-comments',{sourceType:'beauty_post',sourceId:id(30),commentId:'bad'},{scope}),error=>error.status===400);
    await server.readAppLocalExploreResource('http.explore.post-comments',{sourceType:'beauty_post',sourceId:id(30),commentId:id(201)},{scope});assert.equal(requests.at(-1).server,id(201));
  }finally{globalThis.location=oldLocation;}
});
