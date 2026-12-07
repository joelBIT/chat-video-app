import { getHashedPasswordForUsername } from '../dao/userDAO';
import { ROOM_NAME_ANNOUNCEMENTS, ROOM_NAME_GENERAL, ROOM_NAME_LOBBY, ROOM_NAME_SUPPORT } from '../utils/constants';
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
 * must be added as member of these rooms.
 */
export async function addUserToCommonRooms(userID: string): Promise<void> {
    await Promise.all([
        addUserToRoom(userID, ROOM_NAME_GENERAL),
        addUserToRoom(userID, ROOM_NAME_SUPPORT),
        addUserToRoom(userID, ROOM_NAME_ANNOUNCEMENTS),
        addUserToRoom(userID, ROOM_NAME_LOBBY)
    ]);
}