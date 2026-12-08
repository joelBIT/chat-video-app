// When each user's initial data was last loaded (in memory; one session per user).
const snapshots = new Map<string, number>();
const MARGIN_MS = 10_000;           // A message dated just before the load may have been saved after it. The client drops duplicates

export function recordSnapshot(userID: string): void {
    snapshots.set(userID, Date.now());
}

/** The date from which messages may be missing in the user's data, or undefined if nothing was loaded since the server started. */
export function missedSince(userID: string): number | undefined {
    const loaded = snapshots.get(userID);
    return loaded === undefined ? undefined : loaded - MARGIN_MS;
}
