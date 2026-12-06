/** The part of the seller's channel storage this needs: every tab it knows about. */
export interface TabStore {
  list(): Promise<{ chargedCumulativeAmount: string; totalClaimed: string }[]>;
}

/**
 * Dollars owed across every open tab and not yet claimed, in base units: what each buyer has been
 * charged so far, less what the seller has already claimed from that tab onchain.
 */
export async function claimable(store: TabStore): Promise<bigint> {
  let total = 0n;
  for (const tab of await store.list()) {
    const owed = BigInt(tab.chargedCumulativeAmount) - BigInt(tab.totalClaimed);
    if (owed > 0n) total += owed;
  }
  return total;
}
