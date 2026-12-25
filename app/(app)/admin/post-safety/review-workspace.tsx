"use client";
import {useCallback,useEffect,useMemo,useRef,useState,useTransition} from "react";
import {useRouter} from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import type {AdminPostReviewWorkspace,AdminPostSafetyCase} from "@/types/admin-post-safety";
import {filterReviewCases,reportReasonLabel,reportReasonLabels,formatReviewDate,type ReviewFilters} from "@/lib/post-review-navigation";
import {PostSafetyCaseCard} from "./case-card";
import styles from "./review-workspace.module.css";

const defaults:ReviewFilters={query:"",status:"pending",reason:"all",sort:"newest",author:"",reporter:"",post:""};
function readFilters(params:Record<string,string|undefined>):ReviewFilters{return {query:params.q??"",status:["pending","resolved","all"].includes(params.status??"")?params.status!:"pending",reason:params.reason??"all",sort:params.sort==="oldest"?"oldest":"newest",author:params.author??"",reporter:params.reporter??"",post:params.post??""};}
function shortId(item:AdminPostSafetyCase){return `#${(item.platform_report_id??item.id).slice(0,8)}`;}
export function PostReviewWorkspace({data,origin,initialCaseId,initialParams={},canReview,canSuspend,canContact,viewerId}: {data:AdminPostReviewWorkspace;origin:string;initialCaseId?:string;initialParams?:Record<string,string|undefined>;canReview:boolean;canSuspend:boolean;canContact:boolean;viewerId:string}){
 const router=useRouter();const [filters,setFilters]=useState<ReviewFilters>(()=>readFilters(initialParams));const [selected,setSelected]=useState(initialCaseId??"");const [actionBusy,setActionBusy]=useState(false);const [navigating,startNavigation]=useTransition();const busy=actionBusy||navigating;const [nextAfter,setNextAfter]=useState(initialParams.next==="1");const [queueOpen,setQueueOpen]=useState(false);const [resolved,setResolved]=useState<Record<string,string>>({});
 const [queryDraft,setQueryDraft]=useState(filters.query);
 const dirty=useRef(false);
 const onNoteChange=useCallback((value:boolean)=>{dirty.current=value;},[]);
 useEffect(()=>{
  function warnUnload(event:BeforeUnloadEvent){if(dirty.current)event.preventDefault();}
  function checkLink(event:MouseEvent){
   if(!dirty.current||event.defaultPrevented||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey||event.button!==0)return;
   const link=event.target instanceof Element?event.target.closest<HTMLAnchorElement>("a[href]"):null;
   if(!link||(link.target&&link.target!=="_self")||link.download||link.origin!==location.origin)return;
   if(link.pathname===location.pathname&&link.search===location.search)return;
   if(!window.confirm("Discard this report’s unsaved review note?")){event.preventDefault();event.stopPropagation();}
  }
  window.addEventListener("beforeunload",warnUnload);
  document.addEventListener("click",checkLink,true);
  return()=>{window.removeEventListener("beforeunload",warnUnload);document.removeEventListener("click",checkLink,true);};
 },[]);
 const mayLeave=()=>!busy&&(!dirty.current||window.confirm("Discard this report’s unsaved review note?"));
 const [currentData,setCurrentData]=useState(data);
 if(currentData!==data){setCurrentData(data);if(Object.keys(resolved).length)setResolved({});}
 const cases=useMemo(()=>data.cases.map(c=>resolved[c.id]?{...c,status:resolved[c.id]}:c),[data.cases,resolved]);
 const queue=useMemo(()=>filterReviewCases(cases,origin,filters),[cases,origin,filters]);
 const item=selected ? cases.find(c=>c.id===selected) : queue[0];const index=queue.findIndex(c=>c.id===item?.id);
 const offset=Math.max(0,Number(initialParams.offset)||0);
 const buildUrl=useCallback((f:ReviewFilters,id:string,next:boolean,pageOffset=offset,queueOrigin=origin)=>{const params=new URLSearchParams({origin:queueOrigin});if(id)params.set("case",id);if(f.query)params.set("q",f.query);if(f.status!=="pending")params.set("status",f.status);if(f.reason!=="all")params.set("reason",f.reason);if(f.sort!=="newest")params.set("sort",f.sort);for(const key of ["author","reporter","post"] as const)if(f[key])params.set(key,f[key]);if(next)params.set("next","1");if(pageOffset)params.set("offset",String(pageOffset));return `/admin/post-safety?${params}`;},[offset,origin]);
 const syncUrl=(f:ReviewFilters,id:string,next:boolean,push=false)=>window.history[push?"pushState":"replaceState"](null,"",buildUrl(f,id,next));
 useEffect(()=>{
  const previous=window.location.pathname+window.location.search+window.location.hash;
  const restore=()=>{
   if(window.location.pathname!=="/admin/post-safety")return;
   if(dirty.current&&!window.confirm("Discard this report’s unsaved review note?")){
    // A same-document popstate has already changed the address by this point.
    window.history.pushState(null,"",previous);
    return;
   }
   const params=Object.fromEntries(new URLSearchParams(window.location.search));
   if(params.origin&&params.origin!==origin){router.refresh();return;}
   setFilters(readFilters(params));
   setQueryDraft(params.q??"");
   setSelected(params.case??"");
   setNextAfter(params.next==="1");
  };
  window.addEventListener("popstate",restore);
  return()=>window.removeEventListener("popstate",restore);
 },[origin,router,selected,filters,nextAfter]);
 const select=(id:string)=>{if(busy||(id!==item?.id&&!mayLeave()))return;setSelected(id);setQueueOpen(false);syncUrl(filters,id,nextAfter,true);};
 const changeFilters=(change:Partial<ReviewFilters>,pageOffset=0,queueOrigin=origin)=>{if(!mayLeave())return;const f={...filters,...change};
  if(change.query===undefined&&pageOffset===0&&queueOrigin===origin)f.query=queryDraft.trim();
  setQueryDraft(f.query);startNavigation(()=>router.push(buildUrl(f,"",nextAfter,pageOffset,queueOrigin),{scroll:false}));};
 const onBusyChange=useCallback((value:boolean)=>setActionBusy(value),[]);
 const onRelated=(kind:string,value:string)=>{if(!["post","author","reporter"].includes(kind))return;changeFilters({...defaults,status:"all",[kind]:value},0,"user");};
 const onDecision=(action:string)=>{
  if(!item||["suspend_author","suspend_reporter"].includes(action))return;
  const status=action==="allow"?"allowed":action==="keep_public"?"dismissed":action==="block"?"blocked":"deleted";
  const affected=cases.filter(c=>c.id===item.id||(["delete","block"].includes(action)&&c.source_id===item.source_id&&c.source_type===item.source_type&&c.status==="pending")).map(c=>c.id);
  setResolved(current=>({...current,...Object.fromEntries(affected.map(id=>[id,status]))}));
  if(!nextAfter){
   setSelected(item.id);
   syncUrl(filters,item.id,false);
  }
  if(nextAfter){const next=queue.slice(index+1).concat(queue.slice(0,Math.max(0,index))).find(c=>!affected.includes(c.id)&&c.status==="pending");if(!next&&data.has_more){startNavigation(()=>router.push(buildUrl(filters,"",nextAfter,offset+200),{scroll:false}));}else{setSelected(next?.id??item.id);syncUrl(filters,next?.id??item.id,nextAfter);}}
 };
 return <div className={styles.workspace} data-testid="post-review-workspace">
  <header className={styles.topbar}><h1>Post reports</h1><Link aria-current={origin==="user"?"page":undefined} href="/admin/post-safety?origin=user">User reports ({data.user_count})</Link><Link aria-current={origin==="automatic"?"page":undefined} href="/admin/post-safety?origin=automatic">Automatic holds ({data.automatic_count})</Link><Link href="/admin/post-safety/spam">Spam protection</Link><Link href="/admin/reports">Support cases</Link><button type="button" className={styles.button} disabled={busy} onClick={()=>router.refresh()}>↻ Refresh</button><span className={styles.muted}>Times: America/Chicago</span></header>
  <div className={styles.columns}>
   <aside className={`${styles.queue} ${queueOpen?"":styles.queueClosed}`} aria-label="Report queue">
    <div className={styles.queueControls}><strong>QUEUE ({queue.length})</strong><input aria-label="Search reports" placeholder="Search reports, authors, post IDs…" value={queryDraft} disabled={busy} maxLength={200} onChange={e=>setQueryDraft(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.nativeEvent.isComposing)changeFilters({query:queryDraft.trim()});}}/><button type="button" disabled={busy} className={styles.button} onClick={()=>changeFilters({query:queryDraft.trim()})}>Search queue</button><div className={styles.filters}><select aria-label="Report status filter" disabled={busy} value={filters.status} onChange={e=>changeFilters({status:e.target.value})}><option value="pending">Pending</option><option value="resolved">Resolved</option><option value="all">All statuses</option></select><select aria-label="Report order" disabled={busy} value={filters.sort} onChange={e=>changeFilters({sort:e.target.value})}><option value="newest">Newest first</option><option value="oldest">Oldest first</option></select></div><select aria-label="Report reason filter" disabled={busy} value={filters.reason} onChange={e=>changeFilters({reason:e.target.value})}><option value="all">All report reasons</option>{Object.entries(reportReasonLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}{Array.from(new Set(data.cases.filter(c=>!reportReasonLabels[c.reason]).map(c=>c.reason))).map(reason=><option key={reason} value={reason}>{reportReasonLabel(reason)}</option>)}</select>{filters.author||filters.reporter||filters.post?<><small className={styles.muted}>Related {filters.post?"post":filters.author?"author":"reporter"} filter active.</small><button type="button" disabled={busy} className={styles.button} onClick={()=>changeFilters({...defaults,status:"all"})}>Clear related filter</button></>:null}</div>
    {queue.map(c=><button data-testid="report-queue-item" type="button" className={styles.queueRow} aria-current={c.id===item?.id?"true":undefined} disabled={busy} key={c.id} onClick={()=>select(c.id)}>{c.media[0]?.url&&!c.media[0]?.mime?.startsWith("video/")&&!/\.(mp4|webm|mov)$/i.test(c.media[0].path)?<Image unoptimized src={c.media[0].url} width={48} height={52} alt=""/>:<span className={styles.thumbnail}>Post</span>}<span><strong>{reportReasonLabel(c.reason)}</strong><small>{c.current_post?.title||c.content_snapshot.title||"Post without title"}</small><small>Reporter: {c.origin==="automatic"?"System":c.reporter_name??"Guest"}</small><small>Author: {c.author_name??"Unavailable"} · {c.support_preview?.assigned_name??"Unassigned"}</small><small>{shortId(c)} · {formatReviewDate(c.created_at)}</small><small>{c.status==="pending"&&c.communication_status==="action_required"?"Waiting for reporter":c.status==="pending"&&c.reporter_responded?"Reporter responded":c.status}</small></span></button>)}
    {!queue.length?<p className={styles.queueFooter}>No reports match these filters.</p>:null}<div className={styles.queueFooter}>{data.total_count} matching reports.{offset>0||data.has_more?<div className={styles.actionRow}><button type="button" className={styles.button} disabled={busy||offset===0} onClick={()=>changeFilters({},Math.max(0,offset-200))}>Previous page</button><button type="button" className={styles.button} disabled={busy||!data.has_more} onClick={()=>changeFilters({},offset+200)}>Next page</button></div>:null}<br/>User reports and automatic holds are separate queues.</div>
   </aside>
   <div className={styles.main}>
    <nav className={styles.toolbar} aria-label="Report navigation"><button type="button" className={`${styles.button} ${styles.mobileQueue}`} disabled={busy} onClick={()=>setQueueOpen(!queueOpen)}>☷ Queue ({queue.length})</button>{item?<><strong>{shortId(item)}</strong><span className={styles.muted}>{index<0?"Outside filtered queue":`${index+1} of ${queue.length}`}</span></>:null}<button type="button" className={styles.button} disabled={busy||(index<=0&&offset===0)} onClick={()=>index>0?select(queue[index-1].id):changeFilters({},Math.max(0,offset-200))}>‹ Previous</button><button type="button" className={styles.button} title="Move on without changing the current report." disabled={busy||(!queue.length&&!data.has_more)||(index>=queue.length-1&&!data.has_more)} onClick={()=>index<queue.length-1?select(queue[Math.max(0,index+1)].id):changeFilters({},offset+200)}>{item?.status==="pending"?"Next · leave pending":"Next"} ›</button><label><input type="checkbox" disabled={busy} checked={nextAfter} onChange={e=>{setNextAfter(e.target.checked);syncUrl(filters,item?.id??"",e.target.checked);}}/>Next after resolution</label></nav>
    {item?<PostSafetyCaseCard key={item.id} item={item} viewerId={viewerId} canReview={canReview} canSuspend={canSuspend} canContact={canContact} onNoteChange={onNoteChange} onDecision={onDecision} onBusyChange={onBusyChange} onRelated={onRelated}/>:<div className={styles.empty}>{selected?"The requested report is unavailable. Choose a report in the queue.":"No reports to review with the current filters."}<button type="button" className={styles.button} onClick={()=>changeFilters(defaults)}>Reset filters</button></div>}
   </div>
  </div>
 </div>;
}
