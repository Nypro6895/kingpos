"use client";
import {useRef,useState} from "react";
import {WorkspaceText,useWorkspaceTranslation} from "@/components/workspace-language";
import {uploadServiceImageAction} from "@/app/services/actions";
import {prepareImageUpload} from "@/lib/image-upload-client";
import {ServicePhoto} from "@/components/service-photo";
export function ServicePhotoEditor({enabled,path,disabled,expectedSalonId,onChange,onBusyChange}:{enabled:boolean;path?:string|null;disabled:boolean;expectedSalonId?:string;onChange:(patch:{imageEnabled?:boolean;imagePath?:string|null})=>void;onBusyChange?:(busy:boolean)=>void}){
 const t=useWorkspaceTranslation();const[busy,setBusy]=useState(false);const[error,setError]=useState("");const lock=useRef(false);
 return <div className="service-photo-editor"><label className="service-photo-switch"><span><WorkspaceText text="Service photo" /></span><input role="switch" aria-label={t("Show service photo")} type="checkbox" checked={enabled} disabled={disabled||busy} onChange={event=>onChange({imageEnabled:event.target.checked})}/></label>
 {enabled&&<div className="service-photo-upload"><ServicePhoto enabled={enabled} path={path} className="service-photo"/><label className="service-photo-upload__choose" data-disabled={disabled||busy||undefined}><WorkspaceText text={busy?"Uploading...":"Upload photo"}/><input aria-label={t("Upload service photo")} type="file" accept="image/jpeg,image/png,image/webp,image/gif" disabled={disabled||busy} onChange={async event=>{
  const file=event.target.files?.[0];event.target.value="";if(!file||lock.current)return;lock.current=true;setBusy(true);onBusyChange?.(true);setError("");
  try{if(file.size>10*1024*1024)throw new Error("Choose an image under 10 MB.");const image=await prepareImageUpload(file);const form=new FormData();form.set("image",image);const result=await uploadServiceImageAction(form,expectedSalonId);if(!result.ok)throw new Error(result.error);onChange({imagePath:result.path});}
  catch(error){setError(error instanceof Error?error.message:"Could not upload the image.");}finally{lock.current=false;setBusy(false);onBusyChange?.(false);}
 }}/></label><small><WorkspaceText text="Square photo · Save the service to apply."/></small></div>}{error&&<p role="alert">{t(error)}</p>}
 </div>;
}
