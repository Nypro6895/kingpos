"use client";

import Link from "next/link";
import { useState } from "react";
import { AdminIcon } from "../../_components/admin-icon";

type DateFilterProps = {
  status: string;
  query: string;
  month: string;
  from: string;
  to: string;
  clearHref: string;
  invalid: boolean;
};

export function CampaignDateFilter({ status, query, month, from, to, clearHref, invalid }: DateFilterProps) {
  const [range, setRange] = useState(Boolean(from || to));
  const [dates, setDates] = useState({ month, from, to });
  return <details data-dismissible-popover className="campaign-date-filter" open={invalid}>
    <summary aria-label="Filter by month or date"><AdminIcon name="calendar"/></summary>
    <form method="get">
      <input type="hidden" name="status" value={status}/>
      <input type="hidden" name="q" value={query}/>
      <div className="campaign-date-mode" role="group" aria-label="Filter by submission date">
        <button type="button" aria-pressed={!range} onClick={() => setRange(false)}>Month</button>
        <button type="button" aria-pressed={range} onClick={() => setRange(true)}>Date range</button>
      </div>
      {range ? <>
        <label>From<input name="from" type="date" value={dates.from} max={dates.to || undefined}
          onChange={e => setDates({ ...dates, from: e.target.value })}/></label>
        <label>To<input name="to" type="date" value={dates.to} min={dates.from || undefined}
          onChange={e => setDates({ ...dates, to: e.target.value })}/></label>
      </> : <label>Month<input name="month" type="month" value={dates.month} placeholder="YYYY-MM"
        pattern="[0-9]{4}-(0[1-9]|1[0-2])" onChange={e => setDates({ ...dates, month: e.target.value })}/></label>}
      <div className="campaign-inline-actions">
        <Link href={clearHref} onClick={event => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          setDates({ month: "", from: "", to: "" });
          event.currentTarget.closest("details")?.removeAttribute("open");
        }}>Clear dates</Link>
        <button type="submit" className="campaign-primary">Apply</button>
      </div>
    </form>
  </details>;
}
