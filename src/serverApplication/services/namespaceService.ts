import type { ChatUser, Namespace, Room } from "../../types";
import { isCommonRoom, MAX_CONVERSATIONS, MAX_UNREAD_COUNT, NAMESPACE_ID_DM, NAMESPACE_ID_GAMES, NAMESPACE_ID_HOME } from "../utils/constants";
import { findPublicUsers } from "../dao/userDAO";
import { countRoomMessagesSince } from "../dao/messageDAO";
import { createReadMarkers, getReadMarkers } from "../dao/readMarkerDAO";
import { getConversations } from "../dao/conversationDAO";
import { findNamespaceById } from "../dao/namespaceDAO";
import { withMembers } from "../dao/membershipDAO";
import { roomForUser } from "./roomService";

/**
 * Send back namespaces with rooms and members (no messages, see historyEvents) to a client when the client connects.
 * The client expects all three namespaces, so a namespace that cannot be loaded fails the whole call instead of
 * returning a shorter list. So does a database error while loading the conversations.
 */
export async function getDataForUser(userID: string, lastActive?: number): Promise<Namespace[]> {
    const homeNamespace: Namespace = await findNamespaceById(NAMESPACE_ID_HOME);
    homeNamespace.rooms = await withUnread(homeNamespace.rooms, userID, lastActive);

    const dmNamespace: Namespace = await findNamespaceById(NAMESPACE_ID_DM);
    dmNamespace.rooms = await getConversationRooms(userID);         // In DM namespace a room is a conversation

    const gamesNamespace: Namespace = await findNamespaceById(NAMESPACE_ID_GAMES);
    gamesNamespace.rooms = (await withMembers(gamesNamespace.rooms)).map((room: Room) => roomForUser(room, userID));     // Members of private rooms are hidden from non-members
    gamesNamespace.rooms = await withUnread(gamesNamespace.rooms, userID, lastActive);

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


/**
 * Adds the number of unread messages to the rooms of the user. The read markers come in one query, and a room is only counted if it has
 * had a message since its marker. A room that has no marker yet gets one, read up to the time the user was last active.
 */
async function withUnread(rooms: Room[], userID: string, lastActive: number | undefined): Promise<Room[]> {
    const readable: Room[] = rooms.filter((room: Room) => isCommonRoom(room.name) || room.members.includes(userID));
    const markers: Map<string, number> = await getReadMarkers(userID);
    const readAtDefault: number = lastActive ?? Date.now();
    await createReadMarkers(userID, readable.filter((room: Room) => !markers.has(room.id)).map((room: Room) => room.id), readAtDefault);

    const asOf: number = Date.now();
    const counts = new Map<string, number>();
    await Promise.all(readable
        .filter((room: Room) => (room.lastMessageAt ?? 0) > (markers.get(room.id) ?? readAtDefault))
        .map(async (room: Room) => {
            counts.set(room.id, await countRoomMessagesSince(room.id, userID, markers.get(room.id) ?? readAtDefault, MAX_UNREAD_COUNT));
        }));

    return rooms.map((room: Room) => {
        const forClient: Room = { ...room };
        delete forClient.lastMessageAt;                 // Not for clients
        const count: number = counts.get(room.id) ?? 0;
        return count > 0 ? { ...forClient, unread: { count, asOf } } : forClient;
    });
}
