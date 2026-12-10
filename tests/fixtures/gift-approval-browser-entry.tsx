import React from "react";
import { createRoot } from "react-dom/client";
import { CustomerGiftCards } from "../../components/gift-card/customer-gift-cards";
import { VisitGiftCards } from "../../components/rewardlumi/visit-gift-cards";
import { defaultGiftDesign } from "../../types/gift-card";

const id = (n:number) => `00000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
const copy = <T,>(value:T):T => JSON.parse(JSON.stringify(value));
const session = { id:id(1),revision:0,prompt:1,mode:"use",entry:"scan",status:"open",amount:0,total:2500,purchase:0,card:null,approved:false,qrVisible:false,mobile:"a".repeat(64),expires:new Date(Date.now()+600000).toISOString() };
Object.assign(session,(window as Window&{__giftFixtureSession?:Partial<typeof session>}).__giftFixtureSession??{});
const card = {id:id(2),salonId:id(3),salonName:"Synthetic Nail Studio",balance:10000,last4:"1234",status:"active",generation:2,design:defaultGiftDesign("Synthetic Nail Studio")};
const fixture = {
  session,card,calls:[] as Array<{scope:string;op:string;args:Record<string,unknown>}>,holdApprovals:false,holdReads:false,loseNextApprovalReply:false,
  approvals:[] as Array<()=>void>,reads:[] as Array<(value?:unknown)=>void>,polls:[] as Array<()=>void>,
  setTotal(total:number){this.session={...this.session,total,revision:this.session.revision+1,approved:false,amount:0};},
  releaseApprovals(){this.holdApprovals=false;this.approvals.splice(0).forEach(release=>release());},
  releaseReads(value?:unknown){this.holdReads=false;this.reads.splice(0).forEach(release=>release(value));},
  poll(){this.polls.forEach(callback=>callback());},
};
Object.assign(window,{giftApprovalBrowserFixture:fixture});
const interval=window.setInterval.bind(window),clear=window.clearInterval.bind(window);
window.setInterval=((handler:TimerHandler,delay?:number,...args:unknown[])=>{
  if(delay===3000&&typeof handler==="function"){fixture.polls.push(()=>handler(...args));return 987654;}
  return interval(handler,delay,...args);
}) as typeof window.setInterval;
window.clearInterval=((id?:number)=>{if(id!==987654)clear(id);}) as typeof window.clearInterval;
window.fetch=async(input,init)=>{
  if(!["/api/gift-cards","/api/rewards"].includes(String(input)))throw Error("Unexpected network request in isolated Gift browser fixture");
  const request=JSON.parse(String(init?.body));const {scope,op,args={}}=request;fixture.calls.push(copy({scope,op,args}));
  const approval=op==="approve"||op==="gift-approve";
  if(approval){
    if(fixture.holdApprovals)await new Promise<void>(resolve=>fixture.approvals.push(resolve));
    const current=fixture.session;
    if(args.expectedSessionId!==current.id||args.expectedRevision!==current.revision||args.expectedTotal!==current.total)
      return Response.json({error:"Checkout changed. Refresh and review the ticket total before confirming your gift card."},{status:400});
    fixture.session={...current,approved:true,amount:Math.min(card.balance,current.total),revision:current.revision+1};
    if(fixture.loseNextApprovalReply){fixture.loseNextApprovalReply=false;throw TypeError("Synthetic connection interrupted after approval");}
    return Response.json({session:copy(fixture.session),cards:[copy(card)]});
  }
  if(op==="mobile"||op==="gift-load"){
    let value:unknown={session:copy(fixture.session),cards:[copy(card)]};
    if(fixture.holdReads)value=await new Promise(resolve=>fixture.reads.push(replacement=>resolve(replacement??value)));
    return Response.json(value);
  }
  if(op==="list")return Response.json({cards:[copy(card)]});
  throw Error("Unexpected Gift operation "+op);
};
createRoot(document.getElementById("root")!).render(location.pathname==="/wallet"||location.pathname==="/gift-cards"?<CustomerGiftCards/>:<main style={{maxWidth:600,margin:"20px auto",padding:12}}><VisitGiftCards visitId={id(4)}/></main>);
