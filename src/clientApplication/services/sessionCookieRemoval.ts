import { SESSION_ENDPOINT } from "../../serverApplication/utils/constants";

/**
 * Removes the session cookie, which only the server can do (scripts cannot touch an httpOnly cookie). Signing out while the server
 * cannot be reached must not leave a valid cookie behind, so the request is retried until it succeeds. The pending removal is kept in
 * localStorage: it survives a refresh or a closed tab, and it is shared by all tabs, like the cookie, so that signing in again in any
 * tab stops the retries. Otherwise a late retry would end the new session.
 */
const PENDING_KEY = "session-removal-pending";
const FIRST_RETRY_MS = 1_000;
const MAX_RETRY_MS = 30_000;
const REQUEST_TIMEOUT_MS = 10_000;      // A request that hangs must not stall the retries, or a new sign in that waits for it

let memoryPending = false;              // Used when storage is unavailable (privacy settings)
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let inFlight: Promise<boolean> | undefined;

function isPending(): boolean {
    try {
        return localStorage.getItem(PENDING_KEY) === "1";
    } catch {
        return memoryPending;
    }
}

function setPending(pending: boolean): void {
    memoryPending = pending;
    try {
        if (pending) {
            localStorage.setItem(PENDING_KEY, "1");
        } else {
            localStorage.removeItem(PENDING_KEY);
        }
    } catch {
        // Not stored; see above
    }
}

async function sendRemoval(): Promise<boolean> {
    try {
        const response: Response = await fetch(SESSION_ENDPOINT, { method: "DELETE", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
        return response.ok;
    } catch (error) {
        console.log(error);
        return false;
    }
}

async function attempt(retryDelay: number): Promise<void> {
    retryTimer = undefined;
    if (!isPending()) {
        return;                         // Cancelled, possibly by a sign in in another tab
    }

    inFlight = sendRemoval();
    const removed: boolean = await inFlight;
    inFlight = undefined;

    if (!isPending()) {
        return;
    }
    if (removed) {
        setPending(false);
    } else {
        retryTimer = setTimeout(() => void attempt(Math.min(retryDelay * 2, MAX_RETRY_MS)), retryDelay);
    }
}

/** Continues a removal that had not succeeded when the page was closed or refreshed. Does nothing if there is none. */
export function resumeSessionCookieRemoval(): void {
    if (retryTimer === undefined && inFlight === undefined) {
        void attempt(FIRST_RETRY_MS);
    }
}

export function removeSessionCookie(): void {
    setPending(true);
    resumeSessionCookieRemoval();
}

/**
 * Stops the retries before a new sign in. Waits for a request that is already on its way, so that its answer cannot clear the new cookie.
 *
 * @returns     true if a removal was still pending (start it again if the sign in fails)
 */
export async function cancelSessionCookieRemoval(): Promise<boolean> {
    const wasPending: boolean = isPending();
    setPending(false);
    clearTimeout(retryTimer);
    retryTimer = undefined;
    await inFlight;
    return wasPending;
}
