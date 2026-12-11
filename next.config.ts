import type { NextConfig } from "next";
import { withBotId } from "botid/next/config";
import { browserSecurityHeaders } from "./lib/browser-security-headers";

const SUPABASE_PUBLIC_IMAGE_BUCKETS = [
  "account-avatars",
  "beauty-profile-media",
  "salon-profile-media",
] as const;
const MAX_DEPLOYMENT_ID_LENGTH = 32;
const SHORT_GIT_SHA_LENGTH = 12;
const FULL_GIT_SHA_PATTERN = /^[0-9a-f]{40}$/i;

function supabaseImagePatterns(): NonNullable<
  NextConfig["images"]
>["remotePatterns"] {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();

  if (!supabaseUrl) {
    return [];
  }

  try {
    const url = new URL(supabaseUrl);
    const protocol = url.protocol.replace(":", "");

    if (!url.hostname || (protocol !== "http" && protocol !== "https")) {
      return [];
    }

    return SUPABASE_PUBLIC_IMAGE_BUCKETS.map((bucket) => ({
      protocol,
      hostname: url.hostname,
      port: url.port,
      pathname: `/storage/v1/object/public/${bucket}/**`,
      search: "",
    }));
  } catch {
    return [];
  }
}

function deploymentIdentifier(): string | undefined {
  return [
    process.env.VERCEL_DEPLOYMENT_ID,
    process.env.NEXT_DEPLOYMENT_ID,
    process.env.DEPLOYMENT_VERSION,
    process.env.VERCEL_GIT_COMMIT_SHA,
    process.env.GIT_SHA,
    process.env.GIT_HASH,
  ]
    .map((value) => value?.trim())
    .find(Boolean);
}

function normalizeDeploymentId(identifier: string | undefined): string | undefined {
  if (!identifier) {
    return undefined;
  }

  if (identifier.length <= MAX_DEPLOYMENT_ID_LENGTH) {
    return identifier;
  }

  if (FULL_GIT_SHA_PATTERN.test(identifier)) {
    return identifier.slice(0, SHORT_GIT_SHA_LENGTH);
  }

  return identifier.slice(0, MAX_DEPLOYMENT_ID_LENGTH);
}

const deploymentSourceId = deploymentIdentifier();
const deploymentId = normalizeDeploymentId(deploymentSourceId);

if (deploymentId) {
  // Next.js rereads this env var during build and uses it over config.deploymentId.
  process.env.NEXT_DEPLOYMENT_ID = deploymentId;
}

const nextConfig: NextConfig = {
  // Next 16 preserves up to three visited routes with Activity. Protected data
  // remains uncached on the server and is scoped/validated by the client shell.
  cacheComponents: true,
  // Next 16.3+ changes Link prefetch semantics when this is enabled. Keep the
  // existing per-link behavior during this security-only dependency upgrade.
  partialPrefetching: false,
  // Allow an isolated production check while the development tunnel is running.
  distDir: process.env.KINGPOS_BUILD_OUTPUT || ".next",
  experimental: {
    // Keep unrelated route styles out of the first frame and cache each asset.
    cssChunking: false,
    serverActions: { bodySizeLimit: "16mb" },
    // Use the build's unique ID consistently; serverless runtime does not rerun
    // this config to populate the NEXT_DEPLOYMENT_ID environment variable.
    runtimeServerDeploymentId: false,
  },
  allowedDevOrigins: ["*.trycloudflare.com"],
  headers: async () => [
    { source: "/:path*", headers: browserSecurityHeaders(process.env) },
    ...["/account-deletion/recovery", "/api/account-deletion/recovery"].map(source => ({ source, headers: [
      { key: "Cache-Control", value: "private, no-store, max-age=0" },
      { key: "Referrer-Policy", value: "no-referrer" },
      { key: "X-Robots-Tag", value: "noindex, nofollow" },
    ] })),
  ],
  outputFileTracingIncludes: {
    "/api/vendor/maplibre-gl": ["./node_modules/maplibre-gl/dist/maplibre-gl.js", "./node_modules/maplibre-gl/package.json"],
    "/api/vendor/maplibre-gl/*": ["./node_modules/maplibre-gl/dist/maplibre-gl.js", "./node_modules/maplibre-gl/package.json"],
    "/api/security/challenge": ["./app/fonts/GeistMono.ttf", "./app/fonts/Geist-OFL.txt"],
  },
  // Print Check is unavailable; keep source fonts out of distributed traces.
  outputFileTracingExcludes: {
    "/*": ["./assets/check-writer/**/*"],
  },
  images: {
    // Local QA Storage is loopback-only; render directly in the isolated browser.
    unoptimized: process.env.NODE_ENV !== "production" && process.env.REYLUMI_QA_MODE === "local",
    remotePatterns: supabaseImagePatterns(),
  },
  reactCompiler: true,
  deploymentId,
  generateBuildId: async () => deploymentSourceId ?? null,
};

export default withBotId(nextConfig);
