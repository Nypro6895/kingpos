import type { Metadata } from "next";
import { PortableGlassTheme } from "@/components/portable-glass-theme";
import { SalonIdentityContext } from "@/components/salon-member-badge";
import { PortableOfflineShell } from "@/app/pos/portable/portable-offline-shell";
import { PortableNativeStorageBoundary } from "@/app/pos/portable/portable-native-storage-boundary";
import { headers } from "next/headers";
import { portableDurablePresentation, portableNativePlatform } from "@/lib/portable-native-platform";
import Image from "next/image";
import { Suspense } from "react";
import { PortablePanels } from "@/app/pos/portable/portable-panels";
import PortablePosPage from "./page";
import PortableCheckInPage from "./check-in/page";
import PortableBookPage from "./book/page";
import PortableReportPage from "./report/page";
import PortableTicketPage from "./ticket/page";
import {
  getCurrentPortablePosSession,
  getRememberedPortablePosAccessId,
} from "@/app/pos/portable/actions";
import { PortableEntry } from "@/app/pos/portable/portable-entry";
import { PortablePosLoginForm } from "@/app/pos/portable/portable-login-form";
import { PortableShellRefresh } from "@/app/pos/portable/portable-shell-refresh";
import { PortableWorkspaceTabs } from "@/app/pos/portable/portable-workspace-tabs";
import { PortableWorkspaceStateProvider } from "@/app/pos/portable/portable-workspace-state";
import { PORTABLE_POS_CAPABILITIES } from "@/lib/pos-portable-capabilities";
import { PORTABLE_POS_ROUTE_LINKS } from "@/lib/pos-portable-routes";
import { WorkspaceLanguageProvider, WorkspaceText } from "@/components/workspace-language";
import { marketServiceClient } from "@/lib/market-payments";
import { membershipPluginActive, reylumiMembershipRuntime } from "@/lib/reylumi-membership-runtime";
import { ReceiptContextProvider } from "@/components/receipt-print-context";
import { loadPortableReceiptBrand } from "@/lib/receipt-brand-server";
import { PortableReentryMarker } from "@/app/pos/portable/portable-reentry-marker";
import { PortableSessionBoundary } from "@/app/pos/portable/portable-session-boundary";
import { PortableBrowserPinGate } from "@/app/pos/portable/portable-browser-pin-gate";

// Available in the initial server HTML, including login and every Portable tab.
export const metadata: Metadata = {
  title: "Reylumi POS Portable",
  applicationName: "Reylumi POS Portable",
  manifest: "/pos/portable/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "Reylumi POS",
    statusBarStyle: "default",
  },
};

function ReylumiLogo() {
  return (
    <Image
      alt="Reylumi"
      className="h-auto w-40 object-contain"
      height={419}
      priority
      src="/brand/reylumi-logo-horizontal.png"
      width={1527}
    />
  );
}

async function PreparedPanel({ render }: { render: () => Promise<React.ReactNode> }) {
  try { return await render(); }
  catch {
    return <p role="alert" className="p-6"><WorkspaceText text="This view could not load. Other loaded tabs remain available. Reconnect and refresh to try again." /></p>;
  }
}

async function PortableLoginScreen({ registrationId }: { registrationId?: string } = {}) {
  const rememberedAccessId = registrationId ?? await getRememberedPortablePosAccessId();

  return (
    <main data-portable-login-page className="grid h-dvh place-items-center overflow-hidden bg-zinc-100 px-4 py-8 text-zinc-950">
      <PortableReentryMarker /><div className="grid max-h-full w-full justify-items-center gap-6 overflow-y-auto">
        <ReylumiLogo />
        {registrationId ? <><div className="max-w-sm rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm" role="status"><h1 className="font-semibold"><WorkspaceText text="Sign in to this ID"/></h1><p className="mt-2"><WorkspaceText text="Sign in again with this ID and its current passcode to start a session. Saved tickets stay on this device and can be reviewed after sign-in."/></p></div><PortablePosLoginForm rememberedAccessId={rememberedAccessId}/></> : <PortableEntry rememberedAccessId={rememberedAccessId} />}
      </div>
    </main>
  );
}

import { PortableTouchKeyboard } from "@/app/pos/portable/touch-keyboard";

export default async function PortablePosLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Customer enrollment has its own cookie and never requires a staff login.
  // Keep this route inside the same installable Portable application scope.
  if ((await headers()).get("x-reylumi-pos-path") === "/pos/portable/display") return <>{children}</>;
  const session = await getCurrentPortablePosSession();
  // This server response timestamp bounds replay against the cached HTML snapshot.
  // eslint-disable-next-line react-hooks/purity
  const preparedAt = Date.now();

  if (!session) {
    return <><PortableGlassTheme /><PortableLoginScreen /></>;
  }
  // Legacy APIs remain compatible during prepare, but this modern UI must not
  // accept new queued work without the registration authority required to send it.
  // Keep all existing cookies and local recovery data until explicit sign-in.
  if (!session.enrollment_generation || !session.device_id) {
    return <><PortableGlassTheme /><PortableLoginScreen registrationId={session.access_id}/></>;
  }
  const sessionIdentity=JSON.stringify([session.salon_id,session.key_id,session.enrollment_generation,session.device_id]);
  const receiptBrand = await loadPortableReceiptBrand(session);
  // Portable uses its own authenticated device session, rather than owner cookies.
  const language = await Promise.resolve().then(async () => {
    const { data } = await marketServiceClient().from("vietnamese_plugin_subscriptions").select("installed,portable_enabled,trial_ends_at,paid_until").eq("salon_id", session.salon_id).maybeSingle();
    return data;
  }).catch(() => null);
  const membership = await reylumiMembershipRuntime(session.salon_id);
  const languageExpiry = language ? [language.trial_ends_at, language.paid_until, membershipPluginActive(membership, "vietnamese-language") ? membership.ends_at : null].filter(Boolean).sort((a, b) => Date.parse(b) - Date.parse(a))[0] : null;
  const vietnamese = Boolean(language?.installed && language.portable_enabled && languageExpiry && Date.parse(languageExpiry) > preparedAt);

  const workspaceLinks = PORTABLE_POS_ROUTE_LINKS.filter((link) => {
    if (link.id === "pos") {
      return session.capabilities.includes(PORTABLE_POS_CAPABILITIES.posUse);
    }

    if (link.id === "checkIn") {
      return session.capabilities.includes(PORTABLE_POS_CAPABILITIES.checkInUse);
    }

    if (link.id === "book") {
      return session.capabilities.includes(PORTABLE_POS_CAPABILITIES.bookView);
    }

    if (link.id === "report") {
      return session.capabilities.includes(PORTABLE_POS_CAPABILITIES.reportView);
    }

    if (link.id === "ticket") return session.capabilities.includes(PORTABLE_POS_CAPABILITIES.todayView);
    return false;
  });

  const panelPages: Record<string, React.ReactNode> = {
    ticket: <PreparedPanel render={() => PortableTicketPage({ searchParams: Promise.resolve({}) })} />,
    pos: <PreparedPanel render={() => PortablePosPage()} />,
    checkIn: <PreparedPanel render={() => PortableCheckInPage()} />,
    book: <PreparedPanel render={() => PortableBookPage({ searchParams: Promise.resolve({}) })} />,
    report: <PreparedPanel render={() => PortableReportPage({ searchParams: Promise.resolve({}) })} />,
  };
  const panels: Record<string, React.ReactNode> = {};
  // Offline reload must carry every permitted panel in its HTML snapshot.
  // Online-only sessions load a panel on first visit and retain it thereafter.
  const offlineEnabled = process.env.KINGPOS_PORTABLE_DRAFT_OUTBOX === "1";
  for (const link of offlineEnabled ? workspaceLinks : []) {
    panels[link.href] = <Suspense fallback={<p role="status" className="p-6"><WorkspaceText text="Loading" /> <WorkspaceText text={link.label} />…</p>}>
      {panelPages[link.id]}
    </Suspense>;
  }


  return (
    <><PortableGlassTheme /><PortableReentryMarker deferToBrowserPinGate /><PortableSessionBoundary scope={`${session.salon_id}:${session.key_id}`} generation={session.enrollment_generation} deviceId={session.device_id}><PortableBrowserPinGate role="staff" scope={`${session.salon_id}:${session.key_id}`} accessId={session.access_id} expectedStaff={{keyId:session.key_id,generation:session.enrollment_generation}} nativeExpected={portableDurablePresentation((await headers()).get("user-agent"))}><main
      className="portable-kiosk-surface relative flex h-dvh w-dvw flex-col overflow-hidden bg-zinc-100 text-zinc-950"
      data-portable-pos-shell
      data-portable-session-generation={session.enrollment_generation}
      data-portable-shell
      data-pos-persistent-workspace
      data-receipt-local-scope={`${session.salon_id}:${session.key_id}`}
      data-receipt-local-commands={offlineEnabled && session.capabilities.includes(PORTABLE_POS_CAPABILITIES.posUse) ? "true" : "false"}
    >
      <PortableNativeStorageBoundary key={sessionIdentity} nativeExpected={portableNativePlatform((await headers()).get("user-agent")) ?? false} scope={`${session.salon_id}:${session.key_id}`} generation={session.enrollment_generation} preparedAt={preparedAt}><SalonIdentityContext salonId={session.salon_id}><WorkspaceLanguageProvider portableSession enabled={vietnamese} portableEnabled={vietnamese} expiresAt={languageExpiry ?? null}><PortableWorkspaceStateProvider legacyDraftTokens={session.legacy_draft_tokens} enrollmentGeneration={session.enrollment_generation} deviceId={session.device_id} timezone={session.salon_timezone} preparedAt={preparedAt} offlineEnabled={process.env.KINGPOS_PORTABLE_DRAFT_OUTBOX === "1"} scope={`${session.salon_id}:${session.key_id}`}>
        <ReceiptContextProvider scope={`${session.salon_id}:${session.key_id}`} brand={receiptBrand} timezone={session.salon_timezone}>
        <PortableWorkspaceTabs
          canConfirmBookings={session.capabilities.includes(PORTABLE_POS_CAPABILITIES.bookCreate)}
          localPanels
          items={workspaceLinks}
          salonId={session.salon_id}
          salonLogoUrl={session.salon_logo_url}
          salonName={session.salon_name}
          salonTimezone={session.salon_timezone}
        />
        <div className="min-h-0 flex-1 overflow-hidden">
          <PortablePanels panels={panels} allowedPaths={workspaceLinks.map(link=>link.href)}>{children}</PortablePanels>
        </div>
        <PortableOfflineShell />
        <PortableShellRefresh />
        <PortableTouchKeyboard />
        </ReceiptContextProvider>
      </PortableWorkspaceStateProvider></WorkspaceLanguageProvider></SalonIdentityContext></PortableNativeStorageBoundary>
    </main></PortableBrowserPinGate></PortableSessionBoundary></>
  );
}
