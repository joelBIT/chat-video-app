import type { Namespace, Room, ChatUser } from "../../types";
import namespaceStore from "../stores/NamespaceStore";
import userStore from "../stores/UserStore";

/**
 * The users for these IDs. An ID of a user that is not known to this client (yet) is skipped instead of throwing: one unknown member
 * must not stop the whole room from being shown.
 */
function findUsers(memberIDs: string[]): ChatUser[] {
    return memberIDs
        .map((memberID: string) => userStore.findUserById(memberID))
        .filter((user: ChatUser | undefined): user is ChatUser => user !== undefined);
}

export function getUsersInRoom(roomID: string, namespaceID: number): ChatUser[] {
    const matchingRoom: Room | undefined = namespaceStore.getNamespace(namespaceID).rooms.find((room: Room) => room.id === roomID);

    return matchingRoom ? findUsers(matchingRoom.members) : [];
}

export function getUsersInSelectedRoom(): ChatUser[] {
    const matchingRoom: Room | undefined = namespaceStore.getSelectedNamespace()?.rooms.find((room: Room) => room.id === namespaceStore.getSelectedRoomId());

    return matchingRoom ? findUsers(matchingRoom.members) : [];
}

/**
 * The room object is changed in place (and stays where it is in the list of rooms): the selected room is the same object, and the
 * rooms in the list must not jump around when somebody joins or leaves.
 */
export function addUserToRoom(roomID: string, userID: string, namespaceID: number): void {
    const namespace: Namespace = namespaceStore.getNamespace(namespaceID);
    const matchingRoom: Room | undefined = namespace.rooms.find((room: Room) => room.id === roomID);
    if (matchingRoom && !matchingRoom.members.includes(userID)) {
        matchingRoom.members.push(userID);
        namespace.rooms = [...namespace.rooms];
        namespaceStore.saveNamespace(namespace);
    }
}

export function removeUserFromRoom(roomID: string, userID: string, namespaceID: number): void {
    const namespace: Namespace = namespaceStore.getNamespace(namespaceID);
    const matchingRoom: Room | undefined = namespace.rooms.find((room: Room) => room.id === roomID);
    if (matchingRoom && matchingRoom.members.includes(userID)) {
        matchingRoom.members = matchingRoom.members.filter((memberID: string) => memberID !== userID);
        namespace.rooms = [...namespace.rooms];
        namespaceStore.saveNamespace(namespace);
    }
}

export function addAllUsers(users: ChatUser[]): void {
    userStore.addAllUsers(users);
}

export function saveUser(user: ChatUser): void {
    userStore.saveUser(user);
}

export function getSignedOutUser(): ChatUser {
    return userStore.getSignedOutUser();
}

/**
 * Like getUserByID, but returns undefined for an unknown user instead of throwing. Use this while rendering.
 */
export function findUserByID(userID: string): ChatUser | undefined {
    return userStore.findUserById(userID);
}

export function getUserByID(userID: string): ChatUser {
    return userStore.getUserById(userID);
}

export function getUserByUsername(username: string): ChatUser {
    return userStore.getUserByUsername(username);
}

export function resetUsers(): void {
    userStore.reset();
}

export function setCurrentUserID(userID: string): void {
    userStore.setCurrentUserId(userID);
}
export function isCurrentUser(userID: string): boolean {
    return userID !== "" && userStore.getCurrentUserId() === userID;
}
