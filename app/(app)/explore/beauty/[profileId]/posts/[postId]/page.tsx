import { withExperiencePage } from "@/components/experience-page";
import { getPublicExploreBeautyPost } from "@/lib/explore-personal";
import { getPublicBeautyProfile } from "@/lib/beauty-relationship";
import { getPostCommentViewer } from "@/lib/post-comments";
import { BeautyPostReadView } from "@/app/explore/beauty/beauty-post-read-view";
import type { ExploreFeedItem } from "@/types/explore";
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

function postLabel(item: ExploreFeedItem) {
  return item.personal?.postType === "before_after"
    ? "Before & After"
    : "Beauty moment";
}

export async function generateMetadata({
  params,
}: PublicBeautyPostPageProps): Promise<Metadata> {
  const { postId, profileId } = await params;
  const profile = await getPublicBeautyProfile(profileId);
  const item = profile.ok && profile.profile ? await getPublicExploreBeautyPost({ postId, profileId }) : null;

  if (!item) {
    return {
      title: "Beauty post not found | Reylumi",
      robots: { index: false, follow: false },
    };
  }

  return publicMetadata({ title: `${item.author.name} on Reylumi`, description: item.caption ?? `Explore this ${postLabel(item)} on Reylumi.`, path: `/explore/beauty/${profileId}/posts/${postId}`, images: item.media.map(media => media.imageUrl), article: true });
}

async function PublicBeautyPostPage({
  params,
}: PublicBeautyPostPageProps) {
  const { postId, profileId } = await params;
  const [item, commentViewer, profile] = await Promise.all([
    getPublicExploreBeautyPost({ postId, profileId }),
    getPostCommentViewer(),
    getPublicBeautyProfile(profileId),
  ]);

  if (!profile.ok || !profile.profile || !item || item.personal.profileId !== profileId) {
    notFound();
  }

  return <><PublicSeoJsonLd value={{ "@context": "https://schema.org", "@type": "SocialMediaPosting", headline: `${item.author.name} on Reylumi`, articleBody: item.caption ?? "", datePublished: item.publishedAt, url: absolutePublicUrl(`/explore/beauty/${profileId}/posts/${postId}`), author: { "@type": "Person", name: item.author.name, url: absolutePublicUrl(`/explore/beauty/${profileId}`) }, image: item.media.map(media => media.imageUrl) }} /><BeautyPostReadView item={item} commentViewer={commentViewer} profileId={profileId} postId={postId} /></>;
}

export default withExperiencePage(PublicBeautyPostPage);
