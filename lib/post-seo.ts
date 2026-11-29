export type PostServiceLink = { id: string; name: string; href: string; linked: boolean };
export type PostSeoContext = {
  caption: string | null;
  modified_at: string;
  salon: { id: string; name: string; href: string; city: string | null; state: string | null } | null;
  services: PostServiceLink[];
  services_visible?: boolean;
};
function plain(value: string | null | undefined) {
  return (value ?? "").normalize("NFC").replace(/https?:\/\/\S+/gi, "").replace(/<[^>]*>/g, " ").replace(/#(?=\p{L})/gu, "").replace(/\s+/g, " ").trim();
}
function shorten(value: string, limit: number) {
  const chars = Array.from(value);
  if (chars.length <= limit) return value;
  const clipped = chars.slice(0, limit - 1).join("");
  const end = clipped.lastIndexOf(" ");
  return (end > limit * 0.6 ? clipped.slice(0, end) : clipped) + "…";
}
export function postSeo(input: { id: string; title?: string | null; caption?: string | null; author: string; beforeAfter?: boolean; context?: PostSeoContext | null }) {
  const caption = plain(input.caption);
  const title = plain(input.title);
  const generic = /^(new (look|post)|look|update|announcement|beauty (post|moment)|photo|post)$/i;
  const service = input.context?.services.find(item => item.linked)?.name;
  const subject = (title && !generic.test(title) ? title : caption.split(/(?<=[.!?。！？])\s+/u)[0]) || plain(service) || `${input.beforeAfter ? "Before and after" : "Beauty photo"} by ${plain(input.author)} · ${input.id.replace(/-/g, "").slice(-10)}`;
  const location = [input.context?.salon?.city, input.context?.salon?.state].filter(Boolean).join(", ");
  const parts = [shorten(subject, 72), ...(service && !subject.toLocaleLowerCase().includes(service.toLocaleLowerCase()) ? [shorten(plain(service), 32)] : []), input.context?.salon?.name ? shorten(plain(input.context.salon.name), 42) : null, location || null].filter((part): part is string => Boolean(part));
  return {
    title: shorten(parts.join(" · "), 145) + " | Reylumi",
    headline: shorten(subject, 110),
    description: shorten(caption || `${subject}${input.context?.salon ? ` at ${input.context.salon.name}` : ""}${location ? ` in ${location}` : ""}. View public photos and details on Reylumi.`, 300),
  };
}
