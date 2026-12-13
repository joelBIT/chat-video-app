import { Server } from "socket.io";
import { getRoomsInNamespace } from "../dao/roomDAO";
import type { Room } from "../../types";
import type { ISocket } from "../interfaces";
import { isCommonRoom, NAMESPACE_DM_ENDPOINT, NAMESPACE_GAMES_ENDPOINT, NAMESPACE_HOME_ENDPOINT, NAMESPACE_ID_DM, 
    NAMESPACE_ID_GAMES, NAMESPACE_ID_HOME, MISSED_MESSAGES } from "../utils/constants";
import { getMessagesSince } from "../dao/messageDAO";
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
 * created, and the members added, since then.
 *
 * Connecting does not announce anything to the other clients (USER_JOINED): the user is already a member of these rooms, and every client
 * gets the member lists with its data when it connects. An announcement per connection would be sent to every member of every room, so
 * N users connecting (a server restart, say) would cost N x N messages. New members are announced when they register (announceNewUser).
 */
export async function initializeCommonEvents(io: Server): Promise<void> {
    await createDatabaseCollections();          // Seeds namespaces and common rooms; a failure stops the startup

    CUSTOM_NAMESPACES.forEach(({ endpoint, id }) => {
        io.of(endpoint).on("connection", async (socket: ISocket) => {
            const userID = socket.userID;
            if (!userID) {
                socket.disconnect(true);
                return;
            }

            try {
                console.log(`connected username ${socket.username}`);

                const rooms: Room[] = await getRoomsInNamespace(id);
                if (!socket.connected) {
                    return;             // Dropped while the rooms were loaded
                }

                const joined: string[] = [];
                rooms.forEach((room: Room) => {
                    if (isCommonRoom(room.name) || room.members.includes(userID)) {
                        socket.join(room.id);
                        joined.push(room.id);
                    }
                });

                // Messages sent after the data was loaded but before this socket joined. Queried after the join, so nothing falls between.
                // (The DM socket joins its personal room synchronously on connection, see dmEvents.)
                const since: number | undefined = missedSince(userID);
                if (since !== undefined) {
                    const missed = await getMessagesSince(since, userID, id === NAMESPACE_ID_DM ? null : joined);
                    if (missed.length > 0) {
                        socket.emit(MISSED_MESSAGES, missed);
                    }
                }
            } catch (error) {
                console.log(error);
            }
        });
    });
}