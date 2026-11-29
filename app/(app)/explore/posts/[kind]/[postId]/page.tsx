import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import { notFound } from "next/navigation";
import { withExperiencePage } from "@/components/experience-page";
import { getSalonSeoPost, publicSeoClient } from "@/lib/public-seo-server";
import { publicMetadata, absolutePublicUrl } from "@/lib/public-seo";
import { postSeo } from "@/lib/post-seo";
import { PostServiceLinks } from "@/components/post-service-links";
type Props = { params: Promise<{ kind: string; postId: string }> };
function imageUrl(path: string | null) {
  return path ? publicSeoClient().storage.from("salon-profile-media").getPublicUrl(path).data.publicUrl : null;
}
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { kind, postId } = await params;
  const post = await getSalonSeoPost(kind, postId);
  if (!post) return { title: "Post not found | Reylumi", robots: { index: false, follow: false } };
  return publicMetadata({ ...postSeo({ id: postId, title: post.title, caption: post.caption, author: post.salon_name, context: post.context }), path: `/explore/posts/${kind}/${postId}`, images: [imageUrl(post.image_path)].filter((url): url is string => Boolean(url)), article: true });
}
async function PublicSalonPost({ params }: Props) {
  const { kind, postId } = await params;
  const post = await getSalonSeoPost(kind, postId);
  if (!post) notFound();
  const image = imageUrl(post.image_path);
  const seo = postSeo({ id: postId, title: post.title, caption: post.caption, author: post.salon_name, context: post.context });
  const structured = { "@context": "https://schema.org", "@type": "SocialMediaPosting", headline: seo.headline, articleBody: post.caption, datePublished: post.published_at, dateModified: post.context.modified_at, url: absolutePublicUrl(`/explore/posts/${kind}/${postId}`), author: { "@type": "Organization", name: post.context.salon?.name ?? post.salon_name, url: absolutePublicUrl(`/explore/salons/${post.salon_id}`) }, ...(image ? { image } : {}) };
  const aspect = post.image_width && post.image_height ? `${post.image_width} / ${post.image_height}` : "4 / 5";
  return <main className="mx-auto max-w-2xl px-4 py-6">
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(structured).replace(/</g, "\\u003c") }} />
    <article className="grid gap-4">
      <Link href={`/explore/salons/${post.salon_id}`} className="text-sm font-semibold text-brand-teal">{post.context.salon?.name ?? post.salon_name}</Link>
      <h1 className="text-2xl font-semibold">{post.title}</h1>
      <time dateTime={post.published_at} className="text-sm text-text-secondary">{new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "America/Chicago" }).format(new Date(post.published_at))}</time>
      {image ? <div className="relative w-full overflow-hidden rounded-xl" style={{ aspectRatio: aspect }}><Image src={image} alt={seo.headline} fill loading="eager" fetchPriority="high" sizes="(max-width: 768px) 100vw, 672px" className="object-contain" /></div> : null}
      <p className="whitespace-pre-wrap break-words">{post.caption}</p>
      <PostServiceLinks services={post.context.services} salonName={post.context.salon?.name ?? post.salon_name} salonHref={post.context.services_visible ? post.context.salon?.href : undefined} />
      <Link href="/explore" className="text-sm font-semibold text-brand-teal">Explore more on Reylumi</Link>
    </article>
  </main>;
}
export default withExperiencePage(PublicSalonPost);
