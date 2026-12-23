export type AdminTool = { id: string; label: string; detail: string; href: string };

// The caller supplies only destinations already allowed for this role.
export function matchingAdminTools(tools: AdminTool[], query: string) {
  const term = query.trim().toLowerCase();
  if (term.length < 2 || term.length > 100) return [];
  const words = term.split(/\s+/);
  return tools.filter(tool => {
    const text = (tool.label + " " + tool.detail).toLowerCase();
    return words.every(word => text.includes(word));
  }).sort((a, b) => Number(b.label.toLowerCase().startsWith(term)) - Number(a.label.toLowerCase().startsWith(term)));
}
