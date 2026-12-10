"use client";
import "../settings/settings-personal-compact.css";
import { SalonName } from "@/components/salon-member-badge";

import {SettingsChildPage} from "@/app/settings/settings-child-pages";


import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import {
  cancelAccountDeletionAction,
  createOwnerTransferInviteAction,
  generateAccountDeletionBackupAction,
  requestAccountDeletionAction,
} from "@/app/account/actions";
import type { AccountDeletionImpact } from "@/lib/account-deletion";
import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";

type AccountDeletionPanelProps = {
  impact: AccountDeletionImpact | null;
  loadError?: string;
  onSaved?: ()=>void | Promise<void>;
};

function formatDateTime(value: string | null) {
  if (!value) {
    return "-";
  }

  try {
    return new Intl.DateTimeFormat("en-US", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(value));
  } catch {
    return value;
  }
}

function daysRemaining(value: string | null) {
  if (!value) {
    return null;
  }

  const ms = new Date(value).getTime() - Date.now();

  if (!Number.isFinite(ms)) {
    return null;
  }

  return Math.max(0, Math.ceil(ms / (1000 * 60 * 60 * 24)));
}

function downloadUrl(input: {
  filename: string;
  url: string;
}) {
  const link = document.createElement("a");

  link.href = input.url;
  link.download = input.filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function SalonImpactList({
  salons,
}: {
  salons: AccountDeletionImpact["ownedSalons"];
}) {
  if (salons.length === 0) {
    return (
      <p className="rounded-md border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm text-zinc-600">
        <WorkspaceText text="No owned salons were found for this account." />
      </p>
    );
  }

  return (
    <ul className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
      {salons.map((salon) => (
        <li
          className="border-b border-zinc-100 px-3 py-2 last:border-b-0"
          key={salon.id}
        >
          <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm font-semibold text-zinc-950"><a href={`/explore/salons/${salon.id}`} className="hover:underline"><SalonName name={salon.name} salonId={salon.id}/></a></p>
            <p className="text-xs font-semibold uppercase text-zinc-500">
              <WorkspaceText text={salon.lifecycleStatus.replace("_", " ")} />
            </p>
          </div>
          <p className="mt-1 text-sm leading-6 text-zinc-600">
            {salon.hasOtherOwner
              ? salon.owners?.filter(owner=>!owner.isCurrentUser).map(owner=>`${owner.email||owner.name||owner.id} co-owns ${salon.name}`).join("; ") || salon.ownersError || "Owner identities could not be loaded. Refresh this section."
              : salon.lifecycleStatus === "permanently_closed"
                ? "Already permanently closed."
                : "You are currently the last active Owner."}
          </p>
        </li>
      ))}
    </ul>
  );
}

export function AccountDeletionPanel({
  impact,
  loadError,
  onSaved,
}: AccountDeletionPanelProps) {
  const __vt = useWorkspaceTranslation();

  const router = useRouter();
  const [backupError, setBackupError] = useState("");
  const [backupNotice, setBackupNotice] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [continueWithoutTransfer, setContinueWithoutTransfer] = useState(false);
  const [error, setError] = useState(loadError ?? "");
  const [message, setMessage] = useState("");
  const [backupAcknowledged, setBackupAcknowledged] = useState(false);
  const [reason, setReason] = useState("");
  const [transferEmails, setTransferEmails] = useState<Record<string, string>>({});
  const [transferMessages, setTransferMessages] = useState<Record<string, string>>({});
  const [transferUrls, setTransferUrls] = useState<Record<string, string>>({});
  const [backupPending, startBackup] = useTransition();
  const [requestPending, startRequest] = useTransition();
  const [cancelPending, startCancel] = useTransition();
  const [transferPending, startTransfer] = useTransition();

  if (!impact) {
    return (
      <section className="settings-deletion-compact scroll-mt-6" id="delete-account">
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">
          <WorkspaceText text={loadError ?? "Account deletion status could not be loaded."} />
        </div>
      </section>
    );
  }

  const deletionState = impact.deletionState;
  const remaining = daysRemaining(deletionState.deletionScheduledFor);
  const lastOwnerCount = impact.lastOwnerOperationalSalons.length;
  const ownedSalonCount = impact.ownedSalons.length;
  const busy = backupPending || requestPending || cancelPending || transferPending;

  function downloadBackup() {
    setBackupError("");
    setBackupNotice("");
    startBackup(async () => {
      const result = await generateAccountDeletionBackupAction();

      if (result.error || !result.signedUrl || !result.filename) {
        setBackupError(result.error ?? "Export could not be prepared.");
        return;
      }

      downloadUrl({
        filename: result.filename,
        url: result.signedUrl,
      });
      setBackupNotice(
        result.linkExpiresAt || result.downloadExpiresAt
          ? `Private export prepared. This link expires ${formatDateTime(result.linkExpiresAt ?? result.downloadExpiresAt)}.`
          : "Private export prepared. This download link is temporary. Prepare a new export if it no longer works.",
      );
    });
  }

  function cancelDeletion() {
    setError("");
    setMessage("");
    startCancel(async () => {
      const result = await cancelAccountDeletionAction();

      if (result.error !== null) {
        setError(result.error);
        return;
      }

      setMessage(result.message ?? "Account deletion cancelled.");
      router.refresh();
      await onSaved?.();
    });
  }

  function requestDeletion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    startRequest(async () => {
      const result = await requestAccountDeletionAction({
        backup_acknowledged: backupAcknowledged,
        confirmation,
        continue_without_transfer: continueWithoutTransfer,
        reason,
      });

      if (result.error) {
        setError(result.error);
        return;
      }

      setMessage(result.message ?? "Account deletion scheduled.");
      router.refresh();
      await onSaved?.();
    });
  }

  function createTransferInvite(salonId: string) {
    setError("");
    setTransferMessages((current) => ({ ...current, [salonId]: "" }));
    setTransferUrls((current) => ({ ...current, [salonId]: "" }));
    startTransfer(async () => {
      const result = await createOwnerTransferInviteAction({
        mode: "transfer_ownership",
        recipient_email: transferEmails[salonId] ?? "",
        salon_id: salonId,
      });

      if (result.error !== null) {
        const errorMessage = result.error;

        setTransferMessages((current) => ({
          ...current,
          [salonId]: errorMessage,
        }));
        return;
      }

      const successMessage =
        result.message ?? "Owner transfer invite created.";
      const inviteUrl = result.inviteUrl ?? "";

      setTransferMessages((current) => ({
        ...current,
        [salonId]: successMessage,
      }));
      setTransferUrls((current) => ({
        ...current,
        [salonId]: inviteUrl,
      }));
      router.refresh();
      await onSaved?.();
    });
  }

  return (
    <section className="settings-deletion-compact scroll-mt-6" id="delete-account">
      <div className="mb-2 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-zinc-950">
            <WorkspaceText text="Danger Zone" />
          </h2>
          <p className="mt-1 text-sm leading-6 text-zinc-500">
            <WorkspaceText text="Backup, ownership transfer, and personal account deletion controls." />
          </p>
        </div>
        <span className="inline-flex min-h-7 w-fit items-center rounded-full bg-red-50 px-2.5 text-xs font-semibold text-red-700 ring-1 ring-inset ring-red-200">
          <WorkspaceText text="Protected" />
        </span>
      </div>

      <div className="overflow-hidden rounded-lg border border-red-200 bg-white">
        <div className="border-b border-red-100 bg-red-50 px-4 py-4">
          <h3 className="text-sm font-semibold text-red-950">
            <WorkspaceText text="Delete personal account" />
          </h3>
          <p className="mt-1 text-sm leading-6 text-red-900">
            <WorkspaceText text="After the 30-day cancellation period, we remove your sign-in identity, personal profile, authored posts, comments, reviews and personal uploads. This cannot be undone. Financial, payroll and required business records remain with the salon." />
          </p>
        </div>

        {deletionState.isPendingDeletion ? (
          <div className="grid gap-3 bg-amber-50 px-4 py-4">
            <div>
              <h3 className="text-sm font-semibold text-amber-950">
                <WorkspaceText text="Account deletion scheduled" />
              </h3>
              <p className="mt-1 text-sm leading-6 text-amber-900">
                <WorkspaceText text="Requested" /> <WorkspaceText text={formatDateTime(deletionState.deletionRequestedAt)} /><WorkspaceText text=". Scheduled for" /> <WorkspaceText text={formatDateTime(deletionState.deletionScheduledFor)} />
                <WorkspaceText text={remaining === null ? "." : `, with ${remaining} day${remaining === 1 ? "" : "s"} remaining.`} />
              </p>
              {impact.receiptToken ? <p className="mt-3 text-sm"><a className="underline" href={`/deletion-status/${impact.receiptToken}`} rel="noreferrer"><WorkspaceText text="Save your private deletion status link" /></a><br/><WorkspaceText text="This link works after sign-out. After the scheduled date, the service processes the request and retries failed steps. Check this private receipt for progress and whether deletion has completed. An email notification depends on an available address and delivery service."/></p> : null}
            </div>
            <p className="text-sm leading-6 text-amber-900">
              <WorkspaceText text="Cancelling does not reopen permanently closed salons and does not reactivate disabled salons." />
            </p>
            <div>
              <button
                className="min-h-10 rounded-md bg-zinc-950 px-4 text-sm font-semibold text-white transition hover:bg-zinc-800 disabled:cursor-wait disabled:opacity-60"
                disabled={busy}
                onClick={cancelDeletion}
                type="button"
              >
                <WorkspaceText text={cancelPending ? "Cancelling..." : "Cancel account deletion"} />
              </button>
            </div>
          </div>
        ) : (
          <>
            <SettingsChildPage inline title={<WorkspaceText text="Ownership review"/>} ><div className="border-b border-zinc-100 px-4 py-4">
              <h3 className="text-sm font-semibold text-zinc-950">
                <WorkspaceText text="Ownership transfer review" />
              </h3>
              <p className="mt-1 text-sm leading-6 text-zinc-600">
                <WorkspaceText text={ownedSalonCount === 0
                  ? "No salon ownership is attached to this Personal Account."
                  : `${ownedSalonCount} owned salon${ownedSalonCount === 1 ? "" : "s"} found. ${lastOwnerCount} require transfer or no-transfer closure before deletion can be scheduled.`} />
              </p>
              <div className="mt-3">
                <SalonImpactList salons={impact.ownedSalons} />
              </div>
            </div></SettingsChildPage>

            {lastOwnerCount > 0 ? (
              <SettingsChildPage title={<WorkspaceText text="Last-owner salons"/>} danger><div className="border-b border-red-100 bg-red-50/80 px-4 py-4">
                <div className="mb-3">
                  <h3 className="text-sm font-semibold text-red-950">
                    <WorkspaceText text="Last-owner salons" />
                  </h3>
                  <p className="mt-1 text-sm leading-6 text-red-900">
                    <WorkspaceText text="Transfer ownership before deleting, or continue without transfer and permanently close these salons." />
                  </p>
                </div>
                <div className="mt-3 grid gap-3">
                  {impact.lastOwnerOperationalSalons.map((salon) => (
                    <div
                      className="rounded-lg border border-red-200 bg-white p-3"
                      key={`transfer-${salon.id}`}
                    >
                      <p className="text-sm font-semibold text-zinc-950">
                        <WorkspaceText text="Transfer" /> <SalonName name={salon.name} salonId={salon.id}/>
                      </p>
                      <div className="mt-2 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
                        <input
                          autoComplete="email"
                          className="min-h-11 rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-950 outline-none focus:border-zinc-950"
                          onChange={(event) => {
                            const recipientEmail = event.currentTarget.value;

                            setTransferEmails((current) => ({
                              ...current,
                              [salon.id]: recipientEmail,
                            }));
                          }}
                          placeholder={__vt("recipient@example.com")}
                          type="email"
                          value={transferEmails[salon.id] ?? ""}
                        />
                        <button
                          className="min-h-11 rounded-md bg-zinc-950 px-3 text-sm font-semibold text-white transition hover:bg-zinc-800 disabled:cursor-wait disabled:opacity-60"
                          disabled={busy}
                          onClick={() => createTransferInvite(salon.id)}
                          type="button"
                        >
                          <WorkspaceText text={transferPending ? "Creating..." : "Create invite"} />
                        </button>
                      </div>
                      {transferMessages[salon.id] ? (
                        <p
                          className={`mt-2 text-sm font-semibold ${
                            transferUrls[salon.id]
                              ? "text-emerald-700"
                              : "text-red-900"
                          }`}
                        >
                          <WorkspaceText text={transferMessages[salon.id]} />
                        </p>
                      ) : null}
                      {transferUrls[salon.id] ? (
                        <label className="mt-2 grid gap-1 text-sm"><WorkspaceText text="Invitation link" /><input className="min-h-10 w-full rounded-md border px-3" readOnly value={transferUrls[salon.id]} onFocus={event=>event.currentTarget.select()}/></label>
                      ) : null}
                    </div>
                  ))}
                </div>

              </div></SettingsChildPage>
            ) : null}

            <div className="border-b border-zinc-100 px-4 py-4">
              <SettingsChildPage inline title={<WorkspaceText text="Download account backup"/>} ><div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-zinc-950">
                    <WorkspaceText text="Backup export" />
                  </h3>
                  <p className="mt-1 text-sm leading-6 text-zinc-500">
                    <WorkspaceText text="Download a private export before scheduling deletion." />
                  </p>
                </div>
                <button
                  className="min-h-10 rounded-md border border-zinc-300 px-3 text-sm font-semibold text-zinc-950 transition hover:bg-zinc-50 disabled:cursor-wait disabled:opacity-60"
                  disabled={busy}
                  onClick={downloadBackup}
                  type="button"
                >
                  <WorkspaceText text={backupPending ? "Preparing..." : "Download backup"} />
                </button>
              </div></SettingsChildPage>
              {backupNotice ? (
                <p className="mt-3 text-sm font-semibold text-emerald-700">
                  {backupNotice}
                </p>
              ) : null}
              {backupError ? (
                <p className="mt-3 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">
                  <WorkspaceText text={backupError} />
                </p>
              ) : null}
            </div>

            <SettingsChildPage title={<WorkspaceText text="Review account deletion"/>} danger><form
              className="grid gap-4 bg-red-50/70 px-4 py-4"
              onSubmit={requestDeletion}
            >
              {ownedSalonCount > 0 ? (
                <label className="flex items-start gap-3 text-sm text-zinc-700">
                  <input
                    checked={backupAcknowledged}
                    className="mt-1 size-4 rounded border-zinc-300"
                    onChange={(event) =>
                      setBackupAcknowledged(event.currentTarget.checked)
                    }
                    type="checkbox"
                  />
                  <span>
                    <WorkspaceText text="I have downloaded a backup or understand I am continuing without one." />
                  </span>
                </label>
              ) : null}

              {lastOwnerCount > 0 ? (
                <label className="flex items-start gap-3 text-sm text-red-900">
                  <input
                    checked={continueWithoutTransfer}
                    className="mt-1 size-4 rounded border-red-300"
                    onChange={(event) =>
                      setContinueWithoutTransfer(event.currentTarget.checked)
                    }
                    type="checkbox"
                  />
                  <span>
                    <WorkspaceText text="Continue without transfer and permanently close my last-owner salons." />
                  </span>
                </label>
              ) : null}

              <label className="grid gap-1.5">
                <span className="text-sm font-semibold text-red-950">
                  <WorkspaceText text="Type DELETE to confirm" />
                </span>
                <input
                  autoComplete="off"
                  className="min-h-11 rounded-md border border-red-200 bg-white px-3 text-sm font-semibold text-zinc-950 outline-none focus:border-red-500"
                  onChange={(event) => setConfirmation(event.currentTarget.value)}
                  value={confirmation}
                />
              </label>

              <label className="grid gap-1.5">
                <span className="text-sm font-semibold text-red-950">
                  <WorkspaceText text="Reason, optional" />
                </span>
                <textarea
                  className="min-h-20 rounded-md border border-red-200 bg-white px-3 py-2 text-sm text-zinc-950 outline-none focus:border-red-500"
                  onChange={(event) => setReason(event.currentTarget.value)}
                  value={reason}
                />
              </label>

              <div>
                <button
                  className="min-h-10 rounded-md bg-red-700 px-4 text-sm font-semibold text-white transition hover:bg-red-800 disabled:cursor-wait disabled:opacity-60"
                  disabled={busy}
                  type="submit"
                >
                  <WorkspaceText text={requestPending ? "Scheduling..." : "Request account deletion"} />
                </button>
              </div>
            </form></SettingsChildPage>
          </>
        )}
      </div>

      {error ? (
        <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">
          <WorkspaceText text={error} />
        </p>
      ) : null}
      {message ? (
        <p data-settings-feedback role="status" className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
          <WorkspaceText text={message} />
        </p>
      ) : null}
    </section>
  );
}
