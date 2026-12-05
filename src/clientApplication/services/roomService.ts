import { NAMESPACE_ID_GAMES, ROOM_ID_NONE } from "../../serverApplication/utils/constants";
import namespaceStore from "../stores/NamespaceStore";
import userStore from "../stores/UserStore";
import type { Message, Namespace, Room } from "../../types";

/**
 * A room may be "undefined" if the user is not active in a specific room at any given point in time.
 */
export function getSelectedRoom(): Room | undefined {
    let selectedRoom: Room | undefined;
    const selectedNamespace: Namespace | undefined = namespaceStore.getSelectedNamespace();
    if (selectedNamespace) {
        selectedNamespace.rooms.forEach((room: Room) => {
            if (room.id === namespaceStore.getSelectedRoomId()) {
                selectedRoom = room;
            }
        })
    }

    return selectedRoom;
}

/**
 * Save room in its namespace if room does not already exist.
 */
export function saveRoom(newRoom: Room): void {
    const namespace: Namespace = namespaceStore.getNamespace(newRoom.namespaceId);
    if (namespace && !namespace.rooms.find((room: Room) => room.id === newRoom.id)) {
        const existingRooms: Room[] = namespace.rooms;
        existingRooms.push(newRoom);
        namespace.rooms = [];
        namespace.rooms.push(...existingRooms);
        namespaceStore.saveNamespace(namespace);
    }
}

/**
 * Check if userID is member of room with supplied roomID. This is only necessary to check in the "Games" namespace since users can create
 * their own rooms in that namespace.
 */
export function isMember(userID: string, roomID: string): boolean {
    const namespace: Namespace = namespaceStore.getNamespace(NAMESPACE_ID_GAMES);
    if (namespace) {
        const matchingRoom: Room | undefined = namespace.rooms.find((room: Room) => room.id === roomID);
        if (matchingRoom && matchingRoom.members.includes(userID)) {
            return true;
        }
    }
    return false;
}

export function getRoom(roomID: string, namespaceID: number): Room {
    const matchingRoom: Room | undefined = namespaceStore.getNamespace(namespaceID).rooms.find((room: Room) => room.id === roomID);
    if (matchingRoom) {
        return matchingRoom;
    }
    throw new Error(`Could not find room with id ${roomID}`);
}

export function getSelectedNamespaceRooms(): Room[] {
    return namespaceStore.getSelectedNamespace()?.rooms ?? [];
}

/**
 * Removes a room for the user when the user leaves the room.
 */
export function removeRoom(roomID: string, namespaceID: number): void {
    const namespace: Namespace = namespaceStore.getNamespace(namespaceID);
    if (namespace && namespace.rooms.find((room: Room) => room.id === roomID)) {
        const remainingRooms: Room[] = namespace.rooms.filter((room: Room) => room.id !== roomID);
        namespace.rooms = [];
        namespace.rooms.push(...remainingRooms);
        namespaceStore.saveNamespace(namespace);
    }
}

export function isSelectedRoom(roomID: string): boolean {
    return roomID === namespaceStore.getSelectedRoomId();
}

/**
 * Returns the number of unread messages (for the user) in the supplied room. If the supplied room is the selected room 0 is returned. This is because
 * there are no unread messages in the room where the user is active.
 * A message is unread if it is newer than the newest message of the room that the user has seen. A room that has not been opened yet counts
 * everything since the user was last seen (user.lastActive is when the user went offline the last time, not when the user signed in).
 * Messages written by the user are never unread.
 */
export function hasUnreadMessages(room: Room, userID: string): number {
    const user = userStore.findUserById(userID);
    if (!user || room.id === namespaceStore.getSelectedRoomId()) {
        return 0;
    }

    const lastRead: number | undefined = namespaceStore.getLastRead(room.id) ?? user.lastActive;
    if (lastRead === undefined) {
        return 0;
    }

    return room.history.filter((message: Message) => message.date > lastRead && message.from !== userID).length;
}

/**
 * Everything in the room that the user is looking at has been seen. This is recorded when the user enters the room and when the user leaves it
 * (messages that arrived in the meantime, e.g. while reconnecting), so the messages read live do not show up as unread after the user leaves.
 */
function markSelectedRoomRead(): void {
    const selectedRoomId: string = namespaceStore.getSelectedRoomId();
    if (selectedRoomId === ROOM_ID_NONE) {
        return;
    }

    for (const namespace of namespaceStore.getNamespaces()) {
        const room: Room | undefined = namespace.rooms.find((room: Room) => room.id === selectedRoomId);
        if (room) {
            const newest: number = room.history.reduce((newest: number, message: Message) => Math.max(newest, message.date), 0);
            if (newest > 0) {
                namespaceStore.setLastRead(room.id, newest);
            }
            return;
        }
    }
}

export function setSelectedRoomId(roomID: string): void {
    markSelectedRoomRead();                         // Leaving the current room
    namespaceStore.setSelectedRoomId(roomID);
    markSelectedRoomRead();                         // Entering the new room
}

export function clearSelectedRoom(): void {
    markSelectedRoomRead();
    namespaceStore.setSelectedRoomId(ROOM_ID_NONE);
}

/**
 * @returns     a list of game rooms that the client is not a member of.
 */
export function nonMemberGameRooms(userID: string): Room[] {
    const nonMemberRooms: Room[] = [];
    const AllGameRooms: Room[] | undefined = namespaceStore.getNamespace(NAMESPACE_ID_GAMES).rooms;
    AllGameRooms?.forEach((room: Room) => {
        if (!room.members.includes(userID)) {
            nonMemberRooms.push(room);
        }
    });

    return nonMemberRooms;
}

/**
 * @returns     a list of game rooms that the client is a member of.
 */
export function memberGameRooms(userID: string): Room[] {
    const memberRooms: Room[] = [];
    const AllGameRooms: Room[] | undefined = namespaceStore.getNamespace(NAMESPACE_ID_GAMES).rooms;
    AllGameRooms?.forEach((room: Room) => {
        if (room.members.includes(userID)) {
            memberRooms.push(room);
        }
    });

    return memberRooms;
}