import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();

function read(path) {
  return readFileSync(join(root, path), "utf8");
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

const navigationShell = read("app/navigation-shell.tsx");
const salonActions = read("app/salons/actions.ts");
const salonsPage = read("app/salons/salon-management-page.tsx");
const salonsNewRoute = read("app/(app)/salons/new/page.tsx");
const setupInfo = read("app/salon-setup/info-step.tsx");
const setupDraft = read("app/salon-setup/info-draft.ts");
const settingsSalonActions = read("app/settings/salon-list-actions.ts");
const businessesRoute = read("app/(app)/businesses/page.tsx");
const businessesNewRoute = read("app/(app)/businesses/new/page.tsx");
const businessesCreateRoute = read("app/(app)/businesses/create/page.tsx");
const currentContext = read("lib/current-context.ts");
const baselineMigration = read(
  "supabase/migrations/202607240001_account_salon_baseline.sql",
);

assert(
  navigationShell.includes("Create Salon"),
  "Account switcher must render Create Salon.",
);
assert(
  !navigationShell.includes("Create Business"),
  "Account switcher must not render Create Business.",
);
assert(
  navigationShell.includes("routes.salons.create()"),
  "Account switcher must use the canonical Salon create route helper.",
);
assert(
  salonsNewRoute.includes("<SalonSetup") && salonsNewRoute.includes("getCurrentBusinessContext"),
  "/salons/new must render unified setup with the signed-in page guard.",
);
assert(
  salonsPage.includes("<SalonSetup") && setupInfo.includes("Salon name") &&
    setupInfo.includes("createSettingsSalon") &&
    !salonsPage.includes("Salon creation is paused"),
  "Legacy Salon creation must share the unified live setup form.",
);
assert(
  businessesRoute.includes("routes.salons.list()"),
  "/businesses must redirect to /salons through the route helper.",
);
assert(
  businessesNewRoute.includes("routes.salons.create()") &&
    businessesCreateRoute.includes("routes.salons.create()"),
  "Legacy Business create routes must redirect to /salons/new.",
);
assert(
  currentContext.includes('"Create Salon"') && currentContext.includes("routes.salons.create()") &&
    currentContext.includes('WorkspaceType = "account" | "personal" | "salon"'),
  "Workspace context must expose a single Create Salon destination.",
);
assert(
  salonActions.includes('.rpc("create_account_salon_with_owner_staff"') &&
    salonActions.includes("p_account_id: accountId") &&
    salonActions.includes("p_create_request_key: createRequestKey") &&
    salonActions.includes("getCreateSalonAccount(context)") &&
    salonsPage.includes("getCreateSalonAccount(context)") &&
    settingsSalonActions.includes('"create_account_salon_with_owner_staff"') &&
    settingsSalonActions.includes("p_account_id: accountId") &&
    setupInfo.includes("requestKey.current") && setupDraft.includes("requestKey") &&
    !salonActions.includes(".select(LOCATION_SELECT)") &&
    !salonActions.includes('.from("salon_memberships")'),
  "Create Salon action must call the atomic Account-to-Salon RPC with an idempotency key.",
);
for (const path of ["app/my-place/place-panels.tsx", "components/app-local-salons.tsx", "lib/app-local-business-registry.tsx"]) {
  assert(read(path).includes("<SalonSetup"), `${path} must use the unified salon setup.`);
}
for (const entry of ["app/(app)/settings/page.tsx", "lib/app-local-page-registry.tsx"]) {
  assert(read(entry).includes("<SettingsHubClient"), `${entry} must render the active settings hub.`);
}
const hub = read("app/settings/settings-hub-client.tsx");
assert(hub.includes('href="/salons/new"') && hub.includes('router.push("/salons/new")'),
  "Settings must route both Add salon and the creation action through the canonical setup page.");
assert(read("app/my-place/my-place-client.tsx").includes("/salons/new"), "My Place must open the canonical salon setup route.");
assert(
  baselineMigration.includes("create or replace function public.create_account_salon") &&
    baselineMigration.includes(
      "create or replace function public.ensure_personal_account_for_current_user",
    ) &&
    baselineMigration.includes("insert into public.salon_memberships") &&
    baselineMigration.includes("insert into public.salon_settings") &&
    baselineMigration.includes("insert into public.booking_settings") &&
    baselineMigration.includes("insert into public.salon_payroll_settings") &&
    baselineMigration.includes("locations_account_create_request_key_idx"),
  "Baseline must atomically create salons, owner salon memberships, required salon records, and retry protection.",
);

const forbiddenCreateCopy = [
  "Create Business",
  "create business",
  "New Business",
  "Add Business",
  "Create a Business",
  "Create your first Business",
  "Business created",
  "Business name",
];

for (const path of [
  "app/navigation-shell.tsx",
  "app/my-place/my-place-client.tsx",
  "app/quick-workspace-panel.tsx",
  "app/salons/salon-management-page.tsx",
  "app/(app)/explore/page.tsx",
]) {
  const contents = read(path);

  for (const phrase of forbiddenCreateCopy) {
    assert(
      !contents.includes(phrase),
      `${path} still contains user-facing create Business copy: ${phrase}`,
    );
  }
}

console.log("Salon creation routing and copy verification passed.");
