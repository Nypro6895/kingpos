/** A salon wallet anchor selects existing cards only; it carries no authority. */
export function rewardWalletSalonAnchor(hash: string): string | null {
  const match = /^#salon-([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.exec(hash);
  return match ? `salon-${match[1].toLowerCase()}` : null;
}

/** URL hints identify only records already returned by the ordinary wallet read. */
export function rewardWalletNotificationTarget(url: URL): { salonId: string; ledgerId?: string } | null {
  const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
  const salons = url.searchParams.getAll("salon"), ledgers = url.searchParams.getAll("ledger");
  const anchor = rewardWalletSalonAnchor(url.hash)?.slice(6);
  if (salons.length > 1 || ledgers.length > 1 || salons.length && !uuid.test(salons[0]) || ledgers.length && !uuid.test(ledgers[0])) return null;
  const salonId = salons[0]?.toLowerCase() ?? anchor;
  if (!salonId || anchor && anchor !== salonId) return null;
  return { salonId, ...(ledgers.length ? { ledgerId: ledgers[0].toLowerCase() } : {}) };
}
