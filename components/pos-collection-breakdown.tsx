import { WorkspaceText } from "@/components/workspace-language";
const money=(value:number)=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(value === 0 ? 0 : value);
export function PosCollectionBreakdown({service,gift,discount,reward,giftPaid,earnedTip,giftTipPaid,expected}:{
  service:number;gift:number;discount:number;reward:number;giftPaid:number;earnedTip:number;giftTipPaid:number;expected:number;expectedTip:number;
}) {
  const rows = [["Services",service],["Tips",earnedTip],["Gift cards sold",gift],["Discount",-discount],["Reward used",-reward],["Gift cards used",-(giftPaid+giftTipPaid)]] as const;
  return <div className="mb-5 overflow-hidden rounded-2xl border border-zinc-200 bg-white/60" data-pos-collection-breakdown>
    <div className="flex items-center justify-between gap-4 px-5 py-4"><span className="text-sm font-medium text-zinc-600"><WorkspaceText text="Expected collection" /></span><strong className="text-2xl tabular-nums tracking-tight">{money(expected)}</strong></div>
    <dl className="grid grid-cols-2 gap-x-5 gap-y-3 border-t border-zinc-200 px-5 py-4 text-sm sm:grid-cols-3">{rows.map(([label,value])=><div key={label} className="min-w-0"><dt className="text-xs text-zinc-500"><WorkspaceText text={label}/></dt><dd className="mt-1 font-medium tabular-nums text-zinc-800">{money(value)}</dd></div>)}</dl>
  </div>;
}
