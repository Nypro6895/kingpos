import { StaffContactNativePrivacyBootstrap } from "@/components/staff-contact-native-privacy-bootstrap";
import NumericInputEditing from "@/components/numeric-input-editing";
import type { Metadata } from "next";
import { geistSans, geistMono, manrope } from "@/app/fonts";
import { Suspense } from "react";
import { REYLUMI_METADATA_BASE } from "@/lib/reylumi-config";
import { AppStartupShell } from "@/components/app-startup-shell";
import { OverlayDismissal } from "@/components/overlay-dismissal";
import ExperienceMediaCache from "@/components/experience-media-cache";
import { ExperienceOfflineBootstrap } from "@/components/experience-offline-bootstrap";
import { PublicAppInvite } from "@/components/public-app-invite";
import { TrafficBeacon } from "@/components/traffic-beacon";
import { publicAppInviteConfig } from "@/lib/public-app-invite-config";
import "./globals.css";
import "@/components/settings-style.css";


export const metadata: Metadata = {
  metadataBase: REYLUMI_METADATA_BASE,
  title: "Reylumi",
  description: "Reylumi beauty booking and salon workspace",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "Reylumi",
    statusBarStyle: "default",
  },
  icons: {
    apple: [{ sizes: "364x364", type: "image/png", url: "/apple-icon.png" }],
    icon: [{ sizes: "364x364", type: "image/png", url: "/brand/reylumi-favicon.png" }],
    shortcut: [{ sizes: "364x364", type: "image/png", url: "/brand/reylumi-favicon.png" }],
  },
};

/** A single document root keeps fonts, assets and router state across all shells. */
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const appInvite = publicAppInviteConfig();
  return <html lang="en" className={`${geistSans.variable} ${geistMono.variable} ${manrope.variable} h-full bg-white antialiased`}>
    <head><ExperienceOfflineBootstrap /></head>
    <body className="min-h-full bg-white text-zinc-950">
      <StaffContactNativePrivacyBootstrap />
      <NumericInputEditing />
      <Suspense fallback={null}><OverlayDismissal /></Suspense>
      <Suspense fallback={null}><ExperienceMediaCache supabaseUrl={process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""} /></Suspense>
      {appInvite.enabled && <Suspense fallback={null}><PublicAppInvite config={appInvite} /></Suspense>}
      {process.env.REYLUMI_TRAFFIC_ENABLED === "1" && <Suspense fallback={null}><TrafficBeacon /></Suspense>}
      <Suspense fallback={<AppStartupShell />}>{children}</Suspense>
    </body>
  </html>;
}
