import type { Server } from "socket.io";
import type { ISocket } from "../interfaces";
import type { HistoryPage, Room, UnreadCounts } from "../../types";
import { countConversationMessagesSince, countRoomMessagesSince, getConversationMessages, getRoomMessages } from "../dao/messageDAO";
import { getRoomByID, getRoomsInNamespace } from "../dao/roomDAO";
import { GET_HISTORY, GET_UNREAD, HISTORY_PAGE_SIZE, isCommonRoom, MAX_UNREAD_COUNT, NAMESPACE_DM_ENDPOINT, NAMESPACE_GAMES_ENDPOINT,
    NAMESPACE_HOME_ENDPOINT, NAMESPACE_ID_DM, NAMESPACE_ID_GAMES, NAMESPACE_ID_HOME } from "../utils/constants";
import { findRoomIdsOfUser } from "../dao/membershipDAO";
import { isMember } from "../services/roomService";
import { safeOn } from "../utils/safeSocket";

const NAMESPACES: { endpoint: string, id: number }[] = [
    { endpoint: NAMESPACE_HOME_ENDPOINT, id: NAMESPACE_ID_HOME },
    { endpoint: NAMESPACE_DM_ENDPOINT, id: NAMESPACE_ID_DM },
    { endpoint: NAMESPACE_GAMES_ENDPOINT, id: NAMESPACE_ID_GAMES }
];
const MAX_UNREAD_ROOMS = 500;           // Per request

/**
 * Message history and unread counts, fetched by the client when it needs them. In the DM namespace a "room ID" is the ID of the other user,
 * and only messages between the two are ever read.
 */
export async function initializeHistoryEvents(io: Server): Promise<void> {
    NAMESPACES.forEach(({ endpoint, id }) => {
        io.of(endpoint).on("connection", (socket: ISocket) => {
            const userID = socket.userID;
            if (!userID) {
                socket.disconnect(true);
                return;
            }

            safeOn(socket, GET_HISTORY, async (roomID: unknown, before: unknown, ackCallback: unknown) => {
                if (typeof ackCallback !== "function") {
                    return;
                }

                const fail = (message: string): void => ackCallback({ success: false, message, messages: [], hasOlder: false } satisfies HistoryPage);
                if (typeof roomID !== "string" || (before !== null && before !== undefined && !Number.isFinite(before))) {
                    return fail("Invalid request.");
                }

                try {
                    const cursor: number | undefined = typeof before === "number" ? before : undefined;
                    const limit: number = HISTORY_PAGE_SIZE + 1;            // One extra tells whether there is more
                    let messages;
                    if (id === NAMESPACE_ID_DM) {
                        messages = await getConversationMessages(userID, roomID, cursor, limit);
                    } else {
                        const room: Room = await getRoomByID(roomID);
                        if (room.namespaceId !== id || !(await isMember(userID, room))) {
                            return fail("You are not in this room.");
                        }
                        messages = await getRoomMessages(roomID, cursor, limit);
                    }

                    const hasOlder: boolean = messages.length > HISTORY_PAGE_SIZE;
                    ackCallback({ success: true, message: "", messages: messages.slice(-HISTORY_PAGE_SIZE), hasOlder } satisfies HistoryPage);
                } catch (error) {
                    console.log(error);
                    fail("The messages could not be loaded.");
                }
            });

            // markers: <roomID, date of the newest message the user has seen>
            safeOn(socket, GET_UNREAD, async (markers: unknown, ackCallback: unknown) => {
                if (typeof ackCallback !== "function" || typeof markers !== "object" || markers === null) {
                    return;
                }

                const requested = Object.entries(markers as Record<string, unknown>)
                    .filter((entry): entry is [string, number] => Number.isFinite(entry[1]))
                    .slice(0, MAX_UNREAD_ROOMS);
                const counts: UnreadCounts = {};
                const rooms: Room[] = id === NAMESPACE_ID_DM ? [] : await getRoomsInNamespace(id);
                const joined: Set<string> = id === NAMESPACE_ID_DM ? new Set() : await findRoomIdsOfUser(userID);
                const readable = new Set<string>(rooms.filter((room: Room) => isCommonRoom(room.name) || joined.has(room.id)).map((room: Room) => room.id));

                // One at a time, so that a long list does not take every database connection
                for (const [roomID, since] of requested) {
                    if (id !== NAMESPACE_ID_DM && !readable.has(roomID)) {
                        continue;
                    }

                    const asOf: number = Date.now();
                    const count: number = id === NAMESPACE_ID_DM
                        ? await countConversationMessagesSince(userID, roomID, since, MAX_UNREAD_COUNT)
                        : await countRoomMessagesSince(roomID, userID, since, MAX_UNREAD_COUNT);
                    if (count > 0) {
                        counts[roomID] = { count, asOf };
                    }
                }

                ackCallback(counts);
            });
        });
    });
}
