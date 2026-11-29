"use client";
import { useState } from "react";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
export function ServiceCategoryField({value,categories,disabled,onChange}:{value:string|null;categories:string[];disabled?:boolean;onChange:(value:string|null)=>void}) {
 const t=useWorkspaceTranslation();const[creating,setCreating]=useState(false);const[previous,setPrevious]=useState<string|null>(null);
 const options=[...new Set([...categories,...(!creating&&value?[value]:[])].map(item=>item.trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b));
 return <div className="service-category-control">
  <label className="services-field"><span><WorkspaceText text="Category" /></span>
   <select aria-label={t("Category")} disabled={disabled} value={creating?"new":value?"category:"+value:""} onChange={event=>{
    if(event.target.value==="new"){setPrevious(value);setCreating(true);onChange(null);}else{setCreating(false);onChange(event.target.value.replace(/^category:/,"")||null);}
   }}><option value="">{t("Uncategorized")}</option>{options.map(category=><option value={"category:"+category} key={category}>{category}</option>)}<option value="new">{t("+ Create new category")}</option></select>
  </label>
  {creating&&<div className="service-category-new"><label className="services-field"><span><WorkspaceText text="New category name" /></span><input autoFocus required maxLength={80} disabled={disabled} value={value??""} onChange={event=>onChange(event.target.value)} /></label><button type="button" disabled={disabled} className="services-button services-button--secondary" onClick={()=>{setCreating(false);onChange(previous);}}><WorkspaceText text="Cancel new category" /></button></div>}
 </div>;
}
