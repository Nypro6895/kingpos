"use client";

import { createContext, useContext, type ReactNode } from "react";

// A pending shell must not expose shortcuts based on a previous salon.
const OwnerToolsContext = createContext<boolean | null>(null);

export function RoleMoreAccess({ ownerTools, children }: { ownerTools: boolean | null; children: ReactNode }) {
  return <OwnerToolsContext.Provider value={ownerTools}>{children}</OwnerToolsContext.Provider>;
}

export function useOwnerToolsVisibility() {
  return useContext(OwnerToolsContext);
}
