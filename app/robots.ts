import type { MetadataRoute } from "next";
import { absolutePublicUrl } from "@/lib/public-seo";
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/api/", "/admin/", "/pos/", "/payroll/", "/reports/", "/customers/", "/settings/", "/account/", "/notifications/", "/staff/", "/beauty", "/salon-profile", "/login", "/signup", "/reset-password", "/forgot-password", "/account-recovery"] },
    sitemap: absolutePublicUrl("/sitemap.xml"),
  };
}
