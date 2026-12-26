
import { SalonName } from "@/components/salon-member-badge";
import { getWorkspaceTranslation } from "@/lib/workspace-language-server";
import { WorkspaceText } from "@/components/workspace-language";

import { SubmitButton } from "@/components/submit-button";
import { setCurrentSalon } from "@/app/salons/actions";
import { ClearSalonCreationDraft } from "@/app/salons/claim-suggestions";
import { QueryErrorDialog } from "@/app/query-error-dialog";
import {
  getCreateSalonAccount,
  getCurrentBusinessContext,
} from "@/lib/current-context";
import { routes, withSearchParams } from "@/lib/routes";
import type { Location } from "@/types/location";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SalonSetup } from "@/app/salon-setup/salon-setup";

type SalonManagementMode = "create" | "list";

type SalonManagementSearchParams = {
  [key: string]: string | string[] | undefined;
  created?: string | string[];
  error?: string | string[];
};

type SalonManagementPageProps = {
  mode: SalonManagementMode;
  searchParams: Promise<SalonManagementSearchParams>;
};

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
                <p className="font-medium text-zinc-950"><a href={`/settings?section=salon-${encodeURIComponent(salon.id)}-salon-profile`} className="hover:underline focus-visible:outline-2 focus-visible:outline-brand-orange"><SalonName name={salon.name} salonId={salon.id}/></a></p>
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

export async function SalonManagementPage({
  mode,
  searchParams,
}: SalonManagementPageProps) {
  const __vt = await getWorkspaceTranslation();

  const [query, context] = await Promise.all([
    searchParams,
    getCurrentBusinessContext(),
  ]);
  const {created,error}=query;

  if (!context.user) {
    redirect(
      withSearchParams("/login", {
        next: mode === "create" ? routes.salons.create() : routes.salons.list(),
      }),
    );
  }

  const errorMessage = firstSearchParam(error);
  const createdMessage =
    firstSearchParam(created) === "1" ? "Salon created successfully." : null;
  const createSalonAccount = getCreateSalonAccount(context);
  const hasCreatePermission = Boolean(createSalonAccount);
  const salons = [...context.availableManageSalons].sort(
    (left, right) =>
      new Date(right.created_at).getTime() - new Date(left.created_at).getTime(),
  );

  if (mode === "create") return <SalonSetup accountId={typeof query.accountId === "string" ? query.accountId : createSalonAccount?.id} />;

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
        <><ClearSalonCreationDraft /><p className="mt-6 rounded-md border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
          {createdMessage}
        </p></>
      ) : null}

      <section className="mt-8">
        <h2 className="text-lg font-semibold text-zinc-950"><WorkspaceText text="Your Salons" /></h2>
        <SalonList
          canSwitchSalon={Boolean(context.user)}
          currentSalonId={context.currentBusiness?.id ?? context.currentSalon?.id ?? null}
          salons={salons}
          showCreateAction={hasCreatePermission}
        />
      </section>
    </main>
  );
}
