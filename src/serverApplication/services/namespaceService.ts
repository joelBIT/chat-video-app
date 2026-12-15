import type { ChatUser, Namespace, Room } from "../../types";
import { MAX_CONVERSATIONS, NAMESPACE_ID_DM, NAMESPACE_ID_GAMES, NAMESPACE_ID_HOME } from "../utils/constants";
import { findPublicUsers } from "../dao/userDAO";
import { getConversations } from "../dao/conversationDAO";
import { findNamespaceById } from "../dao/namespaceDAO";
import { withMembers } from "../dao/membershipDAO";
import { roomForUser } from "./roomService";

/**
 * Send back namespaces with rooms and members (no messages, see historyEvents) to a client when the client connects.
 * The client expects all three namespaces, so a namespace that cannot be loaded fails the whole call instead of
 * returning a shorter list. So does a database error while loading the conversations.
 */
export async function getDataForUser(userID: string): Promise<Namespace[]> {
    const homeNamespace: Namespace = await findNamespaceById(NAMESPACE_ID_HOME);

    const dmNamespace: Namespace = await findNamespaceById(NAMESPACE_ID_DM);
    dmNamespace.rooms = await getConversationRooms(userID);         // In DM namespace a room is a conversation

    const gamesNamespace: Namespace = await findNamespaceById(NAMESPACE_ID_GAMES);
    gamesNamespace.rooms = (await withMembers(gamesNamespace.rooms)).map((room: Room) => roomForUser(room, userID));     // Members of private rooms are hidden from non-members

    return [homeNamespace, dmNamespace, gamesNamespace];
}

/**
 * The most recent conversations of a user, with the number of unread messages in each: two queries, however many there are. A conversation
 * whose other user no longer exists is left out.
 */
async function getConversationRooms(userID: string): Promise<Room[]> {
    const conversations = await getConversations(userID, MAX_CONVERSATIONS);
    const partners = new Map<string, ChatUser>((await findPublicUsers(conversations.map((conversation) => conversation.partnerId)))
        .map((user: ChatUser) => [user.id, user]));
    const asOf: number = Date.now();

    return conversations.flatMap((conversation) => {
        const partner: ChatUser | undefined = partners.get(conversation.partnerId);
        return partner ? [{
            id: partner.id,
            name: partner.username,
            namespaceId: NAMESPACE_ID_DM,
            private: true,
            members: [partner.id, userID],
            history: [],
            unread: conversation.unread > 0 ? { count: conversation.unread, asOf } : undefined
        }] : [];
    });
}
