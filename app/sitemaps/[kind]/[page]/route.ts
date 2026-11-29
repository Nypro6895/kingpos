import { connection } from "next/server";
import { seoRows } from "@/lib/public-seo-server";
import { PUBLIC_STATIC_PATHS, SEO_KINDS, type SeoKind, sitemapXml } from "@/lib/public-seo";
export async function GET(_request: Request, { params }: { params: Promise<{ kind: string; page: string }> }) {
  await connection();
  const { kind, page } = await params;
  if (!/^(0|[1-9][0-9]{0,5})\.xml$/.test(page) || (kind !== "static" && !SEO_KINDS.includes(kind as SeoKind)) || (kind === "static" && page !== "0.xml")) return new Response("Not found", { status: 404 });
  try {
    const rows = kind === "static" ? PUBLIC_STATIC_PATHS.map(path => ({ path })) : await seoRows(kind as SeoKind, Number(page.slice(0, -4)));
    return new Response(sitemapXml(rows), { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "no-store" } });
  } catch {
    return new Response("Sitemap temporarily unavailable", { status: 503, headers: { "Retry-After": "60", "Cache-Control": "no-store" } });
  }
}
