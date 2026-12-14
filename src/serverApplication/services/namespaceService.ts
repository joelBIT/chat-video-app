import type { ChatUser, Message, Namespace, Room } from "../../types";
import { NAMESPACE_ID_DM, NAMESPACE_ID_GAMES, NAMESPACE_ID_HOME } from "../utils/constants";
import { findUserById } from "../dao/userDAO";
import { AppError } from "../errors/AppError";
import { getConversationsByUserID } from "../dao/messageDAO";
import { getPrivateConversation } from "./messageService";
import { findNamespaceById } from "../dao/namespaceDAO";
import { addMessageHistoryToRooms, roomForUser } from "./roomService";

/**
 * Send back namespaces with rooms, members and message history to a client when the client connects.
 * The client expects all three namespaces, so a namespace that cannot be loaded fails the whole call instead of
 * returning a shorter list. So does a database error while loading a conversation. A conversation whose other user no longer exists is
 * left out (and logged).
 */
export async function getDataForUser(userID: string): Promise<Namespace[]> {
    const homeNamespace: Namespace = await findNamespaceById(NAMESPACE_ID_HOME);
    homeNamespace.rooms = await addMessageHistoryToRooms(homeNamespace.rooms, userID);

    const dmNamespace: Namespace = await findNamespaceById(NAMESPACE_ID_DM);
    dmNamespace.rooms = [];         // In DM namespace a room is a conversation

    const conversations: string[] = await getConversationsByUserID(userID);
    for (const otherUserID of conversations) {
        let user: ChatUser;
        try {
            user = await findUserById(otherUserID);
        } catch (error) {
            // Only a user that does not exist (or a stored ID that is not valid) is skipped. Anything else must not look like a missing conversation
            const isMissing: boolean = (error instanceof AppError && error.statusCode === 404) || (error as Error).name === "CastError";
            if (!isMissing) {
                throw error;
            }
            console.log(error);
            continue;
        }

        const messages: Message[] = await getPrivateConversation(userID, user.id);
        dmNamespace.rooms.push({
            id: user.id,
            name: user.username,
            namespaceId: NAMESPACE_ID_DM,
            private: true,
            members: [user.id, userID],
            history: [...messages]
        });
    }

    const gamesNamespace: Namespace = await findNamespaceById(NAMESPACE_ID_GAMES);
    const gamesRooms: Room[] = await addMessageHistoryToRooms(gamesNamespace.rooms, userID);        // Needs the real members to decide who may read
    gamesNamespace.rooms = gamesRooms.map((room: Room) => roomForUser(room, userID));               // Then the members of private rooms are hidden from non-members

    return [homeNamespace, dmNamespace, gamesNamespace];
}