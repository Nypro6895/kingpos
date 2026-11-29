import { withExperiencePage } from "@/components/experience-page";
import { SalonProfileView } from "@/app/salon-profile/salon-profile-view";
import { RewardSalonPanel } from "@/components/rewardlumi/reward-salon-panel";
import { getCurrentBusinessContext, isSalonManageContext } from "@/lib/current-context";
import { getPublicSalonProfileData } from "@/lib/salon-profile";
import type { Metadata } from "next";
import { publicMetadata } from "@/lib/public-seo";
import { notFound, redirect } from "next/navigation";

type PublicSalonProfilePageProps = {
  params: Promise<{
    salonId: string;
  }>;
};

export async function generateMetadata({
  params,
}: PublicSalonProfilePageProps): Promise<Metadata> {
  const { salonId } = await params;
  const data = await getPublicSalonProfileData(salonId, 0);

  if (!data) {
    return {
      title: "Salon not found | Reylumi",
      robots: { index: false, follow: false },
    };
  }

  return publicMetadata({
    title: `${data.profile.name} | Reylumi`,
    description:
      data.profile.tagline ??
      data.profile.description ??
      "Explore this salon on Reylumi.",
    path: `/explore/salons/${salonId}`,
    images: [data.profile.coverImageUrl, data.profile.logoImageUrl].filter((url): url is string => Boolean(url)),
  });
}

async function PublicSalonProfilePage({
  params,
}: PublicSalonProfilePageProps) {
  const { salonId } = await params;
  const [data, context] = await Promise.all([
    getPublicSalonProfileData(salonId, 0),
    getCurrentBusinessContext(),
  ]);

  if (!data) {
    notFound();
  }

  if (context.user && context.currentSalon?.id === salonId && isSalonManageContext(context)) {
    redirect("/salon-profile");
  }

  return (
    <main>
      <SalonProfileView
        capabilities={{
          canBook: data.directoryListing?.claimState !== "unclaimed" && data.profile.operatingStatus.kind !== "permanently_closed",
          canCreateContent: false,
          canEditProfile: false,
          canFollow: true,
          canManageContent: false,
          canModerateComments: false,
          canPublish: false,
          canReplyAsSalon: false,
          canViewDraftContent: false,
          currentUserId: context.user?.id ?? null,
          isAuthenticated: Boolean(context.user),
          isOwnSalon: false,
        }}
        rewards={<RewardSalonPanel salonId={salonId} canBook={data.profile.activeServiceCount > 0 && data.directoryListing?.claimState !== "unclaimed" && data.profile.operatingStatus.kind !== "permanently_closed"} />}
        data={data}
      />
    </main>
  );
}

export default withExperiencePage(PublicSalonProfilePage);
