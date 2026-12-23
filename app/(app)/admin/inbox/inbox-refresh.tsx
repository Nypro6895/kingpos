"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

// The page header already has a manual Refresh button.
export function InboxRefresh() {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible" &&
          !document.querySelector('[data-admin-draft="true"], input:focus, select:focus, textarea:focus')) router.refresh();
    }, 30_000);
    return () => clearInterval(timer);
  }, [router]);
  return null;
}
