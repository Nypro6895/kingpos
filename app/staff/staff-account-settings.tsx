"use client";

import { useEffect, useState } from "react";
import { WorkspaceText } from "@/components/workspace-language";
import type { StaffDirectoryMember } from "@/lib/staff";
import { loadStaffAccountSettings } from "./offline-binding-actions";
import { StaffOfflineBindingControl } from "./staff-offline-binding-control";

export function StaffAccountSettings({ staff, salonId }: { staff: StaffDirectoryMember; salonId: string }) {
  const viewerId = staff.connected_user?.id ?? staff.account_user_id;
  return <div className="grid gap-2">
    <p className="text-sm text-zinc-600">
      {viewerId || staff.user_id ? (
        <><WorkspaceText text="Connected account" />{staff.connected_user?.display_name || staff.connected_user?.email ? ` · ${staff.connected_user.display_name || staff.connected_user.email}` : ""}</>
      ) : <WorkspaceText text="No account is linked" />}
    </p>
    {viewerId ? <StaffOfflineAccess key={`${salonId}:${staff.id}:${viewerId}`} salonId={salonId} staffId={staff.id} viewerId={viewerId} /> : null}
  </div>;
}

function StaffOfflineAccess({ salonId, staffId, viewerId }: { salonId: string; staffId: string; viewerId: string }) {
  const [state, setState] = useState<Awaited<ReturnType<typeof loadStaffAccountSettings>> | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    loadStaffAccountSettings(salonId, staffId, viewerId).then((data) => {
      if (active) setState(data);
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [salonId, staffId, viewerId, attempt]);

  if (error) return <div role="alert" className="text-sm text-red-700"><WorkspaceText text="Staff account access could not load." /> {" "}<button type="button" className="min-h-11 underline" onClick={() => { setError(false); setAttempt(value => value + 1); }}><WorkspaceText text="Retry" /></button></div>;
  if (!state) return <p role="status" className="text-sm text-zinc-500"><WorkspaceText text="Loading account access…" /></p>;
  return <StaffOfflineBindingControl salonId={salonId} staffId={staffId} viewerId={viewerId} scope={state.scope} initialRevision={state.revision} />;
}
