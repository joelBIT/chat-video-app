import type { Room } from "../../types";
import { getHashedPasswordForRoomName, touchRoom } from "../dao/roomDAO";
import { addMembership, membershipExists, removeMembership } from "../dao/membershipDAO";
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
 * @returns     true if the user is a member of the room. Everybody is a member of the common rooms. Throws on a database error.
 */
export async function isMember(userID: string, room: Room): Promise<boolean> {
    return isCommonRoom(room.name) || await membershipExists(room.id, userID);
}

/**
 * Add a user to a room. Adding a user that is already a member changes nothing.
 */
export async function addUserToRoom(userID: string, roomID: string): Promise<void> {
    await addMembership(roomID, userID);
    await touchRoom(roomID);
}

/**
 * Remove a user from a room. Removing a user that is not a member changes nothing. Throws if the removal failed (a database error).
 */
export async function removeUserFromRoom(userID: string, roomID: string): Promise<void> {
    await removeMembership(roomID, userID);
    await touchRoom(roomID);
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