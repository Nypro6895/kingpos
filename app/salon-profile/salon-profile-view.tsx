"use client";
import { ExperienceReplyComposer, ExperienceReplyGroup } from "@/components/experience-reply-composer";
import experienceStyles from "./experiences.module.css";
import { SalonName } from "@/components/salon-member-badge";

import { VisitReplyControls } from "@/app/activity/visit-reply-controls";
import { salonProfileAnchor } from "@/lib/salon-profile-anchor";
import { useTransientOverlay } from "@/components/overlay-dismissal";
import { SalonLocationMap } from "@/components/salon-location-map";
import { mapDirectionsUrl } from "@/lib/location/map-links";
import { AddressAutocomplete } from "@/components/address-autocomplete";
import { SalonAddressLink } from "@/components/salon-address-link";
import { compressImageCanvas } from "@/lib/image-upload-client";
import { runPublicImageUploadBatch } from "@/lib/public-image-upload-client";
import { clearPublicPostReceipt, readPublicPostReceipt, writePublicPostReceipt } from "@/lib/public-post-receipt";
import { PublicPhotoProcessingPermission, usePublicPhotoProcessingPermission } from "@/components/public-photo-processing-permission";
import { PUBLIC_PHOTO_PROCESSING_DECLINE_NOTICE } from "@/lib/public-photo-processing-consent";
import { useSalonProfilePages } from "@/lib/use-salon-profile-pages";
import { PublicationPanel } from "./publication-panel";
import { ContentViewer } from "@/components/content-viewer";
import { useSalonFollowState } from "@/components/use-salon-follow-state";
import { ActionFeedback } from "@/components/action-feedback";
import { useFormStatus } from "react-dom";
import { MediaUploadProgress } from "@/components/media-upload-progress";
import type { MediaUploadPhase } from "@/lib/media-upload-progress";
import { PostIdentity } from "@/components/post-identity";
import { resolvePostIdentity } from "@/lib/post-identity";

import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { SettingsIcon } from "@/components/settings-icon";
import {SalonTrustLine,SalonVerifiedBadge} from "@/components/salon-trust-line";
import {salonPopularPrice} from "@/lib/salon-identity";
import { salonAboutParagraphs, visibleSalonPosts } from "@/lib/salon-profile-content";
import { isDefaultNailImage } from "@/lib/default-nail-images";
import { NailIllustrationCredit } from "@/components/nail-illustration-credit";
import { useCloseOnNavigation } from "@/components/overlay-dismissal";
import { useHiddenPosts, postIdentity } from "@/components/post-safety";
import { usePostCaption } from "@/components/post-change-state";
import { PostActions } from "./post-actions";
import { BlockUserButton } from "@/components/block-user-button";
import { SocialTextReportButton } from "@/components/social-text-report-button";
import { SalonReportDialog } from "@/components/salon-report-dialog";
import { ServiceMenu } from "./service-menu";
import { TeamMenu } from "./team-menu";

import { SalonProfilePreferencesPanel } from "@/app/settings/salon-profile-preferences-panel";
import { SalonStatusEditor } from "./salon-status-editor";
import { OperatingHoursQuick } from "./operating-hours-quick";
import { OperatingHoursDisplay } from "./operating-hours-display";
import { SalonWebsiteHome, WebsiteServices, WebsiteTeam } from "./salon-website-home";
import { PostShareButton } from "@/components/post-share-button";
import { WebsitePostEngagement } from "./website-post-engagement";
import type { WebsiteLibraryPhoto } from "./website-photo-feed";
import { SalonWebsiteHeader } from "./salon-website-header";
import websitePageStyles from "./salon-website-header.module.css";
import { DEFAULT_PROFILE_PREFERENCES, type SalonProfilePreferences } from "@/lib/salon-profile-preferences";
import { InspirationAvailability } from "@/components/inspiration-availability";
import {
  createSalonProfileReviewReplyAction,
  createSalonProfileSocialPostAction,
  deleteSalonProfileMediaAction,
  getSalonProfileMediaUploadSessionAction,
  setSalonProfilePublicationAction,
  toggleSalonFollowAction,
  toggleSalonLookSaveAction,
  updateSalonProfileIdentityAction,
  updateSalonProfileIdentityMediaAction,
} from "@/app/salon-profile/actions";
import { PostCommentThread } from "@/app/post-comments/post-comment-thread";
import { ExploreBookButton } from "@/components/explore-account-actions";
import { SavePostButton } from "@/app/saved-post/save-post-button";
import { AuthIntentPrompt } from "@/components/auth-intent-prompt";
import { BeforeAfterCompare } from "@/components/before-after-compare";
import {
  LumiTrustSpark,
} from "@/components/reylumi-trust";
import {
  SALON_PROFILE_ALLOWED_IMAGE_TYPES,
  SALON_PROFILE_IMAGE_LIMITS,
  type SalonProfileMediaKind,
} from "@/lib/salon-profile-media";
import { buildReylumiTrustSummary } from "@/lib/reylumi-trust";
import { mergePublishedItems } from "@/lib/salon-profile-published";
import { searchTextMatches } from "@/lib/search-normalization";
import {
  formatSalonProfileTeamCount,
  formatSalonProfileTeamOverflowLabel,
  getSalonProfileTeamPreview,
} from "@/lib/salon-profile-team";
import type {
  ProfileFeedItem,
  PublicSalonProfileBeautyPost,
  PublicSalonProfileData,
  PublicSalonProfileExperience,
  PublicSalonProfileLook,
  PublicSalonProfileStaff,
  PublicSalonProfileService,
  SalonProfileReadiness,
  SalonProfileSetting,
  SalonProfileViewerCapabilities,
} from "@/types/salon-profile";
import type {
  PostCommentTarget,
  PostCommentViewer,
} from "@/types/post-comments";
import { useRouter, usePathname } from "next/navigation";
import { useRememberedExperience } from "@/lib/use-remembered-experience";
import { createPortal } from "react-dom";
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
  type ButtonHTMLAttributes,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";

const ProfileSalonIdentityContext = createContext({ name: "Salon", href: "", logoUrl: null as string | null });
function ProfilePostIdentity({ item }: { item: ProfileFeedItem }) {
  const salon = useContext(ProfileSalonIdentityContext);
  return <PostIdentity source="salon" salonName={salon.name} salonHref={salon.href} authorName={item.authorName} authorRole={item.authorRole} authorHref={null} />;
}
function ProfileCustomerIdentity({ post }: { post: PublicSalonProfileBeautyPost }) {
  const salon = useContext(ProfileSalonIdentityContext);
  return <PostIdentity source="personal" authorName={post.authorDisplayName} authorHref={`/explore/beauty/${post.profileId}`} salonName={salon.name} salonHref={salon.href} />;
}
function ProfilePostAvatar() {
  const salon = useContext(ProfileSalonIdentityContext);
  const avatar = <Avatar logoUrl={salon.logoUrl} name={salon.name} size="sm" />;
  return salon.href ? <a href={salon.href} aria-label={salon.name} className="shrink-0 rounded-full focus-visible:outline-2 focus-visible:outline-brand-orange">{avatar}</a> : avatar;
}
const ProfilePreferencesContext = createContext<SalonProfilePreferences>(DEFAULT_PROFILE_PREFERENCES);

function ProfileSharePostButton(props: Parameters<typeof PostShareButton>[0]) {
  const preferences = useContext(ProfilePreferencesContext);
  return preferences.allow_sharing ? <PostShareButton {...props} /> : null;
}

function ProfileSavePostButton(props: Parameters<typeof SavePostButton>[0]) {
  const preferences = useContext(ProfilePreferencesContext);
  const pathname=usePathname();
  return preferences.allow_saves || pathname?.startsWith('/explore') ? <SavePostButton {...props} /> : null;
}
function ProfilePostCommentThread(props: Parameters<typeof PostCommentThread>[0]) {
  const preferences = useContext(ProfilePreferencesContext);
  return preferences.allow_comments ? <PostCommentThread {...props} /> : <p className="text-xs text-zinc-500"><WorkspaceText text="Comments are disabled for this salon." /></p>;
}

type SalonProfileViewProps = {
  rewards?: ReactNode;
  capabilities?: SalonProfileViewerCapabilities;
  data: PublicSalonProfileData;
  error?: string;
  manageData?: {
    ownedLookIds?: string[];
    publicHref: string | null;
    readiness: SalonProfileReadiness;
    setting: SalonProfileSetting;
  };
  notice?: string;
};

type TabId =
  | "about"
  | "discover"
  | "experiences"
  | "gallery"
  | "services"
  | "team";

type ProfileExperience = {
  selectedTab: TabId;
  selectedMood: string | null;
  featuredLookId: string | null;
  experienceFilter: "all" | "issues" | "verified" | "good";
  verifiedExperiencesOnly?: boolean;
  visibleTimelineCount: number;
  tabScrollPositions: Record<TabId, number>;
};
function isProfileExperience(value: unknown): value is ProfileExperience {
  if (!value || typeof value !== "object") return false;
  const state = value as ProfileExperience;
  const tabs: TabId[] = ["about", "discover", "experiences", "gallery", "services", "team"];
  return tabs.includes(state.selectedTab)
    && (state.selectedMood === null || (typeof state.selectedMood === "string" && state.selectedMood.length <= 100))
    && (state.featuredLookId === null || (typeof state.featuredLookId === "string" && state.featuredLookId.length <= 100))
    && ["all", "issues", "verified", "good"].includes(state.experienceFilter)
    && Number.isInteger(state.visibleTimelineCount) && state.visibleTimelineCount >= 0 && state.visibleTimelineCount <= 120
    && Boolean(state.tabScrollPositions) && tabs.every(tab => Number.isFinite(state.tabScrollPositions[tab])
      && state.tabScrollPositions[tab] >= 0 && state.tabScrollPositions[tab] <= 10_000_000);
}

type AuthPromptIntent = "follow" | "save";
type ComposerType = "auto" | "look" | "opening" | "update";

type SalonPostRequest = Parameters<typeof createSalonProfileSocialPostAction>[0] & { requestId: string };
type SalonPostReceipt = { input: SalonPostRequest; requestId: string };
function salonPostReceiptScope(viewerId: string, salonId: string) { return `salon:${viewerId}:${salonId}`; }
function readSalonPostReceipt(viewerId: string, salonId: string): SalonPostReceipt | null {
  const receipt = readPublicPostReceipt<SalonPostRequest>(salonPostReceiptScope(viewerId, salonId));
  const optionalText = receipt && [receipt.input.mood, receipt.input.serviceId, receipt.input.staffId, receipt.input.startsAt, receipt.input.title];
  const optionalNumbers = receipt && [receipt.input.durationMinutes, receipt.input.startingPrice];
  if (receipt && (receipt.input.salonId !== salonId || receipt.input.requestId !== receipt.requestId ||
    !(receipt.input.caption === null || typeof receipt.input.caption === "string") ||
    !(receipt.input.imagePath === null || typeof receipt.input.imagePath === "string") ||
    !optionalText?.every(value => value == null || typeof value === "string") ||
    !optionalNumbers?.every(value => value == null || typeof value === "number" && Number.isFinite(value)) ||
    !(receipt.input.bookingCtaEnabled === undefined || typeof receipt.input.bookingCtaEnabled === "boolean") ||
    !(receipt.input.additionalServiceIds === undefined || Array.isArray(receipt.input.additionalServiceIds) && receipt.input.additionalServiceIds.every(value => typeof value === "string")) ||
    ![undefined, "auto", "look", "opening", "update"].includes(receipt.input.contentType))) {
    throw new Error("The saved post confirmation could not be read. Keep this browser session and contact Support before posting it again.");
  }
  return receipt;
}
function salonPostLocalTime(value?: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "";
}
type PendingSalonPost = {
  authorUserId: string;
  caption: string;
  error?: string;
  phase: MediaUploadPhase | "unknown";
  previewUrl: string | null;
  progress: number;
  requestId: string;
  salonId: string;
  title: string;
};
type SalonProfileUploadableKind = Extract<
  SalonProfileMediaKind,
  "cover" | "logo" | "look" | "update"
>;
type BookingContext = {
  startAt?: string | null;
  lookId?: string | null;
  note?: string | null;
  serviceId?: string | null;
  staffId?: string | null;
  title: string;
  updateId?: string | null;
} | null;

type TimelineItem =
  | { id: string; item: ProfileFeedItem; publishedAt: string | null; type: "post" }
  | {
      id: string;
      posts: PublicSalonProfileBeautyPost[];
      publishedAt: string | null;
      type: "shared";
    };

type GalleryItem =
  | {
      id: string;
      imageUrl: string;
      item: ProfileFeedItem;
      publishedAt: string | null;
      title: string;
      type: "feed";
    }
  | {
      id: string;
      imageUrl: string;
      post: PublicSalonProfileBeautyPost;
      publishedAt: string | null;
      title: string;
      type: "beauty";
    };

const TABS: Array<{ id: TabId; label: string }> = [
  { id: "discover", label: "Discover" },
  { id: "gallery", label: "Gallery" },
  { id: "services", label: "Services" },
  { id: "team", label: "Team" },
  { id: "experiences", label: "Experiences" },
  { id: "about", label: "About" },
];

const INITIAL_TIMELINE_ITEM_COUNT = 6;
const TIMELINE_LOAD_STEP = 4;

function tabFromHash(hash: string) {
  const value = hash.replace(/^#/, "");

  if (["reviews","customer-experiences","feedback-good","feedback-issue"].includes(value)) {
    return "experiences";
  }

  if (value === "lumi-trust" || value === "lumi-trust-details") {
    return "experiences";
  }

  return TABS.find((tab) => tab.id === value)?.id ?? null;
}

const EMPTY_CAPABILITIES: SalonProfileViewerCapabilities = {
  canBook: true,
  canCreateContent: false,
  canEditProfile: false,
  canFollow: true,
  canManageContent: false,
  canModerateComments: false,
  canPublish: false,
  canReplyAsSalon: false,
  canViewDraftContent: false,
  currentUserId: null,
  isAuthenticated: false,
  isOwnSalon: false,
};

const acceptedMimeTypes = new Set<string>(SALON_PROFILE_ALLOWED_IMAGE_TYPES);

const mediaConfig: Record<
  SalonProfileMediaKind,
  {
    aspectRatio: number;
    maxHeight: number;
    maxWidth: number;
    targetBytes: number;
  }
> = {
  cover: {
    aspectRatio: 2.4,
    maxHeight: 1000,
    maxWidth: 2400,
    targetBytes: 1.5 * 1024 * 1024,
  },
  logo: {
    aspectRatio: 1,
    maxHeight: 1024,
    maxWidth: 1024,
    targetBytes: 500 * 1024,
  },
  look: {
    aspectRatio: 4 / 5,
    maxHeight: 2000,
    maxWidth: 1600,
    targetBytes: 1.5 * 1024 * 1024,
  },
  review: {
    aspectRatio: 1,
    maxHeight: 1400,
    maxWidth: 1400,
    targetBytes: 900 * 1024,
  },
  staffAvatar: {
    aspectRatio: 1,
    maxHeight: 1024,
    maxWidth: 1024,
    targetBytes: 500 * 1024,
  },
  update: {
    aspectRatio: 1.6,
    maxHeight: 1200,
    maxWidth: 1920,
    targetBytes: 1.5 * 1024 * 1024,
  },
};

function isAuthIntentMessage(message: string | null | undefined) {
  return /sign in/i.test(message ?? "");
}

function postCommentViewer(
  capabilities: SalonProfileViewerCapabilities,
): PostCommentViewer {
  return {
    canModerate: capabilities.canModerateComments,
    canReplyAsSalon: capabilities.canReplyAsSalon,
    isAuthenticated: capabilities.isAuthenticated,
    userId: capabilities.currentUserId,
  };
}

function profileFeedCommentTarget(
  item: ProfileFeedItem,
  title: string,
): PostCommentTarget {
  return {
    salonId: item.salonId,
    salonName: item.salonName,
    sourceId: item.id,
    sourceType:
      item.contentType === "look"
        ? "salon_profile_look"
        : "salon_profile_update",
    title,
  };
}

function beautyPostCommentTarget(
  post: PublicSalonProfileBeautyPost,
  salonId: string,
): PostCommentTarget {
  return {
    profileId: post.profileId,
    salonId,
    sourceId: post.id,
    sourceType: "beauty_post",
    title: post.caption ?? "Beauty post",
  };
}

function postCommentKey(target: Pick<PostCommentTarget, "sourceId" | "sourceType">) {
  return `${target.sourceType}:${target.sourceId}`;
}

function formatMoney(value: number | null) {
  if (value === null) {
    return null;
  }

  return new Intl.NumberFormat("en-US", {
    currency: "USD",
    maximumFractionDigits: value % 1 === 0 ? 0 : 2,
    style: "currency",
  }).format(value);
}

function formatDuration(minutes: number | null) {
  if (!minutes) {
    return null;
  }

  if (minutes < 60) {
    return `${minutes} min`;
  }

  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return remainingMinutes ? `${hours} hr ${remainingMinutes} min` : `${hours} hr`;
}

function formatAddress(profile: PublicSalonProfileData["profile"]) {
  const cityState = [formatCity(profile.city), formatState(profile.state)]
    .filter(Boolean)
    .join(", ");
  const cityLine = [cityState, profile.postalCode].filter(Boolean).join(" ");

  return [
    profile.addressLine1,
    profile.addressLine2,
    cityLine,
    profile.country,
  ]
    .filter(Boolean)
    .join(", ");
}


function formatCity(value: string | null) {
  if (!value) {
    return null;
  }

  return value
    .trim()
    .toLowerCase()
    .replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

function formatState(value: string | null) {
  if (!value) {
    return null;
  }

  return value.trim().length <= 3
    ? value.trim().toUpperCase()
    : formatCity(value);
}

function formatPhone(value: string | null) {
  const digits = value?.replace(/\D/g, "") ?? "";

  if (digits.length === 10) {
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  }

  return value;
}

function normalizeWebsite(value: string | null) {
  if (!value) {
    return null;
  }

  return /^https?:\/\//i.test(value) ? value : `https://${value}`;
}

function displayWebsite(value: string | null) {
  return value?.replace(/^https?:\/\//i, "").replace(/\/$/, "") ?? null;
}

function directionsUrl(address: string) {
  return mapDirectionsUrl(address);
}

function joinMeta(parts: Array<string | null | undefined>) {
  return parts.filter(Boolean).join(" / ");
}

function initialsFor(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
}

function timeAgo(value: string | null) {
  if (!value) {
    return "Just now";
  }

  const date = new Date(value);
  const deltaMs = Date.now() - date.getTime();
  const minutes = Math.max(0, Math.round(deltaMs / 60000));

  if (minutes < 2) {
    return "Just now";
  }

  if (minutes < 60) {
    return `${minutes} min ago`;
  }

  const hours = Math.round(minutes / 60);

  if (hours < 24) {
    return `${hours} hr ago`;
  }

  return new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "short",
  }).format(date);
}

function timestampValue(value: string | null) {
  if (!value) {
    return 0;
  }

  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function beautyPostPublishedAt(post: PublicSalonProfileBeautyPost) {
  return post.publishedAt;
}

function buildTimelineItems(input: {
  beautyPosts: PublicSalonProfileBeautyPost[];
  feedItems: ProfileFeedItem[];
}): TimelineItem[] {
  const postItems: TimelineItem[] = input.feedItems.map((item) => ({
    id: `${item.contentType}-${item.id}`,
    item,
    publishedAt: item.publishedAt,
    type: "post",
  }));
  const sharedItems: TimelineItem[] = input.beautyPosts.map((post) => ({
    id: `shared-${post.id}`,
    posts: [post],
    publishedAt: beautyPostPublishedAt(post),
    type: "shared",
  }));

  return [...postItems, ...sharedItems].sort(
    (left, right) =>
      timestampValue(right.publishedAt) - timestampValue(left.publishedAt),
  );
}

function buildGalleryItems(input: {
  beautyPosts: PublicSalonProfileBeautyPost[];
  feedItems: ProfileFeedItem[];
}): GalleryItem[] {
  const feedImages: GalleryItem[] = input.feedItems
    .filter((item) => Boolean(item.imageUrl))
    .map((item) => ({
      id: `${item.contentType}-${item.id}`,
      imageUrl: item.imageUrl ?? "",
      item,
      publishedAt: item.publishedAt,
      title: item.title,
      type: "feed",
    }));
  const beautyImages: GalleryItem[] = input.beautyPosts.flatMap((post) =>
    post.media
      .filter((media) => Boolean(media.url))
      .map((media) => ({
        id: `beauty-${post.id}-${media.id}`,
        imageUrl: media.url ?? "",
        post,
        publishedAt: beautyPostPublishedAt(post),
        title: post.caption ?? `Shared by ${post.authorDisplayName}`,
        type: "beauty",
      })),
  );

  return [...feedImages, ...beautyImages].sort(
    (left, right) =>
      timestampValue(right.publishedAt) - timestampValue(left.publishedAt),
  );
}

function imageFallbackClass(seed: string) {
  const variants = [
    "bg-[linear-gradient(135deg,#f8fafc,#e0f2fe_48%,#fef3c7)]",
    "bg-[linear-gradient(135deg,#f9fafb,#dcfce7_46%,#fce7f3)]",
    "bg-[linear-gradient(135deg,#fafafa,#e0e7ff_44%,#fee2e2)]",
    "bg-[linear-gradient(135deg,#f7fee7,#f5f5f5_48%,#cffafe)]",
  ];
  const index = seed
    .split("")
    .reduce((total, letter) => total + letter.charCodeAt(0), 0);

  return variants[index % variants.length];
}

function encodeStoragePath(path: string) {
  return path.split("/").map(encodeURIComponent).join("/");
}

function readImage(file: File) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();

    image.onload = () => {
      URL.revokeObjectURL(url);
      if (image.naturalWidth * image.naturalHeight > 40_000_000) { reject(new Error("Choose an image smaller than 40 megapixels.")); return; }
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Image could not be read."));
    };
    image.src = url;
  });
}

async function processImage(file: File, kind: SalonProfileMediaKind) {
  const image = await readImage(file);
  const config = mediaConfig[kind];
  const sourceAspect = image.naturalWidth / image.naturalHeight;
  const cropWidth =
    sourceAspect > config.aspectRatio
      ? image.naturalHeight * config.aspectRatio
      : image.naturalWidth;
  const cropHeight =
    sourceAspect > config.aspectRatio
      ? image.naturalHeight
      : image.naturalWidth / config.aspectRatio;
  const sx = Math.max(0, (image.naturalWidth - cropWidth) / 2);
  const sy = Math.max(0, (image.naturalHeight - cropHeight) / 2);
  const outputWidth = Math.min(config.maxWidth, Math.round(cropWidth));
  const outputHeight = Math.min(
    config.maxHeight,
    Math.round(outputWidth / config.aspectRatio),
  );
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");

  if (!context) {
    throw new Error("Image processor is not available.");
  }

  canvas.width = outputWidth;
  canvas.height = outputHeight;
  context.drawImage(
    image,
    sx,
    sy,
    cropWidth,
    cropHeight,
    0,
    0,
    outputWidth,
    outputHeight,
  );

  const compressed = await compressImageCanvas(canvas);
  const blob = compressed.blob;

  return new File([blob], `${kind}-${crypto.randomUUID()}.webp`, {
    type: "image/webp",
  });
}

function uploadToSupabase(input: {
  accessToken: string;
  anonKey: string;
  blob: File;
  bucket: string;
  onProgress: (value: number) => void;
  path: string;
  supabaseUrl: string;
}) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const objectUrl = `${input.supabaseUrl.replace(/\/$/, "")}/storage/v1/object/${encodeURIComponent(
      input.bucket,
    )}/${encodeStoragePath(input.path)}`;

    xhr.open("POST", objectUrl);
    xhr.timeout = 120_000;
    xhr.setRequestHeader("Authorization", `Bearer ${input.accessToken}`);
    xhr.setRequestHeader("apikey", input.anonKey);
    xhr.setRequestHeader("Content-Type", input.blob.type);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        input.onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        input.onProgress(100);
        resolve();
        return;
      }

      reject(new Error(xhr.responseText || "Upload failed."));
    };
    xhr.onerror = () => reject(new Error("Upload failed."));
    xhr.ontimeout = () => reject(new Error("Upload timed out. Check your connection and try again."));
    xhr.onabort = () => reject(new Error("Upload cancelled."));
    xhr.send(input.blob);
  });
}

async function processAndUploadImage(input: {
  file: File;
  intent: "content" | "identity";
  kind: SalonProfileUploadableKind;
  onProgress: (value: number) => void;
  onPhase?: (phase: MediaUploadPhase) => void;
  onReserved?: (path: string) => void;
  salonId?: string;
}) {
  if (!acceptedMimeTypes.has(input.file.type)) {
    throw new Error("Use a JPEG, PNG, or WebP image.");
  }

  if (input.file.size > SALON_PROFILE_IMAGE_LIMITS[input.kind]) {
    throw new Error("That image is too large.");
  }

  input.onPhase?.("preparing");
  const processed = await processImage(input.file, input.kind);
  const session = await getSalonProfileMediaUploadSessionAction(
    input.intent,
    input.kind,
    undefined,
    input.salonId,
  );
  input.onReserved?.(session.objectPath ?? session.path);

  input.onPhase?.("uploading");
  await uploadToSupabase({
    accessToken: session.accessToken,
    anonKey: session.anonKey,
    blob: processed,
    bucket: session.bucket,
    onProgress: (value) => {
      input.onProgress(value);
      if (value >= 100) input.onPhase?.("confirming");
    },
    path: session.path,
    supabaseUrl: session.supabaseUrl,
  });

  return session.objectPath ?? session.path;
}

function EmptyState({
  children,
  title,
}: {
  children: ReactNode;
  title: string;
}) {
  return (
    <div className="border-dashed border-zinc-200 bg-white/85 p-8 text-center rounded-none border-0 shadow-none">
      <h3 className="text-lg font-semibold text-zinc-950"><WorkspaceText text={title} /></h3>
      <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-zinc-600">
        {children}
      </p>
    </div>
  );
}

function Button({
  children,
  className = "",
  variant = "secondary",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "subtle" | "brand";
}) {
  const { pending: formPending } = useFormStatus();
  const pending = props.type === "submit" && formPending;
  const styles = {
    brand: "bg-brand-orange text-white hover:bg-brand-orange-hover disabled:bg-brand-orange/50",
    primary:
      "bg-zinc-950 text-white hover:bg-zinc-800 disabled:bg-zinc-400",
    secondary:
      "border border-zinc-300 bg-white text-zinc-950 hover:bg-zinc-50 disabled:text-zinc-400",
    subtle: "text-zinc-700 hover:bg-zinc-100 disabled:text-zinc-400",
  };

  return (
    <button
      className={[
        "inline-flex min-h-10 items-center justify-center rounded-xl px-4 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-950 disabled:cursor-not-allowed",
        styles[variant],
        className,
      ].join(" ")}
      type="button"
      {...props}
      disabled={props.disabled || pending}
      aria-busy={pending || props["aria-busy"]}
    >
      <ActionFeedback pending={pending} pendingLabel="Saving…">{children}</ActionFeedback>
    </button>
  );
}

type TimelineActionIconName =
  | "book"
  | "comment"
  | "love"
  | "open"
  | "share"
  | "timeline";

function TimelineActionIcon({ name }: { name: TimelineActionIconName }) {
  const common = {
    "aria-hidden": true,
    className: "h-4 w-4 shrink-0",
    fill: "none",
    stroke: "currentColor",
    strokeLinecap: "round",
    strokeLinejoin: "round",
    strokeWidth: 2,
    viewBox: "0 0 24 24",
  } as const;

  if (name === "book") {
    return (
      <svg {...common}>
        <path d="M8 2v4" />
        <path d="M16 2v4" />
        <path d="M3.5 9h17" />
        <path d="M5 4h14a2 2 0 0 1 2 2v13a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a2 2 0 0 1 2-2Z" />
        <path d="m9 15 2 2 4-5" />
      </svg>
    );
  }

  if (name === "comment") {
    return (
      <svg {...common}>
        <path d="M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4Z" />
      </svg>
    );
  }

  if (name === "love") {
    return (
      <svg {...common}>
        <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.6l-1-1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8Z" />
      </svg>
    );
  }

  if (name === "open") {
    return (
      <svg {...common}>
        <path d="M15 3h6v6" />
        <path d="M10 14 21 3" />
        <path d="M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5" />
      </svg>
    );
  }

  if (name === "timeline") {
    return (
      <svg {...common}>
        <path d="M4 6h16" />
        <path d="M4 12h16" />
        <path d="M4 18h10" />
      </svg>
    );
  }

  return (
    <svg {...common}>
      <path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7" />
      <path d="m16 6-4-4-4 4" />
      <path d="M12 2v14" />
    </svg>
  );
}

function TimelineActionButton({
  active = false,
  children,
  className = "",
  icon,
  tone = "default",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  active?: boolean;
  icon: TimelineActionIconName;
  tone?: "default" | "primary";
}) {
  const preferences = useContext(ProfilePreferencesContext);
  if ((icon === "comment" && !preferences.allow_comments) || (icon === "share" && !preferences.allow_sharing) || (icon === "love" && !preferences.allow_saves)) return null;
  return (
    <button
      className={[
        "inline-flex min-h-11 min-w-11 max-w-full flex-none items-center justify-center gap-1.5 px-2 py-2 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-zinc-950 disabled:cursor-not-allowed disabled:text-zinc-400",
        tone === "primary"
          ? "text-brand-orange hover:bg-brand-orange-soft hover:text-brand-orange"
          : "text-zinc-600 hover:bg-zinc-50 hover:text-zinc-950",
        active ? "bg-zinc-50 text-zinc-950" : "",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      type="button"
      {...props}
    >
      <TimelineActionIcon name={icon} />
      <span className="min-w-0 whitespace-normal break-words">{children}</span>
    </button>
  );
}

function LookImage({
  imageUrl,
  title,
  className,
}: {
  className: string;
  imageUrl: string | null;
  title: string;
}) {
  const __vt = useWorkspaceTranslation();

  if (imageUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        alt={__vt(`${title} nail look`)}
        className={`${className} object-cover`}
        src={imageUrl}
      />
    );
  }

  return (
    <div
      aria-label={__vt(`${title} visual fallback`)}
      className={`${className} ${imageFallbackClass(title)} grid place-items-center overflow-hidden`}
      role="img"
    >
      <span className="max-w-40 text-center text-sm font-semibold text-zinc-700">
        <WorkspaceText text={title} />
      </span>
    </div>
  );
}

function CaptionWithHashtags({ text }: { text: string }) {
  const parts = text.split(/(#[\p{L}\p{N}_-]+)/gu);

  return (
    <>
      {parts.map((part, index) => {
        if (!part.startsWith("#") || part.length < 2) {
          return <span key={`${part}-${index}`}>{part}</span>;
        }

        const tag = part.slice(1).toLowerCase();

        return (
          <a
            className="font-semibold text-zinc-950 underline-offset-4 hover:underline"
            href={`/explore?q=${encodeURIComponent(`#${tag}`)}`}
            key={`${part}-${index}`}
          >
            {part}
          </a>
        );
      })}
    </>
  );
}

function normalizeSuggestionToken(value: string) {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function hashtagSuggestionsForServices(
  caption: string,
  services: PublicSalonProfileService[],
) {
  const hashtags = Array.from(caption.matchAll(/#([a-z0-9_-]{2,48})/gi)).map(
    (match) => normalizeSuggestionToken(match[1] ?? ""),
  );

  if (hashtags.length === 0) {
    return null;
  }

  for (const tag of hashtags) {
    const service = services.find((candidate) => {
      const serviceName = normalizeSuggestionToken(candidate.name);
      const category = normalizeSuggestionToken(candidate.category ?? "");

      return tag === serviceName || tag === category;
    });

    if (service) {
      return { hashtag: tag, service };
    }
  }

  return null;
}

function SalonCover({
  coverImageUrl,
  name,
}: {
  coverImageUrl: string | null;
  name: string;
}) {
  const __vt = useWorkspaceTranslation();

  if (coverImageUrl) {
    return (
      <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        alt={__vt(isDefaultNailImage(coverImageUrl) ? "AI-generated beauty-service illustration" : `${name} salon cover`)}
        className="absolute inset-0 h-full w-full object-cover"
        src={coverImageUrl}
      />
      <NailIllustrationCredit imageUrl={coverImageUrl} className="absolute right-3 top-3 z-20" />
      </>
    );
  }

  return (
    <div
      aria-label={__vt(`${name} cover fallback`)}
      className="absolute inset-0 bg-[linear-gradient(135deg,#f8fafc,#d1fae5_45%,#fef9c3)]"
      role="img"
    />
  );
}

function MediaApplyButton({
  className = "",
  iconOnly = false,
  kind,
  label,
  salonId,
}: {
  className?: string;
  iconOnly?: boolean;
  kind: "cover" | "logo";
  label: string;
  salonId: string;
}) {
  const __vt = useWorkspaceTranslation();

  const router = useRouter();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");

  async function onFile(file: File | null) {
    if (!file || busy) {
      return;
    }

    setBusy(true);
    setError("");
    setProgress(0);

    try {
      const path = await processAndUploadImage({
        file,
        intent: "identity",
        kind,
        onProgress: setProgress,
      });
      const result = await updateSalonProfileIdentityMediaAction({
        kind,
        path,
        salonId,
      });

      if (result.error) {
        setError(result.error);
        return;
      }

      router.refresh();
    } catch (uploadError) {
      setError(
        uploadError instanceof Error
          ? uploadError.message
          : "Profile image could not be updated.",
      );
    } finally {
      setBusy(false);
      setProgress(0);
      if (inputRef.current) {
        inputRef.current.value = "";
      }
    }
  }

  if (iconOnly) {
    return (
      <span className="inline-grid gap-1">
        <input
          accept={SALON_PROFILE_ALLOWED_IMAGE_TYPES.join(",")}
          className="sr-only"
          onChange={(event) => void onFile(event.currentTarget.files?.[0] ?? null)}
          ref={inputRef}
          type="file"
        />
        <button
          aria-label={__vt(label)}
          className={[
            "inline-flex min-h-10 w-10 items-center justify-center rounded-full bg-transparent p-0 text-zinc-950/55 transition hover:text-zinc-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-950 disabled:cursor-not-allowed disabled:opacity-50",
            className,
          ].join(" ")}
          disabled={busy}
          onClick={() => inputRef.current?.click()}
          title={__vt(busy ? `Applying ${progress}%` : label)}
          type="button"
        >
          <svg
            aria-hidden="true"
            className="h-5 w-5 sm:h-6 sm:w-6"
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.8"
            viewBox="0 0 24 24"
          >
            <path d="M14.5 4 16 6h3a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h3l1.5-2z" />
            <circle cx="12" cy="13" r="3" />
          </svg>
          <span className="sr-only">
            <WorkspaceText text={busy ? `Applying ${progress}%` : label} />
          </span>
        </button>
        {error ? <span className="text-xs text-red-700"><WorkspaceText text={error} /></span> : null}
      </span>
    );
  }

  return (
    <span className="inline-grid gap-1">
      <input
        accept={SALON_PROFILE_ALLOWED_IMAGE_TYPES.join(",")}
        className="sr-only"
        onChange={(event) => void onFile(event.currentTarget.files?.[0] ?? null)}
        ref={inputRef}
        type="file"
      />
      <Button
        aria-label={__vt(label)}
        className={className}
        disabled={busy}
        onClick={() => inputRef.current?.click()}
        title={__vt(busy ? `Applying ${progress}%` : label)}
        variant="secondary"
      >
        <WorkspaceText text={busy ? `Applying ${progress}%` : label} />
      </Button>
      {error ? <span className="text-xs text-red-700"><WorkspaceText text={error} /></span> : null}
    </span>
  );
}

const subscribeToModalMount = () => () => {};
const getModalClientSnapshot = () => true;
const getModalServerSnapshot = () => false;

function Modal({
  bodyClassName = "",
  children,
  footer,
  initialFocusRef,
  onClose,
  panelClassName = "",
  title,
}: {
  bodyClassName?: string;
  children: ReactNode;
  footer?: ReactNode;
  initialFocusRef?: { current: HTMLElement | null };
  onClose: () => void;
  panelClassName?: string;
  title: string;
}) {
  const __vt = useWorkspaceTranslation();

  // Navigation resets local owner state; the explicit close action may update a URL or ask about a draft.
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const latestOnCloseRef = useRef(onClose);
  const previousActiveElementRef = useRef<Element | null>(null);
  const titleId = useId();
  const mounted = useSyncExternalStore(
    subscribeToModalMount,
    getModalClientSnapshot,
    getModalServerSnapshot,
  );

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  useEffect(() => {
    if (!mounted) return;
    const viewport = window.visualViewport;
    if (!viewport) return;
    function fitVisibleViewport() {
      if (!overlayRef.current || !viewport) return;
      overlayRef.current.style.height = `${viewport.height}px`;
      overlayRef.current.style.top = `${viewport.offsetTop}px`;
    }
    fitVisibleViewport();
    viewport.addEventListener("resize", fitVisibleViewport);
    viewport.addEventListener("scroll", fitVisibleViewport);
    return () => {
      viewport.removeEventListener("resize", fitVisibleViewport);
      viewport.removeEventListener("scroll", fitVisibleViewport);
    };
  }, [mounted]);

  useEffect(() => {
    latestOnCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!mounted) return;
    previousActiveElementRef.current = document.activeElement;
    const target = initialFocusRef?.current ?? dialogRef.current;

    target?.focus({ preventScroll: true });

    return () => {
      const previousActiveElement = previousActiveElementRef.current;

      if (previousActiveElement instanceof HTMLElement) {
        previousActiveElement.focus({ preventScroll: true });
      }
    };
  }, [initialFocusRef, mounted]);

  function onDialogKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      latestOnCloseRef.current();
      return;
    }

    if (event.key !== "Tab" || !dialogRef.current) {
      return;
    }

    const focusableElements = Array.from(
      dialogRef.current.querySelectorAll<HTMLElement>(
        [
          "a[href]",
          "button:not([disabled])",
          "textarea:not([disabled])",
          "input:not([disabled])",
          "select:not([disabled])",
          "[tabindex]:not([tabindex='-1'])",
        ].join(","),
      ),
    ).filter((element) => element.offsetParent !== null);

    if (focusableElements.length === 0) {
      event.preventDefault();
      dialogRef.current.focus({ preventScroll: true });
      return;
    }

    const firstElement = focusableElements[0];
    const lastElement = focusableElements[focusableElements.length - 1];

    if (event.shiftKey && document.activeElement === firstElement) {
      event.preventDefault();
      lastElement.focus({ preventScroll: true });
    } else if (!event.shiftKey && document.activeElement === lastElement) {
      event.preventDefault();
      firstElement.focus({ preventScroll: true });
    }
  }

  return mounted ? createPortal(
    <div
      aria-labelledby={titleId}
      aria-modal="true"
      className="fixed inset-0 z-[100] grid h-[100dvh] min-h-0 min-w-0 overflow-hidden bg-zinc-950/45 p-0 backdrop-blur-sm sm:p-5"
      onKeyDown={onDialogKeyDown}
      ref={overlayRef}
      role="dialog"
    >
      <button
        aria-label={__vt("Close dialog backdrop")}
        className="absolute inset-0 cursor-default"
        onClick={onClose}
        type="button"
      />
      <div
        className={[
          "relative mt-auto grid max-h-full min-h-0 min-w-0 w-full grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:m-auto sm:max-h-[min(92dvh,900px)] sm:max-w-2xl sm:rounded-2xl",
          panelClassName,
        ].join(" ")}
        ref={dialogRef}
        tabIndex={-1}
      >
        <div className="z-10 flex min-h-14 items-center justify-between gap-3 border-b border-zinc-200 bg-white px-4 sm:px-5">
          <h2 className="min-w-0 text-base font-semibold text-zinc-950" id={titleId}>
            <WorkspaceText text={title} />
          </h2>
          <button
            aria-label={__vt("Close")}
            className="grid h-9 w-9 place-items-center rounded-full border border-zinc-200 text-sm text-zinc-700 transition hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-950"
            onClick={onClose}
            type="button"
          >
            x
          </button>
        </div>
        <div className={["min-h-0 min-w-0 overscroll-contain overflow-x-hidden overflow-y-auto p-4 sm:p-5", bodyClassName].join(" ")}>
          {children}
        </div>
        {footer ? (
          <div className="z-10 border-t border-zinc-200 bg-white px-4 py-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] sm:px-5 sm:py-4">
            {footer}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  ) : null;
}

function ProfileEditor({
  onClose,
  setting,
}: {
  onClose: () => void;
  setting: SalonProfileSetting;
}) {
  const __vt = useWorkspaceTranslation();

  const [businessName, setBusinessName] = useState(setting.business_name);
  const [tagline, setTagline] = useState(setting.public_profile_tagline ?? "");
  const [description, setDescription] = useState(
    setting.business_description ?? "",
  );

  return (
    <Modal onClose={onClose} title={__vt("Edit profile")}>
      <form action={updateSalonProfileIdentityAction} className="grid gap-4">
        <input name="salon_id" type="hidden" value={setting.salon_id} />
        <div className="border-zinc-200 bg-zinc-50 p-4 rounded-none border-0 shadow-none">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-zinc-500">
            <WorkspaceText text="Live preview" />
          </p>
          <h3 className="mt-3 text-2xl font-semibold text-zinc-950">
            <WorkspaceText text={businessName || "Salon name"} />
          </h3>
          {description ? (
            <p className="mt-2 text-sm leading-6 text-zinc-600">
              {description}
            </p>
          ) : null}
          <div className="mt-4 flex flex-wrap gap-2">
            <MediaApplyButton
              className="min-h-9 px-3 text-xs"
              kind="logo"
              label={__vt("Change logo")}
              salonId={setting.salon_id}
            />
            <MediaApplyButton
              className="min-h-9 px-3 text-xs"
              kind="cover"
              label={__vt("Change cover")}
              salonId={setting.salon_id}
            />
          </div>
        </div>
        <label className="grid gap-2">
          <span className="text-sm font-semibold text-zinc-800">
            <WorkspaceText text="Public salon name" />
          </span>
          <input
            className="min-h-11 rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-950 outline-none transition focus:border-zinc-950"
            name="business_name"
            onChange={(event) => setBusinessName(event.currentTarget.value)}
            required
            type="text"
            value={businessName}
          />
        </label>
        <label className="grid gap-2">
          <span className="text-sm font-semibold text-zinc-800"><WorkspaceText text="Tagline" /></span>
          <input
            className="min-h-11 rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-950 outline-none transition focus:border-zinc-950"
            name="public_profile_tagline"
            onChange={(event) => setTagline(event.currentTarget.value)}
            type="text"
            value={tagline}
          />
        </label>
        <label className="grid gap-2">
          <span className="text-sm font-semibold text-zinc-800">
            <WorkspaceText text="Short description" />
          </span>
          <textarea
            className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm leading-6 text-zinc-950 outline-none transition focus:border-zinc-950"
            name="business_description"
            onChange={(event) => setDescription(event.currentTarget.value)}
            rows={3}
            value={description}
          />
        </label>
        <TextArea
          defaultValue={setting.public_profile_story}
          label={__vt("Story")}
          name="public_profile_story"
          rows={4}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field defaultValue={setting.phone} label={__vt("Phone")} name="phone" />
          <Field defaultValue={setting.email} label={__vt("Email")} name="email" />
        </div>
        <Field defaultValue={setting.website} label={__vt("Website")} name="website" />
        <div className="grid gap-4 sm:grid-cols-2">
          <AddressAutocomplete defaultValue={setting.address_line1} label={__vt("Address line 1")} />
          <Field
            defaultValue={setting.address_line2}
            label={__vt("Address line 2")}
            name="address_line2"
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field defaultValue={setting.city} label={__vt("City")} name="city" />
          <Field defaultValue={setting.state} label={__vt("State")} name="state" />
          <Field
            defaultValue={setting.postal_code}
            label={__vt("ZIP")}
            name="postal_code"
          />
        </div>
        <Field defaultValue={setting.country} label={__vt("Country")} name="country" />
        <div className="flex flex-col gap-2 border-t border-zinc-200 pt-4 sm:flex-row sm:justify-end">
          <Button className="w-full sm:w-auto" onClick={onClose} variant="secondary">
            <WorkspaceText text="Cancel" />
          </Button>
          <Button className="w-full sm:w-auto" type="submit" variant="primary">
            <WorkspaceText text="Save changes" />
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function Field({
  defaultValue,
  label,
  name,
  required,
  type,
}: {
  defaultValue?: string | number | null;
  label: string;
  name: string;
  required?: boolean;
  type?: string;
}) {
  return (
    <label className="grid gap-2">
      <span className="text-sm font-semibold text-zinc-800"><WorkspaceText text={label} /></span>
      <input
        className="min-h-11 rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-950 outline-none transition focus:border-zinc-950"
        defaultValue={defaultValue ?? ""}
        name={name}
        required={required}
        type={type ?? (name === "phone" ? "tel" : name === "email" ? "email" : "text")}
        inputMode={name === "phone" ? "tel" : type === "number" ? "decimal" : undefined}
      />
    </label>
  );
}

function TextArea({
  defaultValue,
  label,
  name,
  rows = 3,
}: {
  defaultValue?: string | null;
  label: string;
  name: string;
  rows?: number;
}) {
  return (
    <label className="grid gap-2">
      <span className="text-sm font-semibold text-zinc-800"><WorkspaceText text={label} /></span>
      <textarea
        className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm leading-6 text-zinc-950 outline-none transition focus:border-zinc-950"
        defaultValue={defaultValue ?? ""}
        name={name}
        rows={rows}
      />
    </label>
  );
}

function ComposerCard({
  logoUrl,
  name,
  onOpen,
}: {
  logoUrl: string | null;
  name: string;
  onOpen: (type: ComposerType) => void;
}) {
  const __vt = useWorkspaceTranslation();

  return (
    <section className="flex min-w-0 items-center gap-3 border-zinc-200/80 bg-white p-3 sm:p-4 rounded-none border-0 shadow-none">
      <Avatar logoUrl={logoUrl} name={name} size="md" />
      <button className="min-h-12 min-w-0 flex-1 rounded-full bg-zinc-100 px-4 text-left text-sm text-zinc-500 transition hover:bg-zinc-200/70 focus-visible:outline-2 focus-visible:outline-brand-orange" onClick={() => onOpen("auto")} type="button">
        <WorkspaceText text="Share something with your customers…" />
      </button>
      <button aria-label={__vt("Create a photo post")} title={__vt("Add a photo")} className="grid size-12 shrink-0 place-items-center rounded-full text-brand-orange transition hover:bg-brand-orange-soft focus-visible:outline-2 focus-visible:outline-brand-orange" onClick={() => onOpen("look")} type="button">
        <PostPhotoIcon />
      </button>
    </section>
  );
}

function PostPhotoIcon() {
  return <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="4" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="m3 17 5-5 4 4 4-6 5 7" /></svg>;
}

function PostSuggestionField({ label, placeholder, options, value, onChange, allowCustom = false }: {
  label: string; placeholder: string; options: { id: string; label: string }[];
  value: string; onChange: (id: string) => void; allowCustom?: boolean;
}) {
  const __vt = useWorkspaceTranslation();

  const id = useId();
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(0);
  const selected = options.find((option) => option.id === value);
  const matches = query.trim() ? options.filter((option) => searchTextMatches([option.label], query)).slice(0, 6) : [];
  const open = focused && matches.length > 0;
  function choose(option: { id: string; label: string }) { onChange(option.id); setQuery(""); setFocused(false); }
  return <div className="relative min-w-0">
    <label className="mb-1.5 block text-xs font-medium text-zinc-600" htmlFor={id}><WorkspaceText text={label} /></label>
    <input id={id} role="combobox" aria-autocomplete="list" aria-expanded={open} aria-controls={`${id}-suggestions`} aria-activedescendant={open ? `${id}-option-${Math.min(active, matches.length - 1)}` : undefined} autoComplete="off"
      className="min-h-11 w-full min-w-0 rounded-xl border border-zinc-200 bg-white px-3 text-base outline-none focus:border-brand-orange focus:ring-2 focus:ring-brand-orange/10"
      placeholder={__vt(placeholder)} value={selected?.label ?? (allowCustom ? value : query)}
      onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
      onChange={(event) => { onChange(allowCustom ? event.currentTarget.value : ""); setQuery(event.currentTarget.value); setActive(0); setFocused(true); }}
      onKeyDown={(event) => {
        if (event.key === "Escape") { setFocused(false); return; }
        if (!open) return;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setActive((current) => (current + (event.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length); }
        if (event.key === "Enter") { event.preventDefault(); choose(matches[Math.min(active, matches.length - 1)]); }
      }} />
    {open ? <ul id={`${id}-suggestions`} role="listbox" className="mt-1 overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-sm">
      {matches.map((option, index) => <li id={`${id}-option-${index}`} key={option.id} role="option" aria-selected={index === active}>
        <button type="button" tabIndex={-1} onMouseDown={(event) => event.preventDefault()} onClick={() => choose(option)} className={`w-full px-3 py-2.5 text-left text-sm ${index === active ? "bg-brand-orange-soft text-zinc-900" : "hover:bg-zinc-50"}`}><WorkspaceText text={option.label} /></button>
      </li>)}
    </ul> : null}
    {!allowCustom && focused && query.trim() && !matches.length ? <p className="mt-1 text-xs text-zinc-500"><WorkspaceText text="No matching options. You can leave this optional field empty." /></p> : null}
  </div>;
}

function PendingSalonPostCard({ pending, onResume }: {
  pending: PendingSalonPost;
  onResume: () => void;
}) {
  const unknown = pending.phase === "unknown";
  const label = unknown ? "Post confirmation interrupted" : pending.phase === "preparing" ? "Preparing your photo…"
    : pending.phase === "uploading" ? "Uploading your photo…" : pending.previewUrl ? "Checking your photo and finishing your post…" : "Finishing your post…";
  return <article className="overflow-hidden rounded-2xl border border-brand-orange/30 bg-white p-4" data-salon-post-request={pending.requestId}>
    <div className="flex items-start justify-between gap-3"><div><p className="font-semibold text-zinc-950"><WorkspaceText text={label} /></p>
      <p className="mt-1 text-xs text-zinc-500"><WorkspaceText text="Only you can see this preview. It is not a published post." /></p></div>
      <button className="shrink-0 rounded-lg border border-zinc-200 px-3 py-2 text-xs font-semibold" type="button" onClick={onResume}><WorkspaceText text={unknown ? "Check & retry" : "View progress"} /></button></div>
    {pending.previewUrl ? <div className="mt-3 overflow-hidden rounded-xl bg-zinc-50">{/* eslint-disable-next-line @next/next/no-img-element */}
      <img alt="" className="max-h-64 w-full object-contain" src={pending.previewUrl} /></div> : null}
    {unknown && !pending.previewUrl ? <p className="mt-3 rounded-xl bg-zinc-50 p-3 text-xs text-zinc-600"><WorkspaceText text="A saved submission is waiting for confirmation. Its photo preview is not stored in this browser receipt." /></p> : null}
    {pending.title ? <p className="mt-3 font-semibold text-zinc-900">{pending.title}</p> : null}
    {pending.caption ? <p className="mt-2 whitespace-pre-wrap text-sm text-zinc-700">{pending.caption}</p> : null}
    <div className="mt-3" aria-live="polite">{unknown ? <p className="text-sm text-amber-800"><WorkspaceText text="We could not confirm the result. Retry to check this same submission before changing or posting it again." /></p>
      : <MediaUploadProgress phase={pending.phase as MediaUploadPhase} progress={pending.progress} />}</div>
  </article>;
}

function ComposerModal({
  data,
  initialType,
  initialReceipt,
  isCurrent,
  onClose,
  onPendingChange,
  onPresentedChange,
  onPosted,
  presented,
  viewerId,
}: {
  data: PublicSalonProfileData;
  initialType: ComposerType;
  initialReceipt?: SalonPostReceipt | null;
  isCurrent: () => boolean;
  onClose: () => void;
  onPendingChange: (pending: PendingSalonPost | null, requestId: string) => void;
  onPresentedChange: (presented: boolean) => void;
  onPosted: (result: { post: ProfileFeedItem; look: PublicSalonProfileLook | null }) => void;
  presented: boolean;
  viewerId: string;
}) {
  const __vt = useWorkspaceTranslation();

  const captionRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const formId = useId();
  const restored = initialReceipt?.input;
  const receiptScope = salonPostReceiptScope(viewerId, data.profile.salonId);
  const [caption, setCaption] = useState(restored?.caption ?? "");
  const [additionalServiceIds, setAdditionalServiceIds] = useState<string[]>(restored?.additionalServiceIds ?? []);
  const [bookingCtaEnabled, setBookingCtaEnabled] = useState(restored?.bookingCtaEnabled ?? true);
  const [contentType, setContentType] = useState<ComposerType>(restored?.contentType ?? initialType);
  const [durationMinutes, setDurationMinutes] = useState(restored?.durationMinutes == null ? "" : String(restored.durationMinutes));
  const [file, setFile] = useState<File | null>(null);
  const [stagedImagePath, setStagedImagePath] = useState<string | null>(restored?.imagePath ?? null);
  const [mediaVersion, setMediaVersion] = useState(0);
  const [mood, setMood] = useState(restored?.mood ?? "");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [serviceId, setServiceId] = useState(restored?.serviceId ?? "");
  const [staffId, setStaffId] = useState(restored?.staffId ?? "");
  const [startsAt, setStartsAt] = useState(salonPostLocalTime(restored?.startsAt));
  const [startingPrice, setStartingPrice] = useState(restored?.startingPrice == null ? "" : String(restored.startingPrice));
  const [title, setTitle] = useState(restored?.title ?? "");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [uncertain, setUncertain] = useState(Boolean(initialReceipt));
  const hasPhoto = Boolean(file || stagedImagePath);
  const photoPermission = usePublicPhotoProcessingPermission(JSON.stringify([receiptScope, mediaVersion, contentType]));
  const [mediaPhase, setMediaPhase] = useState<MediaUploadPhase>("preparing");
  const submitBusy = useRef(false);
  const attempt = useRef<{
    file: File | null;
    imagePath: string | null;
    mediaVersion: number;
    request: SalonPostRequest | null;
    requestId: string;
    signature: string;
    unknown: boolean;
  } | null>(initialReceipt ? { file: null, imagePath: restored?.imagePath ?? null, mediaVersion: 0,
    request: initialReceipt.input, requestId: initialReceipt.requestId, signature: "", unknown: true } : null);
  const isDirty = Boolean(
    caption.trim() ||
      file ||
      stagedImagePath ||
      title.trim() ||
      serviceId ||
      additionalServiceIds.length > 0 ||
      staffId ||
      startsAt ||
      mood ||
      durationMinutes ||
      startingPrice,
  );
  useTransientOverlay(requestClose, presented);

  useEffect(() => {
    captionRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (contentType === "opening") {
      queueMicrotask(() => {
        setBookingCtaEnabled(true);
      });
    }
  }, [contentType]);

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  function acceptFile(nextFile: File | null) {
    setError("");

    if (!nextFile) {
      return;
    }

    if (!acceptedMimeTypes.has(nextFile.type)) {
      setError("Use a JPEG, PNG, or WebP image.");
      return;
    }

    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }

    setFile(nextFile);
    photoPermission.reset();
    setStagedImagePath(null);
    setMediaVersion((value) => value + 1);
    setPreviewUrl(URL.createObjectURL(nextFile));
  }

  function resizeCaptionTextarea() {
    const textarea = captionRef.current;

    if (!textarea) {
      return;
    }

    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 220)}px`;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitBusy.current || !isCurrent() || !viewerId) return;
    setError("");

    const resolvedType =
      contentType === "auto" ? (file || stagedImagePath ? "look" : "update") : contentType;

    if (resolvedType === "opening" && !caption.trim()) {
      setError("Write a short opening message before sharing.");
      return;
    }

    if (!caption.trim() && !file && !stagedImagePath && resolvedType !== "opening") {
      setError("Write a caption or choose an image before posting.");
      return;
    }

    if (resolvedType === "look" && !file && !stagedImagePath) {
      setError("Choose an image for a look post.");
      return;
    }
    const photoProcessingConsent = hasPhoto ? photoPermission.consent : undefined;
    // A frozen unknown request must reach the server's completed-receipt lookup
    // unchanged, including legacy requests that never carried this permission.
    if (!attempt.current?.unknown && hasPhoto && !photoProcessingConsent) {
      setError(PUBLIC_PHOTO_PROCESSING_DECLINE_NOTICE);
      return;
    }

    const signature = JSON.stringify({ additionalServiceIds, bookingCtaEnabled, caption, contentType: resolvedType,
      durationMinutes, mood, serviceId, staffId, startsAt, startingPrice, title,
      ...(photoProcessingConsent ? { photoProcessingConsent } : {}) });
    const previous = attempt.current;
    if (!previous?.unknown && (!previous || previous.signature !== signature || previous.mediaVersion !== mediaVersion)) {
      if (previous?.imagePath && previous.mediaVersion !== mediaVersion) void deleteSalonProfileMediaAction(previous.imagePath, data.profile.salonId).catch(() => {});
      attempt.current = { file, imagePath: previous?.mediaVersion === mediaVersion ? previous.imagePath : stagedImagePath, mediaVersion, request: null,
        requestId: crypto.randomUUID(), signature, unknown: false };
    }
    const current = attempt.current!;
    const unknownBefore = current.unknown;
    const draftPreview: PendingSalonPost = { authorUserId: viewerId, caption, phase: "preparing", previewUrl,
      progress: 0, requestId: current.requestId, salonId: data.profile.salonId, title };
    function updatePending(phase: PendingSalonPost["phase"], value = 0) {
      if (!isCurrent()) return;
      setMediaPhase(phase === "unknown" ? "confirming" : phase);
      setProgress(value);
      onPendingChange({ ...draftPreview, phase, progress: value }, current.requestId);
    }
    submitBusy.current = true;
    setSubmitting(true);
    setProgress(0);
    setMediaPhase("preparing");
    onPendingChange(draftPreview, current.requestId);
    onPresentedChange(false);
    let requestSent = false;

    try {
      if (!current.request && file && !current.imagePath) {
        const [imagePath] = await runPublicImageUploadBatch({ items: [file], concurrency: 2, isCurrent,
          upload: async (selectedFile) => {
            let reserved: string | null = null;
            try {
              return await processAndUploadImage({ file: selectedFile, intent: "content", kind: resolvedType === "look" ? "look" : "update",
                salonId: data.profile.salonId, onReserved: (path) => { reserved = path; },
                onProgress: (value) => updatePending(value >= 100 ? "confirming" : "uploading", value),
                onPhase: (phase) => updatePending(phase), });
            } catch (uploadError) {
              if (reserved) await deleteSalonProfileMediaAction(reserved, data.profile.salonId).catch(() => {});
              throw uploadError;
            }
          },
          cleanup: (path) => deleteSalonProfileMediaAction(path, data.profile.salonId).catch(() => {}),
        });
        current.imagePath = imagePath;
        setStagedImagePath(imagePath);
      }
      if (!isCurrent()) return;
      current.request ??= {
        additionalServiceIds,
        bookingCtaEnabled,
        caption,
        contentType: resolvedType,
        imagePath: current.imagePath,
        requestId: current.requestId,
        durationMinutes: durationMinutes ? Number(durationMinutes) : null,
        mood: mood || null,
        salonId: data.profile.salonId,
        serviceId: serviceId || null,
        staffId: staffId || null,
        startsAt: startsAt ? new Date(startsAt).toISOString() : null,
        startingPrice: startingPrice ? Number(startingPrice) : null,
        title,
        ...(current.imagePath && photoProcessingConsent ? { photoProcessingConsent } : {}),
      };
      writePublicPostReceipt(receiptScope, { requestId: current.requestId, input: current.request });
      updatePending(current.imagePath ? "confirming" : "saving", current.imagePath ? 100 : 0);
      requestSent = true;
      const result = await createSalonProfileSocialPostAction(current.request);
      if (!isCurrent()) return;

      if (result.error !== null) {
        const rejected = "outcome" in result && result.outcome === "rejected";
        current.unknown = !rejected;
        setUncertain(!rejected);
        setError(result.error);
        if (rejected) {
          try { clearPublicPostReceipt(receiptScope, current.requestId); } catch { /* A known rejection remains safe to edit; no publication occurred. */ }
          current.request = null;
          onPendingChange(null, current.requestId);
        } else updatePending("unknown");
        onPresentedChange(true);
        return;
      }

      current.unknown = false;
      setUncertain(false);
      try { clearPublicPostReceipt(receiptScope, current.requestId); } catch { /* Replay remains idempotent if the receipt could not be cleared. */ }
      onPendingChange(null, current.requestId);
      window.dispatchEvent(new CustomEvent("reylumi:post-published"));
      onPosted(result);
      onClose();
    } catch (submitError) {
      if (!isCurrent()) return;
      current.unknown = requestSent || unknownBefore;
      setUncertain(current.unknown);
      if (current.unknown) updatePending("unknown");
      else onPendingChange(null, current.requestId);
      setError(
        submitError instanceof Error ? submitError.message : "Post failed.",
      );
      onPresentedChange(true);
    } finally {
      submitBusy.current = false;
      setSubmitting(false);
    }
  }

  function requestClose() {
    if (submitting || uncertain) {
      onPresentedChange(false);
      return;
    }
    if (
      isDirty &&
      !submitting &&
      !window.confirm(__vt("Discard this post draft?"))
    ) {
      return;
    }

    const current = attempt.current;
    if (current?.imagePath && !current.unknown) void deleteSalonProfileMediaAction(current.imagePath, data.profile.salonId).catch(() => {});
    onClose();
  }

  const primaryLabel = uncertain ? "Check & retry" : "Post";
  const pendingLabel = contentType === "opening" ? "Sharing" : "Posting";
  const suggestedService = hashtagSuggestionsForServices(caption, data.services);
  const onlineStaff = data.staff.filter((member) => member.onlineBookingEnabled);
  const fieldClass = "min-h-11 w-full min-w-0 rounded-xl border border-zinc-200 bg-white px-3 text-base outline-none focus:border-brand-orange focus:ring-2 focus:ring-brand-orange/10";
  const serviceOptions = data.services.map((service) => ({ id: service.id, label: service.name }));

  if (!presented) return null;

  return (
    <Modal
      bodyClassName="p-0"
      footer={
        <div className="grid gap-2 sm:flex sm:items-center sm:justify-between sm:gap-3">
          <div className="min-w-0 flex-1 text-xs leading-5 text-zinc-500 sm:text-sm">
            {submitting && file ? <MediaUploadProgress phase={mediaPhase} progress={progress} /> :
              <p role={submitting || uncertain ? "status" : undefined}><WorkspaceText text={submitting ? `${pendingLabel}...` : uncertain ? "Retry checks the same post. Keep this draft unchanged until the result is confirmed." : "Share with your salon’s customers."} /></p>}
          </div>
          <button
            className="min-h-12 w-full shrink-0 rounded-xl bg-brand-orange px-8 text-sm font-semibold text-white transition hover:bg-brand-orange-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-orange disabled:bg-brand-orange/50 sm:w-auto"
            disabled={submitting || (!uncertain && hasPhoto && !photoPermission.accepted)}
            form={formId}
            type="submit"
          >
            <WorkspaceText text={submitting ? `${pendingLabel}...` : primaryLabel} />
          </button>
        </div>
      }
      initialFocusRef={uncertain ? undefined : captionRef}
      onClose={requestClose}
      panelClassName="sm:max-w-[46rem]"
      title={__vt(contentType === "opening" ? "Share opening" : "Create post")}
    >
      <form className="grid gap-4 p-4 sm:p-5" id={formId} onSubmit={submit}>
        {uncertain ? <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900"><WorkspaceText text="The result is not confirmed. This draft is locked so retry checks the same post without creating a duplicate." /></p> : null}
        <fieldset className="contents" disabled={submitting || uncertain}>
        <div className="flex items-center gap-3">
          <Avatar
            logoUrl={data.profile.logoImageUrl}
            name={data.profile.name}
            size="md"
          />
          <div>
            <p className="font-semibold text-zinc-950"><SalonName name={data.profile.name} salonId={data.profile.salonId}/></p>
            <p className="text-sm text-zinc-500"><WorkspaceText text="Posting to Salon Profile" /></p>
          </div>
        </div>
        <label className="sr-only" htmlFor={`${formId}-caption`}>
          <WorkspaceText text="Post caption" />
        </label>
        <textarea
          className="max-h-56 min-h-28 w-full resize-none border-0 bg-white py-2 text-base leading-7 text-zinc-950 outline-none placeholder:text-zinc-400"
          id={`${formId}-caption`}
          onChange={(event) => {
            setCaption(event.currentTarget.value);
            resizeCaptionTextarea();
          }}
          placeholder={__vt("Share a new look, a little inspiration, or news from your salon…")}
          ref={captionRef}
          value={caption}
        />
        <input accept={SALON_PROFILE_ALLOWED_IMAGE_TYPES.join(",")} className="sr-only" aria-label={__vt("Choose a post photo")} onChange={(event) => { acceptFile(event.currentTarget.files?.[0] ?? null); event.currentTarget.value = ""; }} ref={fileInputRef} type="file" />
        {previewUrl ? <div className="relative overflow-hidden rounded-2xl bg-zinc-50">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img alt={__vt("Selected post preview")} className="max-h-64 w-full object-contain" src={previewUrl} />
          <button aria-label={__vt("Remove selected image")} className="absolute right-2 top-2 rounded-full bg-white/95 px-3 py-2 text-xs font-medium shadow" type="button" onClick={() => { photoPermission.reset(); setFile(null); setPreviewUrl(null); setStagedImagePath(null); setMediaVersion((value) => value + 1); }}><WorkspaceText text="Remove" /></button>
        </div> : null}
        {stagedImagePath && !previewUrl ? <div className="rounded-xl bg-zinc-50 p-3 text-sm text-zinc-600"><WorkspaceText text="Your uploaded photo is kept for this submission. Its preview is unavailable after reloading." />{!uncertain ? <button className="ml-2 underline" type="button" onClick={() => { photoPermission.reset(); setStagedImagePath(null); setMediaVersion((value) => value + 1); }}><WorkspaceText text="Remove" /></button> : null}</div> : null}
        <div className="flex flex-wrap items-center justify-between gap-2 border-y border-zinc-100 py-3">
          <button className="inline-flex min-h-10 items-center gap-2 rounded-xl px-2 text-sm font-medium text-brand-orange hover:bg-brand-orange-soft" type="button" onClick={() => fileInputRef.current?.click()}><PostPhotoIcon /><WorkspaceText text={file ? "Change photo" : "Add photo"} /></button>
          <div aria-label={__vt("Post type")} className="flex flex-wrap gap-1">
            {([{ id: "auto", label: "Post" }, { id: "opening", label: "Opening" }] as const).map((type) => <button key={type.id} type="button" aria-pressed={type.id === "auto" ? contentType !== "opening" : contentType === "opening"} className={`min-h-9 rounded-full px-3 text-xs font-medium ${ (type.id === "opening") === (contentType === "opening") ? "bg-brand-orange-soft text-brand-orange" : "text-zinc-500 hover:bg-zinc-100"}`} onClick={() => setContentType(type.id)}><WorkspaceText text={type.label} /></button>)}
          </div>
        </div>
        <section className="grid gap-3">
          <div><h3 className="text-sm font-semibold text-zinc-900"><WorkspaceText text="Service & booking" /></h3><p className="mt-1 text-xs text-zinc-500"><WorkspaceText text="Optional · type to find a service or professional." /></p></div>
          {suggestedService && suggestedService.service.id !== serviceId ? <button type="button" className="rounded-xl bg-brand-orange-soft px-3 py-2 text-left text-xs text-zinc-700" onClick={() => { setServiceId(suggestedService.service.id); setAdditionalServiceIds((current) => current.filter((id) => id !== suggestedService.service.id)); }}><WorkspaceText text="Suggested from your caption:" /> <strong>{suggestedService.service.name}</strong> <WorkspaceText text="· Add" /></button> : null}
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <PostSuggestionField label={__vt("Primary service")} placeholder={__vt("e.g. Full set")} options={serviceOptions} value={serviceId} onChange={(id) => { setServiceId(id); setAdditionalServiceIds((current) => current.filter((item) => item !== id)); }} />
            <PostSuggestionField label={__vt("Professional")} placeholder={__vt("Type a name")} options={onlineStaff.map((member) => ({ id: member.id, label: member.displayName }))} value={staffId} onChange={setStaffId} />
          </div>
          <PostSuggestionField label={__vt("Additional services")} placeholder={__vt("Type to add another service")} options={serviceOptions.filter((option) => option.id !== serviceId && !additionalServiceIds.includes(option.id))} value="" onChange={(id) => { if (id) setAdditionalServiceIds((current) => [...current, id]); }} />
          {additionalServiceIds.length ? <div className="flex flex-wrap gap-2">{additionalServiceIds.map((id) => <button key={id} type="button" aria-label={__vt(`Remove ${data.services.find((service) => service.id === id)?.name}`)} className="rounded-full bg-brand-orange-soft px-3 py-1.5 text-xs text-zinc-700" onClick={() => setAdditionalServiceIds((current) => current.filter((item) => item !== id))}>{data.services.find((service) => service.id === id)?.name} <span aria-hidden="true">×</span></button>)}</div> : null}
          <div className="grid min-w-0 grid-cols-2 gap-3">
            <label className="grid min-w-0 gap-1.5"><span className="text-xs font-medium text-zinc-600"><WorkspaceText text="Duration · minutes" /></span><input className={fieldClass} min="0" onChange={(event) => setDurationMinutes(event.currentTarget.value)} placeholder={__vt("e.g. 45")} type="number" value={durationMinutes} /></label>
            <label className="grid min-w-0 gap-1.5"><span className="text-xs font-medium text-zinc-600"><WorkspaceText text="Starting price · $" /></span><input className={fieldClass} min="0" step="0.01" onChange={(event) => setStartingPrice(event.currentTarget.value)} placeholder={__vt("e.g. 55")} type="number" value={startingPrice} /></label>
          </div>
          {contentType === "opening" ? <label className="grid min-w-0 gap-1.5"><span className="text-xs font-medium text-zinc-600"><WorkspaceText text="Opening time" /></span><input className={fieldClass} onChange={(event) => setStartsAt(event.currentTarget.value)} type="datetime-local" value={startsAt} /></label> : null}
          <label className="flex min-h-10 items-center gap-2 text-xs text-zinc-600"><input className="size-4 accent-brand-orange" checked={bookingCtaEnabled} onChange={(event) => setBookingCtaEnabled(event.currentTarget.checked)} type="checkbox" /><WorkspaceText text="Let customers book from this post" /></label>
        </section>
        <section className="grid gap-3 border-t border-zinc-100 pt-4">
          <div><h3 className="text-sm font-semibold text-zinc-900"><WorkspaceText text="A little more detail" /></h3><p className="mt-1 text-xs text-zinc-500"><WorkspaceText text="Optional · add only what fits your post." /></p></div>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <label className="grid min-w-0 gap-1.5"><span className="text-xs font-medium text-zinc-600"><WorkspaceText text="Title" /></span><input className={fieldClass} onChange={(event) => setTitle(event.currentTarget.value)} placeholder={__vt("e.g. A fresh summer set")} value={title} /></label>
            <PostSuggestionField allowCustom label={__vt("Mood")} placeholder={__vt("e.g. Soft & clean")} options={["Soft & clean", "Summer bright", "Rich & modern", "Special moment"].map((label) => ({ id: label, label }))} value={mood} onChange={setMood} />
          </div>
        </section>
        {hasPhoto && !uncertain ? <PublicPhotoProcessingPermission accepted={photoPermission.accepted} disabled={submitting} onChange={photoPermission.setAccepted} /> : null}
        </fieldset>
        {error ? (
          <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
            <WorkspaceText text={error} />
          </p>
        ) : null}
      </form>
    </Modal>
  );
}

function Avatar({
  logoUrl,
  name,
  size = "sm",
}: {
  logoUrl: string | null;
  name: string;
  size?: "lg" | "md" | "sm";
}) {
  const __vt = useWorkspaceTranslation();

  const sizeClass =
    size === "lg"
      ? "h-24 w-24 text-2xl sm:h-32 sm:w-32"
      : size === "md"
        ? "h-12 w-12"
        : "h-10 w-10";
  const frameClass =
    size === "lg"
      ? "rounded-2xl border-4 border-white shadow-[0_12px_35px_rgba(24,24,27,.14)]"
      : "rounded-xl border border-zinc-200 shadow-sm";

  if (logoUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        alt={__vt(`${name} logo`)}
        className={`${sizeClass} ${frameClass} shrink-0 bg-white object-cover`}
        src={logoUrl}
      />
    );
  }

  return (
    <div
      className={`${sizeClass} ${frameClass} grid shrink-0 place-items-center bg-white font-semibold text-zinc-950`}
    >
      {initialsFor(name)}
    </div>
  );
}

function TeamPreviewRows({
  onViewTeam,
  staff,
}: {
  onViewTeam: () => void;
  staff: PublicSalonProfileStaff[];
}) {
  const preview = getSalonProfileTeamPreview(staff);
  const overflowLabel = formatSalonProfileTeamOverflowLabel(
    preview.hiddenMembers,
  );

  return (
    <div className="mt-4 grid gap-3">
      {preview.previewMembers.map((member) => (
        <div className="flex items-center gap-3" key={member.id}>
          <Avatar logoUrl={member.avatarUrl} name={member.displayName} size="sm" />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-zinc-950">
              {member.displayName}
            </p>
            {member.jobTitle ? (
              <p className="truncate text-xs text-zinc-500">{member.jobTitle}</p>
            ) : null}
          </div>
        </div>
      ))}
      {preview.hasOverflow ? (
        <button
          className="flex w-full items-center gap-3 rounded-xl border border-dashed border-zinc-200 bg-zinc-50/70 p-2 text-left transition hover:border-zinc-300 hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-950"
          onClick={onViewTeam}
          type="button"
        >
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white text-xs font-semibold text-zinc-700 shadow-sm">
            +{preview.hiddenCount}
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold text-zinc-950">
              <WorkspaceText text={overflowLabel} />
            </span>
            <span className="block text-xs text-zinc-500">
              <WorkspaceText text="View all" /> {formatSalonProfileTeamCount(preview.totalCount)}
            </span>
          </span>
        </button>
      ) : null}
    </div>
  );
}

function FeedCard({
  capabilities,
  commentCount: initialCommentCount,
  item,
  look,
  onBook,
  onCommentCountChange,
  onOpenPost,
  onRefresh,
  onSavedChange,
  onShare,
  saved,
  saveCount,
}: {
  capabilities: SalonProfileViewerCapabilities;
  commentCount: number;
  item: ProfileFeedItem;
  look: PublicSalonProfileLook | null;
  logoUrl: string | null;
  onBook: (context: BookingContext) => void;
  onCommentCountChange: (target: PostCommentTarget, count: number) => void;
  onOpenPost: (item: ProfileFeedItem) => void;
  onRefresh: () => void;
  onSavedChange: (look: PublicSalonProfileLook, saved: boolean) => void;
  onShare: (item?: ProfileFeedItem) => void;
  saved: boolean;
  saveCount: number;
}) {
  const __vt = useWorkspaceTranslation();

  const preferences = useContext(ProfilePreferencesContext);
  const [commentsExpanded, setCommentsExpanded] = useState(false);
  const [commentCountState, setCommentCountState] = useState(() => ({
    count: initialCommentCount,
    itemId: item.id,
  }));
  const commentsPanelId = useId();
  const caption = usePostCaption(profileFeedCommentTarget(item, item.title), item.caption, capabilities.currentUserId);
  const title =
    item.contentType === "look"
      ? item.title
      : caption || item.title || "Salon update";
  const commentTarget = profileFeedCommentTarget(item, title);
  const viewer = postCommentViewer(capabilities);
  const commentCount =
    commentCountState.itemId === item.id
      ? commentCountState.count
      : initialCommentCount;

  useEffect(() => {
    const hash = window.location.hash.replace(/^#/, "");

    if (hash === `${item.contentType}-${item.id}`) {
      const params = new URLSearchParams(window.location.search);

      if (params.has("comment")) {
        const timer = window.setTimeout(() => setCommentsExpanded(true), 0);
        return () => window.clearTimeout(timer);
      }
    }

    return undefined;
  }, [item.contentType, item.id]);

  function updateCommentCount(count: number) {
    setCommentCountState({ count, itemId: item.id });
    onCommentCountChange(commentTarget, count);
  }

  return (
    <article
      className="min-h-[calc(100svh-8rem)] scroll-mt-24 overflow-hidden border-zinc-200/80 bg-white rounded-none border-0 shadow-none"
      id={`${item.contentType}-${item.id}`}
    >
      <div className="flex items-start justify-between gap-3 p-4">
        <div className="flex min-w-0 items-center gap-3">
          <ProfilePostAvatar/>
          <div className="min-w-0">
            <p className="truncate font-semibold text-zinc-950">
              <ProfilePostIdentity item={item}/>
            </p>
            <p className="text-sm text-zinc-500">{timeAgo(item.publishedAt)}</p>
          </div>
        </div>
        <PostActions target={profileFeedCommentTarget(item, caption || item.title)} viewerId={capabilities.currentUserId} onChanged={onRefresh} onOpen={()=>onOpenPost(item)} onShare={preferences.allow_sharing?()=>onShare(item):undefined} isFeatured={item.isPinned}/>

      </div>
      {caption ? (
        <p className="px-4 pb-4 text-sm leading-6 text-zinc-800">
          <CaptionWithHashtags text={caption} />
        </p>
      ) : null}
      {item.hashtags.length > 0 ? (
        <div className="flex flex-wrap gap-2 px-4 pb-4">
          {item.hashtags.map((tag) => (
            <a
              className="rounded-full bg-zinc-100 px-3 py-1 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-200"
              href={`/explore?q=${encodeURIComponent(`#${tag}`)}`}
              key={tag}
            >
              #{tag}
            </a>
          ))}
        </div>
      ) : null}
      {item.imageUrl ? (
        <div className="relative bg-zinc-100">
          <button
            className="block w-full text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-zinc-950"
            onClick={() => onOpenPost(item)}
            type="button"
          >
            <LookImage
              className="aspect-[4/5] max-h-[760px] w-full"
              imageUrl={item.imageUrl}
              title={__vt(title)}
            />
          </button>
        </div>
      ) : null}
      <div className="grid gap-3 p-4">
        <div className="flex flex-wrap items-center gap-2 text-sm text-zinc-500">
          {item.contentType === "look" && item.mood ? <span>{item.mood}</span> : null}
          {item.serviceName ? <span>{item.serviceName}</span> : null}
          {item.contentType === "look" && item.recommendedStaffName ? (
            <span><WorkspaceText text="With" /> {item.recommendedStaffName}</span>
          ) : null}
          {item.contentType === "update" && item.staffName ? (
            <span><WorkspaceText text="With" /> {item.staffName}</span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-100 pt-3 text-xs font-medium text-zinc-500">
          <span>
            <WorkspaceText text={item.contentType === "look" && saveCount > 0
              ? `${saveCount} save${saveCount === 1 ? "" : "s"}`
              : null} />
          </span>
          <span>
            {commentCount} <WorkspaceText text="comment" />
            {commentCount === 1 ? "" : "s"}
          </span>
        </div>
        <div className="post-action-toolbar">
          {look && preferences.allow_saves ? (
            <ProfileSavePostButton
              className="min-w-0"
              initialSaved={saved}
              onSavedChange={(active) => onSavedChange(look, active)}
              saveCount={saveCount}
              size="toolbar"
              target={{
                salonId: item.salonId,
                sourceId: look.id,
                sourceType: "salon_profile_look",
              }}
            />
          ) : item.contentType === "update" ? (
            <ProfileSavePostButton
              className="min-w-0"
              size="toolbar"
              target={{
                salonId: item.salonId,
                sourceId: item.id,
                sourceType: "salon_profile_update",
              }}
            />
          ) : null}

          {preferences.allow_comments ? <>
          <TimelineActionButton
            active={commentsExpanded}
            aria-controls={commentsPanelId}
            aria-expanded={commentsExpanded}
            aria-label={__vt(commentCount > 0
                ? `Read ${commentCount} comments or write a comment`
                : "Write a comment")}
            icon="comment"
            onClick={() => setCommentsExpanded((current) => !current)}
            title={__vt("Comment")}
          >
            <WorkspaceText text="Comment" />
          </TimelineActionButton>
          </> : null}
          {preferences.allow_sharing ? <>
          <TimelineActionButton
            aria-label={__vt(`Share ${title}`)}
            icon="share"
            onClick={() => void onShare(item)}
            title={__vt("Share")}
          >
            <WorkspaceText text="Share" />
          </TimelineActionButton>
          </> : null}

          {capabilities.canBook || !capabilities.isOwnSalon ? (
            <TimelineActionButton
              aria-label={__vt(item.contentType === "look" ? "Book look" : "Book inspiration")}
              icon="book"
              onClick={() =>
                onBook({
                  lookId: item.contentType === "look" ? item.id : null,
                  note: caption,
                  title:
                    item.contentType === "look"
                      ? "Book this look"
                      : "Book with this inspiration",
                  updateId: item.contentType === "update" ? item.id : null,
                    startAt: item.contentType === "update" && item.updateType === "last_minute_opening" ? item.startsAt : null,
                })
              }
              title={__vt(item.contentType === "look" ? "Book look" : "Book inspiration")}
              tone="primary"
            >
              <span data-booking-action-label><WorkspaceText text="Book appointment" /></span>
            </TimelineActionButton>
          ) : null}
        </div>
        {capabilities.canBook ? <InspirationAvailability href={`/book/${item.salonId}?inspiration=${item.id}&source=public_profile`} /> : null}
        {commentsExpanded && preferences.allow_comments ? (
          <div
            className="border-zinc-200 bg-zinc-50/75 p-3 rounded-none border-0 shadow-none"
            id={commentsPanelId}
          >
            <ProfilePostCommentThread
              autoFocusComposer
              compact
              initialCount={commentCount}
              onCountChange={updateCommentCount}
              target={commentTarget}
              viewer={viewer}
            />
          </div>
        ) : null}
      </div>
    </article>
  );
}

function beautyBookedCountLabel(count: number) {
  return `${count} booked`;
}

function BeautyTransformationsSection({
  commentCountForPost,
  onOpenPost,
  posts,
}: {
  commentCountForPost?: (post: PublicSalonProfileBeautyPost) => number;
  onOpenPost?: (post: PublicSalonProfileBeautyPost) => void;
  posts: PublicSalonProfileBeautyPost[];
}) {
  const __vt = useWorkspaceTranslation();

  if (posts.length === 0) {
    return null;
  }

  return (
    <section className="grid min-h-[calc(100svh-8rem)] scroll-mt-24 content-center gap-4">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-zinc-500">
          <WorkspaceText text="Client transformations" />
        </p>
        <h2 className="mt-1 text-2xl font-semibold text-zinc-950">
          <WorkspaceText text="Shared by customers" />
        </h2>
      </div>
      <div className="grid gap-3">
        {posts.map((post) => {
          const before =
            post.media.find((item) => item.role === "before") ?? post.media[0];
          const after =
            post.media.find((item) => item.role === "after") ??
            post.media.find((item) => item.id !== before?.id) ??
            post.media[1] ??
            before;
          const meta = joinMeta([
            post.staffName ? `With ${post.staffName}` : null,
            post.verificationState === "verified" ? "Verified Visit" : null,
            timeAgo(post.publishedAt),
          ]);
          const booking = post.booking?.eligible ? post.booking : null;
          const bookingHref = booking?.href ?? null;
          const bookedCount = booking?.bookedCount ?? null;
          const displayedCommentCount =
            commentCountForPost?.(post) ?? post.commentCount;

          return (
            <article
              className="group overflow-hidden border-zinc-200/80 bg-white transition rounded-none border-0 shadow-none"
              key={post.id}
            >
              <div className="relative">
                <BeforeAfterCompare
                  after={
                    after?.url
                      ? {
                          alt: `After image from ${post.authorDisplayName}`,
                          id: after.id,
                          url: after.url,
                        }
                      : null
                  }
                  aspectClassName="aspect-[4/5]"
                  before={
                    before?.url
                      ? {
                          alt: `Before image from ${post.authorDisplayName}`,
                          id: before.id,
                          url: before.url,
                        }
                      : null
                  }
                  roundedClassName="rounded-none"
                  sizes="(max-width: 640px) 100vw, 50vw"
                />
              </div>
              <div className="grid gap-2 p-4">
                <div className="flex items-center gap-3">
                  <span className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-full bg-zinc-950 text-xs font-semibold text-white">
                    {post.authorAvatarUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        alt={__vt(`${post.authorDisplayName} profile`)}
                        className="h-full w-full object-cover"
                        src={post.authorAvatarUrl}
                      />
                    ) : (
                      initialsFor(post.authorDisplayName)
                    )}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-zinc-950">
                      <ProfileCustomerIdentity post={post}/>
                    </p>
                    {meta ? (
                      <p className="truncate text-xs font-medium text-zinc-500">
                        {meta}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex">
                    {onOpenPost ? (
                      <button
                        aria-label={__vt("View post")}
                        className="inline-flex min-h-11 min-w-11 max-w-full flex-none items-center justify-center gap-1.5 px-2 py-2 text-xs font-semibold text-zinc-600 transition hover:bg-zinc-50 hover:text-zinc-950 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-zinc-950"
                        onClick={() => onOpenPost(post)}
                        title={__vt("View post")}
                        type="button"
                      >
                        <TimelineActionIcon name="open" />
                        <span className="min-w-0 whitespace-normal break-words"><WorkspaceText text="View" /></span>
                      </button>
                    ) : (
                      <a
                        aria-label={__vt("View post")}
                        className="inline-flex min-h-11 min-w-11 max-w-full flex-none items-center justify-center gap-1.5 px-2 py-2 text-xs font-semibold text-zinc-600 transition hover:bg-zinc-50 hover:text-zinc-950 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-zinc-950"
                        href={post.postHref}
                        title={__vt("View post")}
                      >
                        <TimelineActionIcon name="open" />
                        <span className="min-w-0 whitespace-normal break-words"><WorkspaceText text="View" /></span>
                      </a>
                    )}
                  </div>
                </div>
                {post.caption ? (
                  <p className="line-clamp-2 text-sm leading-5 text-zinc-700">
                    <WorkspaceText text={post.caption} />
                  </p>
                ) : null}
                <div className="grid gap-2 pt-1">
                  {bookedCount !== null ? (
                    <p className="text-xs font-semibold text-zinc-500">
                      <WorkspaceText text={beautyBookedCountLabel(bookedCount)} />
                    </p>
                  ) : null}
                  <p className="text-xs font-semibold text-zinc-500">
                    {displayedCommentCount} <WorkspaceText text="comment" />
                    {displayedCommentCount === 1 ? "" : "s"}
                  </p>
                  <div className="post-action-toolbar">
                    <ProfileSavePostButton
                      className="min-w-0"
                      size="toolbar"
                      target={{
                        sourceId: post.id,
                        sourceType: "beauty_post",
                      }}
                    />
                    {onOpenPost ? (
                      <TimelineActionButton
                        aria-label={__vt("Read or write comments")}
                        icon="comment"
                        onClick={() => onOpenPost(post)}
                        title={__vt("Comment")}
                      >
                        <WorkspaceText text="Comment" />
                      </TimelineActionButton>
                    ) : (
                      <a
                        aria-label={__vt("Read or write comments")}
                        className="inline-flex min-h-11 min-w-11 max-w-full flex-none items-center justify-center gap-1.5 px-2 py-2 text-xs font-semibold text-zinc-600 transition hover:bg-zinc-50 hover:text-zinc-950 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-zinc-950"
                        href={`${post.postHref}#comments`}
                        title={__vt("Comment")}
                      >
                        <TimelineActionIcon name="comment" />
                        <span className="min-w-0 whitespace-normal break-words"><WorkspaceText text="Comment" /></span>
                      </a>
                    )}
                    <ProfileSharePostButton href={post.postHref} title={post.caption || "Beauty post"} />
                    {bookingHref ? (
                      <a
                        aria-label={__vt([
                          booking?.label ?? "Book appointment",
                          bookedCount !== null
                            ? beautyBookedCountLabel(bookedCount)
                            : null,
                        ]
                          .filter(Boolean)
                          .join(", "))}
                        className="inline-flex min-h-11 min-w-11 max-w-full flex-none items-center justify-center gap-1.5 px-2 py-2 text-xs font-semibold text-brand-orange transition hover:bg-brand-orange-soft focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-zinc-950"
                        href={bookingHref}
                        title={__vt(booking?.label ?? "Book appointment")}
                      >
                        <TimelineActionIcon name="book" />
                        <span className="min-w-0 whitespace-normal break-words"><span data-booking-action-label><WorkspaceText text="Book appointment" /></span></span>
                      </a>
                    ) : null}
                  </div>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

function profileTrustSummary(
  summary: PublicSalonProfileData["reputationSummary"],
) {
  return buildReylumiTrustSummary(
    {
      trustEvidence: summary.trustEvidence ?? null,
      averageRating: summary.averageRating,
      noIssueRate: summary.noIssueRate,
      sharedExperienceCount: summary.experienceCount,
      uniqueCustomerCount: summary.uniqueCustomerCount,
      verifiedVisitCount: summary.verifiedVisitCount,
    },
  );
}

function ExperienceSummaryPanel({ summary }: { summary: PublicSalonProfileData["reputationSummary"] }) {
  const trustSummary = profileTrustSummary(summary);
  const evidence = summary.trustEvidence;
  return (
    <details id="lumi-trust" className="scroll-mt-24 border-zinc-200 bg-white p-4">
      <summary className="cursor-pointer text-sm font-semibold"><WorkspaceText text="LUMI Trust" /></summary>
    <section aria-labelledby="lumi-trust-profile-title" className="border-zinc-200 bg-white p-4 rounded-none border-0 shadow-none">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-brand-orange"><WorkspaceText text="LUMI Trust" /></p>
          <h3 className="mt-1 text-lg font-semibold text-zinc-950" id="lumi-trust-profile-title"><WorkspaceText text="Current trust evidence" /></h3>
        </div>
        <div className="flex items-center gap-2">
          <LumiTrustSpark level={trustSummary.level} size="md" />
          <span className="text-sm font-semibold"><WorkspaceText text={trustSummary.mark.label} /></span>
        </div>
      </div>
      <p className="mt-2 text-xs leading-5 text-zinc-600"><WorkspaceText text="Customer feedback and returning customers determine trust together. Lifetime visit volume does not increase quality. This signal is not a guarantee of service quality or future visits." /></p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {trustSummary.evidenceRows.map((row) => (
          <div className="text-xs leading-5" key={row.kind}>
            <p className="font-semibold text-zinc-950"><WorkspaceText text={row.label} />{row.value ? `: ${row.value}` : ""}</p>
            <p className="text-zinc-600">{row.detail}</p>
          </div>
        ))}
      </div>
      {!trustSummary.evidenceRows.length ? <p className="mt-3 text-xs text-zinc-600">{trustSummary.mark.detail}</p> : null}
      {evidence ? <p className="mt-3 text-xs text-zinc-500"><WorkspaceText text="Feedback window:" /> {evidence.feedbackDays} <WorkspaceText text="days. Return cohort:" /> {evidence.cohortDays} <WorkspaceText text="days, ending" /> {evidence.returnDays} <WorkspaceText text="days ago. Updated" /> <WorkspaceText text={new Date(evidence.asOf).toLocaleDateString("en-US", { timeZone: "UTC" })} />.</p> : null}
      <a className="mt-3 inline-flex min-h-9 items-center text-xs font-semibold text-brand-orange underline" href="#customer-experiences"><WorkspaceText text="Read customer experiences" /></a>
    </section>
    </details>
  );
}

function ReviewReplyForm({
  onPosted,
  review,
}: {
  onPosted: () => void;
  review: PublicSalonProfileExperience;
}) {
  const [body, setBody] = useState("");
  const [status, setStatus] = useState("");
  const [posted, setPosted] = useState(false);
  const [isPending, startTransition] = useTransition();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isPending || posted) return;

    if (!body.trim()) {
      setStatus("Write a reply before posting.");
      return;
    }

    startTransition(async () => {
      setStatus("");
      try {
      const result = await createSalonProfileReviewReplyAction({
        body,
        reviewId: review.id,
        salonId: review.salonId,
      });

      if (result.error) {
        setStatus(result.error);
        return;
      }

      setBody("");
      setStatus("Reply posted.");
      setPosted(true);
      onPosted();
      } catch { setStatus("Your reply could not be saved. Your draft is still here. Please try again."); }
    });
  }

  if (posted) return <p role="status" className="mt-3 text-sm text-zinc-600"><WorkspaceText text="Reply posted." /></p>;
  return <ExperienceReplyComposer body={body} onBodyChange={setBody} pending={isPending} status={status} onSubmit={submit} />;
}

function experienceStateLabel(experience: PublicSalonProfileExperience) {
  if (experience.feedbackState === "issue") {
      return "Issue shared";
  }

  if (experience.feedbackState === "good") {
    return "Good experience";
  }

  return "Experience";
}

function ExperienceCard({
  canReplyAsSalon,
  experience,
  onPosted,
  viewerId,
}: {
  canReplyAsSalon: boolean;
  experience: PublicSalonProfileExperience;
  onPosted: () => void;
  viewerId: string | null;
}) {
  const __vt = useWorkspaceTranslation();
  const canReplyToExperience = canReplyAsSalon && experience.source === "legacy_review";
  const date = experience.createdAt && Number.isFinite(Date.parse(experience.createdAt))
    ? new Date(experience.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : null;
  return (
    <article id={`experience-${experience.id}`} className={experienceStyles.card}>
      <div className={experienceStyles.cardHeader}>
        <div className="min-w-0">
          <div className={experienceStyles.identity}>
            <p className={experienceStyles.author}>{experience.authorDisplayName}</p>
            <span className={experience.verificationStatus === "verified" ? experienceStyles.verified : experienceStyles.unverified}>
              {experience.verificationStatus === "verified" ? <span aria-hidden="true">✓ </span> : null}
              <WorkspaceText text={experience.verificationStatus === "verified" ? "Verified Visit" : "Experience"} />
            </span>
          </div>
          <div className={experienceStyles.meta}>
            {date ? <time dateTime={experience.createdAt}>{date}</time> : null}
            {experience.editedAt ? <span><WorkspaceText text="Edited" /></span> : null}
          </div>
        </div>
        {viewerId ? <details className={experienceStyles.more}>
          <summary aria-label={__vt("Experience options")}>•••</summary>
          <div className={experienceStyles.menu}>
            <SocialTextReportButton target={{kind:experience.source === "legacy_review" ? "review" : "experience",id:experience.id,salonId:experience.salonId}} />
            {experience.authorUserId && viewerId !== experience.authorUserId ? <BlockUserButton userId={experience.authorUserId} /> : null}
          </div>
        </details> : null}
      </div>
      {experience.title ? <h3 className="mt-2 font-semibold text-zinc-950">{experience.title}</h3> : null}
      {experience.body ? <p className={experienceStyles.body}>{experience.body}</p> : null}
      <div className={experienceStyles.feedbackRow}>
        <span className={experience.feedbackState === "good" ? experienceStyles.positive : experienceStyles.concern}><WorkspaceText text={experienceStateLabel(experience)} /></span>
      </div>
      {experience.replyBody ? <div className={experienceStyles.savedReply}>
        <p className="text-sm font-semibold"><WorkspaceText text="Salon reply" /></p>
        <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6">{experience.replyBody}</p>
        {viewerId && experience.replyId ? <SocialTextReportButton target={{kind:experience.source === "legacy_review" ? "review_reply" : "experience_reply",id:experience.replyId,salonId:experience.salonId}} /> : null}
        {experience.replyCreatedAt ? <p className="mt-1 text-xs text-zinc-500">{timeAgo(experience.replyCreatedAt)}</p> : null}
      </div> : canReplyToExperience ? <ReviewReplyForm onPosted={onPosted} review={experience} /> : null}
      {canReplyAsSalon && experience.source === "experience" ? <VisitReplyControls salonId={experience.salonId} experienceId={experience.id} hasReply={Boolean(experience.replyBody)} issueStatus={experience.feedbackState === "issue" ? experience.issueStatus : null} onChanged={onPosted} /> : null}
      {experience.feedbackState === "issue" && (experience.issueStatus === "resolved" || experience.issueStatus === "acknowledged") ? <p className="mt-3 text-xs leading-5 text-zinc-600"><WorkspaceText text={experience.issueStatus === "resolved" ? "This issue was marked resolved. The original feedback remains unchanged." : "The salon has acknowledged your issue."} /></p> : null}
    </article>
  );
}

function LookDetailDialog({
  capabilities,
  commentCount: initialCommentCount,
  isSaved,
  look,
  onBook,
  onClose,
  onCommentCountChange,
  onSave,
  onShare,
  onViewInTimeline,
  saveCount,
  salonId,
}: {
  capabilities: SalonProfileViewerCapabilities;
  commentCount: number;
  isSaved: boolean;
  look: PublicSalonProfileLook;
  onBook: (context: BookingContext) => void;
  onClose: () => void;
  onCommentCountChange: (target: PostCommentTarget, count: number) => void;
  onSave: (look: PublicSalonProfileLook) => void;
  onShare: () => void;
  onViewInTimeline: (targetId: string) => void;
  saveCount: number;
  salonId: string;
}) {
  const __vt = useWorkspaceTranslation();

  const titleId = useId();
  const commentsPanelId = useId();
  const [commentCountState, setCommentCountState] = useState(() => ({
    count: initialCommentCount,
    lookId: look.id,
  }));
  const viewer = postCommentViewer(capabilities);
  const commentTarget: PostCommentTarget = {
    salonId,
    sourceId: look.id,
    sourceType: "salon_profile_look",
    title: look.title,
  };
  const caption = usePostCaption(commentTarget, look.caption, capabilities.currentUserId);
  const commentCount =
    commentCountState.lookId === look.id
      ? commentCountState.count
      : initialCommentCount;

  function updateCommentCount(count: number) {
    setCommentCountState({ count, lookId: look.id });
    onCommentCountChange(commentTarget, count);
  }

  function focusCommentsPanel() {
    const panel = document.getElementById(commentsPanelId);

    panel?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    panel
      ?.querySelector<HTMLTextAreaElement>("textarea")
      ?.focus({ preventScroll: true });
  }


  return (
    <ContentViewer aria-labelledby={titleId} onClose={onClose}>
      <div className="mt-auto grid max-h-[100dvh] overflow-auto overscroll-contain rounded-t-xl bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl sm:m-auto sm:max-h-[88vh] sm:w-full sm:max-w-5xl sm:rounded-xl sm:pb-0">
        <div className="grid lg:grid-cols-[minmax(0,1.05fr)_minmax(22rem,.8fr)]">
          <div className="relative">


          <LookImage
            className="aspect-[4/3] w-full lg:h-full lg:min-h-[34rem]"
            imageUrl={look.imageUrl}
            title={look.title}
          />
          </div>
          <div className="grid content-start gap-5 p-5 sm:p-7">
            <div className="flex items-start justify-between gap-3">
              <div>
                {look.mood ? (
                  <p className="text-xs font-semibold uppercase text-emerald-700">
                    {look.mood}
                  </p>
                ) : null}
                <h2
                  className="mt-2 text-sm font-normal leading-6 text-zinc-800"
                  id={titleId}
                >
                  {look.title}
                </h2>
                {caption ? (
                  <p className="mt-3 text-sm leading-6 text-zinc-700">
                    <CaptionWithHashtags text={caption} />
                  </p>
                ) : null}
                {look.hashtags.length > 0 ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {look.hashtags.map((tag) => (
                      <a
                        className="rounded-full bg-zinc-100 px-3 py-1 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-200"
                        href={`/explore?q=${encodeURIComponent(`#${tag}`)}`}
                        key={tag}
                      >
                        #{tag}
                      </a>
                    ))}
                  </div>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center gap-2"><PostActions target={commentTarget} viewerId={capabilities.currentUserId} onHidden={onClose} isFeatured={look.isPinned} /><button type="button" aria-label={__vt("Close post")} onClick={onClose} className="grid size-9 shrink-0 place-items-center rounded-full bg-zinc-100 text-2xl hover:bg-zinc-200">×</button></div>
            </div>
            <div className="grid gap-3 rounded-lg bg-zinc-50 p-4">
              <p className="text-sm text-zinc-600">
                <WorkspaceText text={[
                  look.serviceName,
                  formatDuration(look.durationMinutes),
                  formatMoney(look.startingPrice),
                  look.recommendedStaffName
                    ? `With ${look.recommendedStaffName}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(" / ")} />
              </p>
              {saveCount > 0 ? (
                <p className="text-sm text-zinc-500">
                  {saveCount} <WorkspaceText text="save" />{saveCount === 1 ? "" : "s"}
                </p>
              ) : null}
            </div>
            <div className="post-action-toolbar">
              <TimelineActionButton
                active={isSaved}
                aria-label={__vt(isSaved ? "Remove saved look" : "Love this look")}
                aria-pressed={isSaved}
                icon="love"
                onClick={() => onSave(look)}
                title={__vt(isSaved ? "Saved" : "Love")}
              >
                <WorkspaceText text={isSaved ? "Loved" : "Love"} />
              </TimelineActionButton>

              <TimelineActionButton
                aria-controls={commentsPanelId}
                aria-label={__vt("Read or write comments")}
                icon="comment"
                onClick={focusCommentsPanel}
                title={__vt("Comment")}
              >
                <WorkspaceText text="Comment" />
              </TimelineActionButton>
              <TimelineActionButton
                aria-label={__vt("Share")}
                icon="share"
                onClick={onShare}
                title={__vt("Share")}
              >
                <WorkspaceText text="Share" />
              </TimelineActionButton>
              <TimelineActionButton
                aria-label={__vt("Book exact look")}
                disabled={!capabilities.canBook}
                icon="book"
                onClick={() =>
                  onBook({
                    lookId: look.id,
                    note: caption ?? look.bookingNote,
                    serviceId: look.serviceId,
                    staffId: look.recommendedStaffId,
                    title: "Book this exact look",
                  })
                }
                title={__vt("Book exact look")}
                tone="primary"
              >
                <span data-booking-action-label><WorkspaceText text="Book appointment" /></span>
              </TimelineActionButton>
            </div>
            <div className="flex">
              <TimelineActionButton
                aria-label={__vt("View in timeline")}
                icon="timeline"
                onClick={() => onViewInTimeline(`look-${look.id}`)}
                title={__vt("View in timeline")}
              >
                <WorkspaceText text="Timeline" />
              </TimelineActionButton>
            </div>
            <div id={commentsPanelId}>
              <ProfilePostCommentThread
                initialCount={commentCount}
                onCountChange={updateCommentCount}
                target={commentTarget}
                viewer={viewer}
              />
            </div>
          </div>
        </div>
      </div>
    </ContentViewer>
  );
}

function FeedPostDetailDialog({
  capabilities,
  commentCount: initialCommentCount,
  item,
  onBook,
  onClose,
  onCommentCountChange,
  onShare,
  postActions,
}: {
  capabilities: SalonProfileViewerCapabilities;
  commentCount: number;
  item: ProfileFeedItem;
  onBook: (context: BookingContext) => void;
  onClose: () => void;
  onCommentCountChange: (target: PostCommentTarget, count: number) => void;
  onShare: (item?: ProfileFeedItem) => void;
  onViewInTimeline: (targetId: string) => void;
  postActions?: ReactNode;
}) {
  const __vt = useWorkspaceTranslation();

  const titleId = useId();
  const commentsPanelId = useId();
  const [commentCountState, setCommentCountState] = useState(() => ({
    count: initialCommentCount,
    itemId: item.id,
  }));
  const caption = usePostCaption(profileFeedCommentTarget(item, item.title), item.caption, capabilities.currentUserId);
  const title =
    item.contentType === "look"
      ? item.title
      : caption || item.title || "Salon update";
  const viewer = postCommentViewer(capabilities);
  const commentTarget = profileFeedCommentTarget(item, title);
  const meta = joinMeta([
    item.contentType === "look" ? item.mood : null,
    item.serviceName,
    item.contentType === "look" && item.recommendedStaffName
      ? `With ${item.recommendedStaffName}`
      : null,
    item.contentType === "update" && item.staffName
      ? `With ${item.staffName}`
      : null,
    timeAgo(item.publishedAt),
  ]);
  const commentCount =
    commentCountState.itemId === item.id
      ? commentCountState.count
      : initialCommentCount;

  function focusCommentsPanel() {
    const panel = document.getElementById(commentsPanelId);

    panel?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    panel
      ?.querySelector<HTMLTextAreaElement>("textarea")
      ?.focus({ preventScroll: true });
  }

  function updateCommentCount(count: number) {
    setCommentCountState({ count, itemId: item.id });
    onCommentCountChange(commentTarget, count);
  }


  return (
    <ContentViewer aria-labelledby={titleId} onClose={onClose}>
      <div className="mt-auto grid max-h-[100dvh] overflow-auto overscroll-contain rounded-t-xl bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl sm:m-auto sm:max-h-[88vh] sm:w-full sm:max-w-5xl sm:rounded-xl sm:pb-0">
        <div className="relative grid lg:grid-cols-[minmax(0,1.05fr)_minmax(22rem,.8fr)]">
          <div className="relative">

          {item.imageUrl ? (
            <LookImage
              className="aspect-[4/5] w-full lg:h-full lg:min-h-[34rem]"
              imageUrl={item.imageUrl}
              title={__vt(title)}
            />
          ) : (
            <div className="grid min-h-[18rem] place-items-center bg-zinc-100 p-6 text-center text-zinc-500">
              <WorkspaceText text="No image attached" />
            </div>
          )}
          </div>
          <div className="grid content-start gap-5 p-5 sm:p-7">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex min-w-0 items-center gap-3">
                  <ProfilePostAvatar/>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-zinc-950">
                      <ProfilePostIdentity item={item}/>
                    </p>
                    {meta ? (
                      <p className="truncate text-xs text-zinc-500">{meta}</p>
                    ) : null}
                  </div>
                </div>
                <h2
                  className="mt-3 text-sm font-normal leading-6 text-zinc-800"
                  id={titleId}
                >
                  <WorkspaceText text={title === "New salon look" ? "new salon look" : title} />
                </h2>
                {caption && caption !== title ? (
                  <p className="mt-3 text-sm leading-6 text-zinc-700">
                    <CaptionWithHashtags text={caption} />
                  </p>
                ) : null}
                {item.hashtags.length > 0 ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {item.hashtags.map((tag) => (
                      <a
                        className="rounded-full bg-zinc-100 px-3 py-1 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-200"
                        href={`/explore?q=${encodeURIComponent(`#${tag}`)}`}
                        key={tag}
                      >
                        #{tag}
                      </a>
                    ))}
                  </div>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center gap-2">{postActions}<button type="button" aria-label={__vt("Close post")} onClick={onClose} className="grid size-9 shrink-0 place-items-center rounded-full bg-zinc-100 text-2xl hover:bg-zinc-200">×</button></div>
            </div>
            <div className="post-action-toolbar">
              <ProfileSavePostButton target={commentTarget} isAuthenticated={capabilities.isAuthenticated} initialSaved={item.contentType === "look" && item.isSaved} size="toolbar" />
              <TimelineActionButton
                aria-controls={commentsPanelId}
                aria-label={__vt("Read or write comments")}
                icon="comment"
                onClick={focusCommentsPanel}
                title={__vt("Comment")}
              >
                <WorkspaceText text="Comment" />
              </TimelineActionButton>
              <TimelineActionButton
                aria-label={__vt(`Share ${title}`)}
                icon="share"
                onClick={() => void onShare(item)}
                title={__vt("Share")}
              >
                <WorkspaceText text="Share" />
              </TimelineActionButton>
              <TimelineActionButton
                aria-label={__vt(item.contentType === "look" ? "Book look" : "Book inspiration")}
                disabled={!capabilities.canBook}
                icon="book"
                onClick={() =>
                  onBook({
                    lookId: item.contentType === "look" ? item.id : null,
                    note: caption,
                    title:
                      item.contentType === "look"
                        ? "Book this look"
                        : "Book with this inspiration",
                    updateId: item.contentType === "update" ? item.id : null,
                    startAt: item.contentType === "update" && item.updateType === "last_minute_opening" ? item.startsAt : null,
                  })
                }
                title={__vt(item.contentType === "look" ? "Book look" : "Book inspiration")}
                tone="primary"
              >
                <span data-booking-action-label><WorkspaceText text="Book appointment" /></span>
              </TimelineActionButton>
            </div>
            <div id={commentsPanelId}>
              <ProfilePostCommentThread
                initialCount={commentCount}
                onCountChange={updateCommentCount}
                target={commentTarget}
                viewer={viewer}
              />
            </div>
          </div>
        </div>
      </div>
    </ContentViewer>
  );
}

function BeautyPostDetailDialog({
  capabilities,
  commentCount: initialCommentCount,
  onClose,
  onCommentCountChange,
  onViewInTimeline,
  post,
  salonId,
}: {
  capabilities: SalonProfileViewerCapabilities;
  commentCount: number;
  onClose: () => void;
  onCommentCountChange: (target: PostCommentTarget, count: number) => void;
  onViewInTimeline: (targetId: string) => void;
  post: PublicSalonProfileBeautyPost;
  salonId: string;
}) {
  const __vt = useWorkspaceTranslation();

  const titleId = useId();
  const commentsPanelId = useId();
  const [commentCountState, setCommentCountState] = useState(() => ({
    count: initialCommentCount,
    postId: post.id,
  }));
  const viewer = postCommentViewer(capabilities);
  const commentTarget = beautyPostCommentTarget(post, salonId);
  const before = post.media.find((item) => item.role === "before") ?? post.media[0];
  const after =
    post.media.find((item) => item.role === "after") ??
    post.media.find((item) => item.id !== before?.id) ??
    post.media[1] ??
    before;
  const meta = joinMeta([
    post.staffName ? `With ${post.staffName}` : null,
    post.verificationState === "verified" ? "Verified Visit" : null,
    timeAgo(post.publishedAt),
  ]);
  const caption = usePostCaption(commentTarget, post.caption, capabilities.currentUserId);
  const commentCount =
    commentCountState.postId === post.id
      ? commentCountState.count
      : initialCommentCount;

  function updateCommentCount(count: number) {
    setCommentCountState({ count, postId: post.id });
    onCommentCountChange(commentTarget, count);
  }

  function focusCommentsPanel() {
    const panel = document.getElementById(commentsPanelId);

    panel?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    panel
      ?.querySelector<HTMLTextAreaElement>("textarea")
      ?.focus({ preventScroll: true });
  }


  return (
    <ContentViewer aria-labelledby={titleId} onClose={onClose}>
      <div className="mt-auto grid max-h-[100dvh] overflow-auto overscroll-contain rounded-t-xl bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl sm:m-auto sm:max-h-[88vh] sm:w-full sm:max-w-5xl sm:rounded-xl sm:pb-0">
        <div className="grid lg:grid-cols-[minmax(0,1.05fr)_minmax(22rem,.8fr)]">
          <div className="relative">


          <BeforeAfterCompare
            after={
              after?.url
                ? {
                    alt: `After image from ${post.authorDisplayName}`,
                    id: after.id,
                    url: after.url,
                  }
                : null
            }
            aspectClassName="aspect-[4/5] lg:min-h-[34rem]"
            before={
              before?.url
                ? {
                    alt: `Before image from ${post.authorDisplayName}`,
                    id: before.id,
                    url: before.url,
                  }
                : null
            }
            roundedClassName="rounded-none"
            sizes="(max-width: 1024px) 100vw, 60vw"
          />
          </div>
          <div className="grid content-start gap-5 p-5 sm:p-7">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-full bg-zinc-950 text-xs font-semibold text-white">
                    {post.authorAvatarUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        alt={__vt(`${post.authorDisplayName} profile`)}
                        className="h-full w-full object-cover"
                        src={post.authorAvatarUrl}
                      />
                    ) : (
                      initialsFor(post.authorDisplayName)
                    )}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-zinc-950">
                      <ProfileCustomerIdentity post={post}/>
                    </p>
                    {meta ? (
                      <p className="truncate text-xs text-zinc-500">{meta}</p>
                    ) : null}
                  </div>
                </div>
                <h2
                  className="sr-only"
                  id={titleId}
                >
                  <WorkspaceText text="Shared by customers" />
                </h2>
                {caption ? (
                  <p className="mt-3 text-sm leading-6 text-zinc-700">
                    <WorkspaceText text={caption} />
                  </p>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center gap-2"><PostActions target={commentTarget} viewerId={capabilities.currentUserId} onHidden={onClose} /><button type="button" aria-label={__vt("Close post")} onClick={onClose} className="grid size-9 shrink-0 place-items-center rounded-full bg-zinc-100 text-2xl hover:bg-zinc-200">×</button></div>
            </div>
            <div className="post-action-toolbar">
              <ProfileSavePostButton
                className="min-w-0"
                size="toolbar"
                target={{
                  sourceId: post.id,
                  sourceType: "beauty_post",
                }}
              />

              <TimelineActionButton
                aria-controls={commentsPanelId}
                aria-label={__vt("Read or write comments")}
                icon="comment"
                onClick={focusCommentsPanel}
                title={__vt("Comment")}
              >
                <WorkspaceText text="Comment" />
              </TimelineActionButton>
              <ProfileSharePostButton href={post.postHref} title={caption || "Beauty post"} />
              <ExploreBookButton href={post.booking?.eligible ? post.booking.href : null} name="this salon" contactHref={"/explore/salons/" + salonId} />
            </div>
            <div className="flex flex-wrap gap-2">
              <a
                className="inline-flex min-h-11 min-w-11 max-w-full flex-none items-center justify-center gap-1.5 px-2 py-2 text-xs font-semibold text-zinc-600 transition hover:bg-zinc-50 hover:text-zinc-950 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-zinc-950"
                href={post.postHref}
                title={__vt("Open Beauty post")}
              >
                <TimelineActionIcon name="open" />
                <span className="min-w-0 whitespace-normal break-words"><WorkspaceText text="Open" /></span>
              </a>
              <TimelineActionButton
                aria-label={__vt("View in timeline")}
                icon="timeline"
                onClick={() => onViewInTimeline(`shared-${post.id}`)}
                title={__vt("View in timeline")}
              >
                <WorkspaceText text="Timeline" />
              </TimelineActionButton>
            </div>
            <div id={commentsPanelId}>
              <ProfilePostCommentThread
                initialCount={commentCount}
                onCountChange={updateCommentCount}
                target={commentTarget}
                viewer={viewer}
              />
            </div>
          </div>
        </div>
      </div>
    </ContentViewer>
  );
}

function StaffDetailDialog({
  canBook,
  looks,
  member,
  onBook,
  onClose,
  onOpenLook,
}: {
  canBook: boolean;
  looks: PublicSalonProfileLook[];
  member: PublicSalonProfileStaff;
  onBook: (context: BookingContext) => void;
  onClose: () => void;
  onOpenLook: (look: PublicSalonProfileLook) => void;
}) {
  const __vt = useWorkspaceTranslation();

  const portfolio = looks
    .filter((look) => look.authorStaffId === member.id)
    .slice(0, 6);

  return (
    <Modal onClose={onClose} panelClassName="sm:max-w-3xl" title={__vt(member.displayName)}>
      <div className="grid gap-6">
        <div className="flex items-start gap-4">
          <Avatar logoUrl={member.avatarUrl} name={member.displayName} size="lg" />
          <div className="min-w-0">
            <h3 className="text-2xl font-semibold text-zinc-950">
              {member.displayName}
            </h3>
            {member.jobTitle ? (
              <p className="mt-1 text-sm text-zinc-600">{member.jobTitle}</p>
            ) : null}
            {member.bio ? (
              <p className="mt-3 max-w-xl text-sm leading-6 text-zinc-700">
                {member.bio}
              </p>
            ) : null}
            {member.specialties.length > 0 ? (
              <div className="mt-4 flex flex-wrap gap-2">
                {member.specialties.map((specialty) => (
                  <span
                    className="rounded-full bg-zinc-100 px-3 py-1 text-xs font-semibold text-zinc-700"
                    key={specialty}
                  >
                    {specialty}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={!canBook || !member.onlineBookingEnabled}
            onClick={() =>
              onBook({
                staffId: member.id,
                title: `Book with ${member.displayName}`,
              })
            }
            variant="primary"
          >
            <WorkspaceText text="Book with" /> {member.displayName}
          </Button>
        </div>
        <section>
          <h4 className="font-semibold text-zinc-950"><WorkspaceText text="Portfolio" /></h4>
          {portfolio.length > 0 ? (
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
              {portfolio.map((look) => (
                <button
                  className="overflow-hidden rounded-xl border border-zinc-200 text-left transition hover:border-zinc-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-950"
                  key={look.id}
                  onClick={() => onOpenLook(look)}
                  type="button"
                >
                  <LookImage
                    className="aspect-[4/5] w-full"
                    imageUrl={look.imageUrl}
                    title={look.title}
                  />
                  <p className="truncate px-3 py-2 text-sm font-semibold text-zinc-950">
                    {look.title}
                  </p>
                </button>
              ))}
            </div>
          ) : (
            <p className="mt-3 rounded-xl border border-dashed border-zinc-200 bg-zinc-50 p-4 text-sm text-zinc-600">
              <WorkspaceText text="Portfolio looks will appear when this artist posts published work." />
            </p>
          )}
        </section>
      </div>
    </Modal>
  );
}

function PublicationDrawer({ onClose, publicHref, readiness, setting }: {
  onClose: () => void;
  publicHref: string | null;
  readiness: SalonProfileReadiness;
  setting: SalonProfileSetting;
}) {
  const t = useWorkspaceTranslation();
  return <Modal onClose={onClose} title={t("Publication settings")}>
    <PublicationPanel publicHref={publicHref} readiness={readiness} setting={setting} action={setSalonProfilePublicationAction} />
  </Modal>;
}

export function SalonProfileView({
  capabilities = EMPTY_CAPABILITIES,
  data: initialData,
  rewards,
  error,
  manageData,
  notice,
}: SalonProfileViewProps) {
  const pagination = useSalonProfilePages(initialData);
  const data = pagination.data;
  const __vt = useWorkspaceTranslation();

  const router = useRouter();
  const pathname = usePathname();
  const { profile } = data;
  const isWebsiteView = !manageData || capabilities.isOwnSalon || capabilities.isStaffSalon === true;
  const [editedPreferences, setEditedPreferences] = useState<SalonProfilePreferences | null>(null);
  const preferences = editedPreferences ?? data.preferences ?? DEFAULT_PROFILE_PREFERENCES;
  const [profileSettingsOpen, setProfileSettingsOpen] = useState(false);
  useTransientOverlay(() => setProfileSettingsOpen(false), profileSettingsOpen);
  const [statusEditorOpen, setStatusEditorOpen] = useState(false);
  useTransientOverlay(() => setStatusEditorOpen(false), statusEditorOpen);
  const [operatingHoursOpen, setOperatingHoursOpen] = useState(false);
  useTransientOverlay(() => setOperatingHoursOpen(false), operatingHoursOpen);
  const [hoursInfoOpen, setHoursInfoOpen] = useState(false);
  useTransientOverlay(() => setHoursInfoOpen(false), hoursInfoOpen);
  const [contentManagerOpen, setContentManagerOpen] = useState(false);
  useTransientOverlay(() => setContentManagerOpen(false), contentManagerOpen);
  const [publishedPosts, setPublishedPosts] = useState<ProfileFeedItem[]>([]);
  const hasGalleryPhotos = [...data.feed, ...publishedPosts].some(post => post.imageUrl)
    || data.looks.some(look => look.imageUrl) || data.beautyPosts.some(post => post.media.some(media => media.url));
  const visibleTabs = TABS.filter(tab => {
    if (tab.id === "services") return preferences.show_services && (!isWebsiteView || data.services.length > 0);
    if (tab.id === "team") return preferences.show_team && (!isWebsiteView || data.staff.length > 0);
    if (tab.id === "gallery") return !isWebsiteView || hasGalleryPhotos;
    if (tab.id === "about") return !isWebsiteView || salonAboutParagraphs(profile).length > 0 || Boolean(profile.addressLine1 || profile.phone || profile.website);
    return true;
  });
  const mainTabs = visibleTabs.filter(tab => ["discover", "gallery", "services", "team", ...(isWebsiteView ? ["experiences"] : [])].includes(tab.id));
  const hiddenPosts = useHiddenPosts(capabilities.currentUserId);
  const visibleBeautyPosts = data.beautyPosts.filter(post => !hiddenPosts.includes(`beauty_post:${post.id}`));
  const [publishedLooks, setPublishedLooks] = useState<PublicSalonProfileLook[]>([]);
  const sortedLooks = useMemo(
    () =>
      mergePublishedItems(publishedLooks, data.looks).filter(look => !hiddenPosts.includes(`salon_profile_look:${look.id}`)).sort((left, right) => {
        if (left.isPinned !== right.isPinned) {
          return left.isPinned ? -1 : 1;
        }

        return (right.publishedAt ?? "").localeCompare(left.publishedAt ?? "");
      }),
    [data.looks, publishedLooks, hiddenPosts],
  );
  const lookById = useMemo(
    () => new Map(sortedLooks.map((look) => [look.id, look])),
    [sortedLooks],
  );
  const [selectedTab, setSelectedTab] = useState<TabId>("discover");
  const [selectedMood, setSelectedMood] = useState<string | null>(null);
  const [featuredLookId, setFeaturedLookId] = useState<string | null>(null);
  const [detailLook, setDetailLook] = useState<PublicSalonProfileLook | null>(
    null,
  );
  useTransientOverlay(() => setDetailLook(null), Boolean(detailLook));
  const [detailPost, setDetailPost] = useState<ProfileFeedItem | null>(null);
  useTransientOverlay(() => setDetailPost(null), Boolean(detailPost));
  const [detailBeautyPost, setDetailBeautyPost] =
    useState<PublicSalonProfileBeautyPost | null>(null);
  useTransientOverlay(() => setDetailBeautyPost(null), Boolean(detailBeautyPost));
  const [detailStaff, setDetailStaff] =
    useState<PublicSalonProfileStaff | null>(null);
  useTransientOverlay(() => setDetailStaff(null), Boolean(detailStaff));
  const [composerType, setComposerType] = useState<ComposerType | null>(null);
  const [composerPresented, setComposerPresented] = useState(false);
  const [pendingPost, setPendingPost] = useState<PendingSalonPost | null>(null);
  const [restoredPostReceipt, setRestoredPostReceipt] = useState<{ scope: string; receipt: SalonPostReceipt } | null>(null);
  const postScope = `${capabilities.currentUserId ?? "guest"}:${profile.salonId}`;
  const activePostScope = useRef(postScope);
  useLayoutEffect(() => { activePostScope.current = postScope; }, [postScope]);
  useEffect(() => {
    if (!capabilities.currentUserId) return;
    try {
      const saved = readSalonPostReceipt(capabilities.currentUserId, profile.salonId);
      if (!saved) return;
      queueMicrotask(() => {
        if (activePostScope.current !== postScope) return;
        setRestoredPostReceipt({ scope: postScope, receipt: saved });
        setComposerType(saved.input.contentType ?? "auto");
        setComposerPresented(false);
        setPendingPost({ authorUserId: capabilities.currentUserId!, salonId: profile.salonId,
          requestId: saved.requestId, phase: "unknown", progress: 0, previewUrl: null,
          caption: saved.input.caption ?? "", title: saved.input.title ?? "" });
      });
    } catch (receiptError) {
      queueMicrotask(() => { if (activePostScope.current === postScope) setStatusMessage(receiptError instanceof Error ? receiptError.message : "A saved post confirmation needs attention before posting again."); });
    }
  }, [capabilities.currentUserId, postScope, profile.salonId]);
  function openComposer(type: ComposerType) {
    try {
      const saved = capabilities.currentUserId ? readSalonPostReceipt(capabilities.currentUserId, profile.salonId) : null;
      if (saved) {
        setRestoredPostReceipt({ scope: postScope, receipt: saved });
        setComposerType(saved.input.contentType ?? "auto");
        setComposerPresented(true);
        return;
      }
    } catch (receiptError) {
      setStatusMessage(receiptError instanceof Error ? receiptError.message : "A saved post confirmation needs attention before posting again.");
      return;
    }
    if (!composerType) setComposerType(type);
    setComposerPresented(true);
  }
  const visiblePendingPost = pendingPost && capabilities.canCreateContent && pendingPost.authorUserId === capabilities.currentUserId
    && pendingPost.salonId === profile.salonId ? pendingPost : null;
  const pendingPostCard = visiblePendingPost ? <PendingSalonPostCard pending={visiblePendingPost} onResume={() => setComposerPresented(true)} /> : null;
  const [profileEditorOpen, setProfileEditorOpen] = useState(false);
  useTransientOverlay(() => setProfileEditorOpen(false), profileEditorOpen);
  const [publicationOpen, setPublicationOpen] = useState(false);
  useTransientOverlay(() => setPublicationOpen(false), publicationOpen);
  const [ownerMenuOpen, setOwnerMenuOpen] = useState(false);
  useTransientOverlay(() => setOwnerMenuOpen(false), ownerMenuOpen);
  const [salonReportOpen, setSalonReportOpen] = useState(false);
  useTransientOverlay(() => setSalonReportOpen(false), salonReportOpen);
  useCloseOnNavigation(() => setOwnerMenuOpen(false), ownerMenuOpen);
  const ownerMenuButtonRef = useRef<HTMLButtonElement | null>(null);
  const ownerMenuRef = useRef<HTMLDivElement | null>(null);
  const [experienceFilter, setExperienceFilter] =
    useState<"all" | "issues" | "verified" | "good">("all");
  const [verifiedExperiencesOnly, setVerifiedExperiencesOnly] = useState(false);
  const [commentTarget, setCommentTarget] = useState<PostCommentTarget | null>(null);
  useTransientOverlay(() => setCommentTarget(null), Boolean(commentTarget));
  const [commentCountOverrides, setCommentCountOverrides] = useState(
    new Map<string, number>(),
  );
  const [savedLookIds, setSavedLookIds] = useState(
    new Set(sortedLooks.filter((look) => look.isSaved).map((look) => look.id)),
  );
  const [saveCounts, setSaveCounts] = useState(
    new Map(sortedLooks.map((look) => [look.id, look.saveCount])),
  );
  const [visibleTimelineCount, setVisibleTimelineCount] = useState(
    INITIAL_TIMELINE_ITEM_COUNT,
  );
  const timelineSentinelRef = useRef<HTMLDivElement | null>(null);
  const timelineHashHandledRef = useRef<string | null>(null);
  const tabScrollPositions = useRef<Record<TabId, number>>({
    about: 0,
    discover: 0,
    experiences: 0,
    gallery: 0,
    services: 0,
    team: 0,
  });
  useRememberedExperience({
    namespace: "salon-profile",
    scope: capabilities.currentUserId ?? "guest",
    key: `${profile.salonId}:${pathname}:${manageData ? "manage" : "public"}`,
  }, {
    enabled: !error,
    value: () => ({ selectedTab, selectedMood, featuredLookId, experienceFilter, verifiedExperiencesOnly,
      visibleTimelineCount: Math.min(120, visibleTimelineCount), tabScrollPositions: tabScrollPositions.current }),
    validate: isProfileExperience,
    onEmpty() {
      setSelectedTab("discover");
      setSelectedMood(null);
      setFeaturedLookId(null);
      setExperienceFilter("all");
      setVerifiedExperiencesOnly(false);
      setVisibleTimelineCount(INITIAL_TIMELINE_ITEM_COUNT);
      for (const tab of TABS) tabScrollPositions.current[tab.id] = 0;
    },
    onRestore(state) {
      const tab = visibleTabs.some(item => item.id === state.selectedTab) ? state.selectedTab : "discover";
      setSelectedTab(tab);
      setSelectedMood(state.selectedMood && sortedLooks.some(look => look.mood === state.selectedMood) ? state.selectedMood : null);
      setFeaturedLookId(state.featuredLookId && lookById.has(state.featuredLookId) ? state.featuredLookId : null);
      setExperienceFilter(state.experienceFilter);
      setVerifiedExperiencesOnly(Boolean(state.verifiedExperiencesOnly));
      setVisibleTimelineCount(Math.max(INITIAL_TIMELINE_ITEM_COUNT, Math.min(state.visibleTimelineCount, data.feed.length + data.looks.length + data.beautyPosts.length, 120)));
      Object.assign(tabScrollPositions.current, state.tabScrollPositions);
    },
  });
  useEffect(() => {
    function rememberTabScroll() { tabScrollPositions.current[selectedTab] = window.scrollY; }
    window.addEventListener("scroll", rememberTabScroll, { passive: true });
    return () => window.removeEventListener("scroll", rememberTabScroll);
  }, [selectedTab]);

  useEffect(() => {
    let cancelled = false;

    function syncTabFromHash() {
      const nextTab = tabFromHash(window.location.hash);

      if (!nextTab) {
        return;
      }

      window.setTimeout(() => {
        if (!cancelled) {
          setSelectedTab(nextTab);
          if(window.location.hash==="#feedback-good")setExperienceFilter("good");
          else if(window.location.hash==="#feedback-issue")setExperienceFilter("issues");
          else if(["#customer-experiences", "#reviews"].includes(window.location.hash))setExperienceFilter("all");
        }
      }, 0);
    }

    syncTabFromHash();
    window.addEventListener("hashchange", syncTabFromHash);

    return () => {
      cancelled = true;
      window.removeEventListener("hashchange", syncTabFromHash);
    };
  }, []);
  useEffect(() => {
    if (selectedTab !== "experiences") {
      return undefined;
    }

    let frame = 0;
    function scrollToAnchor() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const anchor = salonProfileAnchor(window.location.hash);
        if (!anchor) return;
        const target = document.getElementById(anchor.targetId);
        if (anchor.expandTrust && target instanceof HTMLDetailsElement) target.open = true;
        target?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
    scrollToAnchor();
    window.addEventListener("hashchange", scrollToAnchor);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("hashchange", scrollToAnchor); };
  }, [selectedTab]);

  const followState = useSalonFollowState(profile.salonId, capabilities.currentUserId, profile.isFollowing);
  const isFollowing = followState.following;
  const [, setFollowerCount] = useState(profile.followerCount);
  const [statusMessage, setStatusMessage] = useState("");
  const [authPromptIntent, setAuthPromptIntent] =
    useState<AuthPromptIntent | null>(null);
  useTransientOverlay(() => setAuthPromptIntent(null), Boolean(authPromptIntent));
  const [surpriseIndex, setSurpriseIndex] = useState(0);
  const [isPending, startTransition] = useTransition();
  function bookingHref(context: BookingContext) {
    const params = new URLSearchParams({ source: "public_profile" });
    if (context?.startAt) params.set("startAt", context.startAt);

    const inspirationId = context?.lookId ?? context?.updateId ?? null;

    if (inspirationId) {
      params.set("inspiration", inspirationId);
      return `/book/${profile.salonId}?${params.toString()}`;
    }

    if (context?.serviceId) {
      params.set("serviceId", context.serviceId);
    }

    if (context?.staffId) {
      params.set("staffId", context.staffId);
    }

    return `/book/${profile.salonId}?${params.toString()}`;
  }

  function openBooking(context: BookingContext = { title: "Book now" }) {
    window.dispatchEvent(new CustomEvent("reylumi:quick-book", { detail: { href: bookingHref(context) } }));
  }

  const isManagedViewer =
    Boolean(manageData) ||
    capabilities.isOwnSalon ||
    capabilities.canCreateContent ||
    capabilities.canEditProfile ||
    capabilities.canManageContent;
  const moodOptions = useMemo(() => {
    const moods = Array.from(
      new Set(
        sortedLooks
          .map((look) => look.mood?.trim())
          .filter((mood): mood is string => Boolean(mood)),
      ),
    );

    return moods.length > 0 ? [...moods, "Surprise me"] : ["Surprise me"];
  }, [sortedLooks]);
  const matchingLooks = selectedMood
    ? sortedLooks.filter((look) => look.mood === selectedMood)
    : sortedLooks;
  const featuredLook =
    (featuredLookId
      ? matchingLooks.find((look) => look.id === featuredLookId) ??
        sortedLooks.find((look) => look.id === featuredLookId)
      : null) ??
    matchingLooks[0] ??
    sortedLooks[0] ??
    null;
  const primaryMobileLook = matchingLooks[0] ?? sortedLooks[0] ?? null;
  const existingFeedItems = data.feed.length
    ? data.feed.map(item => ({ ...item, salonName: profile.name }))
    : sortedLooks.map((look): ProfileFeedItem => ({
        authorRole: look.authorRole,
        salonName: profile.name,
        authorAvatarUrl: look.authorAvatarUrl,
        authorName: look.authorDisplayName || profile.name,
        authorStaffId: look.authorStaffId,
        bookingLookId: look.id,
        caption: look.caption ?? look.emotionalDescription,
        commentCount: look.commentCount,
        contentType: "look",
        durationMinutes: look.durationMinutes,
        id: look.id,
        imageUrl: look.imageUrl,
        isPinned: look.isPinned,
        isSaved: look.isSaved,
        mood: look.mood,
        publishedAt: look.publishedAt,
        recommendedStaffId: look.recommendedStaffId,
        recommendedStaffName: look.recommendedStaffName,
        salonId: profile.salonId,
        saveCount: look.saveCount,
        serviceId: look.serviceId,
        serviceName: look.serviceName,
        startingPrice: look.startingPrice,
        hashtags: look.hashtags,
        title: look.title,
      }));
  const feedItems = visibleSalonPosts(mergePublishedItems(publishedPosts, existingFeedItems), data.directoryListing).filter(item => !hiddenPosts.includes(postIdentity(profileFeedCommentTarget(item, item.title))));
  const timelineItems = buildTimelineItems({
    beautyPosts: visibleBeautyPosts,
    feedItems,
  });
  const visibleTimelineItems = timelineItems.slice(0, visibleTimelineCount);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (detailLook && hiddenPosts.includes(`salon_profile_look:${detailLook.id}`)) setDetailLook(null);
      if (detailPost && hiddenPosts.includes(postIdentity(profileFeedCommentTarget(detailPost, detailPost.title)))) setDetailPost(null);
      if (detailBeautyPost && hiddenPosts.includes(`beauty_post:${detailBeautyPost.id}`)) setDetailBeautyPost(null);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [hiddenPosts, detailLook, detailPost, detailBeautyPost]);


  useEffect(() => {
    const hash = window.location.hash.replace(/^#/, "");

    if (
      !hash.startsWith("look-") &&
      !hash.startsWith("update-") &&
      !hash.startsWith("shared-")
    ) {
      return undefined;
    }

    if (timelineHashHandledRef.current === hash) {
      return undefined;
    }

    const targetIndex = timelineItems.findIndex((item) => item.id === hash);

    if (targetIndex < 0) {
      return undefined;
    }

    let scrollTimer: number | undefined;
    const stateTimer = window.setTimeout(() => {
      timelineHashHandledRef.current = hash;
      setSelectedTab("gallery");
      const target = timelineItems[targetIndex];
      if (target.type === "post") setDetailPost(target.item);
      else setDetailBeautyPost(target.posts[0] ?? null);
      setVisibleTimelineCount((current) =>
        Math.max(current, targetIndex + 1, INITIAL_TIMELINE_ITEM_COUNT),
      );
      scrollTimer = window.setTimeout(() => {
        document
          .getElementById(hash)
          ?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 120);
    }, 0);

    return () => {
      window.clearTimeout(stateTimer);

      if (scrollTimer !== undefined) {
        window.clearTimeout(scrollTimer);
      }
    };
  }, [timelineItems]);

  const galleryItems = buildGalleryItems({
    beautyPosts: visibleBeautyPosts,
    feedItems,
  });
  const address = formatAddress(profile);

  useEffect(() => {
    if (!ownerMenuOpen) {
      return;
    }

    function onOutsideClick(event: Event) {
      if (event.type === "focusin" && (!(event.target instanceof Element) || !event.target.matches(":focus-visible"))) return;
      const target = event.target;

      if (!(target instanceof Node)) {
        return;
      }

      if (
        ownerMenuRef.current?.contains(target) ||
        ownerMenuButtonRef.current?.contains(target)
      ) {
        return;
      }

      setOwnerMenuOpen(false);
    }

    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape") {
        return;
      }

      setOwnerMenuOpen(false);
      ownerMenuButtonRef.current?.focus();
    }

    document.addEventListener("click", onOutsideClick, true);
    document.addEventListener("focusin", onOutsideClick, true);
    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("click", onOutsideClick, true);
      document.removeEventListener("focusin", onOutsideClick, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [ownerMenuOpen]);

  useEffect(() => {
    if (
      selectedTab !== "discover" ||
      visibleTimelineCount >= timelineItems.length
    ) {
      return;
    }

    const sentinel = timelineSentinelRef.current;

    if (!sentinel) {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisibleTimelineCount((current) =>
            Math.min(timelineItems.length, current + TIMELINE_LOAD_STEP),
          );
        }
      },
      { rootMargin: "720px 0px" },
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [selectedTab, timelineItems.length, visibleTimelineCount]);

  function refresh() {
    router.refresh();
  }

  function commentCountForTarget(target: PostCommentTarget, fallback: number) {
    return commentCountOverrides.get(postCommentKey(target)) ?? fallback;
  }

  function updateCommentCountForTarget(
    target: PostCommentTarget,
    commentCount: number,
  ) {
    setCommentCountOverrides((current) => {
      if (current.get(postCommentKey(target)) === commentCount) {
        return current;
      }

      const next = new Map(current);

      next.set(postCommentKey(target), commentCount);
      return next;
    });
  }

  function selectMood(mood: string) {
    if (mood === "Surprise me") {
      const pool = sortedLooks.filter((look) => look.id !== featuredLook?.id);
      const source = pool.length > 0 ? pool : sortedLooks;
      const nextLook = source[surpriseIndex % Math.max(1, source.length)];
      setSelectedMood(null);
      setFeaturedLookId(nextLook?.id ?? null);
      setSurpriseIndex((current) => current + 1);
      return;
    }

    setSelectedMood(mood);
    setFeaturedLookId(null);
  }

  function changeTab(tab: TabId) {
    if (tab === selectedTab) {
      return;
    }

    tabScrollPositions.current[selectedTab] = window.scrollY;
    setSelectedTab(tab);
    window.requestAnimationFrame(() => {
      window.scrollTo({
        behavior: "auto",
        top: Math.max(0, (document.getElementById(`salon-profile-tab-${tab}`)?.closest('[role="tablist"]')?.getBoundingClientRect().top ?? 0) + window.scrollY - 96),
      });
    });
  }

  function renderPostActions(item: ProfileFeedItem) {
    const actions = <PostActions target={profileFeedCommentTarget(item, item.caption || item.title)} viewerId={capabilities.currentUserId} onChanged={refresh} onHidden={()=>{const next=feedItems.find(post=>post.id !== item.id);setDetailPost(next ?? null);}} onOpen={()=>openTimelinePost(item)} onShare={preferences.allow_sharing?()=>shareSalon(item):undefined} isFeatured={item.isPinned}/>;
    return actions;
  }

  function openTimelinePost(item: ProfileFeedItem) {
    setDetailPost(item);
  }

  function openWebsiteComments(target: PostCommentTarget, count: number) {
    updateCommentCountForTarget(target, commentCountForTarget(target, count));
    setCommentTarget(target);
  }

  function renderWebsitePostEngagement(item: ProfileFeedItem) {
    const target = profileFeedCommentTarget(item, item.title || item.caption || "Salon post");
    const look = item.contentType === "look" ? lookById.get(item.id) : undefined;
    const context: BookingContext = {
      title: item.contentType === "look" ? "Book this look" : "Book with this inspiration",
      lookId: item.contentType === "look" ? item.id : null,
      updateId: item.contentType === "update" ? item.id : null,
      startAt: item.contentType === "update" && item.updateType === "last_minute_opening" ? item.startsAt : null,
    };
    return <WebsitePostEngagement
      loveButton={preferences.allow_saves ? <SavePostButton target={target} isAuthenticated={capabilities.isAuthenticated}
        initialSaved={item.contentType === "look" ? (look ? savedLookIds.has(look.id) : item.isSaved) : undefined}
        saveCount={item.contentType === "look" ? (saveCounts.get(item.id) ?? item.saveCount) : undefined}
        onSavedChange={look ? active => applyLookSaveState(look, active) : undefined} size="toolbar" showZeroCount/> : null}
      shareHref={preferences.allow_sharing ? "/explore/salons/" + profile.salonId + "#" + item.contentType + "-" + item.id : undefined}
      shareTitle={item.title || profile.name}
      commentCount={commentCountForTarget(target, item.commentCount)}
      onComment={preferences.allow_comments ? () => openWebsiteComments(target, item.commentCount) : undefined}
      bookButton={capabilities.canBook || !isManagedViewer ? <ExploreBookButton
        href={capabilities.canBook ? bookingHref(context) : null} name={item.title || profile.name}
        contactHref={`/explore/salons/${profile.salonId}`} phoneHref={profile.phone ? `tel:${profile.phone}` : null}/> : null}
    />;
  }

  function renderWebsiteLibraryEngagement(photo: WebsiteLibraryPhoto) {
    const item = galleryItems.find(item => item.id === photo.id);
    if (!item) return null;
    if (item.type === "feed") return renderWebsitePostEngagement(item.item);
    const target = beautyPostCommentTarget(item.post, profile.salonId);
    return <WebsitePostEngagement
      loveButton={preferences.allow_saves ? <SavePostButton target={target} isAuthenticated={capabilities.isAuthenticated} size="toolbar" showZeroCount/> : null}
      shareHref={preferences.allow_sharing ? item.post.postHref : undefined}
      shareTitle={item.post.caption || profile.name}
      commentCount={commentCountForTarget(target, item.post.commentCount)}
      onComment={preferences.allow_comments ? () => openWebsiteComments(target, item.post.commentCount) : undefined}
      bookedCount={item.post.booking?.eligible ? item.post.booking.bookedCount : null}
      bookButton={capabilities.canBook || !isManagedViewer ? <ExploreBookButton
        href={item.post.booking?.eligible ? item.post.booking.href : null} name={profile.name}
        contactHref={`/explore/salons/${profile.salonId}`} phoneHref={profile.phone ? `tel:${profile.phone}` : null}/> : null}
    />;
  }

  function openGalleryItem(item: GalleryItem) {
    if (item.type === "beauty") {
      setDetailBeautyPost(item.post);
      return;
    }

    openTimelinePost(item.item);
  }

  function viewInTimeline(targetId: string) {
    tabScrollPositions.current[selectedTab] = window.scrollY;

    const targetIndex = timelineItems.findIndex((item) => item.id === targetId);

    if (targetIndex >= 0) {
      setVisibleTimelineCount((current) =>
        Math.max(current, targetIndex + 1, INITIAL_TIMELINE_ITEM_COUNT),
      );
    }

    setDetailLook(null);
    setDetailPost(null);
    setDetailBeautyPost(null);
    setSelectedTab("discover");
    window.setTimeout(() => {
      document
        .getElementById(targetId)
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 80);
  }

  function onTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") {
      return;
    }

    event.preventDefault();
    const currentIndex = mainTabs.findIndex((tab) => tab.id === selectedTab);
    const direction = event.key === "ArrowRight" ? 1 : -1;
    const nextIndex = (currentIndex + direction + mainTabs.length) % mainTabs.length;
    changeTab(mainTabs[nextIndex].id);
  }

  function applyLookSaveState(look: PublicSalonProfileLook, active: boolean) {
    setSavedLookIds((current) => {
      const wasSaved = current.has(look.id);

      if (wasSaved === active) {
        return current;
      }

      setSaveCounts((counts) => {
        const nextCounts = new Map(counts);
        const currentCount = nextCounts.get(look.id) ?? 0;

        nextCounts.set(look.id, Math.max(0, currentCount + (active ? 1 : -1)));
        return nextCounts;
      });

      const next = new Set(current);

      if (active) {
        next.add(look.id);
      } else {
        next.delete(look.id);
      }

      return next;
    });
  }

  function toggleSave(look: PublicSalonProfileLook) {
    startTransition(async () => {
      const result = await toggleSalonLookSaveAction(look.id, profile.salonId);

      if (result.error) {
        if (isAuthIntentMessage(result.error)) {
          setAuthPromptIntent("save");
          return;
        }

        setStatusMessage(result.error);
        return;
      }

      applyLookSaveState(look, result.active);
      setStatusMessage(result.active ? "Look saved." : "Look removed.");
    });
  }

  function toggleFollow() {
    startTransition(async () => {
      const result = await toggleSalonFollowAction(profile.salonId);

      if (result.error) {
        if (isAuthIntentMessage(result.error)) {
          setAuthPromptIntent("follow");
          return;
        }

        setStatusMessage(result.error);
        return;
      }

      followState.commit(result.active);
      setFollowerCount((current) =>
        Math.max(0, current + (result.active ? 1 : -1)),
      );
      setStatusMessage("");
    });
  }

  async function shareSalon(item?: ProfileFeedItem) {
    if (!preferences.allow_sharing) return;
    const shareUrl = item
      ? `${window.location.origin}/explore/salons/${profile.salonId}#${item.contentType}-${item.id}`
      : window.location.href;

    if (navigator.share) {
      try {
        await navigator.share({
          title: item?.title ?? profile.name,
          text: item?.caption ?? profile.tagline ?? profile.description ?? profile.name,
          url: shareUrl,
        });
        setStatusMessage("Shared.");
        return;
      } catch {
        return;
      }
    }

    if (navigator.clipboard) {
      await navigator.clipboard.writeText(shareUrl);
      setStatusMessage("Link copied.");
      return;
    }

    setStatusMessage("Copy the profile link from your browser.");
  }

  function renderDiscover(asTimeline = false) {
    if (!asTimeline && (!manageData || capabilities.isOwnSalon)) {
      return <SalonWebsiteHome libraryPhotos={galleryItems} onLibraryPhoto={photo => { const item = galleryItems.find(item => item.id === photo.id); if (item) openGalleryItem(item); }} renderPostEngagement={renderWebsitePostEngagement} renderLibraryEngagement={renderWebsiteLibraryEngagement} renderLibraryActions={photo => {
        const item = galleryItems.find(item => item.id === photo.id);
        return item?.type === "feed" ? renderPostActions(item.item) : item?.type === "beauty" ? <PostActions
          target={beautyPostCommentTarget(item.post, profile.salonId)} viewerId={capabilities.currentUserId}
          onChanged={refresh} onOpen={() => openGalleryItem(item)}/> : null;
      }} rewards={rewards} data={data} preferences={preferences} posts={feedItems} canBook={capabilities.canBook} onPost={openTimelinePost} onGallery={() => changeTab("gallery")} onServices={() => changeTab("services")} onTeam={() => changeTab("team")} onBook={openBooking} onStaff={setDetailStaff} onReviews={() => changeTab("experiences")} renderPostActions={renderPostActions} composer={capabilities.isOwnSalon && capabilities.canCreateContent ? <div className="grid gap-2">{pendingPostCard}<ComposerCard logoUrl={profile.logoImageUrl} name={profile.name} onOpen={openComposer}/>{capabilities.canManageContent ? <button type="button" className="justify-self-end text-xs font-medium text-zinc-500 hover:text-brand-orange" onClick={() => setContentManagerOpen(true)}><WorkspaceText text="Manage posts" /></button> : null}</div> : null}/>;
    }
    return (
      <div className="mx-auto grid w-full max-w-4xl gap-3">
        {pendingPostCard}
        {capabilities.canCreateContent ? (
          <ComposerCard
            logoUrl={profile.logoImageUrl}
            name={profile.name}
            onOpen={openComposer}
          />
        ) : manageData && !capabilities.canEditProfile ? (
          <section className="border-zinc-200/80 bg-white p-5 text-sm text-zinc-600 rounded-none border-0 shadow-none">
            <WorkspaceText text="Posting is disabled for your staff profile." />
          </section>
        ) : null}
        {visibleTimelineItems.length === 0 ? (
          <EmptyState title={__vt("No recent posts")}>
            <WorkspaceText text="Published looks, salon updates, and customer shares will appear here from newest to oldest." />
          </EmptyState>
        ) : (
          <section aria-label={__vt("Salon timeline")} className="grid gap-3">
            {visibleTimelineItems.map((timelineItem) => {
              if (timelineItem.type === "shared") {
                return (
                  <div id={timelineItem.id} key={timelineItem.id}>
                    <BeautyTransformationsSection
                      commentCountForPost={(post) =>
                        commentCountForTarget(
                          beautyPostCommentTarget(post, profile.salonId),
                          post.commentCount,
                        )
                      }
                      onOpenPost={setDetailBeautyPost}
                      posts={timelineItem.posts}
                    />
                  </div>
                );
              }

              const item = timelineItem.item;
              const look =
                item.contentType === "look" ? lookById.get(item.id) ?? null : null;

              return (
                <FeedCard
                  capabilities={capabilities}
                  commentCount={commentCountForTarget(
                    profileFeedCommentTarget(
                      item,
                      item.contentType === "look"
                        ? item.title
                        : item.caption || item.title || "Salon update",
                    ),
                    item.commentCount,
                  )}
                  item={item}
                  key={timelineItem.id}
                  look={look}
                  logoUrl={profile.logoImageUrl}
                  onBook={openBooking}
                  onCommentCountChange={updateCommentCountForTarget}
                  onOpenPost={openTimelinePost}
                  onRefresh={refresh}
                  onSavedChange={applyLookSaveState}
                  onShare={shareSalon}
                  saved={look ? savedLookIds.has(look.id) : false}
                  saveCount={look ? saveCounts.get(look.id) ?? 0 : 0}
                />
              );
            })}
            <div
              className="grid min-h-24 place-items-center text-sm font-semibold text-zinc-500"
              ref={timelineSentinelRef}
            >
              <WorkspaceText text={visibleTimelineCount < timelineItems.length
                ? "Loading older posts"
                : pagination.hasMore ? "More posts available" : "End of timeline"} />
            </div>
          </section>
        )}
      </div>
    );
  }

  function renderGallery() {
    const visibleGalleryItems = selectedMood
      ? galleryItems.filter(
          (item) =>
            item.type === "feed" &&
            item.item.contentType === "look" &&
            item.item.mood === selectedMood,
        )
      : galleryItems;

    if (visibleGalleryItems.length === 0) {
      return (
        <EmptyState title={__vt("Gallery is waiting")}>
          <WorkspaceText text="Images from published posts and customer shares will build this gallery automatically." />
        </EmptyState>
      );
    }

    return (
      <section className="grid gap-5">
        {moodOptions.length > 1 ? (
          <div className="flex gap-2 overflow-x-auto pb-1">
            <button
              className={[
                "shrink-0 rounded-full border px-4 py-2 text-sm font-semibold",
                selectedMood
                  ? "border-zinc-200 bg-white text-zinc-700"
                  : "border-zinc-950 bg-zinc-950 text-white",
              ].join(" ")}
              onClick={() => {
                setSelectedMood(null);
                setFeaturedLookId(null);
              }}
              type="button"
            >
              <WorkspaceText text="All images" />
            </button>
            {moodOptions
              .filter((mood) => mood !== "Surprise me")
              .map((mood) => (
                <button
                  className={[
                    "shrink-0 rounded-full border px-4 py-2 text-sm font-semibold",
                    selectedMood === mood
                      ? "border-zinc-950 bg-zinc-950 text-white"
                      : "border-zinc-200 bg-white text-zinc-700",
                  ].join(" ")}
                  key={mood}
                  onClick={() => selectMood(mood)}
                  type="button"
                >
                  {mood}
                </button>
              ))}
          </div>
        ) : null}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
          {visibleGalleryItems.map((galleryItem) => {
            const feedGalleryItem =
              galleryItem.type === "feed" ? galleryItem : null;

            return (
              <div
                className="group relative overflow-hidden rounded-2xl bg-zinc-100 shadow-[0_14px_40px_rgba(24,24,27,.06)]"
                key={galleryItem.id}
              >
                <button
                  className="relative block aspect-[4/5] w-full overflow-hidden rounded-t-2xl text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-950"
                  onClick={() => openGalleryItem(galleryItem)}
                  type="button"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    alt={__vt(galleryItem.title)}
                    className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.02] motion-reduce:transition-none"
                    src={galleryItem.imageUrl}
                  />
                  <span className="absolute inset-x-0 bottom-0 bg-white/92 p-3 opacity-0 shadow-[0_-12px_30px_rgba(24,24,27,.08)] transition group-hover:opacity-100 group-focus-within:opacity-100">
                    <span className="block text-sm font-semibold text-zinc-950">
                      <WorkspaceText text={galleryItem.title} />
                    </span>
                    <span className="mt-1 block text-xs text-zinc-600">
                      {galleryItem.type === "feed"
                        ? joinMeta([
                            resolvePostIdentity({source:"salon",salonName:profile.name,authorName:galleryItem.item.authorName,authorRole:galleryItem.item.authorRole}).primaryName,
                            galleryItem.item.contentType === "look"
                              ? galleryItem.item.mood
                              : "Salon update",
                            galleryItem.item.serviceName,
                            timeAgo(galleryItem.item.publishedAt),
                          ])
                        : joinMeta([
                            galleryItem.post.authorDisplayName,
                            "Shared by customer",
                            timeAgo(galleryItem.post.publishedAt),
                          ])}
                    </span>
                  </span>
                </button>
                <div className="absolute right-2 top-2">{feedGalleryItem ? renderPostActions(feedGalleryItem.item) : <PostActions onOpen={()=>openGalleryItem(galleryItem)}/>}</div>
                {renderWebsiteLibraryEngagement(galleryItem)}
              </div>
            );
          })}
        </div>
      </section>
    );
  }

  function renderServices() {
    if (!manageData || capabilities.isOwnSalon) return <section className="border-zinc-200 bg-white p-4 sm:p-6 rounded-none border-0 shadow-none"><h3 className="mb-4 text-lg font-semibold"><WorkspaceText text="Our services" /></h3><WebsiteServices services={data.services} posts={feedItems} canBook={capabilities.canBook} onBook={openBooking} salonId={profile.salonId}/></section>;
    if (data.services.length === 0) {
      return (
        <EmptyState title={__vt("No services published")}>
          <WorkspaceText text="Services will appear once the salon has active catalog items." />
        </EmptyState>
      );
    }

    return <ServiceMenu services={data.services} canBook={capabilities.canBook} bookingHref={serviceId => bookingHref({serviceId, title: "Book service"})}/>;
  }

  function renderTeam() {
    if (!manageData || capabilities.isOwnSalon) return <section className="border-zinc-200 bg-white p-4 sm:p-6 rounded-none border-0 shadow-none"><h3 className="mb-4 text-lg font-semibold"><WorkspaceText text="Meet our team" /></h3><WebsiteTeam members={data.staff} canBook={capabilities.canBook} onBook={openBooking} onOpen={setDetailStaff} salonId={profile.salonId}/></section>;
    if (data.staff.length === 0) {
      return (
        <EmptyState title={__vt("Team is not published yet")}>
          <WorkspaceText text="Artists will appear when active staff profiles are available." />
        </EmptyState>
      );
    }

    return <TeamMenu members={data.staff} canBook={capabilities.canBook} bookingHref={staffId=>bookingHref({staffId,title:"Book with professional"})} onOpen={setDetailStaff}/>;
  }

  function renderExperiences() {
    const visibleExperiences = data.experiences.filter(experience =>
      (!(verifiedExperiencesOnly || experienceFilter === "verified") || experience.verificationStatus === "verified") &&
      (experienceFilter !== "issues" || experience.feedbackState === "issue") &&
      (experienceFilter !== "good" || experience.feedbackState === "good")
    );
    return (
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,.45fr)]">
        <div className={experienceStyles.section} id="customer-experiences">
          <div>
            <h3 className={experienceStyles.heading}><WorkspaceText text="Customer experiences" /></h3>
            <p className={experienceStyles.description}><WorkspaceText text="Shared reviews may have different totals." /></p>
          </div>
          <div className={experienceStyles.filters}>
            <div className={experienceStyles.chips}>
              {(["all", "good", "issues"] as const).map(filter => (
                <button type="button" key={filter} aria-pressed={experienceFilter === filter || (filter === "all" && experienceFilter === "verified")}
                  className={(experienceFilter === filter || (filter === "all" && experienceFilter === "verified")) ? experienceStyles.activeChip : experienceStyles.chip}
                  onClick={() => { if (experienceFilter === "verified") setVerifiedExperiencesOnly(true); setExperienceFilter(filter); }}>
                  <WorkspaceText text={filter === "all" ? "All" : filter === "good" ? "Positive" : "Concerns"} />
                </button>
              ))}
            </div>
            <label className={experienceStyles.verifiedFilter}><input type="checkbox" checked={verifiedExperiencesOnly || experienceFilter === "verified"} onChange={event => { setVerifiedExperiencesOnly(event.target.checked); if (experienceFilter === "verified") setExperienceFilter("all"); }} /><WorkspaceText text="Verified visits only" /></label>
          </div>
          {visibleExperiences.length > 0 ? (
            <ExperienceReplyGroup><div className="grid gap-3">
              {visibleExperiences.map((experience) => (
                <ExperienceCard
                  canReplyAsSalon={capabilities.canReplyAsSalon}
                  experience={experience}
                  viewerId={capabilities.currentUserId}
                  key={experience.id}
                  onPosted={refresh}
                />
              ))}
            </div></ExperienceReplyGroup>
          ) : (
            <EmptyState title={__vt("No Experiences yet")}>
              <WorkspaceText text={experienceFilter === "verified"
                ? "Shared Experiences tied to Verified Visits will appear here after customers respond from their Activity."
                : experienceFilter === "issues"
                  ? "Issue Experiences will appear here when customers report a problem."
                  : "Customers can share a lightweight Experience after a verified POS visit."} />
            </EmptyState>
          )}
        </div>
        <aside className="border-zinc-200/80 bg-white p-5 rounded-none border-0 shadow-none">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-zinc-500">
            <WorkspaceText text="After a visit" />
          </p>
          <h3 className="mt-3 font-semibold text-zinc-950">
            <WorkspaceText text="Feedback starts from a Verified Visit." />
          </h3>
          <p className="mt-2 text-sm leading-6 text-zinc-600">
            <WorkspaceText text="Customers see Good / Had an issue in their Activity after a completed POS ticket is linked to their active account. Details are optional." />
          </p>
          <ExperienceSummaryPanel summary={__vt(data.reputationSummary)} />
        </aside>
      </div>
    );
  }

  function renderAbout() {
    const website = normalizeWebsite(profile.website);
    const phone = formatPhone(profile.phone);
    const serviceSummary = profile.serviceNames.slice(0, 8);

    return (
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,.58fr)]">
        <section className="border-zinc-200/80 bg-white p-6 rounded-none border-0 shadow-none">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-zinc-500">
            <WorkspaceText text="About" />
          </p>
          <h3 className="mt-3 text-2xl font-semibold text-zinc-950">
            <SalonName name={profile.name} salonId={profile.salonId}/>
          </h3>
          <p className="mt-4 max-w-prose text-sm leading-7 text-zinc-600">
            {(salonAboutParagraphs(profile).length ? salonAboutParagraphs(profile) : ["This salon is still shaping its public story."]).map((text, index) => <span key={index} className="block whitespace-pre-line [&+span]:mt-4"><WorkspaceText text={text} /></span>)}
          </p>
          {serviceSummary.length > 0 ? (
            <div className="mt-6">
              <h4 className="text-sm font-semibold text-zinc-950">
                <WorkspaceText text="Known for" />
              </h4>
              <div className="mt-3 flex flex-wrap gap-2">
                {serviceSummary.map((serviceName) => (
                  <span
                    className="rounded-full border border-zinc-200 bg-zinc-50 px-3 py-1 text-sm text-zinc-700"
                    key={serviceName}
                  >
                    {serviceName}
                  </span>
                ))}
              </div>
            </div>
          ) : null}
        </section>
        <aside className="grid gap-4">
          <section className="border-zinc-200/80 bg-white p-5 text-sm text-zinc-600 rounded-none border-0 shadow-none">
            <h4 className="font-semibold text-zinc-950"><WorkspaceText text="Visit details" /></h4>
            <div className="mt-4 grid gap-4">
              <div><h5 className="mb-3 font-semibold text-zinc-950"><WorkspaceText text="Operating hours" /></h5><OperatingHoursDisplay salonId={profile.salonId} initialSettings={data.operatingHours} /></div>
              {address ? (
                <div>
                  <p className="font-semibold text-zinc-950"><WorkspaceText text="Address" /></p>
                  <p className="mt-1 leading-6"><SalonAddressLink address={address} /></p>
                  <a
                    className="mt-2 inline-flex font-semibold text-zinc-950 underline-offset-4 hover:underline"
                    href={directionsUrl(address)}
                    rel="noreferrer"
                    target="_blank"
                  >
                    <WorkspaceText text="Directions" />
                  </a>
                  <SalonLocationMap key={address} address={address} name={profile.name} />
                </div>
              ) : null}
              {phone ? (
                <div>
                  <p className="font-semibold text-zinc-950"><WorkspaceText text="Phone" /></p>
                  <a
                    className="mt-1 inline-flex underline-offset-4 hover:underline"
                    href={`tel:${profile.phone?.replace(/\D/g, "")}`}
                  >
                    {phone}
                  </a>
                </div>
              ) : null}
              {profile.email ? (
                <div>
                  <p className="font-semibold text-zinc-950"><WorkspaceText text="Email" /></p>
                  <a
                    className="mt-1 inline-flex underline-offset-4 hover:underline"
                    href={`mailto:${profile.email}`}
                  >
                    {profile.email}
                  </a>
                </div>
              ) : null}
              {website ? (
                <div>
                  <p className="font-semibold text-zinc-950"><WorkspaceText text="Website" /></p>
                  <a
                    className="mt-1 inline-flex underline-offset-4 hover:underline"
                    href={website}
                    rel="noreferrer"
                    target="_blank"
                  >
                    {displayWebsite(profile.website)}
                  </a>
                </div>
              ) : null}
            </div>
          </section>
          {preferences.show_team && data.staff.length > 0 ? (
            <section className="border-zinc-200/80 bg-white p-5 rounded-none border-0 shadow-none">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h4 className="font-semibold text-zinc-950"><WorkspaceText text="Team preview" /></h4>
                  <p className="mt-1 text-xs text-zinc-500">
                    {formatSalonProfileTeamCount(data.staff.length)}
                  </p>
                </div>
                <button
                  className="text-sm font-semibold text-zinc-600 underline-offset-4 hover:text-zinc-950 hover:underline"
                  onClick={() => changeTab("team")}
                  type="button"
                >
                  <WorkspaceText text="View team (" />{data.staff.length})
                </button>
              </div>
              <TeamPreviewRows
                onViewTeam={() => changeTab("team")}
                staff={data.staff}
              />
            </section>
          ) : null}
        </aside>
      </div>
    );
  }

  const effectiveTab = visibleTabs.some((tab) => tab.id === selectedTab) ? selectedTab : "discover";
  const contentPagination = pagination.hasMore ? <div className="grid justify-items-center gap-2 py-4">
    {pagination.error ? <p role="status" className="text-sm text-red-700">{pagination.error}</p> : null}
    <button type="button" disabled={pagination.loading} onClick={() => { void pagination.loadMore(); }} className="min-h-11 rounded-full border px-5 py-2 text-sm font-semibold">
      <WorkspaceText text={pagination.loading ? "Loading older posts" : pagination.error ? "Try again" : "Load older posts"} />
    </button>
  </div> : null;
  const tabPanel =
    effectiveTab === "discover"
      ? renderDiscover()
      : effectiveTab === "gallery"
        ? renderGallery()
        : effectiveTab === "services"
          ? renderServices()
          : effectiveTab === "team"
            ? renderTeam()
            : effectiveTab === "experiences"
              ? renderExperiences()
              : renderAbout();
  const canShowFollow = capabilities.canFollow && !isManagedViewer;
  const canShowBook = capabilities.canBook && (!isManagedViewer || capabilities.isOwnSalon);

  return (
    <ProfileSalonIdentityContext.Provider value={{ name: profile.name, href: `/explore/salons/${profile.salonId}`, logoUrl: profile.logoImageUrl }}>
    <ProfilePreferencesContext.Provider value={preferences}>
    <div className={`min-w-0 overflow-x-hidden bg-[#f6f5f3] text-zinc-950 ${isWebsiteView ? websitePageStyles.shell : ""}`} style={effectiveTab === "services" || effectiveTab === "team" ? {backgroundColor:"white"} : undefined}>
      <div className="mx-auto grid w-full max-w-none gap-3 px-4 pb-3 pt-3 sm:px-6 lg:px-8">
        {data.directoryListing?.claimState === "unclaimed" ? (
          <aside aria-label={__vt("Unclaimed business profile")} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950 rounded-none border-0 shadow-none">
            <span className="font-semibold"><WorkspaceText text="Unclaimed business" /></span>
            <a href={`/claim/${profile.salonId}`} className="rounded-lg bg-amber-950 px-3 py-2 text-xs font-semibold text-white"><WorkspaceText text="Own this salon? Claim it" /></a>
            <span><WorkspaceText text="Contact salon" /></span>
            {profile.phone ? <a href={`tel:${profile.phone}`} className="font-semibold underline">{profile.phone}</a> : null}
          </aside>
        ) : null}
        {isWebsiteView ? <SalonWebsiteHeader
          profile={profile} priceHint={salonPopularPrice(data.reputationSummary)} layout={preferences.layout} tabs={mainTabs} extraTabs={visibleTabs.filter(tab => !mainTabs.includes(tab))} selectedTab={effectiveTab} introVisible={preferences.show_featured !== false}
          onTab={id => changeTab(id as TabId)} onTabKeyDown={onTabKeyDown}
          verified={<SalonVerifiedBadge verified={data.reputationSummary.identityVerified}/>}
          trust={<SalonTrustLine signals={data.reputationSummary} href="#lumi-trust" name={profile.name} className="text-zinc-600"/>}
          canBook={canShowBook} onBook={() => openBooking({title:"Book appointment"})}
          canFollow={canShowFollow} following={isFollowing} followPending={isPending || followState.loading} onFollow={toggleFollow}
          statusTools={capabilities.canEditProfile ? <div className="flex items-center gap-2"><button type="button" aria-label={__vt("Edit opening hours")} title={__vt("Hour setting")} className="grid size-11 place-items-center rounded-lg border border-zinc-200 bg-white text-zinc-600" onClick={() => setOperatingHoursOpen(true)}><span aria-hidden="true">✎</span></button><button type="button" aria-label={__vt("Edit open or closed status")} aria-haspopup="dialog" className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-zinc-200 bg-white px-3 text-xs font-semibold hover:bg-orange-50" onClick={() => setStatusEditorOpen(true)}><span aria-hidden="true">◷</span><WorkspaceText text="Status"/></button></div> : null}
          onHours={() => setHoursInfoOpen(true)} canShare={preferences.allow_sharing} onShare={() => { void shareSalon(); }}
          claimHref={!capabilities.isOwnSalon && !capabilities.isStaffSalon ? `/claim/${profile.salonId}` : undefined}
          onReport={() => setSalonReportOpen(true)}
          tools={capabilities.canEditProfile ? <div className="relative">
              {capabilities.canEditProfile ? <button aria-label={__vt("Profile settings")} title={__vt("Profile settings")} aria-expanded={ownerMenuOpen} aria-haspopup="menu" ref={ownerMenuButtonRef} className="grid size-11 place-items-center rounded-xl text-zinc-700 transition-colors hover:bg-brand-orange-soft hover:text-brand-orange focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-orange" onClick={() => setOwnerMenuOpen((current) => !current)} type="button"><SettingsIcon className="size-6 shrink-0" /></button> : null}
              {ownerMenuOpen && capabilities.canEditProfile ? <div ref={ownerMenuRef} role="menu" className="absolute right-0 top-12 z-40 grid w-56 rounded-xl border border-zinc-200 bg-white p-2 shadow-lg">
                <button role="menuitem" type="button" className="min-h-11 rounded-lg px-3 text-left text-sm hover:bg-zinc-50" onClick={() => { setOwnerMenuOpen(false); setProfileSettingsOpen(true); }}><WorkspaceText text="Profile settings" /></button>
                <button role="menuitem" type="button" className="min-h-11 rounded-lg px-3 text-left text-sm hover:bg-zinc-50" onClick={() => { setOwnerMenuOpen(false); setOperatingHoursOpen(true); }}><WorkspaceText text="Operating hours" /></button>
                <button role="menuitem" type="button" className="min-h-11 rounded-lg px-3 text-left text-sm hover:bg-zinc-50" onClick={() => { setOwnerMenuOpen(false); setProfileEditorOpen(true); }}><WorkspaceText text="Edit profile" /></button>
                {manageData && capabilities.canPublish ? <button role="menuitem" type="button" className="min-h-11 rounded-lg px-3 text-left text-sm hover:bg-zinc-50" onClick={() => { setOwnerMenuOpen(false); setPublicationOpen(true); }}><WorkspaceText text="Publication settings" /></button> : null}
              </div> : null}
            </div> : null}
        /> : (
        <section className="group min-w-0 border-zinc-200/80 bg-white rounded-none border-0 shadow-none">
          <div className="relative h-[72px] overflow-hidden rounded-t-2xl bg-zinc-100 sm:h-24">
            <SalonCover coverImageUrl={profile.coverImageUrl} name={profile.name} />
            <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-12" style={{ background: "linear-gradient(to bottom, rgba(255,255,255,0) 0%, rgba(255,255,255,0.7) 55%, #fff 100%)" }} />
          </div>
          <div className="relative z-10 -mt-6 grid min-w-0 grid-cols-[64px_minmax(0,1fr)_auto] items-start gap-x-2 px-3 pb-3 sm:px-5">
            <div className="min-w-0">
              <div className="size-14 overflow-hidden rounded-full border-[3px] border-white bg-white shadow-sm">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {profile.logoImageUrl ? <img alt={`${profile.name} logo`} src={profile.logoImageUrl} className="size-full object-cover" /> : <span className="grid size-full place-items-center bg-brand-orange-soft text-sm font-semibold text-brand-orange">{profile.name.slice(0, 2)}</span>}
              </div>
            </div>
            <div className="min-w-0 px-2 py-1">
              <div className="flex min-w-0 items-center gap-1.5"><h2 className="min-w-0 flex-1 break-words text-xl font-semibold leading-6"><SalonName name={profile.name} salonId={profile.salonId}/></h2><SalonVerifiedBadge verified={data.reputationSummary.identityVerified}/>{canShowFollow ? <button type="button" aria-pressed={isFollowing} disabled={isPending || followState.loading} onClick={toggleFollow} className="inline-flex min-h-11 items-center gap-1.5 shrink-0 rounded-lg px-1 text-[11px] font-medium text-zinc-600 transition hover:bg-zinc-50 hover:text-brand-orange disabled:opacity-50"><span aria-hidden="true">{isFollowing ? "✓" : "+"}</span><WorkspaceText text={isFollowing ? "Following" : "Follow salon"} /></button> : null}</div>

              <p className="truncate text-[11px] leading-5 text-zinc-500"><WorkspaceText text={salonPopularPrice(data.reputationSummary)??"Salon"} />{profile.city?` · ${profile.city}${profile.state?`, ${profile.state}`:""}`:""}</p>
              <SalonTrustLine signals={data.reputationSummary} href="#lumi-trust" name={profile.name} expanded className="text-zinc-600"/>


            </div>
            <div className="relative">
              {capabilities.canEditProfile ? <button aria-label={__vt("Profile settings")} title={__vt("Profile settings")} aria-expanded={ownerMenuOpen} aria-haspopup="menu" ref={ownerMenuButtonRef} className="grid size-11 place-items-center rounded-xl text-zinc-700 transition-colors hover:bg-brand-orange-soft hover:text-brand-orange focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-orange" onClick={() => setOwnerMenuOpen((current) => !current)} type="button"><SettingsIcon className="size-6 shrink-0" /></button> : null}
              {ownerMenuOpen && capabilities.canEditProfile ? <div ref={ownerMenuRef} role="menu" className="absolute right-0 top-12 z-40 grid w-56 rounded-xl border border-zinc-200 bg-white p-2 shadow-lg">
                <button role="menuitem" type="button" className="min-h-11 rounded-lg px-3 text-left text-sm hover:bg-zinc-50" onClick={() => { setOwnerMenuOpen(false); setProfileSettingsOpen(true); }}><WorkspaceText text="Profile settings" /></button>
                <button role="menuitem" type="button" className="min-h-11 rounded-lg px-3 text-left text-sm hover:bg-zinc-50" onClick={() => { setOwnerMenuOpen(false); setOperatingHoursOpen(true); }}><WorkspaceText text="Operating hours" /></button>
                <button role="menuitem" type="button" className="min-h-11 rounded-lg px-3 text-left text-sm hover:bg-zinc-50" onClick={() => { setOwnerMenuOpen(false); setProfileEditorOpen(true); }}><WorkspaceText text="Edit profile" /></button>
                {manageData && capabilities.canPublish ? <button role="menuitem" type="button" className="min-h-11 rounded-lg px-3 text-left text-sm hover:bg-zinc-50" onClick={() => { setOwnerMenuOpen(false); setPublicationOpen(true); }}><WorkspaceText text="Publication settings" /></button> : null}
              </div> : null}
            </div>
              <div className="col-start-2 col-span-2 flex flex-wrap items-center gap-2"><button type="button" aria-label={__vt("View salon operating hours")} aria-haspopup="dialog" className="col-start-2 col-span-2 -mt-1 flex min-h-6 flex-wrap items-center gap-x-2 gap-y-0.5 text-left text-xs leading-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-orange" onClick={() => setHoursInfoOpen(true)}>
                <span className={profile.operatingStatus.isOpen ? "font-semibold text-emerald-700" : profile.operatingStatus.kind === "hours_unset" ? "font-semibold text-zinc-500" : "font-semibold text-red-600"}><WorkspaceText text={profile.operatingStatus.label} /></span>
                {profile.operatingStatus.detail ? <span className="text-zinc-500"><span aria-hidden="true" className="mr-2">·</span><WorkspaceText text={profile.operatingStatus.detail} /></span> : null}
              </button>
              {capabilities.canEditProfile ? <button type="button" aria-label={__vt("Edit open or closed status")} aria-haspopup="dialog" className="min-h-11 rounded-lg border border-zinc-200 px-3 text-xs font-semibold" onClick={() => setStatusEditorOpen(true)}><WorkspaceText text="Status"/> ◷</button> : null}</div>
          </div>
          <a href={`/gift-cards?salon=${profile.salonId}`} className="mx-3 mb-2 inline-flex min-h-9 items-center rounded-lg border border-zinc-200 bg-white px-3 text-xs font-semibold text-zinc-800">Gift cards</a>
          {canShowBook ? <div className={`flex items-center justify-end gap-3 px-3 pb-3 sm:px-5 ${capabilities.canEditProfile ? "sm:pr-20" : ""}`}>{canShowBook ? <button type="button" onClick={() => openBooking({ title: "Book now" })} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand-orange px-5 text-sm font-semibold text-white transition hover:bg-brand-orange-hover"><span data-booking-action-label><WorkspaceText text="Book appointment" /></span> <span aria-hidden="true">→</span></button> : null}</div> : null}
          <div className="relative flex min-w-0 items-center border-t border-zinc-100 px-2 sm:px-4">
            <div aria-label={__vt("Salon profile sections")} className="flex min-w-0 flex-1 flex-wrap" onKeyDown={onTabKeyDown} role="tablist">
              {visibleTabs.map((tab) => <button aria-controls={`salon-profile-${tab.id}`} aria-selected={effectiveTab === tab.id} className={`min-h-11 min-w-[5.5rem] flex-1 border-b-2 px-1 text-xs font-semibold sm:text-sm ${effectiveTab === tab.id ? "border-brand-orange text-brand-orange" : "border-transparent text-zinc-500 hover:text-zinc-950"}`} id={`salon-profile-tab-${tab.id}`} key={tab.id} onClick={() => changeTab(tab.id)} role="tab" tabIndex={effectiveTab === tab.id ? 0 : -1} type="button"><WorkspaceText text={tab.label} />{tab.id === "gallery" && sortedLooks.length ? <span className="ml-1 text-[10px] text-zinc-400">{sortedLooks.length}</span> : null}</button>)}
            </div>
            <details data-dismissible-popover className="relative shrink-0"><summary aria-label={__vt("More profile sections and actions")} className="grid size-11 cursor-pointer list-none place-items-center rounded-xl text-lg text-zinc-600 hover:bg-zinc-50 [&::-webkit-details-marker]:hidden">•••</summary><div className="absolute right-0 top-12 z-40 grid w-48 rounded-xl border border-zinc-200 bg-white p-2 shadow-lg">
              {!capabilities.isOwnSalon && !capabilities.isStaffSalon ? <a href={`/claim/${profile.salonId}`} className="flex min-h-11 items-center rounded-lg px-3 text-sm hover:bg-zinc-50"><WorkspaceText text="Manage this salon? Request access" /></a> : null}
              {preferences.allow_sharing ? <button className="min-h-11 rounded-lg px-3 text-left text-sm hover:bg-zinc-50" type="button" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); void shareSalon(); }}><WorkspaceText text="Share profile" /></button> : null}
              <button className="min-h-11 rounded-lg px-3 text-left text-sm hover:bg-zinc-50" type="button" onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); setSalonReportOpen(true); }}><WorkspaceText text="Report salon" /></button>
            </div></details>
          </div>
        </section>
        )}
        {error || notice || statusMessage || followState.error ? <section className="grid gap-3">
        {error ? (
          <p className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            <WorkspaceText text={error} />
          </p>
        ) : null}
        {notice ? (
          <p className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            <WorkspaceText text={notice} />
          </p>
        ) : null}
        {statusMessage || followState.error ? (
          <p className="rounded-md border border-zinc-200 bg-white px-4 py-3 text-sm text-zinc-700 shadow-sm">
            <WorkspaceText text={statusMessage || followState.error} />
          </p>
        ) : null}
        </section> : null}
      </div>

      <section
        aria-labelledby={`salon-profile-tab-${effectiveTab}`}
        className={effectiveTab === "services" || effectiveTab === "team" ? "mx-auto w-full max-w-none pb-24" : "mx-auto w-full max-w-none px-4 pb-24 sm:px-6 lg:px-8"}
        id={`salon-profile-${effectiveTab}`}
        role="tabpanel"
      >
        {tabPanel}
        {effectiveTab === "discover" || effectiveTab === "gallery" ? contentPagination : null}
      </section>

      {salonReportOpen ? <SalonReportDialog salon={{ id: profile.salonId, name: profile.name }} onClose={() => setSalonReportOpen(false)} /> : null}

      {primaryMobileLook && canShowBook && manageData && !capabilities.isOwnSalon ? (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-zinc-200 bg-white/95 p-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] shadow-[0_-10px_30px_rgba(24,24,27,.12)] backdrop-blur md:hidden">
          <div className="mx-auto max-w-md post-action-toolbar">
            <ProfileSavePostButton
              className="min-w-0"
              initialSaved={savedLookIds.has(primaryMobileLook.id)}
              onSavedChange={(active) =>
                applyLookSaveState(primaryMobileLook, active)
              }
              saveCount={saveCounts.get(primaryMobileLook.id) ?? 0}
              size="toolbar"
              target={{
                salonId: profile.salonId,
                sourceId: primaryMobileLook.id,
                sourceType: "salon_profile_look",
              }}
            />
            <TimelineActionButton
              aria-label={__vt("Comment")}
              disabled={isPending}
              icon="comment"
              onClick={() =>
                setCommentTarget({
                  salonId: profile.salonId,
                  sourceId: primaryMobileLook.id,
                  sourceType: "salon_profile_look",
                  title: primaryMobileLook.title,
                })
              }
              title={__vt("Comment")}
            >
              <WorkspaceText text="Comment" />
            </TimelineActionButton>
            <ProfileSharePostButton href={"/explore/salons/" + profile.salonId + "#look-" + primaryMobileLook.id} title={primaryMobileLook.title} />
            <TimelineActionButton
              aria-label={__vt("Book exact look")}
              icon="book"
              onClick={() =>
                openBooking({
                  lookId: primaryMobileLook.id,
                  note: primaryMobileLook.caption ?? primaryMobileLook.bookingNote,
                  serviceId: primaryMobileLook.serviceId,
                  staffId: primaryMobileLook.recommendedStaffId,
                  title: "Book this exact look",
                })
              }
              title={__vt("Book exact look")}
              tone="primary"
            >
              <span data-booking-action-label><WorkspaceText text="Book appointment" /></span>
            </TimelineActionButton>
          </div>
        </div>
      ) : null}

      <p aria-live="polite" className="sr-only">
        <WorkspaceText text={statusMessage} />
      </p>

      {authPromptIntent ? (
        <AuthIntentPrompt
          returningUser={capabilities.isAuthenticated}
          kicker={authPromptIntent === "follow" ? "Follow intent" : "Save intent"}
          onClose={() => setAuthPromptIntent(null)}
          title={
            authPromptIntent === "follow"
              ? `Follow ${profile.name}?`
              : "Save this look?"
          }
        >
          <WorkspaceText text={authPromptIntent === "follow"
            ? "Create a free ReyLUMI account to follow this shop and find it again from your discovery hub."
            : "Create a free ReyLUMI account to keep this look, follow the shop, and return when you are ready to book."} />
        </AuthIntentPrompt>
      ) : null}

      {composerType ? (
        <ComposerModal
          key={`${postScope}:${restoredPostReceipt?.scope === postScope ? restoredPostReceipt.receipt.requestId : "draft"}`}
          data={data}
          initialType={composerType}
          initialReceipt={restoredPostReceipt?.scope === postScope ? restoredPostReceipt.receipt : null}
          isCurrent={() => activePostScope.current === postScope}
          onClose={() => { setComposerType(null); setComposerPresented(false); setRestoredPostReceipt(null); }}
          onPendingChange={(pending, requestId) => {
            if (activePostScope.current !== postScope) return;
            if (pending) {
              setPendingPost(pending);
              setSelectedTab("discover");
            } else setPendingPost((current) => current?.requestId === requestId ? null : current);
          }}
          onPresentedChange={(presented) => { if (activePostScope.current === postScope) setComposerPresented(presented); }}
          presented={composerPresented}
          viewerId={capabilities.currentUserId ?? ""}
          onPosted={({ post, look }) => {
            if (activePostScope.current !== postScope) return;
            setPublishedPosts((current) => [post, ...current.filter((item) => item.id !== post.id)]);
            if (look) setPublishedLooks((current) => [look, ...current.filter((item) => item.id !== look.id)]);
            setSelectedTab("discover");
            setVisibleTimelineCount((current) => Math.max(current, INITIAL_TIMELINE_ITEM_COUNT));
            setStatusMessage("Post published.");
            requestAnimationFrame(() => requestAnimationFrame(() => {
              document.getElementById(`${post.contentType}-${post.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
            }));
          }}
        />
      ) : null}
      {profileSettingsOpen ? <Modal title={__vt("Profile settings")} onClose={() => setProfileSettingsOpen(false)}>
        <div className="grid gap-5">
          <div className="rounded-2xl border border-zinc-200 bg-zinc-50 p-4"><h3 className="mb-3 text-sm font-semibold"><WorkspaceText text="Profile images"/></h3><div className="grid grid-cols-2 gap-3"><MediaApplyButton kind="cover" label={__vt("Change cover")} salonId={profile.salonId}/><MediaApplyButton kind="logo" label={__vt("Change logo")} salonId={profile.salonId}/></div></div>
          <button type="button" className="flex min-h-11 items-center justify-between border-b border-zinc-200 py-3 text-left text-sm" onClick={() => { setProfileSettingsOpen(false); setOperatingHoursOpen(true); }}><span><WorkspaceText text="Operating hours" /></span><span aria-hidden="true">›</span></button>
          <SalonProfilePreferencesPanel expectedSalonId={profile.salonId} onSaved={(next) => { setEditedPreferences(next); if ((!next.show_team && selectedTab === "team") || (!next.show_services && selectedTab === "services")) setSelectedTab("discover"); }} />
          <a href="/settings?section=salon-profile" className="flex min-h-11 items-center justify-between rounded-xl border border-zinc-200 px-4 text-sm font-semibold text-zinc-700"><WorkspaceText text="All profile settings" /></a>
        </div>
      </Modal> : null}
      {statusEditorOpen ? <Modal panelClassName="salon-status-modal" title={__vt("Open / closed status")} onClose={() => setStatusEditorOpen(false)}><SalonStatusEditor salonId={profile.salonId} onHours={() => { setStatusEditorOpen(false); setOperatingHoursOpen(true); }}/></Modal> : null}
      {operatingHoursOpen ? <Modal title={__vt("Operating hours")} onClose={() => setOperatingHoursOpen(false)}><OperatingHoursQuick salonId={profile.salonId} /></Modal> : null}
      {hoursInfoOpen ? <Modal title={__vt("Operating hours")} onClose={() => setHoursInfoOpen(false)}><OperatingHoursDisplay salonId={profile.salonId} initialSettings={data.operatingHours} /></Modal> : null}
      {contentManagerOpen ? <Modal title={__vt("Featured photo & salon posts")} onClose={() => setContentManagerOpen(false)}>{renderDiscover(true)}{contentPagination}</Modal> : null}
      {profileEditorOpen && manageData ? (
        <ProfileEditor
          onClose={() => setProfileEditorOpen(false)}
          setting={manageData.setting}
        />
      ) : null}
      {publicationOpen && manageData ? (
        <PublicationDrawer
          onClose={() => setPublicationOpen(false)}
          publicHref={manageData.publicHref}
          readiness={manageData.readiness}
          setting={manageData.setting}
        />
      ) : null}
      {commentTarget ? (
        <Modal onClose={() => setCommentTarget(null)} title={__vt("Comments")}>
          <ProfilePostCommentThread
            initialCount={commentCountForTarget(commentTarget, 0)}
            onCountChange={(count) =>
              updateCommentCountForTarget(commentTarget, count)
            }
            target={commentTarget}
            viewer={postCommentViewer(capabilities)}
          />
        </Modal>
      ) : null}
      {detailLook ? (
        <LookDetailDialog
          capabilities={capabilities}
          commentCount={commentCountForTarget(
            {
              salonId: profile.salonId,
              sourceId: detailLook.id,
              sourceType: "salon_profile_look",
              title: detailLook.title,
            },
            detailLook.commentCount,
          )}
          isSaved={savedLookIds.has(detailLook.id)}
          look={detailLook}
          onBook={openBooking}
          onClose={() => setDetailLook(null)}
          onCommentCountChange={updateCommentCountForTarget}
          onSave={toggleSave}
          onShare={() => void shareSalon()}
          onViewInTimeline={viewInTimeline}
          saveCount={saveCounts.get(detailLook.id) ?? 0}
          salonId={profile.salonId}
        />
      ) : null}
      {detailPost ? (
        <FeedPostDetailDialog
          capabilities={capabilities}
          commentCount={commentCountForTarget(
            profileFeedCommentTarget(
              detailPost,
              detailPost.contentType === "look"
                ? detailPost.title
                : detailPost.caption || detailPost.title || "Salon update",
            ),
            detailPost.commentCount,
          )}
          item={detailPost}
          onBook={openBooking}
          onClose={() => setDetailPost(null)}
          onCommentCountChange={updateCommentCountForTarget}
          onShare={shareSalon}
          onViewInTimeline={viewInTimeline}
          postActions={renderPostActions(detailPost)}
        />
      ) : null}
      {detailBeautyPost ? (
        <BeautyPostDetailDialog
          capabilities={capabilities}
          commentCount={commentCountForTarget(
            beautyPostCommentTarget(detailBeautyPost, profile.salonId),
            detailBeautyPost.commentCount,
          )}
          onClose={() => setDetailBeautyPost(null)}
          onCommentCountChange={updateCommentCountForTarget}
          onViewInTimeline={viewInTimeline}
          post={detailBeautyPost}
          salonId={profile.salonId}
        />
      ) : null}
      {detailStaff ? (
        <StaffDetailDialog
          canBook={capabilities.canBook}
          looks={sortedLooks}
          member={detailStaff}
          onBook={openBooking}
          onClose={() => setDetailStaff(null)}
          onOpenLook={(look) => {
            setDetailLook(look);
            setDetailStaff(null);
          }}
        />
      ) : null}
    </div>
    </ProfilePreferencesContext.Provider>
    </ProfileSalonIdentityContext.Provider>
  );
}
