import type { Server } from "socket.io";
import { NAMESPACE_DM_ENDPOINT, NAMESPACE_GAMES_ENDPOINT, NAMESPACE_HOME_ENDPOINT } from "./constants";

/**
 * Closes the namespace sockets (Home, DM, Games) of a user that do not belong to the session keepSessionId (null: close all of them).
 * The main socket is not touched: it is replaced or closed by its own code. A replaced session can then not keep messaging or calling
 * with the connections it still has, and its token cannot open new ones (the namespace middleware checks the session).
 */
export async function closeNamespaceSockets(io: Server, userID: string, keepSessionId: string | null): Promise<void> {
    for (const endpoint of [NAMESPACE_HOME_ENDPOINT, NAMESPACE_DM_ENDPOINT, NAMESPACE_GAMES_ENDPOINT]) {
        const sockets = await io.of(endpoint).fetchSockets();
        sockets
            .filter((socket) => socket.data.userID === userID && socket.data.sessionId !== keepSessionId)
            .forEach((socket) => socket.disconnect());      // Not disconnect(true): that closes the connection shared with the main socket
    }
}
