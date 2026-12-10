"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTransientOverlay } from "@/components/overlay-dismissal";
import { SalonName } from "@/components/salon-member-badge";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { normalizeSearchText } from "@/lib/search-normalization";
import { listStaffLinkCodeCandidates } from "@/app/staff/staff-link-code-actions";
import type { StaffLinkCodeCandidate } from "@/types/staff-salon-connection";
import { StaffLinkCodeDialog } from "./staff-link-code-dialog";
import { staffLinkCodeTarget } from "./staff-link-code-route";
import styles from "./staff-link-code.module.css";

type CandidatesResult = Awaited<ReturnType<typeof listStaffLinkCodeCandidates>>;

export function StaffLinkCodeChoices({ normalized, empty, canOpen, onConnected }: {
  normalized: string;
  empty: ReactNode;
  canOpen: boolean;
  onConnected: () => void;
}) {
  const router = useRouter();
  const translate = useWorkspaceTranslation();
  const searchParams = useSearchParams();
  const staffParams = searchParams.getAll("staff");
  const target = staffParams.length === 1 ? staffLinkCodeTarget(staffParams[0]) : null;
  const [read, setRead] = useState<{ target: string | null; attempt: number; result: CandidatesResult } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [connected, setConnected] = useState<string[]>([]);
  useTransientOverlay(() => setSelectedId(null), Boolean(selectedId), true);

  useEffect(() => {
    let current = true;
    const save = (result: CandidatesResult) => { if (current) setRead({ target, attempt, result }); };
    void listStaffLinkCodeCandidates().then(
      save,
      () => save({ ok: false, error: "Staff connections could not be loaded." }),
    );
    return () => { current = false; };
  }, [attempt, target]);

  const result = read?.target === target && read.attempt === attempt ? read.result : null;
  const candidates = result?.ok ? result.data.filter((row) => !connected.includes(row.staffId)) : [];
  const visible = normalized
    ? candidates.filter((row) => normalizeSearchText(`${row.salonName} ${row.staffName}`).includes(normalized))
    : candidates;
  const targetId = dismissed === target ? null : target;
  const selected = candidates.find((row) => row.staffId === (selectedId ?? targetId));

  // A new notification may reopen the same profile after its URL has been cleared.
  if (!target && dismissed) setDismissed(null);

  function close() {
    setSelectedId(null);
    if (!target) return;
    setDismissed(target);
    const query = new URLSearchParams(searchParams.toString());
    query.delete("staff");
    const search = query.toString();
    router.replace(`/my-place${search ? `?${search}` : ""}#staff`, { scroll: false });
  }

  function complete(candidate: StaffLinkCodeCandidate) {
    setConnected((ids) => [...ids, candidate.staffId]);
    close();
    onConnected();
  }

  return <>
    {targetId && !result ? (
      <p role="status" className="px-4 py-3 text-sm text-zinc-600 sm:px-5"><WorkspaceText text="Checking staff profiles…" /></p>
    ) : null}
    {result && !result.ok ? (
      <div className="flex flex-wrap items-center gap-x-2 px-4 py-1 text-sm text-zinc-600 sm:px-5" role="status">
        <WorkspaceText text="Staff connections could not be loaded." />
        <button type="button" className={styles.secondary} onClick={() => setAttempt((value) => value + 1)}><WorkspaceText text="Retry" /></button>
      </div>
    ) : null}
    {targetId && result?.ok && !selected ? (
      <p role="status" className="px-4 py-3 text-sm text-zinc-600 sm:px-5"><WorkspaceText text="This staff profile is no longer available to connect." /></p>
    ) : null}
    {visible.length ? (
      <ul className="divide-y divide-[#f1ebe6]" aria-label={translate("Staff profiles available to connect")}>
        {visible.map((candidate) => (
          <li className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 px-4 py-3 sm:px-5" key={candidate.staffId}>
            <div className="min-w-0 flex-1 basis-36 break-words">
              <p className="text-sm font-semibold"><SalonName name={candidate.salonName} salonId={candidate.salonId} /></p>
              <p className="text-xs text-zinc-600">{candidate.staffName}</p>
              {!candidate.requestId ? (
                <p className="mt-1 text-xs text-zinc-600"><WorkspaceText text="Ask the salon owner for your link code." /></p>
              ) : null}
            </div>
            <button type="button" className={styles.secondary} onClick={() => setSelectedId(candidate.staffId)}><WorkspaceText text="Enter code" /></button>
          </li>
        ))}
      </ul>
    ) : result?.ok && !targetId ? empty : null}
    {canOpen && selected ? <StaffLinkCodeDialog key={selected.staffId} candidate={selected} onClose={close} onConnected={() => complete(selected)} /> : null}
  </>;
}
