"use client";
import {WorkspaceText,useWorkspaceTranslation}from"@/components/workspace-language";
import {SubmitButton}from"@/components/submit-button";
import {setCurrentSalon}from"@/app/salons/actions";
import {useEffect}from"react";
import {SalonSetup}from"@/app/salon-setup/salon-setup";
import {QueryErrorDialog}from"@/app/query-error-dialog";
import {routes}from"@/lib/routes";
import type{Location}from"@/types/location";
import type{AppLocalSalonsData}from"@/lib/app-local-business-metadata";
import Link from"next/link";
type SalonManagementSearchParams=Record<string,string|string[]|undefined>;
// These are UI drafts, never submitted operations. Clear only this namespace on account reset.
function clearSalonDrafts() {
  try { for (let index=sessionStorage.length-1;index>=0;index--) { const key=sessionStorage.key(index);if(key?.startsWith("reylumi:salon-create:"))sessionStorage.removeItem(key); } } catch { /* Storage is optional. */ }
}
if(typeof window!=="undefined")for(const event of ["reylumi:experience-reset","reylumi:app-local-reset","reylumi:offline-clear"])window.addEventListener(event,clearSalonDrafts);
function firstSearchParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function formatLabel(value: string) {
  return value
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function formatAddress(salon: Location) {
  const cityStateZip = [salon.city, salon.state, salon.postal_code]
    .filter(Boolean)
    .join(", ");
  const lines = [
    salon.address_line1,
    salon.address_line2,
    cityStateZip,
  ].filter(Boolean);

  return lines.length > 0 ? lines.join(", ") : null;
}

function SalonList({
  canSwitchSalon,
  currentSalonId,
  salons,
  showCreateAction,
}: {
  canSwitchSalon: boolean;
  currentSalonId: string | null;
  salons: Location[];
  showCreateAction: boolean;
}) {
  if (salons.length === 0) {
    return (
      <div className="mt-4 border-y border-zinc-200 bg-zinc-50 p-6">
        <h2 className="text-lg font-semibold text-zinc-950"><WorkspaceText text="No salons yet" /></h2>
        <p className="mt-2 text-sm text-zinc-600">
          <WorkspaceText text="Create your first salon so customers, services, tickets, and bookings have a home." />
        </p>
        {showCreateAction ? (
          <Link
            className="mt-4 inline-flex rounded-md bg-zinc-950 px-4 py-2 text-sm font-medium text-white transition hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-950"
            href={routes.salons.create()}
          >
            <WorkspaceText text="Create your first Salon" />
          </Link>
        ) : null}
      </div>
    );
  }

  return (
    <div className="mt-4 overflow-hidden border-y border-zinc-200 bg-white">
      <div className="grid grid-cols-12 border-b border-zinc-200 bg-zinc-50 px-5 py-3 text-xs font-medium uppercase text-zinc-500">
        <div className="col-span-12 sm:col-span-3"><WorkspaceText text="Salon" /></div>
        <div className="hidden sm:col-span-3 sm:block"><WorkspaceText text="Address" /></div>
        <div className="hidden sm:col-span-2 sm:block"><WorkspaceText text="Phone" /></div>
        <div className="hidden sm:col-span-2 sm:block"><WorkspaceText text="Status" /></div>
        <div className="hidden sm:col-span-2 sm:block"><WorkspaceText text="Current" /></div>
      </div>
      <ul className="divide-y divide-zinc-200">
        {salons.map((salon) => {
          const address = formatAddress(salon);
          const isCurrentSalon = salon.id === currentSalonId;

          return (
            <li className="grid grid-cols-12 gap-3 px-5 py-4" key={salon.id}>
              <div className="col-span-12 sm:col-span-3">
                <p className="font-medium text-zinc-950"><a href={`/settings?section=salon-${encodeURIComponent(salon.id)}-salon-profile`} className="hover:underline focus-visible:outline-2 focus-visible:outline-brand-orange">{salon.name}</a></p>
                {isCurrentSalon ? (
                  <span className="mt-2 inline-flex rounded-md bg-zinc-950 px-2 py-1 text-xs font-medium text-white">
                    <WorkspaceText text="Current Salon" />
                  </span>
                ) : null}
              </div>
              <div className="col-span-12 self-center text-sm text-zinc-600 sm:col-span-3">
                <span className="font-medium text-zinc-500 sm:hidden"><WorkspaceText text="Address:" /> </span>
                <WorkspaceText text={address || "No address"} />
              </div>
              <div className="col-span-6 self-center text-sm text-zinc-700 sm:col-span-2">
                <span className="font-medium text-zinc-500 sm:hidden"><WorkspaceText text="Phone:" /> </span>
                {salon.phone || "-"}
              </div>
              <div className="col-span-6 self-center text-sm text-zinc-700 sm:col-span-2">
                <span className="font-medium text-zinc-500"><WorkspaceText text="Salon status:" /> </span>
                <WorkspaceText text={formatLabel(salon.status)} />
              </div>
              <div className="col-span-12 self-center text-sm text-zinc-600 sm:col-span-2">
                {isCurrentSalon ? (
                  <span className="font-medium text-zinc-950"><WorkspaceText text="Selected" /></span>
                ) : canSwitchSalon ? (
                  <form action={setCurrentSalon}>
                    <input name="salon_id" type="hidden" value={salon.id} />
                    <SubmitButton pendingLabel="Processing…"
                      className="rounded-md border border-zinc-300 px-3 py-2 text-sm font-medium text-zinc-950 transition hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-950"
                      type="submit"
                    >
                      <WorkspaceText text="Set as Current" />
                    </SubmitButton>
                  </form>
                ) : (
                  <span>-</span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}


export function AppLocalSalons({data,scope,mode="list",query={}}:{data:AppLocalSalonsData;scope:string;mode?:"list"|"create";query?:SalonManagementSearchParams}){const __vt=useWorkspaceTranslation();const draftKey="reylumi:salon-create:"+scope;const errorMessage=firstSearchParam(query.error),createdMessage=firstSearchParam(query.created)==="1"?"Salon created successfully.":null;const {salons,hasCreatePermission}=data;
  if (mode === "create") return <SalonSetup accountId={firstSearchParam(query.accountId)} />;

  return (
    <main className="w-full min-w-0 px-4 py-6 sm:px-6">
      <div className="flex flex-wrap justify-end gap-3">
        <div className="flex flex-wrap gap-3">
          {hasCreatePermission ? (
            <Link
              aria-label={__vt("Create Salon")}
              className="rounded-md bg-zinc-950 px-4 py-2 text-sm font-medium text-white transition hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-950"
              href={routes.salons.create()}
            >
              <WorkspaceText text="Create Salon" />
            </Link>
          ) : null}
          <Link
            className="rounded-md border border-zinc-300 px-4 py-2 text-sm font-medium text-zinc-950 transition hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-950"
            href="/settings?section=personal-profile"
          >
            <WorkspaceText text="Account" />
          </Link>
        </div>
      </div>

      <QueryErrorDialog
        message={errorMessage}
        primaryLabel="Review salons"
        secondaryHref="/my-place"
        secondaryLabel="My Place"
        title={__vt("Salon action needed")}
      />
      {createdMessage ? (
        <><ClearSalonCreationDraft draftKey={draftKey} /><p className="mt-6 rounded-md border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
          {createdMessage}
        </p></>
      ) : null}

      <section className="mt-8">
        <h2 className="text-lg font-semibold text-zinc-950"><WorkspaceText text="Your Salons" /></h2>
        <SalonList
          canSwitchSalon={true}
          currentSalonId={data.currentSalonId}
          salons={salons}
          showCreateAction={hasCreatePermission}
        />
      </section>
    </main>
  );
}

function ClearSalonCreationDraft({draftKey}:{draftKey:string}) {
 useEffect(()=>{try{sessionStorage.removeItem(draftKey);}catch{}},[draftKey]);
 return null;
}
