"use client";
import Image from 'next/image';
import {useEffect,useRef,useState,useTransition} from 'react';
import {useRouter} from 'next/navigation';
import type {OwnerCampaign} from '@/types/owner-campaign';
import {formatCredits} from '@/lib/campaign-credit-display';
import {campaignStatus} from '@/lib/campaign-status';
import {manageCampaignAction} from './actions';
export type CampaignAdminRow=OwnerCampaign&{salonName:string;image:string|null;caption:string;href:string|null};
function AdCreative({ campaign }: { campaign: CampaignAdminRow }) {
  return <>
    {campaign.image && <Image unoptimized src={campaign.image} alt={campaign.title} width={600} height={450} className="campaign-preview-image"/>}
    {campaign.caption ? <p className="whitespace-pre-wrap">{campaign.caption}</p> :
      !campaign.image && <p className="text-amber-900">Preview unavailable. Check the source before approving.</p>}
  </>;
}

function ApprovalDialog({ campaign, busy, message, cancel, confirm }: {
  campaign: CampaignAdminRow;
  busy: boolean;
  message: string;
  cancel: () => void;
  confirm: () => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = modal.current;
    dialog?.showModal();
    dialog?.querySelector("h3")?.focus();
    return () => dialog?.close();
  }, []);
  const days = campaign.days;
  const budget = campaign.cycle_credit_limit ?? (campaign.daily_price_cents > 0 ? campaign.daily_price_cents * days : campaign.total_price_cents);
  return <dialog ref={modal} className="campaign-approval" aria-label="Approve salon ad"
    onCancel={event => { event.preventDefault(); if (!busy) cancel(); }}>
    <div className="campaign-approval-body">
      <h3 tabIndex={-1}>Approve this ad for {campaign.salonName}?</h3>
      <p className="font-semibold">{campaign.title}</p>
      <p>{campaign.location}, {campaign.country} · Ad #{campaign.id.slice(0,8).toUpperCase()}</p>
      <div className="campaign-approval-terms">
        <p><strong>Budget per period</strong> {Number.isFinite(budget) ? formatCredits(budget) + " credits" : "Unavailable"}</p>
        <p><strong>Starts on approval</strong> {days > 0 ? days + (days === 1 ? " day" : " days") : "Duration unavailable"}</p>
        {campaign.keep_running && <p>Keep running is on. The ad may renew for another period.</p>}
      </div>
      <AdCreative campaign={campaign}/>
      {campaign.href && <a href={campaign.href} target="_blank" rel="noopener noreferrer" className="admin-touch-link dashboard-link">
        {campaign.source_type === "salon_profile_look" ? "View post ↗" : "View business ↗"}
      </a>}
      {message && !busy && <p role="alert">{message}</p>}
    </div>
    <div className="campaign-inline-actions">
      <button type="button" disabled={busy} className="dashboard-button" onClick={cancel}>Cancel</button>
      <button type="button" className="dashboard-button dashboard-button-primary" disabled={busy} onClick={confirm}>
        {busy ? "Approving…" : "Confirm approval"}
      </button>
    </div>
  </dialog>;
}

function AdRow({campaign:c}:{campaign:CampaignAdminRow}){
 const router=useRouter(),[busy,start]=useTransition(),[editor,setEditor]=useState<'approve'|'edit'|'reject'|'archive'|'preview'|null>(null),[message,setMessage]=useState('');
 const [title,setTitle]=useState(c.title),[caption,setCaption]=useState(c.caption),[reason,setReason]=useState('');
 const act=(action:'edit'|'pause'|'resume'|'archive'|'approve'|'reject')=>start(async()=>{try{const result=await manageCampaignAction({id:c.id,expected:c.updated_at??'',action,title:action==='edit'?title:undefined,caption:action==='edit'&&c.source_type==='custom'?caption:undefined,reason:action==='reject'?reason:undefined});setMessage(result.message);if(result.ok){setEditor(null);router.refresh();window.dispatchEvent(new Event('campaign:reviewed'));}}catch{setMessage('Ad could not save. Refresh and retry.');}});
 const editable=['pending_review','awaiting_payment'].includes(c.status),state=campaignStatus(c);
 return <article className="campaign-list-row"><button disabled={busy} className="campaign-thumbnail" aria-expanded={editor==='preview'} aria-label={`Preview ${c.title}`} onClick={()=>setEditor(editor==='preview'?null:'preview')}>{c.image?<Image unoptimized src={c.image} alt={c.title} width={76} height={76}/>:<span>No photo</span>}</button><div className="campaign-row-content"><div className="campaign-row-heading"><h2>{c.title}</h2><span className="campaign-row-status">{state.label}</span></div><p>{c.salonName} · {c.location}, {c.country} · {formatCredits(c.spent_cents)} / {formatCredits(c.cycle_credit_limit??c.total_price_cents)} credits</p><p className="campaign-row-date">{new Date(c.created_at).toLocaleDateString()} {c.status==='rejected'&&c.review_note?`· ${c.review_note}`:''}</p><div className="campaign-row-actions">
 {c.status==='pending_review'?<><button disabled={busy} className="campaign-primary" aria-haspopup="dialog" onClick={()=>{setMessage('');setEditor('approve');}}>Approve</button><button disabled={busy} onClick={()=>setEditor(editor==='reject'?null:'reject')}>Decline</button></>:null}
 {state.canPause?<button disabled={busy} onClick={()=>act('pause')}>Pause</button>:null}
 {state.ownerPaused?<span className="campaign-row-status">Owner must resume</span>:state.canResume?<button disabled={busy} onClick={()=>act('resume')}>Resume</button>:null}
 {editable?<button disabled={busy} onClick={()=>setEditor(editor==='edit'?null:'edit')}>Edit</button>:null}
 {c.href?<a href={c.href} target="_blank" rel="noopener noreferrer">{c.source_type==='salon_profile_look'?'View post ↗':'View business ↗'}</a>:null}
 <button disabled={busy} aria-expanded={editor==='preview'} onClick={()=>setEditor(editor==='preview'?null:'preview')}>Details</button></div></div>
 {editor==='approve' && c.status==='pending_review' && <ApprovalDialog campaign={c} busy={busy} message={message}
   cancel={()=>{setEditor(null);setMessage('');}} confirm={()=>{if(!busy){setMessage('');act('approve');}}}/>}
 {editor==='preview'?<div className="campaign-inline"><div className="campaign-inline-heading"><strong>{c.salonName}</strong><button onClick={()=>setEditor(null)}>Close</button></div><AdCreative campaign={c}/>
   <div className="campaign-detail-footer">
     <p>{c.views.toLocaleString()} views · {c.likes.toLocaleString()} likes · {c.bookings.toLocaleString()} bookings</p>
     <button disabled={busy} className="campaign-danger" onClick={()=>setEditor('archive')}>Delete</button>
   </div>
 </div>:null}
 {editor==='edit'?<form className="campaign-inline" onSubmit={e=>{e.preventDefault();act('edit');}}><label>Title<input required maxLength={120} value={title} onChange={e=>setTitle(e.target.value)}/></label>{c.source_type==='custom'?<label>Message<textarea required maxLength={2200} rows={3} value={caption} onChange={e=>setCaption(e.target.value)}/></label>:<p>The published post is kept unchanged.</p>}<div className="campaign-inline-actions"><button type="button" disabled={busy} onClick={()=>setEditor(null)}>Cancel</button><button disabled={busy} className="campaign-primary">{busy?'Saving…':'Save'}</button></div></form>:null}
 {editor==='reject'?<form className="campaign-inline" onSubmit={e=>{e.preventDefault();act('reject');}}><label>Reason for the salon<input required minLength={3} maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)}/></label><div className="campaign-inline-actions"><button type="button" disabled={busy} onClick={()=>setEditor(null)}>Cancel</button><button disabled={busy||reason.trim().length<3}>Decline & return unused credits</button></div></form>:null}
 {editor==='archive'?<div className="campaign-inline"><p>Remove “{c.title}” for {c.salonName}? Unused reserved credits will be returned. The original post and credit history are kept.</p><div className="campaign-inline-actions"><button disabled={busy} onClick={()=>setEditor(null)}>Cancel</button><button className="campaign-danger" disabled={busy} onClick={()=>act('archive')}>{busy?'Removing…':'Delete ad'}</button></div></div>:null}
 {message&&editor!=='approve'?<p className="campaign-row-message" role="status">{message}</p>:null}</article>;
}
export function CampaignList({campaigns}:{campaigns:CampaignAdminRow[]}){return <section aria-label="Ads">{campaigns.length?campaigns.map(c=><AdRow key={`${c.id}:${c.updated_at}`} campaign={c}/>):<p className="campaign-empty">No ads match these filters.</p>}</section>;}
