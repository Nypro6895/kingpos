import { connection } from "next/server";
import { seoCounts } from "@/lib/public-seo-server";
import { absolutePublicUrl, SEO_PAGE_SIZE, xmlEscape } from "@/lib/public-seo";
export async function GET() {
  await connection();
  try {
    const counts = await seoCounts();
    const paths = ["/sitemaps/static/0.xml", ...counts.flatMap(row => Array.from({ length: Math.ceil(Number(row.count) / SEO_PAGE_SIZE) }, (_, page) => `/sitemaps/${row.kind}/${page}.xml`))];
    return new Response('<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + paths.map(path => `<sitemap><loc>${xmlEscape(absolutePublicUrl(path))}</loc></sitemap>`).join("") + "</sitemapindex>", { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "no-store" } });
  } catch {
    return new Response("Sitemap temporarily unavailable", { status: 503, headers: { "Retry-After": "60", "Cache-Control": "no-store" } });
  }
}
