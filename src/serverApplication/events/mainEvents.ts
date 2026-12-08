import { Server } from "socket.io";
import { getDataForUser } from "../services/namespaceService";
import type { ISocket } from "../interfaces";
import { ALLOWED_AVATARS, NAMESPACES, SERVER_ERROR, SESSION_REPLACED, USER_CONNECTED, USER_DISCONNECTED, USER_UPDATED } from "../utils/constants";
import type { ChatUser, Namespace } from "../../types";
import { endUserSession, findUserById, getAllUsers, isCurrentSession, updateAvatar, updateOnlineStatus} from "../dao/userDAO";
import { setAllUsersAsOffline } from "../utils/database";
import { issueToken } from "../utils/sessionToken";
import { recordSnapshot } from "../utils/snapshots";
import { safeOn } from "../utils/safeSocket";
import { closeNamespaceSockets } from "../utils/sessionSockets.ts";

/**
 * Initializes events for the main namespace ('/') only. The connected client receives data via the "namespaces" event. This data consists of
 * getDataForUser (all namespaces containing existing rooms, message history, and room members), findUserByID (the connected user itself), and
 * getAllUsers (all application users and their metadata).
 */
export async function initializeMainNamespaceEvents(io: Server): Promise<void> {
    await setAllUsersAsOffline();

    io.on("connection", (socket: ISocket) => {
        console.log(`connected ${socket.id}`);
        const userID: string | undefined = socket.userID;
        const username: string | undefined = socket.username;
        if (!userID || !username) {
            socket.disconnect(true);
            return;
        }

        // Both listeners are registered synchronously, before any await. A client that drops while its data is being loaded
        // must still be marked offline.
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
                io.except(socket.id).emit(USER_UPDATED, user);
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
            if (reason === "client namespace disconnect" && socket.sessionId && await endUserSession(userID, socket.sessionId)) {
                await closeNamespaceSockets(io, userID, null);
            }

            // The user is only offline when no other socket of the user is left. A newer session may already have replaced this one.
            if ((await io.in(userID).fetchSockets()).length > 0) {
                return;
            }

            try {
                const user: ChatUser = await findUserById(userID);
                await updateOnlineStatus(user.username, false);
                user.online = false;
                io.emit(USER_DISCONNECTED, user);
            } catch (error) {
                console.log(error);
            }
        });

        void sendInitialData(io, socket, userID, username);
    });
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
        const users: ChatUser[] = await getAllUsers();
        recordSnapshot(user.id);                // Before the load: see MISSED_MESSAGES in commonEvents
        const namespaces: Namespace[] = await getDataForUser(user.id);
        if (!socket.connected) {
            return;
        }

        socket.emit(NAMESPACES, namespaces, user, users, issueToken(user.id, socket.sessionId));      // Send back data to the connected client
        io.except(socket.id).emit(USER_CONNECTED, user);                            // Inform other clients that the user is online
    } catch (error) {
        console.log(error);
        socket.emit(SERVER_ERROR, "Could not load your data. Please try signing in again.");
        socket.disconnect();            // The disconnect handler marks the user offline again
    }
}