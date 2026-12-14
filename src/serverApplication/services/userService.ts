import type { Server } from 'socket.io';
import { findUserById, getHashedPasswordForUsername, toPublicUser } from '../dao/userDAO';
import { USER_UPDATED } from '../utils/constants';
import { PasswordManager } from '../utils/passwordManager';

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
 * Tells the connected clients about a new user. Nothing is said about rooms: every user is a member of the common rooms. Registration is
 * complete without this, so a failure is only logged.
 */
export async function announceNewUser(io: Server, userID: string): Promise<void> {
    try {
        io.emit(USER_UPDATED, toPublicUser(await findUserById(userID)));
    } catch (error) {
        console.log(error);
    }
}
