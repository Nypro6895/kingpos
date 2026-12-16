import { PairedCustomerDisplay } from "@/app/pos/customer-display/paired-customer-display";
import { getPortableWorkstationSession } from "@/lib/portable-workstation-server";
import { PortableEntry } from "@/app/pos/portable/portable-entry";
import { PortableGlassTheme } from "@/components/portable-glass-theme";
import { PortableBrowserPinGate } from "@/app/pos/portable/portable-browser-pin-gate";
import { PortableReentryMarker } from "@/app/pos/portable/portable-reentry-marker";
import { headers } from "next/headers";
import { portableDurablePresentation } from "@/lib/portable-native-platform";
import { DesktopCustomerSessionBoundary } from "@/app/pos/customer-display/desktop-customer-session-boundary";

export default async function PortableCustomerDisplayPage() {
  const session = await getPortableWorkstationSession(undefined, "customer").catch(() => null);
  if (session?.role === "customer" && session.current) return <div data-desktop-customer-shell><PortableReentryMarker deferToBrowserPinGate /><PortableBrowserPinGate role="customer" scope={session.current.id} accessId={session.pairId} expectedCustomer={{workstationId:session.current.id,generation:session.current.generation}} nativeExpected={portableDurablePresentation((await headers()).get("user-agent"))}><DesktopCustomerSessionBoundary workstationId={session.current.id} generation={session.current.generation}><PairedCustomerDisplay session={session} /></DesktopCustomerSessionBoundary></PortableBrowserPinGate></div>;
  return <><PortableGlassTheme scope="customer" /><PortableReentryMarker /><main className="grid min-h-dvh place-items-center bg-zinc-100 px-4 py-8"><PortableEntry initialRole="customer" /></main></>;
}
