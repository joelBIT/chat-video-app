import { Server } from "socket.io";
import { getRoomsInNamespace } from "../dao/roomDAO";
import type { Room } from "../../types";
import type { ISocket } from "../interfaces";
import { isCommonRoom, NAMESPACE_DM_ENDPOINT, NAMESPACE_GAMES_ENDPOINT, NAMESPACE_HOME_ENDPOINT, NAMESPACE_ID_DM, 
    NAMESPACE_ID_GAMES, NAMESPACE_ID_HOME, USER_JOINED } from "../utils/constants";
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
 */
export async function initializeCommonEvents(io: Server): Promise<void> {
    const ready: Promise<void> = createDatabaseCollections();       // Seeds namespaces and common rooms; connections wait for it

    CUSTOM_NAMESPACES.forEach(({ endpoint, id }) => {
        io.of(endpoint).on("connection", async (socket: ISocket) => {
            const userID = socket.userID;
            if (!userID) {
                socket.disconnect(true);
                return;
            }

            try {
                await ready;
                console.log(`connected username ${socket.username}`);

                const rooms: Room[] = await getRoomsInNamespace(id);
                if (!socket.connected) {
                    return;             // Dropped while the rooms were loaded
                }

                rooms.forEach((room: Room) => {
                    if (isCommonRoom(room.name) || room.members.includes(userID)) {
                        socket.join(room.id);
                        io.of(endpoint).to(room.id).emit(USER_JOINED, room.id, userID, room.namespaceId);
                    }
                });
            } catch (error) {
                console.log(error);
            }
        });
    });

    await ready;
}