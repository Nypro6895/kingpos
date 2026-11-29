import { withExperiencePage } from "@/components/experience-page";
import { getBeautySeoPageData } from "@/lib/public-seo-server";
import { postSeo } from "@/lib/post-seo";
import { getPostCommentViewer } from "@/lib/post-comments";
import { BeautyPostReadView } from "@/app/explore/beauty/beauty-post-read-view";
import type { Metadata } from "next";
import { publicMetadata, absolutePublicUrl } from "@/lib/public-seo";
import { PublicSeoJsonLd } from "@/components/public-seo-jsonld";
import { notFound } from "next/navigation";

type PublicBeautyPostPageProps = {
  params: Promise<{
    postId: string;
    profileId: string;
  }>;
};

export async function generateMetadata({
  params,
}: PublicBeautyPostPageProps): Promise<Metadata> {
  const { postId, profileId } = await params;
  const data = await getBeautySeoPageData(profileId, postId);

  if (!data) {
    return {
      title: "Beauty post not found | Reylumi",
      robots: { index: false, follow: false },
    };
  }

  const { item, context } = data;
  const seo = postSeo({ id: postId, caption: item.caption, author: item.author.name, beforeAfter: item.personal.postType === "before_after", context });
  return publicMetadata({ ...seo, path: `/explore/beauty/${profileId}/posts/${postId}`, images: item.media.map(media => media.imageUrl), article: true });
}

async function PublicBeautyPostPage({
  params,
}: PublicBeautyPostPageProps) {
  const { postId, profileId } = await params;
  const [data, commentViewer] = await Promise.all([getBeautySeoPageData(profileId, postId), getPostCommentViewer()]);

  if (!data) {
    notFound();
  }

  const { item, context } = data;
  const seo = postSeo({ id: postId, caption: item.caption, author: item.author.name, beforeAfter: item.personal.postType === "before_after", context });
  return <><PublicSeoJsonLd value={{ "@context": "https://schema.org", "@type": "SocialMediaPosting", headline: seo.headline, articleBody: item.caption ?? "", datePublished: item.publishedAt, dateModified: context.modified_at, url: absolutePublicUrl(`/explore/beauty/${profileId}/posts/${postId}`), author: { "@type": "Person", name: item.author.name, url: absolutePublicUrl(`/explore/beauty/${profileId}`) }, ...(context.salon ? { about: { "@type": "Organization", name: context.salon.name, url: absolutePublicUrl(context.salon.href) } } : {}), image: item.media.map(media => media.imageUrl) }} /><BeautyPostReadView item={item} services={context.services} servicesHref={context.services_visible ? context.salon?.href : undefined} commentViewer={commentViewer} profileId={profileId} postId={postId} /></>;
}

export default withExperiencePage(PublicBeautyPostPage);
