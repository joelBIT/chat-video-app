import { randomUUID } from 'node:crypto';
import User, { USERNAME_COLLATION } from '../schemas/userSchema';
import type { ChatUser } from '../../types';
import { assertString } from '../utils/validate';

interface Credentials {
    username: string,
    password: string
}

/**
 * Create a new user in the database and return the newly created user as a ChatUser.
 */
export async function createUser(credentials: Credentials): Promise<ChatUser> {
    const newUser = await User.create(credentials);
    return mapDatabaseUser(newUser);
}

/**
 * Lookups by username use the same collation as the unique index (username_ci): they ignore case, like registration does, and MongoDB can
 * use the index instead of scanning the collection. The username of the user that is returned is the one that was registered.
 */
export async function findUserByUsername(username: string): Promise<ChatUser> {
    assertString(username, "username");
    const user = await User.findOne({username}).collation(USERNAME_COLLATION);
    if (!user) {
        throw new Error(`Could not find user with username ${username}`);
    }

    return mapDatabaseUser(user);
}

export async function findUserById(userID: string): Promise<ChatUser> {
    assertString(userID, "userID");
    const user = await User.findById(userID);
    if (!user) {
        throw new Error(`Could not find user with ID ${userID}`);
    }

    return mapDatabaseUser(user);
}

export async function usernameExists(username: string): Promise<boolean> {
    assertString(username, "username");
    return (await User.exists({ username }).collation(USERNAME_COLLATION)) !== null;      // Ignores case, like the unique index
}

export async function getAllUsers(): Promise<ChatUser[]> {
    const mappedUsers: ChatUser[] = [];

    try {
        const users = await User.find({});
        for (let i = 0; i < users.length; i++) {
            mappedUsers.push(mapDatabaseUser(users[i]));
        }
    } catch (error) {
        console.log(error);
    }

    return mappedUsers;
}

/**
 * lastActive is when the user was last seen. It is set when the user goes offline, not when the user signs in: at sign-in it must still
 * hold the end of the previous session, so the client can count the messages that arrived while the user was away. Only the very first
 * sign-in sets it, because that user has never been offline before.
 */
export async function updateOnlineStatus(username: string, online: boolean): Promise<void> {
    if (online) {
        await User.updateOne({ username }, { online: true }, { collation: USERNAME_COLLATION });
        await User.updateOne({ username, lastActive: null }, { lastActive: Date.now() }, { collation: USERNAME_COLLATION });       // null also matches a missing field
    } else {
        await User.updateOne({ username }, { online: false, lastActive: Date.now() }, { collation: USERNAME_COLLATION });
    }
}


export async function getHashedPasswordForUsername(username: string): Promise<string> {
    assertString(username, "username");
    return (await User.findOne({username}).collation(USERNAME_COLLATION))?.password ?? "";
}

/**
 * @returns true if the user is an administrator
 */
export async function isAdmin(userID: string): Promise<boolean> {
    assertString(userID, "userID");
    return (await User.exists({ _id: userID, role: "admin" })) !== null;
}

/**
 * Starts a new session for the user, which ends the previous one: only the token of the newest session is accepted from now on.
 * @returns the ID of the new session
 */
export async function startUserSession(userID: string): Promise<string> {
    assertString(userID, "userID");
    const sessionId: string = randomUUID();
    await User.updateOne({ _id: userID }, { sessionId });
    return sessionId;
}

/**
 * @returns true if sessionId is the current session of the user
 */
export async function isCurrentSession(userID: string, sessionId: string): Promise<boolean> {
    assertString(userID, "userID");
    assertString(sessionId, "sessionId");
    return (await User.exists({ _id: userID, sessionId })) !== null;
}

/**
 * Ends the session if it is still the current one, for example when the user signs out. A session that was replaced has nothing to end.
 * @returns true if the session was ended
 */
export async function endUserSession(userID: string, sessionId: string): Promise<boolean> {
    assertString(userID, "userID");
    assertString(sessionId, "sessionId");
    return (await User.updateOne({ _id: userID, sessionId }, { sessionId: null })).modifiedCount > 0;
}

export async function updateInCallStatus(userID: string, inCall: boolean): Promise<void> {
    await User.updateOne({ _id: userID }, { inCall });
}

export async function updateAvatar(userID: string, avatar: string): Promise<ChatUser> {
    const user = await User.findByIdAndUpdate(userID, { avatar }, { new: true });
    if (!user) {
        throw new Error(`Could not find user with ID ${userID}`);
    }

    return mapDatabaseUser(user);
}

/**
 * Map a database user object to a ChatUser object used by the chat application.
 */
function mapDatabaseUser(user: any): ChatUser {
    return {
        id: user._id.toString(),
        username: user.username,
        avatar: user.avatar,
        inCall: user.inCall,
        online: user.online,
        lastActive: user.lastActive,
        admin: user.role === "admin"
    }
}