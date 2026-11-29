import type { Metadata } from "next";
import { getPublicAppOrigin } from "@/lib/public-app-url";

export const SEO_PAGE_SIZE = 5000;
export const SEO_KINDS = ["salons", "profiles", "beauty", "looks", "updates"] as const;
export type SeoKind = (typeof SEO_KINDS)[number];
export const absolutePublicUrl = (path: string) => new URL(path, getPublicAppOrigin()).href;
export function publicMetadata(input: { title: string; description: string; path: string; images?: string[]; article?: boolean }): Metadata {
  const description = input.description.replace(/\s+/g, " ").trim().slice(0, 300);
  const url = absolutePublicUrl(input.path);
  const images = input.images?.filter(Boolean);
  return {
    title: input.title, description, alternates: { canonical: url },
    robots: { index: true, follow: true, googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1 } },
    openGraph: { title: input.title, description, url, siteName: "Reylumi", type: input.article ? "article" : "website", ...(images?.length ? { images } : {}) },
    twitter: { card: images?.length ? "summary_large_image" : "summary", title: input.title, description, ...(images?.length ? { images } : {}) },
  };
}
export function xmlEscape(value: string) {
  return value.replace(/[<>&"']/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!);
}
export const PUBLIC_STATIC_PATHS = ["/explore", "/help", "/support", "/legal", "/terms", "/privacy", "/community", "/business-terms"];
export function sitemapXml(rows: { path: string; last_modified?: string | null; images?: string[] }[]) {
  return '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">' + rows.map(row =>
    `<url><loc>${xmlEscape(absolutePublicUrl(row.path))}</loc>${row.last_modified && Number.isFinite(Date.parse(row.last_modified)) ? `<lastmod>${new Date(row.last_modified).toISOString()}</lastmod>` : ""}${(row.images ?? []).map(url => `<image:image><image:loc>${xmlEscape(url)}</image:loc></image:image>`).join("")}</url>`).join("") + "</urlset>";
}
