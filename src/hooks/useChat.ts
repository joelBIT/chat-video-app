import { useMemo, useSyncExternalStore } from "react";
import { chatStore, countUnread, NO_ROOMS, selectCurrentUser, selectSelectedRoom, selectSelectedRooms, type ChatState } from "../clientApplication/stores/chatStore";
import { isCommonRoom, NAMESPACE_ID_GAMES } from "../serverApplication/utils/constants";
import type { ChatUser, Message, Namespace, Room } from "../types";

const NO_USERS: ChatUser[] = [];

/**
 * Reads a part of the chat state and re-renders the component when that part changes. The selector must return a value that stays the same
 * (the same object, or a primitive) while the state it reads has not changed: it must not build a new array or object. Derive those from
 * the selected parts with useMemo, as the hooks below do.
 */
export function useChatStore<T>(selector: (state: ChatState) => T): T {
    return useSyncExternalStore(chatStore.subscribe, () => selector(chatStore.getState()));
}

export function useNamespaces(): Namespace[] {
    return useChatStore((state: ChatState) => state.namespaces);
}

export function useSelectedNamespaceId(): number {
    return useChatStore((state: ChatState) => state.selectedNamespaceId);
}

/** The rooms of the selected namespace. */
export function useSelectedNamespaceRooms(): Room[] {
    return useChatStore(selectSelectedRooms);
}

/** The selected room, or undefined if no room is selected. */
export function useSelectedRoom(): Room | undefined {
    return useChatStore(selectSelectedRoom);
}

export function useIsSelectedRoom(roomID: string): boolean {
    return useChatStore((state: ChatState) => state.selectedRoomId === roomID);
}

/** Why the last join or leave of a game room failed. */
export function useRoomError(): string {
    return useChatStore((state: ChatState) => state.roomError);
}

/**
 * The users in the selected room. Empty when no room is selected, and for a private game room that the user is not a member of (the server
 * does not send its members).
 */
export function useRoomParticipants(): ChatUser[] {
    const members: string[] | undefined = useChatStore((state: ChatState) => selectSelectedRoom(state)?.members);
    const isCommon: boolean = useChatStore((state: ChatState) => isCommonRoom(selectSelectedRoom(state)?.name ?? ""));
    const users: Record<string, ChatUser> = useChatStore((state: ChatState) => state.users);

    return useMemo(() => {
        if (!members) {
            return NO_USERS;
        }
        if (isCommon) {
            return Object.values(users);        // Everybody is a member, so no list is kept
        }

        return members.flatMap((memberID: string) => {
            const member: ChatUser | undefined = users[memberID];
            return member ? [member] : [];                  // A member that is not known to this client (yet) is skipped
        });
    }, [members, users, isCommon]);
}

export function useUserById(userID: string): ChatUser | undefined {
    return useChatStore((state: ChatState) => state.users[userID] as ChatUser | undefined);
}

export function useUserByUsername(username: string | undefined): ChatUser | undefined {
    return useChatStore((state: ChatState) => username ? Object.values(state.users).find((user: ChatUser) => user.username === username) : undefined);
}

/** The signed-in user, or an empty placeholder user when signed out. */
export function useCurrentUser(): ChatUser {
    return useChatStore(selectCurrentUser);
}

/** The number of unread messages of the signed-in user in the room (see countUnread). */
export function useUnreadCount(room: Room): number {
    const user: ChatUser | undefined = useChatStore((state: ChatState) => state.users[state.currentUserId] as ChatUser | undefined);
    const selectedRoomID: string = useChatStore((state: ChatState) => state.selectedRoomId);
    const roomLastRead: number | undefined = useChatStore((state: ChatState) => state.lastRead[room.id] as number | undefined);
    const tabVisible: boolean = useChatStore((state: ChatState) => state.tabVisible);

    return useMemo(() => countUnread(room, user, selectedRoomID, roomLastRead, tabVisible), [room, user, selectedRoomID, roomLastRead, tabVisible]);
}

/** The game rooms (namespace "Games") that the signed-in user is a member of, and the ones that the user is not a member of. */
export function useGameRooms(): { memberRooms: Room[], otherRooms: Room[] } {
    const rooms: Room[] = useChatStore((state: ChatState) => state.namespaces.find((namespace: Namespace) => namespace.id === NAMESPACE_ID_GAMES)?.rooms ?? NO_ROOMS);
    const userID: string = useChatStore((state: ChatState) => state.currentUserId);

    return useMemo(() => ({
        memberRooms: rooms.filter((room: Room) => isCommonRoom(room.name) || room.members.includes(userID)),
        otherRooms: rooms.filter((room: Room) => !isCommonRoom(room.name) && !room.members.includes(userID))
    }), [rooms, userID]);
}

/**
 * The messages of a room, newest first, each with a key that stays the same for the same message (a list index would change for every
 * message when a new one is added at the top). The history is never changed in place: it is the state's own array, so this sorts a copy.
 */
export function useSortedMessages(history: Message[] | undefined): { key: string, message: Message }[] {
    return useMemo(() => {
        const seen = new Map<string, number>();

        return [...(history ?? [])]
            .sort((message1: Message, message2: Message) => message2.date - message1.date)
            .map((message: Message) => {
                const base: string = `${message.from}-${message.date}`;
                const count: number = seen.get(base) ?? 0;
                seen.set(base, count + 1);
                return { key: `${base}-${count}`, message };
            });
    }, [history]);
}
