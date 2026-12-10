"use client";
import { WorkspaceText as Text } from "@/components/workspace-language";
import { closingPayload, type ClosingFormValues } from "@/lib/daily-closing-input";
const money = (value: number) => new Intl.NumberFormat("en-US", {style: "currency", currency: "USD"}).format(value);
export function ClosingBalanceSummary({values, expectedService}: {values: ClosingFormValues; expectedService: number; expectedTip?: number; isPastDate?: boolean}) {
  let input: ReturnType<typeof closingPayload>;
  try { input = closingPayload(values); } catch { return <p role="status"><Text text="Check the amounts before saving." /></p>; }
  const actual = (Math.round(input.cashAmount * 100) + Math.round(input.creditCardAmount * 100) + Math.round(input.otherAmount * 100)) / 100;
  const difference = (Math.round(actual * 100) - Math.round(expectedService * 100)) / 100;
  const entered = input.serviceEntered;
  const status = !entered ? "Not entered" : difference === 0 ? "Balanced" : difference < 0 ? "Short" : "Over";
  return <div className="rounded-2xl border border-zinc-200 bg-white/70 p-5" data-closing-balance>
    <div className="mb-4 flex items-center justify-between gap-3"><h3 className="text-sm font-semibold"><Text text="Daily balance" /></h3><span className={`rounded-full px-3 py-1 text-xs font-semibold ${!entered ? "bg-zinc-100 text-zinc-600" : difference === 0 ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-900"}`} role="status"><Text text={status} /></span></div>
    <dl className="grid gap-3 text-sm tabular-nums">
      <div className="flex justify-between gap-4"><dt className="text-zinc-600"><Text text="Expected" /></dt><dd>{money(expectedService)}</dd></div>
      <div className="flex justify-between gap-4"><dt className="text-zinc-600"><Text text="Collected" /></dt><dd>{entered ? money(actual) : <Text text="Not entered" />}</dd></div>
      <div className="flex justify-between gap-4 border-t border-zinc-200 pt-3 font-semibold"><dt><Text text="Difference" /></dt><dd>{entered ? money(difference) : "—"}</dd></div>
    </dl>
  </div>;
}
