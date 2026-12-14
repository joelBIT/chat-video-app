import type { ChatUser, Namespace, Room } from "../../types";
import { NAMESPACE_ID_DM, NAMESPACE_ID_GAMES, NAMESPACE_ID_HOME } from "../utils/constants";
import { findUserById } from "../dao/userDAO";
import { AppError } from "../errors/AppError";
import { getConversationsByUserID } from "../dao/messageDAO";
import { findNamespaceById } from "../dao/namespaceDAO";
import { withMembers } from "../dao/membershipDAO";
import { roomForUser } from "./roomService";

/**
 * Send back namespaces with rooms and members (no messages, see historyEvents) to a client when the client connects.
 * The client expects all three namespaces, so a namespace that cannot be loaded fails the whole call instead of
 * returning a shorter list. So does a database error while looking up the other user of a conversation. A conversation whose other user no longer exists is
 * left out (and logged).
 */
export async function getDataForUser(userID: string): Promise<Namespace[]> {
    const homeNamespace: Namespace = await findNamespaceById(NAMESPACE_ID_HOME);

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

        dmNamespace.rooms.push({
            id: user.id,
            name: user.username,
            namespaceId: NAMESPACE_ID_DM,
            private: true,
            members: [user.id, userID],
            history: []
        });
    }

    const gamesNamespace: Namespace = await findNamespaceById(NAMESPACE_ID_GAMES);
    gamesNamespace.rooms = (await withMembers(gamesNamespace.rooms)).map((room: Room) => roomForUser(room, userID));     // Members of private rooms are hidden from non-members

    return [homeNamespace, dmNamespace, gamesNamespace];
}