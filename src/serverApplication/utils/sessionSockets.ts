import type { Server, Socket } from "socket.io";
import { NAMESPACE_DM_ENDPOINT, NAMESPACE_GAMES_ENDPOINT, NAMESPACE_HOME_ENDPOINT, SESSION_REPLACED } from "./constants";

/**
 * The id of the connection that a socket belongs to. The main socket and the namespace sockets of one client share it. It is the id of the
 * underlying engine.io connection, which socket.io's types mark as private, hence the cast; it is only compared, never sent to a client.
 * (socket.id cannot be used: every namespace socket has its own.)
 */
export function connectionId(socket: Socket): string {
    return (socket.conn as unknown as { id: string }).id;
}

/**
 * Closes the namespace sockets (Home, DM, Games) of a user that do not belong to the connection keepConnectionId (null: close all of
 * them). A connection is one browser connection: the main socket and the namespace sockets of a client share it (connectionId()), and the
 * namespace middleware stores it in socket.data.connectionId. The main socket is not touched: it is replaced or closed by its own code.
 */
export async function closeNamespaceSockets(io: Server, userID: string, keepConnectionId: string | null): Promise<void> {
    for (const endpoint of [NAMESPACE_HOME_ENDPOINT, NAMESPACE_DM_ENDPOINT, NAMESPACE_GAMES_ENDPOINT]) {
        const sockets = await io.of(endpoint).fetchSockets();
        sockets
            .filter((socket) => socket.data.userID === userID && socket.data.connectionId !== keepConnectionId)
            .forEach((socket) => socket.disconnect());      // Not disconnect(true): that closes the connection shared with the main socket
    }
}


/**
 * A new sign in replaced the session of the user: every connection of the older session is told and closed, the main sockets and the
 * namespace sockets alike, because the old session cannot be used any more.
 */
export async function replaceUserConnections(io: Server, userID: string): Promise<void> {
    (await io.in(userID).fetchSockets()).forEach((socket) => {
        socket.emit(SESSION_REPLACED);
        socket.disconnect();                    // Not disconnect(true): that would close the whole shared connection and make the old client reconnect
    });

    await closeNamespaceSockets(io, userID, null);
}

/**
 * The session of the user ended (sign out): every connection of it is closed, so no other tab that shares the session cookie keeps working
 * with a session that no longer exists. They are closed without a message, because the user did this on purpose.
 */
export async function closeUserConnections(io: Server, userID: string): Promise<void> {
    (await io.in(userID).fetchSockets()).forEach((socket) => socket.disconnect());
    await closeNamespaceSockets(io, userID, null);
}
