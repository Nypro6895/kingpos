import type { ReactNode } from "react";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";

export function OwnerAgendaColumns({ viewControl }: { viewControl?: ReactNode }) {
  return <div className="owner-agenda-columns">
    {["Time", "Staff", "Services", "Customer"].map(label => <span key={label}><WorkspaceText text={label} /></span>)}
    <span className="owner-agenda-view-control">{viewControl}</span>
  </div>;
}

/** The read-only projection supplies the same four cells, never an editable booking. */
export function OwnerAgendaCells({ startAt, timezone, staffNames, serviceNames, customerName, details, status }: {
  startAt: string;
  timezone: string;
  staffNames: string[];
  serviceNames: string[];
  customerName: string;
  details?: ReactNode;
  status?: ReactNode;
}) {
  const translate = useWorkspaceTranslation();
  const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: timezone }).format(new Date(startAt));
  return <>
    <time dateTime={startAt}>{time}</time>
    <span className="owner-agenda-staff">{staffNames.join(", ") || translate("Unassigned")}</span>
    <span className="owner-agenda-service">
      <WorkspaceText text={serviceNames.join(" / ") || "No services"} />
      {details ? <small>{details}</small> : <small aria-hidden="true" className="owner-agenda-pending-detail" />}
    </span>
    <span className="owner-agenda-customer"><strong>{translate(customerName)}</strong>{status ? <small>{status}</small> : null}</span>
  </>;
}
