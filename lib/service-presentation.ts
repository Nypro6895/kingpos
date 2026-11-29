export const SERVICE_IMAGE_BUCKET = "service-images";
export function serviceImageUrl(enabled: unknown, path: unknown) {
 if(enabled !== true || typeof path !== "string" || !/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.webp$/i.test(path))return null;
 const origin=process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/,"");
 return origin ? `${origin}/storage/v1/object/public/${SERVICE_IMAGE_BUCKET}/${path}` : null;
}
