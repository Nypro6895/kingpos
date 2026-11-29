import "server-only";
import { createClient } from "@supabase/supabase-js";
import { SEO_KINDS, type SeoKind } from "@/lib/public-seo";
import { createAuthenticatedSupabaseServerClient } from "@/lib/supabase/server";

// Always anonymous, including when a signed-in owner or crawler visits. Never
// enumerate manager drafts, relationship-only profiles or actor-specific data.
export function publicSeoClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("Public discovery database is unavailable");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: (url, init) => fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(15000) }) } });
}
export type SeoDocument = { path: string; last_modified: string | null; images: string[] };
export async function seoRows(kind: SeoKind, page: number): Promise<SeoDocument[]> {
  const client = publicSeoClient();
  const { data, error } = await client.rpc("get_public_seo_documents", { p_kind: kind, p_page: page });
  if (error) throw new Error("Public sitemap query failed");
  return (data ?? []).map((row: SeoDocument) => ({ ...row, images: row.images.map(path => client.storage.from(path.split("/")[0]).getPublicUrl(path.slice(path.indexOf("/") + 1)).data.publicUrl) }));
}
export async function seoCounts(): Promise<{ kind: SeoKind; count: number }[]> {
  const { data, error } = await publicSeoClient().rpc("get_public_seo_counts");
  if (error) throw new Error("Public sitemap inventory failed");
  return (data ?? []).filter((row: { kind: SeoKind }) => SEO_KINDS.includes(row.kind));
}
export type SalonSeoPost = { title: string; caption: string; salon_name: string; salon_id: string; image_path: string | null; published_at: string };
export async function getSalonSeoPost(kind: string, id: string): Promise<SalonSeoPost | null> {
  if (!["looks", "updates"].includes(kind) || !/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(id)) return null;
  const client = (await createAuthenticatedSupabaseServerClient()) ?? publicSeoClient();
  const { data, error } = await client.rpc("get_public_seo_salon_post", { p_kind: kind, p_id: id });
  if (error) throw new Error("Public post is temporarily unavailable");
  return data;
}
