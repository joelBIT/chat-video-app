import { createStore } from "./createStore";
import { NAMESPACE_ID_DM, NAMESPACE_ID_HOME, NAMESPACE_ID_NONE, ROOM_ID_NONE } from "../../serverApplication/utils/constants";
import type { ChatUser, HistoryPage, Message, Namespace, NamespaceSync, Room, UnreadCounts } from "../../types";

/**
 * Everything the client knows about the chat: namespaces with their rooms and message history, the users, and what is selected.
 * It is immutable. Every action below builds a new state and replaces only what changed (a new message gives a new history array, a new
 * room object, a new rooms array and a new namespace object; the rest is shared with the old state), so React can tell what changed by
 * comparing references, and nothing needs to be deep-cloned or told to re-render by hand.
 *
 * Server events and user actions change it through the exported functions. Components read it with the hooks in hooks/useChat.ts.
 */
export interface ChatState {
    namespaces: Namespace[];
    selectedNamespaceId: number;
    selectedRoomId: string;
    lastRead: Record<string, number>;           // <roomID, message date> Date of the newest message of the room that the user has seen
    users: Record<string, ChatUser>;            // <userID, ChatUser>
    currentUserId: string;
    roomError: string;                          // Why the last join or leave of a game room failed
    tabVisible: boolean;                        // false while the browser tab is in the background (or the window is minimized)
}

/** Whether the user can see the page now. Without a document (no browser) the page counts as visible. */
function isDocumentVisible(): boolean {
    return typeof document === "undefined" || document.visibilityState !== "hidden";
}

/** An empty placeholder user representing someone who is signed out. */
export const SIGNED_OUT_USER: ChatUser = { username: '', avatar: "mario.png", online: false, id: "", inCall: false, lastActive: 0 };

export const NO_ROOMS: Room[] = [];             // One shared empty list, so selectors return the same reference every time

const initialState: ChatState = {
    namespaces: [],
    selectedNamespaceId: NAMESPACE_ID_NONE,         // This application only uses 3 multiplex namespaces (with IDs 0, 1, and 2).
    selectedRoomId: ROOM_ID_NONE,                   // Room IDs are long random strings (except for default rooms "0", "1", "2", and "3").
    lastRead: {},
    users: {},
    currentUserId: "",
    roomError: '',
    tabVisible: isDocumentVisible()
};

export const chatStore = createStore<ChatState>(initialState);

export function getChatState(): ChatState {
    return chatStore.getState();
}



/*************
* Syncing    *
*************/

type Update = (state: ChatState) => ChatState;

/**
 * The live updates received while the client waits for its data from the server (null when it is not waiting). The data is a snapshot that
 * may be older than these updates, so loadInitialData applies them again on top of it. Every live update can safely be applied twice.
 */
let pendingUpdates: Update[] | null = null;

/** The connection dropped: record from here on. Anything recorded before is covered by the data of the next connection. */
export function restartSync(): void {
    pendingUpdates = [];
}

/** The connection is up and data is on its way. Keeps what was recorded since the drop. */
export function startSync(): void {
    pendingUpdates ??= [];
}

/** An update that did not come with the initial data. It shows at once, and is recorded if a snapshot is still on its way. */
function applyUpdate(update: Update): void {
    chatStore.setState(update);
    pendingUpdates?.push(update);
}



/*************
* Selectors  *
*************/

export function selectSelectedRooms(state: ChatState): Room[] {
    return state.namespaces.find((namespace: Namespace) => namespace.id === state.selectedNamespaceId)?.rooms ?? NO_ROOMS;
}

/** A room may be undefined if the user is not active in a specific room at any given point in time. */
export function selectSelectedRoom(state: ChatState): Room | undefined {
    return selectSelectedRooms(state).find((room: Room) => room.id === state.selectedRoomId);
}

export function selectCurrentUser(state: ChatState): ChatUser {
    return state.users[state.currentUserId] ?? SIGNED_OUT_USER;
}

/**
 * The number of unread messages (for the user) in the room: 0 for the selected room, where there are none.
 * A message is unread if it is newer than the newest message of the room that the user has seen. A room that has not been opened yet counts
 * everything since the user was last seen (user.lastActive is when the user went offline the last time, not when the user signed in).
 * Messages written by the user are never unread. roomLastRead is the read marker of this room (state.lastRead[room.id]).
 * The selected room has no unread messages only while the tab is visible: in a hidden tab nobody sees what arrives in it.
 */
export function countUnread(room: Room, user: ChatUser | undefined, selectedRoomId: string, roomLastRead: number | undefined, tabVisible: boolean = true): number {
    if (!user || (room.id === selectedRoomId && tabVisible)) {
        return 0;
    }

    const lastRead: number | undefined = roomLastRead ?? user.lastActive;
    if (lastRead === undefined) {
        return 0;
    }

    // Messages up to asOf are in the server's count; only newer ones are added to it
    const after: number = Math.max(lastRead, room.unread?.asOf ?? 0);
    return (room.unread?.count ?? 0) + room.history.filter((message: Message) => message.date > after && message.from !== user.id).length;
}



/*****************
* Pure helpers   *
*****************/

function findRoom(state: ChatState, roomID: string): Room | undefined {
    for (const namespace of state.namespaces) {
        const room: Room | undefined = namespace.rooms.find((room: Room) => room.id === roomID);
        if (room) {
            return room;
        }
    }

    return undefined;
}

/**
 * The read marker of a room is a message date (server time, like the message dates themselves), not the time on this computer, so a wrong
 * clock on the client cannot make messages count as read or unread. A marker never moves back.
 */
function withLastRead(state: ChatState, roomID: string, messageDate: number): ChatState {
    if (messageDate <= (state.lastRead[roomID] ?? 0)) {
        return state;
    }

    return { ...state, lastRead: { ...state.lastRead, [roomID]: messageDate } };
}

/**
 * Like markRoomRead, for what arrives by itself (not through something the user does): it only counts as seen while the user can see the page.
 * In a hidden tab it stays unread, and setTabVisible marks it read when the user comes back.
 */
function markRoomReadIfVisible(state: ChatState, roomID: string): ChatState {
    return state.tabVisible ? markRoomRead(state, roomID) : state;
}

/**
 * Everything in the room has been seen. This is recorded when the user enters a room and when the user leaves it (messages that arrived in
 * the meantime, e.g. while reconnecting), so the messages read live do not show up as unread after the user leaves.
 */
function markRoomRead(state: ChatState, roomID: string): ChatState {
    if (roomID === ROOM_ID_NONE) {
        return state;
    }

    const room: Room | undefined = findRoom(state, roomID);
    if (!room) {
        return state;
    }

    if (room.unread) {
        state = updateRoom(state, room.namespaceId, roomID, (room: Room) => ({ ...room, unread: undefined }));
    }

    const newest: number = room.history.reduce((newest: number, message: Message) => Math.max(newest, message.date), 0);
    return newest > 0 ? withLastRead(state, roomID, newest) : state;
}

/** Replaces one namespace. The state is returned as it was if the update changed nothing. */
function updateNamespace(state: ChatState, namespaceID: number, update: (namespace: Namespace) => Namespace): ChatState {
    let changed: boolean = false;
    const namespaces: Namespace[] = state.namespaces.map((namespace: Namespace) => {
        if (namespace.id !== namespaceID) {
            return namespace;
        }

        const updated: Namespace = update(namespace);
        changed ||= updated !== namespace;
        return updated;
    });

    return changed ? { ...state, namespaces } : state;
}

/** Replaces one room. The state is returned as it was if the update changed nothing. */
function updateRoom(state: ChatState, namespaceID: number, roomID: string, update: (room: Room) => Room): ChatState {
    return updateNamespace(state, namespaceID, (namespace: Namespace) => {
        let changed: boolean = false;
        const rooms: Room[] = namespace.rooms.map((room: Room) => {
            if (room.id !== roomID) {
                return room;
            }

            const updated: Room = update(room);
            changed ||= updated !== room;
            return updated;
        });

        return changed ? { ...namespace, rooms } : namespace;
    });
}

/**
 * A message can arrive twice: live and among the missed messages.
 */
function isStored(room: Room, message: Message): boolean {
    return room.history.some((stored: Message) => stored.date === message.date && stored.from === message.from && stored.text === message.text);
}

/**
 * Public rooms have their own unique IDs and members always send messages to that room's ID. The namespace is the one of the socket that
 * received the message, not the namespace selected in the UI. A message that arrives in the room the user is looking at is read at once,
 * so it must not count as unread after the user leaves the room. That holds only while the page is visible.
 */
function withMessage(state: ChatState, message: Message, namespaceID: number): ChatState {
    const room: Room | undefined = state.namespaces.find((namespace: Namespace) => namespace.id === namespaceID)?.rooms.find((room: Room) => room.id === message.to);
    if (!room || isStored(room, message)) {
        return state;
    }

    const next: ChatState = updateRoom(state, namespaceID, room.id, (room: Room) => ({ ...room, history: [...room.history, message] }));
    return room.id === state.selectedRoomId && state.tabVisible ? withLastRead(next, room.id, message.date) : next;
}

/**
 * A private conversation is stored under the OTHER user's ID. If this is the first message from that user, the conversation is created.
 */
function withConversationMessage(state: ChatState, message: Message): ChatState {
    const dmNamespace: Namespace | undefined = state.namespaces.find((namespace: Namespace) => namespace.id === NAMESPACE_ID_DM);
    if (!dmNamespace) {
        return state;
    }

    const myUserID: string = state.currentUserId;
    const otherUserID: string = message.from === myUserID ? message.to : message.from;
    const existing: Room | undefined = dmNamespace.rooms.find((room: Room) => room.id === otherUserID);
    if (existing && isStored(existing, message)) {
        return state;
    }

    const updated: Room = {
        id: otherUserID,
        name: existing?.name ?? state.users[otherUserID]?.username ?? "Unknown user",         // Must not throw: the message would be lost
        namespaceId: NAMESPACE_ID_DM,
        private: true,
        members: existing?.members ?? [myUserID, otherUserID],
        history: [...(existing?.history ?? []), message]
    };

    const next: ChatState = updateNamespace(state, NAMESPACE_ID_DM, (namespace: Namespace) => ({
        ...namespace,
        rooms: existing ? namespace.rooms.map((room: Room) => room.id === otherUserID ? updated : room) : [...namespace.rooms, updated]
    }));

    return otherUserID === state.selectedRoomId && state.tabVisible ? withLastRead(next, otherUserID, message.date) : next;
}



/***********
* Actions  *
***********/

/**
 * The data the server sends when the main socket signs in: the first time, and again after each automatic reconnect.
 *
 * First sign in: Home is selected. Reconnect: the data is replaced with the fresh data, but the selected namespace and room are kept, and so
 * is the signed-in user's lastActive: by now the server has set it to the time of the drop, which would make older unread messages in rooms
 * that were never opened count as read.
 * The user stays where they were (messages that arrived during the drop are part of the fresh history, and count as read in the open room).
 * The selection is cleared if the room no longer exists, for example a conversation that never got a message.
 */
export function loadInitialData(namespaces: Namespace[], user: ChatUser, members: ChatUser[]): void {
    const updates: Update[] = pendingUpdates ?? [];
    pendingUpdates = null;

    chatStore.setState((state: ChatState) => {
        const users: Record<string, ChatUser> = { ...state.users };
        members.forEach((member: ChatUser) => { users[member.id] = member; });
        // Signed in already (a reconnect): the lastActive from the sign in still marks what the user has not seen
        const signedInUser: ChatUser | undefined = state.currentUserId === user.id ? state.users[user.id] : undefined;
        users[user.id] = signedInUser ? { ...user, lastActive: signedInUser.lastActive } : user;

        // The live updates go on top of the snapshot, before the selection is checked: a room that only they know about must be kept
        const loaded: ChatState = { ...state, namespaces, users, currentUserId: user.id };
        const next: ChatState = updates.reduce((current: ChatState, update: Update) => update(current), loaded);
        if (state.selectedNamespaceId === NAMESPACE_ID_NONE) {      // Nothing is selected until the first sign in, and again after a logout
            return { ...next, selectedNamespaceId: NAMESPACE_ID_HOME, selectedRoomId: ROOM_ID_NONE, roomError: '' };
        }

        if (next.selectedRoomId === ROOM_ID_NONE) {
            return next;
        }

        return selectSelectedRoom(next) ? markRoomReadIfVisible(next, next.selectedRoomId) : { ...next, selectedRoomId: ROOM_ID_NONE };
    });
}

/** The state of the application is reset (logout). */
export function resetChat(): void {
    pendingUpdates = null;
    chatStore.setState(() => ({ ...initialState, tabVisible: isDocumentVisible() }));
}

/**
 * The page became visible or hidden. Coming back marks the open room read: the user sees its messages now.
 */
export function setTabVisible(visible: boolean): void {
    chatStore.setState((state: ChatState) => {
        if (state.tabVisible === visible) {
            return state;
        }

        const next: ChatState = { ...state, tabVisible: visible };
        return visible ? markRoomRead(next, next.selectedRoomId) : next;
    });
}

if (typeof document !== "undefined") {
    // The store lives as long as the page does, so this listener is never removed.
    document.addEventListener("visibilitychange", () => setTabVisible(isDocumentVisible()));
}

/**
 * Change the selected namespace. The selected room is cleared when another namespace is chosen: the user must choose a room in the new namespace.
 */
export function selectNamespace(namespaceID: number): void {
    chatStore.setState((state: ChatState) => {
        if (state.selectedNamespaceId === namespaceID) {
            return state;
        }

        return { ...markRoomRead(state, state.selectedRoomId), selectedNamespaceId: namespaceID, selectedRoomId: ROOM_ID_NONE, roomError: '' };
    });
}

export function selectRoom(roomID: string): void {
    chatStore.setState((state: ChatState) => {
        if (state.selectedRoomId === roomID) {
            return state;
        }

        const leaving: ChatState = markRoomRead(state, state.selectedRoomId);
        return markRoomRead({ ...leaving, selectedRoomId: roomID }, roomID);
    });
}

export function clearSelectedRoom(): void {
    chatStore.setState((state: ChatState) => {
        if (state.selectedRoomId === ROOM_ID_NONE) {
            return state;
        }

        return { ...markRoomRead(state, state.selectedRoomId), selectedRoomId: ROOM_ID_NONE };
    });
}

export function setRoomError(message: string): void {
    chatStore.setState((state: ChatState) => state.roomError === message ? state : { ...state, roomError: message });
}

/**
 * Save room in its namespace if room does not already exist.
 */
export function saveRoom(newRoom: Room): void {
    applyUpdate((state: ChatState) => updateNamespace(state, newRoom.namespaceId, (namespace: Namespace) => {
        if (namespace.rooms.some((room: Room) => room.id === newRoom.id)) {
            return namespace;
        }

        return { ...namespace, rooms: [...namespace.rooms, newRoom] };
    }));
}

/**
 * A room that the client receives with its history (when it joins a game room created by another client) replaces the room it had. The room
 * keeps its place in the list, so the rooms do not jump around.
 */
export function upsertRoom(newRoom: Room): void {
    applyUpdate((state: ChatState) => {
        const next: ChatState = updateNamespace(state, newRoom.namespaceId, (namespace: Namespace) => ({
            ...namespace,
            rooms: namespace.rooms.some((room: Room) => room.id === newRoom.id)
                ? namespace.rooms.map((room: Room) => room.id === newRoom.id ? newRoom : room)
                : [...namespace.rooms, newRoom]
        }));

        return newRoom.id === next.selectedRoomId ? markRoomRead(next, newRoom.id) : next;
    });
}

/**
 * Removes a room for the user when the user leaves the room.
 */
export function removeRoom(roomID: string, namespaceID: number): void {
    applyUpdate((state: ChatState) => updateNamespace(state, namespaceID, (namespace: Namespace) => {
        if (!namespace.rooms.some((room: Room) => room.id === roomID)) {
            return namespace;
        }

        return { ...namespace, rooms: namespace.rooms.filter((room: Room) => room.id !== roomID) };
    }));
}

export function saveMessage(message: Message, namespaceID: number): void {
    applyUpdate((state: ChatState) => withMessage(state, message, namespaceID));
}

export function saveConversationMessage(message: Message): void {
    applyUpdate((state: ChatState) => withConversationMessage(state, message));
}

/**
 * Messages sent after the initial data was loaded, before this socket could receive them. Known ones are skipped. All of them are stored in
 * one update, so the UI renders once.
 */
export function saveMissedMessages(messages: Message[], namespaceID: number): void {
    applyUpdate((state: ChatState) => messages.reduce(
        (current: ChatState, message: Message) => namespaceID === NAMESPACE_ID_DM ? withConversationMessage(current, message) : withMessage(current, message, namespaceID),
        state
    ));
}

export function addUserToRoom(roomID: string, userID: string, namespaceID: number): void {
    applyUpdate((state: ChatState) => updateRoom(state, namespaceID, roomID, (room: Room) => {
        return room.members.includes(userID) ? room : { ...room, members: [...room.members, userID] };
    }));
}

export function removeUserFromRoom(roomID: string, userID: string, namespaceID: number): void {
    applyUpdate((state: ChatState) => updateRoom(state, namespaceID, roomID, (room: Room) => {
        // The signed-in user left a private room: its members and messages are only for members. The server sends both again on rejoining.
        if (room.private && userID === state.currentUserId) {
            return { ...room, members: [], history: [], historyLoaded: false, hasOlder: false, oldestLoaded: undefined, unread: undefined };
        }

        return room.members.includes(userID) ? { ...room, members: room.members.filter((memberID: string) => memberID !== userID) } : room;
    }));
}

/**
 * Applies what changed in one namespace while the connection was down. What the client has is kept: fetched histories and read markers.
 */
export function applyNamespaceSync(namespaceID: number, sync: NamespaceSync): void {
    saveUsers(sync.users);
    applyUpdate((state: ChatState) => updateNamespace(state, namespaceID, (namespace: Namespace) => {
        // With a gap in the new messages, what was fetched is dropped and fetched again when a room is opened
        const rooms = new Map<string, Room>(namespace.rooms.map((room: Room) => [room.id,
            sync.truncated ? { ...room, history: [], historyLoaded: false, hasOlder: false, oldestLoaded: undefined, unread: namespaceID === NAMESPACE_ID_DM ? room.unread : undefined } : room]));
        for (const changed of sync.rooms) {
            const known: Room | undefined = rooms.get(changed.id);
            const next: Room = known ? { ...known, name: changed.name, private: changed.private, members: changed.members } : changed;
            const isShutOut: boolean = next.private && !next.members.includes(state.currentUserId);
            rooms.set(next.id, isShutOut ? { ...next, history: [], historyLoaded: false, hasOlder: false, oldestLoaded: undefined } : next);
        }

        return { ...namespace, rooms: [...rooms.values()] };
    }));
    for (const user of sync.users) {            // A conversation that started while away, even if its messages did not fit
        saveRoom({ id: user.id, name: user.username, namespaceId: namespaceID, private: true, members: [user.id, chatStore.getState().currentUserId], history: [] });
    }
    saveMissedMessages(sync.messages, namespaceID);
}

/** The server has sent what changed: nothing is going to replace the data, so there is nothing to record updates for. */
export function finishSync(): void {
    pendingUpdates = null;
}

/**
 * A fetched page of older (or, the first time, the newest) messages of a room, merged with what arrived live.
 */
export function saveHistoryPage(roomID: string, namespaceID: number, page: HistoryPage): void {
    chatStore.setState((state: ChatState) => {
        const next: ChatState = updateRoom(state, namespaceID, roomID, (room: Room) => {
            const added: Message[] = page.messages.filter((message: Message) => !isStored(room, message));
            const oldest: number | undefined = page.messages[0]?.date ?? room.oldestLoaded;
            // A page that brings nothing new ends the paging, so the same page is never asked for again and again
            const hasOlder: boolean = page.hasOlder && oldest !== room.oldestLoaded;
            return { ...room, history: [...added, ...room.history], historyLoaded: true, oldestLoaded: oldest, hasOlder };
        });

        return roomID === next.selectedRoomId ? markRoomReadIfVisible(next, roomID) : next;
    });
}

/** The read markers to have unread messages counted from: every room of the namespace that has one, except the open one. */
export function unreadMarkers(namespaceID: number): Record<string, number> {
    const state: ChatState = chatStore.getState();
    const lastActive: number | undefined = state.users[state.currentUserId]?.lastActive;
    const markers: Record<string, number> = {};
    for (const room of state.namespaces.find((namespace: Namespace) => namespace.id === namespaceID)?.rooms ?? NO_ROOMS) {
        const since: number | undefined = state.lastRead[room.id] ?? lastActive;
        if (since !== undefined && room.id !== state.selectedRoomId) {
            markers[room.id] = since;
        }
    }

    return markers;
}

export function saveUnreadCounts(namespaceID: number, markers: Record<string, number>, counts: UnreadCounts): void {
    chatStore.setState((state: ChatState) => Object.entries(counts).reduce((current: ChatState, [roomID, unread]) => {
        // Not if the room was read while the server was counting
        const since: number | undefined = current.lastRead[roomID] ?? current.users[current.currentUserId]?.lastActive;
        if (roomID === current.selectedRoomId || since !== markers[roomID]) {
            return current;
        }

        return updateRoom(current, namespaceID, roomID, (room: Room) => ({ ...room, unread }));
    }, state));
}

/**
 * Stores fresh information about a user. For the signed-in user this is also what the UserContext shows (it reads the user from here), so
 * the two can never differ.
 */
export function saveUser(user: ChatUser): void {
    saveUsers([user]);
}

/** Like saveUser, for many users in one update. */
export function saveUsers(users: ChatUser[]): void {
    applyUpdate((state: ChatState) => users.reduce(withUser, state));
}

function withUser(state: ChatState, user: ChatUser): ChatState {
    // Updates about a user are public: they have no administrator flag and no lastActive (see toPublicUser on the server). The signed-in
    // user keeps the two values that the server gave it when it signed in.
    const current: ChatUser | undefined = state.users[user.id];
    const next: ChatUser = user.id === state.currentUserId && current
        ? { ...user, admin: user.admin ?? current.admin, lastActive: user.lastActive ?? current.lastActive }
        : user;

    return { ...state, users: { ...state.users, [next.id]: next } };
}
