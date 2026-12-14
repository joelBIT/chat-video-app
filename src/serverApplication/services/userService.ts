import type { Server } from 'socket.io';
import { findUserById, getHashedPasswordForUsername, toPublicUser } from '../dao/userDAO';
import { getRoomsInNamespace } from '../dao/roomDAO';
import { isCommonRoom, NAMESPACE_GAMES_ENDPOINT, NAMESPACE_HOME_ENDPOINT, NAMESPACE_ID_GAMES, NAMESPACE_ID_HOME,
    ROOM_NAME_ANNOUNCEMENTS, ROOM_NAME_GENERAL, ROOM_NAME_LOBBY, ROOM_NAME_SUPPORT, USER_JOINED, USER_UPDATED } from '../utils/constants';
import { PasswordManager } from '../utils/passwordManager';
import { addUserToRoom } from './roomService';

/**
 * Compared against when the username does not exist, so that an unknown user costs one scrypt run just like a known one. Without it the
 * login for an unknown name returns noticeably faster, which tells an attacker which usernames are registered. Computed once, on first use.
 */
let dummyHash: Promise<string> | undefined;

export async function isCorrectPassword(username: string, password: string): Promise<boolean> {
    try {
        const hashedPassword: string = await getHashedPasswordForUsername(username);
        if (!hashedPassword) {
            dummyHash ??= PasswordManager.toHash("unknown user");
            await PasswordManager.compare(await dummyHash, password);
            return false;
        }

        return await PasswordManager.compare(hashedPassword, password);
    } catch (error) {
        console.log(error);
    }

    return false;
}

/**
 * Add a new application user. All users are members of the 4 rooms "General", "Support", "Announcements", and "Lobby" so a new user
 * must be added as member of these rooms. Throws if any of them fails, but only when all of them have finished, so that the caller can
 * undo the ones that succeeded without a late write adding the user again.
 */
export async function addUserToCommonRooms(userID: string): Promise<void> {
    const results = await Promise.allSettled([
        addUserToRoom(userID, ROOM_NAME_GENERAL),
        addUserToRoom(userID, ROOM_NAME_SUPPORT),
        addUserToRoom(userID, ROOM_NAME_ANNOUNCEMENTS),
        addUserToRoom(userID, ROOM_NAME_LOBBY)
    ]);

    const failed = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
    if (failed) {
        throw failed.reason;
    }
}

/**
 * Tells the connected clients about a new user: the user itself, and that the user is a member of the common rooms. This is the only
 * time the members of the common rooms change (nobody can leave them), so it is announced here, once per new user, and not on every
 * connection. Clients that connect later get the members with their data. Registration is complete without it, so failures are only
 * logged.
 */
export async function announceNewUser(io: Server, userID: string): Promise<void> {
    try {
        io.emit(USER_UPDATED, toPublicUser(await findUserById(userID)));          // Before the memberships, so the client knows the user when the member shows up

        const namespaces = [
            { endpoint: NAMESPACE_HOME_ENDPOINT, id: NAMESPACE_ID_HOME },
            { endpoint: NAMESPACE_GAMES_ENDPOINT, id: NAMESPACE_ID_GAMES }
        ];

        for (const { endpoint, id } of namespaces) {
            for (const room of await getRoomsInNamespace(id)) {
                if (isCommonRoom(room.name)) {
                    io.of(endpoint).emit(USER_JOINED, room.id, userID, id);
                }
            }
        }
    } catch (error) {
        console.log(error);
    }
}
