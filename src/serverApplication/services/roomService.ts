import type { Room } from "../../types";
import { getMessagesByRoomId } from "../dao/messageDAO";
import { addRoomMember, getHashedPasswordForRoomName, getRoomByID, removeRoomMember } from "../dao/roomDAO";
import { isCommonRoom } from "../utils/constants";
import { PasswordManager } from "../utils/passwordManager";

/**
 * The room as it may be shown to a user: the members of a private room are only shown to its own members. For anyone else the list is
 * empty, which is also all that a non-member needs, because the client only asks whether the user itself is in the list. A public room
 * is shown as it is. Does not change the room it is given.
 *
 * @param userID    the user the room is meant for, or null for a user that is not a member (and must not learn who is)
 */
export function roomForUser(room: Room, userID: string | null): Room {
    if (room.private && (userID === null || !room.members.includes(userID))) {
        return { ...room, members: [] };
    }

    return room;
}

/**
 * @returns     true if userID is member of room with ID roomID
 */
export async function isMember(userID: string, roomID: string): Promise<boolean> {
    let isMember: boolean = false;

    try {
        const room: Room = await getRoomByID(roomID);
        if (room.id === roomID && room.members.includes(userID)) {
            isMember = true;
        }
    } catch (error) {
        console.log(error);
    }

    return isMember;
}

/**
 * Add a user to a room. Adding a user that is already a member changes nothing.
 * Throws if the user could not be added (a database error, or a room that does not exist): the caller must not go on as if the user was a
 * member, and decides what to tell the user.
 */
export async function addUserToRoom(userID: string, roomName: string): Promise<void> {
    if (!(await addRoomMember(roomName, userID))) {
        throw new Error(`Could not add user ${userID} to room ${roomName}: the room does not exist.`);
    }
}

/**
 * Remove a user from a room. Removing a user that is not a member changes nothing. Throws if the removal failed (a database error).
 */
export async function removeUserFromRoom(userID: string, roomID: string): Promise<void> {
    await removeRoomMember(roomID, userID);
}

/**
 * Adds message history to the rooms the user may read: the common rooms and the rooms the user is a member of.
 */
export async function addMessageHistoryToRooms(rooms: Room[], userID: string): Promise<Room[]> {
    for (const room of rooms) {
        if (isCommonRoom(room.name) || room.members.includes(userID)) {
            try {
                room.history = await getMessagesByRoomId(room.id);
            } catch (error) {
                console.log(error);
            }
        }
    }

    return rooms;
}

export async function isCorrectPassword(roomName: string, password: string): Promise<boolean> {
    try {
        const hashedPassword = await getHashedPasswordForRoomName(roomName);
        return await PasswordManager.compare(hashedPassword, password);
    } catch (error) {
        console.log(error);
    }

    return false;
}