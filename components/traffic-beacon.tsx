"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { isTrafficPage, startTrafficSession } from "@/lib/traffic-client";

export function TrafficBeacon() {
  const eligible = isTrafficPage(usePathname());
  useEffect(() => {
    if (eligible) return startTrafficSession();
  }, [eligible]);
  return null;
}
