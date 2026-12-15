import { Server } from "socket.io";
import { getRoomsChangedSince, getRoomsInNamespace } from "../dao/roomDAO";
import type { NamespaceSync, Room } from "../../types";
import type { ISocket } from "../interfaces";
import { isCommonRoom, NAMESPACE_DM_ENDPOINT, NAMESPACE_GAMES_ENDPOINT, NAMESPACE_HOME_ENDPOINT, NAMESPACE_ID_DM, 
    NAMESPACE_ID_GAMES, NAMESPACE_ID_HOME, MISSED_MESSAGES, SYNC, SYNC_MESSAGE_LIMIT } from "../utils/constants";
import { syncSince } from "../utils/syncSince";
import { findPublicUsers } from "../dao/userDAO";
import { roomForUser } from "../services/roomService";
import { getMessagesSince } from "../dao/messageDAO";
import { getConversationPartnersSince } from "../dao/conversationDAO";
import { findRoomIdsOfUser, withMembers } from "../dao/membershipDAO";
import { missedSince } from "../utils/snapshots";
import { createDatabaseCollections } from "../utils/database";

const CUSTOM_NAMESPACES: { endpoint: string, id: number }[] = [
    { endpoint: NAMESPACE_HOME_ENDPOINT, id: NAMESPACE_ID_HOME },
    { endpoint: NAMESPACE_DM_ENDPOINT, id: NAMESPACE_ID_DM },
    { endpoint: NAMESPACE_GAMES_ENDPOINT, id: NAMESPACE_ID_GAMES }
];

/**
 * Initializes common events for the namespaces (not the main namespace '/'). These custom namespaces are "Home", "DMs", and "Games".
 * Common rooms that all clients are members of are "General", "Support", "Lobby", and "Announcements".
 *
 * The rooms and their members are read from the database every time a socket connects. A copy taken at startup would miss the rooms
 * created, and the members added, since then. They are joined in a middleware, before the connection is accepted: a client sends what it
 * buffered while disconnected as soon as it is told that it is connected, and must be in its rooms by then.
 *
 * Connecting does not announce anything to the other clients (USER_JOINED): the user is already a member of these rooms, and every client
 * gets the member lists with its data when it connects. An announcement per connection would be sent to every member of every room, so
 * N users connecting (a server restart, say) would cost N x N messages. New members are announced when they register (announceNewUser).
 */
export async function initializeCommonEvents(io: Server): Promise<void> {
    await createDatabaseCollections();          // Seeds namespaces and common rooms; a failure stops the startup

    CUSTOM_NAMESPACES.forEach(({ endpoint, id }) => {
        // Runs after the authentication middleware (see authenticateNamespaces), which sets the user ID
        io.of(endpoint).use(async (socket: ISocket, next) => {
            const userID = socket.userID;
            if (!userID) {
                return next(new Error("You are not signed in."));
            }

            try {
                const rooms: Room[] = await getRoomsInNamespace(id);
                const memberOf: Set<string> = await findRoomIdsOfUser(userID);
                const joined: string[] = rooms
                    .filter((room: Room) => isCommonRoom(room.name) || memberOf.has(room.id))
                    .map((room: Room) => room.id);
                socket.join(joined);
                socket.data.joinedRooms = joined;
                next();
            } catch (error) {
                console.log(error);
                next(new Error("Could not load your rooms. Please try again."));       // The client connects again (see namespaceRetry)
            }
        });

        io.of(endpoint).on("connection", async (socket: ISocket) => {
            const userID = socket.userID!;                  // Checked by the middleware
            try {
                console.log(`connected username ${socket.username}`);

                // Messages sent after the data was loaded but before this socket could receive them. Queried now that the socket is connected
                // and in its rooms, so nothing falls between. (The DM socket joins its personal room synchronously on connection, see dmEvents.)
                const clientSince: number | undefined = syncSince(socket.handshake.auth);
                if (clientSince !== undefined) {
                    await sendChanges(socket, id, userID, clientSince);
                    return;
                }

                const since: number | undefined = missedSince(userID);
                if (since !== undefined) {
                    const missed = await getMessagesSince(since, userID, id === NAMESPACE_ID_DM ? null : socket.data.joinedRooms);
                    if (missed.length > 0) {
                        socket.emit(MISSED_MESSAGES, missed);
                    }
                }
            } catch (error) {
                console.log(error);
                if (syncSince(socket.handshake.auth) !== undefined) {
                    socket.emit(SYNC, { failed: true, truncated: false, rooms: [], users: [], messages: [] } satisfies NamespaceSync);
                }
            }
        });
    });
}

/**
 * Sends a client that reconnected what it missed in one namespace. Read after the socket is connected and in its rooms, so that every
 * change is either in this answer or arrives live (or both, which the client handles).
 */
async function sendChanges(socket: ISocket, namespaceID: number, userID: string, since: number): Promise<void> {
    const isDm: boolean = namespaceID === NAMESPACE_ID_DM;
    const rooms: Room[] = isDm ? [] : (await withMembers(await getRoomsChangedSince(namespaceID, since))).map((room: Room) => roomForUser(room, userID));
    const messages = await getMessagesSince(since, userID, isDm ? null : socket.data.joinedRooms, SYNC_MESSAGE_LIMIT + 1);
    const users = isDm ? await findPublicUsers(await getConversationPartnersSince(userID, since)) : [];
    const truncated: boolean = messages.length > SYNC_MESSAGE_LIMIT;

    socket.emit(SYNC, { truncated, rooms, users, messages: messages.slice(-SYNC_MESSAGE_LIMIT) } satisfies NamespaceSync);
}
