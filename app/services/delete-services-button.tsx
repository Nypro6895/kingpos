"use client";

import { useState, useTransition } from "react";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { deleteUnusedRecordAction } from "@/app/settings/delete-unused-action";

export function DeleteServicesButton({ ids, names, expectedSalonId, disabled, onDeleted }: {
  names?: { name: string; category: string | null }[];
  ids: string[]; expectedSalonId?: string; disabled?: boolean;
  onDeleted: (ids: string[]) => void | Promise<void>;
}) {
  const t = useWorkspaceTranslation();
  const [pending, startTransition] = useTransition();
  const [confirmation, setConfirmation] = useState<{ ids: string[]; salonId?: string; bookingCount: number } | null>(null);
  const [error, setError] = useState("");
  const current = confirmation && confirmation.salonId === expectedSalonId && confirmation.ids.length === ids.length && confirmation.ids.every(id => ids.includes(id)) ? confirmation : null;
  function run(confirm: boolean) {
    const deleting = confirm && current ? current.ids : [...ids];
    startTransition(async () => {
      setError("");
      try {
        const result = await deleteUnusedRecordAction("services", deleting, expectedSalonId, confirm);
        if (!result.ok) {
          if ("requiresConfirmation" in result && result.requiresConfirmation) {
            setConfirmation({ ids: deleting, salonId: expectedSalonId, bookingCount: result.bookingCount });
          } else setError(result.message);
          return;
        }
        setConfirmation(null);
        await onDeleted(deleting);
      } catch { setError("Could not delete services. Check your connection and try again."); }
    });
  }
  return <div className="services-delete">
    <button type="button" className="services-text-action services-delete__trigger" disabled={disabled || pending || ids.length === 0} onClick={() => run(false)}>
      <WorkspaceText text={pending ? "Checking…" : ids.length === 1 ? "Delete service" : `Delete selected (${ids.length})`} />
    </button>
    {current ? <div className="services-delete__confirmation service-bulk-review" role="alertdialog" aria-label={t("Confirm service deletion")} aria-busy={pending}>
      <h3><WorkspaceText text={`Delete ${current.ids.length} selected service${current.ids.length === 1 ? "" : "s"}?`} /></h3>
      {names?.length ? <ul>{names.map(({ name, category }, index) => <li key={index}>{name} · <WorkspaceText text={category || "Uncategorized"} /></li>)}</ul> : null}
      {current.bookingCount > 0 ? <p role="alert"><WorkspaceText text={`${current.bookingCount} booking${current.bookingCount === 1 ? " uses" : "s use"} these services. You can still delete them. Existing appointments and their saved service details will be kept.`} /></p> : null}
      <p><WorkspaceText text="These services will be removed from the catalog and cannot be selected for new appointments. Existing bookings, receipts and financial history will be kept." /></p>
      <div className="services-category-actions">
        <button type="button" className="services-text-action service-child-cancel" disabled={pending} onClick={() => { setConfirmation(null); setError(""); }}><WorkspaceText text="Cancel" /></button>
        <button type="button" className="services-button services-button--danger" disabled={disabled || pending} onClick={() => run(true)}><WorkspaceText text={pending ? "Deleting…" : "Confirm delete"} /></button>
      </div>
    </div> : null}
    {error ? <p role="alert"><WorkspaceText text={error} /></p> : null}
  </div>;
}
