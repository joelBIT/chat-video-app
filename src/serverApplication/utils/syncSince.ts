import { MAX_SYNC_AGE_MS } from "./constants";

/**
 * A client that still has its data reconnects with the time (of this server's clock) from which it may be missing changes.
 *
 * @returns     that time, or undefined if the client needs all of its data
 */
export function syncSince(auth: unknown): number | undefined {
    const since: unknown = (auth as { since?: unknown } | null)?.since;
    const now: number = Date.now();

    return typeof since === "number" && since > now - MAX_SYNC_AGE_MS && since <= now ? since : undefined;
}
