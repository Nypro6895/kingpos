"use client";
import {useEffect,useState,type ReactNode} from "react";
import {WorkspaceText as Text} from "@/components/workspace-language";
import {InlineFinancialHistory,useInlineFinancialHistory} from "@/app/payroll/inline-financial-history";
import {portableBusinessDate} from "@/lib/portable-business-day";

export function DailyInputInlineHistory({businessDate,timeZone="America/Chicago",isPastDate=false,children}:{businessDate:string;timeZone?:string;isPastDate?:boolean;children?:ReactNode}){
 const history=useInlineFinancialHistory({businessDate,sourceKinds:["daily_report","pos_daily_closings"]});
 const [past,setPast]=useState(isPastDate);
 useEffect(()=>{const check=()=>setPast(businessDate<portableBusinessDate(timeZone));check();const timer=setInterval(check,1000);window.addEventListener("focus",check);return()=>{clearInterval(timer);window.removeEventListener("focus",check);};},[businessDate,timeZone]);
 const changes=history.changes.filter(row=>portableBusinessDate(timeZone,row.created_at)>businessDate);
 return <div className="mb-3" data-closing-input-date={businessDate}>
  <div className="flex min-h-11 items-center justify-between gap-3"><h2 className="text-lg font-semibold"><Text text="Closing Inputs"/></h2><span className="text-xs text-zinc-500"><Text text={past?"Closed day":"Today"}/></span></div>
  {past&&(changes.length>0||history.error||children)&&<details className="mb-3 rounded-xl border border-zinc-200 px-4 py-2">
   <summary className="min-h-9 cursor-pointer text-sm font-medium"><Text text="Changes after closing"/>{changes.length>0?` · ${changes.length}`:""}</summary>
   <InlineFinancialHistory changes={changes}/>
   {history.error&&<p role="status" className="py-2 text-xs"><Text text="Changes could not be loaded."/><button type="button" className="ml-2 min-h-11 underline" onClick={history.retry}><Text text="Retry"/></button></p>}
   {children}
  </details>}
 </div>;
}
