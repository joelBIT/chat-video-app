/**
 * Remembers, for each socket, from when the client may be missing changes, so that a reconnect only asks for those. Times are those of the
 * server's clock. The start is when the server was last heard from, not when the drop was noticed, which can be much later.
 */
const MARGIN_MS = 10_000;           // A change dated just before may have arrived after. Applying one twice does no harm

let lastHeard: number = Date.now();
let serverOffset: number = 0;           // Server time minus client time
const lost = new Map<string, number>();         // <namespace, since>

export function heardFromServer(serverTime?: number): void {
    lastHeard = Date.now();
    if (serverTime !== undefined) {
        serverOffset = serverTime - lastHeard;
    }
}

/** The connection of a socket dropped. A drop before the changes of an earlier one arrived keeps the earlier time. */
export function markLost(namespace: string): void {
    if (!lost.has(namespace)) {
        lost.set(namespace, lastHeard + serverOffset - MARGIN_MS);
    }
}

export function isLost(namespace: string): boolean {
    return lost.has(namespace);
}

export function markSynced(namespace: string): void {
    lost.delete(namespace);
}

export function resetSyncCursor(): void {
    lost.clear();
}

/** The handshake data of a socket. Read at every connection attempt. */
export function syncAuth(namespace: string): (send: (data: object) => void) => void {
    return (send) => send({ since: lost.get(namespace) });
}
