import { createCspReportBudget } from "@/lib/csp-report";
import { parseExploreBrowserReport } from "@/lib/explore-error-diagnostics";
import { readBoundedRequestText, RequestBodyError } from "@/lib/request-body";
import { effectiveRequestOrigin } from "@/lib/request-origin";

const admit = createCspReportBudget();
const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

export async function POST(request: Request) {
  if (request.headers.get("origin") !== effectiveRequestOrigin(request) || request.headers.get("sec-fetch-site") === "cross-site") {
    return new Response(null, { status: 403, headers });
  }
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") return new Response(null, { status: 415, headers });
  if (!admit()) return new Response(null, { status: 429, headers: { ...headers, "Retry-After": "60" } });
  try {
    const report = parseExploreBrowserReport(JSON.parse(await readBoundedRequestText(request, 1024, 1500)));
    if (!report) return new Response(null, { status: 400, headers });
    // Browser reports are untrusted observations, never authorization evidence.
    try { console.warn(JSON.stringify({ event: "explore_error", source: "browser-report", route: "/explore", ...report })); }
    catch { /* Logging cannot change the report response. */ }
    return new Response(null, { status: 204, headers });
  } catch (error) {
    return new Response(null, { status: error instanceof RequestBodyError ? error.status : 400, headers });
  }
}
