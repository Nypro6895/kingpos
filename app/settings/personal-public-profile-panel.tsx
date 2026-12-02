"use client";
import "./settings-personal-compact.css";
import { CompactFilters } from "@/components/compact-filters";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { useEffect, useState } from "react";
import type { BeautyProfileSummary } from "@/types/beauty";
import NextImage from "next/image";
import { BEAUTY_ALLOWED_IMAGE_TYPES, BEAUTY_IMAGE_LIMIT, encodeStoragePath } from "@/lib/beauty-media";
import { updateBeautyProfileAction, getBeautyMediaUploadSessionAction, deleteBeautyMediaAction } from "@/app/beauty/actions";
import { loadPersonalPublicProfileSettings } from "./personal-public-profile-actions";
import { InlineForm, Select, inputClass, buttonClass } from "./direct-settings-ui";
import { AccountProfileEditor } from "@/app/account/account-profile-editor";
import type { KingUser } from "@/types/user";
import { SettingsDialogLayer } from "./settings-dialog-layer";
export function PersonalPublicProfilePanel({user,createdAtLabel}:{user:KingUser;createdAtLabel:string}) {
  const __vt = useWorkspaceTranslation();

  const [avatarOpen,setAvatarOpen]=useState(false);
  const [coverName,setCoverName]=useState("");
  const [profile,setProfile]=useState<BeautyProfileSummary|null>(null),[error,setError]=useState("");
  async function reload(){setProfile(await loadPersonalPublicProfileSettings());setError("");}
  useEffect(()=>{let active=true;loadPersonalPublicProfileSettings().then(p=>{if(active)setProfile(p);}).catch(e=>{if(active)setError(e instanceof Error?e.message:"Your public profile could not be loaded.");});return()=>{active=false;};},[]);
  if(!profile)return <div className="settings-style settings-personal-public"><div>{error?<><p role="alert" className="text-sm text-red-700"><WorkspaceText text={error} /></p><button className={buttonClass} onClick={()=>void reload().catch(e=>setError(e instanceof Error?e.message:"Could not load your profile."))}><WorkspaceText text="Retry" /></button></>:<p role="status"><WorkspaceText text="Loading public profile…" /></p>}</div></div>;
  return <div className="settings-style settings-personal-public"><InlineForm key={profile.bio+profile.visibility+profile.coverMediaPath} save={async form=>{
    let coverMediaPath:string|null=null;
    try{
      const removeCover=form.get('remove_cover')==='on',file=form.get('cover_image');
      if(!removeCover&&file instanceof File&&file.size){
        if(!BEAUTY_ALLOWED_IMAGE_TYPES.includes(file.type as typeof BEAUTY_ALLOWED_IMAGE_TYPES[number]))throw new Error('Use a JPEG, PNG or WebP cover image.');
        if(file.size>BEAUTY_IMAGE_LIMIT)throw new Error('Cover image must be 15 MB or smaller.');
        const session=await getBeautyMediaUploadSessionAction('cover');coverMediaPath=session.path;
        const response=await fetch(`${session.supabaseUrl}/storage/v1/object/${session.bucket}/${encodeStoragePath(session.path)}`,{method:'POST',headers:{Authorization:`Bearer ${session.accessToken}`,apikey:session.anonKey,'Content-Type':file.type,'x-upsert':'false'},body:file});
        if(!response.ok)throw new Error('The cover image could not be uploaded. Try again.');
      }
      const result=await updateBeautyProfileAction({bio:String(form.get("bio")||"").trim()||null,visibility:form.get("visibility")==="public"?"public":"self",coverMediaPath,removeCover});
      if(result.error)throw new Error(result.error);
      return {ok:true};
    }catch(e){if(coverMediaPath)await deleteBeautyMediaAction(coverMediaPath).catch(()=>{});return {ok:false,error:e instanceof Error?e.message:'Could not save your public profile.'};}
  }} onSaved={async()=>{await reload();setCoverName("");}} onCancel={()=>setCoverName("")}>
    <div className="settings-public-media-row">
      <div className="settings-public-identity">{profile.avatarUrl?<NextImage src={profile.avatarUrl} alt={__vt("Avatar")} width={40} height={40} unoptimized className="settings-public-avatar"/>:<span className="settings-public-avatar grid place-items-center">{profile.initials}</span>}<strong>{profile.displayName}</strong></div>
      {profile.coverImageUrl?<div className="settings-public-cover"><NextImage src={profile.coverImageUrl} alt={__vt("Current public profile cover")} width={96} height={56} unoptimized/></div>:null}
      <CompactFilters label={__vt("Profile photo actions")} icon={<span aria-hidden="true">⋯</span>}>
        <div className="settings-public-media-actions">
          <label><WorkspaceText text="Change cover"/><input aria-label={__vt("Change cover")} name="cover_image" type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={e=>{setCoverName(e.currentTarget.files?.[0]?.name||"");e.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover();}}/></label>
          <button type="button" onClick={event=>{event.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover();setAvatarOpen(true);}}><WorkspaceText text="Change avatar"/></button>
          {profile.coverMediaPath?<label className="settings-public-remove-cover"><input type="checkbox" name="remove_cover"/><WorkspaceText text="Remove saved cover image" /></label>:null}
        </div>
      </CompactFilters>
    </div>
    {coverName?<p className="settings-public-cover-name"><WorkspaceText text="Change cover"/>: {coverName}</p>:null}
    <label className="settings-personal-field grid gap-1 text-sm"><WorkspaceText text="Bio" /><textarea aria-label={__vt("Bio")} name="bio" className={inputClass} rows={3} maxLength={500} defaultValue={profile.bio||""}/></label>
    <Select name="visibility" label={__vt("Public profile visibility")} value={profile.visibility} options={[["public","Public"],["self","Only me"]]}/>
  </InlineForm>{avatarOpen?<SettingsDialogLayer onClose={()=>setAvatarOpen(false)}><div className="settings-security-dialog settings-compact-v2 settings-personal-dialog" style={{position:"absolute"}} role="dialog" aria-modal="true" aria-label={__vt("Change avatar")} tabIndex={-1}><section className="min-h-0 overscroll-contain" style={{maxHeight:"min(85dvh,100%)"}}><button className={buttonClass} type="button" onClick={()=>setAvatarOpen(false)}><WorkspaceText text="Close"/></button><AccountProfileEditor user={{...user,avatar_url:profile.avatarUrl}} createdAtLabel={createdAtLabel} embedded avatarOnly onSaved={()=>{setAvatarOpen(false);void reload().catch(()=>setError("Could not reload your profile."));}}/></section></div></SettingsDialogLayer>:null}</div>;
}
