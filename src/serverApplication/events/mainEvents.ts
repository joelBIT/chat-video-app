import { Server } from "socket.io";
import { getDataForUser } from "../services/namespaceService";
import type { ISocket } from "../interfaces";
import { ALLOWED_AVATARS, NAMESPACES, SERVER_ERROR, SESSION_REPLACED, SYNC, USER_UPDATED } from "../utils/constants";
import type { ChatUser, Namespace } from "../../types";
import { endUserSession, findUserById, findUsersCreatedSince, getAllUsers, isCurrentSession, updateAvatar, updateOnlineStatus} from "../dao/userDAO";
import { setAllUsersAsOffline } from "../utils/database";
import { recordSnapshot } from "../utils/snapshots";
import { syncSince } from "../utils/syncSince";
import { safeOn } from "../utils/safeSocket";
import { publishPresence, watchPresence } from "../utils/presence";
import { closeUserConnections } from "../utils/sessionSockets.ts";
import { socketAddress } from "../utils/clientAddress";
import { clientKey } from "../utils/rateLimit";

/**
 * Initializes events for the main namespace ('/') only. The connected client receives data via the "namespaces" event. This data consists of
 * getDataForUser (all namespaces containing existing rooms, message history, and room members), findUserByID (the connected user itself), and
 * getAllUsers (all application users and their metadata).
 */
export async function initializeMainNamespaceEvents(io: Server): Promise<void> {
    await setAllUsersAsOffline();

    io.on("connection", (socket: ISocket) => {
        // LOG_CLIENT_IPS=true shows the address that the rate limits use, to check that clients are told apart (see TRUST_PROXY_HOPS). Off by
        // default: addresses are personal data and need not be kept in the logs.
        console.log(process.env.LOG_CLIENT_IPS === "true" ? `connected ${socket.id} from ${clientKey(socketAddress(socket))}` : `connected ${socket.id}`);
        const userID: string | undefined = socket.userID;
        const username: string | undefined = socket.username;
        if (!userID || !username) {
            socket.disconnect(true);
            return;
        }

        // Both listeners are registered synchronously, before any await. A client that drops while its data is being loaded
        // must still be marked offline.
        watchPresence(socket);

        safeOn(socket, USER_UPDATED, async (updatedUser: unknown, ackCallback: unknown) => {
            if (typeof ackCallback !== "function") {
                return;
            }

            const avatar = (updatedUser as { avatar?: unknown } | null)?.avatar;
            if (typeof avatar !== "string" || !ALLOWED_AVATARS.includes(avatar)) {
                return ackCallback({ message: "Invalid avatar", success: false });
            }

            try {
                const user: ChatUser = await updateAvatar(userID, avatar);
                publishPresence(io, user);
                ackCallback({ message: "Profile updated", success: true });
            } catch (error) {
                console.log(error);
                ackCallback({ message: "Could not update profile", success: false });
            }
        });

        safeOn(socket, "disconnect", async reason => {
            console.log(`disconnect ${userID} due to ${reason}`);

            // The client signed out (a lost connection or a closed tab has another reason): its session ends, so its token is dead and its
            // namespace sockets are closed. Does nothing for a session that was replaced already, because then it is not the current one.
            // A failure here is logged and must not stop the rest: the user still has to be marked offline.
            if (reason === "client namespace disconnect" && socket.sessionId) {
                try {
                    if (await endUserSession(userID, socket.sessionId)) {
                        await closeUserConnections(io, userID);         // Another tab that shares the session cookie must not keep a dead session
                    }
                } catch (error) {
                    console.log(error);
                }
            }

            await markOffline(io, userID, username);
        });

        void sendInitialData(io, socket, userID, username);
    });
}

const OFFLINE_RETRY_DELAYS_MS = [500, 2000, 5000];         // Waits between the attempts to mark a user offline after a database error

/**
 * True when the user has a socket on the main namespace. A failure to find out counts as "no": a user wrongly marked offline is shown
 * as online again by their next connection, while a user wrongly kept online stays online until the server restarts.
 */
async function hasOtherSockets(io: Server, userID: string): Promise<boolean> {
    try {
        return (await io.in(userID).fetchSockets()).length > 0;
    } catch (error) {
        console.log(error);
        return false;
    }
}

/**
 * The user is only offline when no other socket of the user is left. A newer session may already have replaced this one.
 * The database write is retried after a failure (a short outage must not leave the user online for ever), and each attempt first checks
 * that the user has not connected again in the meantime. The other clients are told only after the write succeeded.
 */
async function markOffline(io: Server, userID: string, username: string): Promise<void> {
    for (let attempt = 0; ; attempt++) {
        if (await hasOtherSockets(io, userID)) {
            return;
        }

        try {
            await updateOnlineStatus(username, false);
            break;
        } catch (error) {
            console.log(error);
            if (attempt >= OFFLINE_RETRY_DELAYS_MS.length) {
                console.log(`Could not mark ${username} as offline.`);
                return;
            }

            await new Promise<void>((resolve) => setTimeout(resolve, OFFLINE_RETRY_DELAYS_MS[attempt]));
        }
    }

    try {
        const user: ChatUser = await findUserById(userID);
        user.online = false;
        publishPresence(io, user);          // Public fields only: nobody else may see when the user was last here
    } catch (error) {
        console.log(error);
    }
}

/**
 * Marks the user as online and sends the connected client its data. The user is marked online here, once the connection exists, and
 * not in the login middleware.
 */
async function sendInitialData(io: Server, socket: ISocket, userID: string, username: string): Promise<void> {
    try {
        await updateOnlineStatus(username, true);
        if (!socket.connected) {
            return;                 // Dropped meanwhile; the disconnect handler has already run (or will run) and marks the user offline
        }

        // Two sign ins at the same moment: the later one has replaced this session while its data was loading. Its token would be refused.
        if (!socket.sessionId || !(await isCurrentSession(userID, socket.sessionId))) {
            socket.emit(SESSION_REPLACED);
            socket.disconnect();
            return;
        }

        const user: ChatUser = await findUserById(userID);
        const since: number | undefined = syncSince(socket.handshake.auth);
        if (since !== undefined) {
            // A reconnect: the client keeps its data. Rooms and messages come over the namespace sockets (see commonEvents)
            socket.emit(SYNC, await findUsersCreatedSince(since), user, Date.now());
            publishPresence(io, user);
            return;
        }

        const users: ChatUser[] = await getAllUsers();
        recordSnapshot(user.id);                // Before the load: see MISSED_MESSAGES in commonEvents
        const namespaces: Namespace[] = await getDataForUser(user.id, user.lastActive);
        if (!socket.connected) {
            return;
        }

        socket.emit(NAMESPACES, namespaces, user, users, Date.now());      // Send back data to the connected client
        publishPresence(io, user);                                     // Inform those who watch this user that it is online
    } catch (error) {
        console.log(error);
        socket.emit(SERVER_ERROR, "Could not load your data. Please try signing in again.", true);       // true: worth trying again
        socket.disconnect();            // The disconnect handler marks the user offline again
    }
}