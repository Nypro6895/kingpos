"use client";
import { useState } from "react";
import { EntityPicker } from "./entity-picker";
export function CaseSubjectPicker({ canReadUsers, canReadLocations }: { canReadUsers: boolean; canReadLocations: boolean }) {
  const [kind,setKind] = useState<""|"user"|"location">("");
  if (!canReadUsers && !canReadLocations) return null;
  return <div className="grid gap-3 sm:grid-cols-2 lg:col-span-2"><label className="grid gap-1 text-sm font-medium">Related record<select name="subject_type" value={kind} onChange={event=>setKind(event.target.value as typeof kind)} className="rounded-lg border border-zinc-300 px-3 py-2"><option value="">No related record</option>{canReadUsers && <option value="user">User</option>}{canReadLocations && <option value="location">Business</option>}</select></label>{kind && <EntityPicker key={kind} kind={kind} name="subject_id" label="Select record" inlineResults required/>}</div>;
}
