"use client";

import { useWorkspaceLocale } from "@/components/workspace-language";

const english = (en: string) => en;
const vietnamese = (_en: string, vi: string) => vi;

export function useSetupCopy() {
  return useWorkspaceLocale() === "vi-VN" ? vietnamese : english;
}
