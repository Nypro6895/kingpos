import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import { notFound } from "next/navigation";
import { withExperiencePage } from "@/components/experience-page";
import { getSalonSeoPost, publicSeoClient } from "@/lib/public-seo-server";
import { publicMetadata, absolutePublicUrl } from "@/lib/public-seo";
type Props = { params: Promise<{ kind: string; postId: string }> };
function imageUrl(path: string | null) {
  return path ? publicSeoClient().storage.from("salon-profile-media").getPublicUrl(path).data.publicUrl : null;
}
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { kind, postId } = await params;
  const post = await getSalonSeoPost(kind, postId);
  if (!post) return { title: "Post not found | Reylumi", robots: { index: false, follow: false } };
  return publicMetadata({ title: `${post.title} · ${post.salon_name} | Reylumi`, description: post.caption || post.title, path: `/explore/posts/${kind}/${postId}`, images: [imageUrl(post.image_path)].filter((url): url is string => Boolean(url)), article: true });
}
async function PublicSalonPost({ params }: Props) {
  const { kind, postId } = await params;
  const post = await getSalonSeoPost(kind, postId);
  if (!post) notFound();
  const image = imageUrl(post.image_path);
  const structured = { "@context": "https://schema.org", "@type": "SocialMediaPosting", headline: post.title, articleBody: post.caption, datePublished: post.published_at, url: absolutePublicUrl(`/explore/posts/${kind}/${postId}`), author: { "@type": "Organization", name: post.salon_name, url: absolutePublicUrl(`/explore/salons/${post.salon_id}`) }, ...(image ? { image } : {}) };
  return <main className="mx-auto max-w-2xl px-4 py-6">
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(structured).replace(/</g, "\\u003c") }} />
    <article className="grid gap-4">
      <Link href={`/explore/salons/${post.salon_id}`} className="text-sm font-semibold text-brand-teal">{post.salon_name}</Link>
      <h1 className="text-2xl font-semibold">{post.title}</h1>
      <time dateTime={post.published_at} className="text-sm text-text-secondary">{new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "America/Chicago" }).format(new Date(post.published_at))}</time>
      {image ? <Image src={image} alt={post.title} width={1200} height={1200} sizes="(max-width: 768px) 100vw, 672px" className="h-auto w-full rounded-xl object-contain" /> : null}
      <p className="whitespace-pre-wrap break-words">{post.caption}</p>
      <Link href="/explore" className="text-sm font-semibold text-brand-teal">Explore more on Reylumi</Link>
    </article>
  </main>;
}
export default withExperiencePage(PublicSalonPost);
