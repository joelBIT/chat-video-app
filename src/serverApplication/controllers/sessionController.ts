import express from 'express';
import type { Server } from 'socket.io';
import { AppError } from '../errors/AppError';
import { isCorrectPassword } from '../services/userService';
import { endUserSession, findUserByUsername, startUserSession } from '../dao/userDAO';
import { issueToken, SESSION_TTL_MS, verifyToken } from '../utils/sessionToken';
import { readSessionCookie, SESSION_COOKIE_NAME, sessionCookieOptions } from '../utils/sessionCookie';
import { clientKey, isLoginBlocked, recordLoginAttempt, recordLoginSuccess } from '../utils/rateLimit';
import { closeUserConnections, replaceUserConnections } from '../utils/sessionSockets';
import { MAX_PASSWORD_LENGTH, MAX_USERNAME_LENGTH } from '../utils/constants';
import type { ActionState, ChatUser } from '../../types';

/**
 * Signs a user in: checks the password, starts a new session (which ends the previous one, and closes its connections), and sets the
 * session cookie. The client opens its sockets afterwards; they authenticate with the cookie, and the password never travels over a socket.
 */
export async function signIn(req: express.Request, res: express.Response, next: express.NextFunction): Promise<void> {
    const { username: rawUsername, password } = req.body ?? {};
    if (typeof rawUsername !== "string" || typeof password !== "string" || !rawUsername || !password
        || rawUsername.length > MAX_USERNAME_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
        return next(new AppError("Invalid credentials.", 400));
    }

    // Mobile keyboards often add a space after a suggested word. Usernames never contain spaces, so they are removed. The password is
    // never trimmed. The rate limit key ignores case, because "Bob" and "bob" are the same account (lookups ignore case).
    const username: string = rawUsername.trim();
    if (!username) {
        return next(new AppError("Invalid credentials.", 400));
    }

    const ip: string = clientKey(req.ip);
    const limitKey: string = username.toLowerCase();
    if (isLoginBlocked(ip, limitKey)) {
        return next(new AppError("Too many sign-in attempts. Try again in a few minutes.", 429));
    }

    // Counted before the password is checked, so parallel attempts cannot all slip in before the first failure is recorded.
    recordLoginAttempt(ip, limitKey);

    try {
        if (!(await isCorrectPassword(username, password))) {
            return next(new AppError("Invalid credentials.", 401));
        }

        recordLoginSuccess(ip, limitKey);       // A correct password gives the budget back

        const user: ChatUser = await findUserByUsername(username);
        const sessionId: string = await startUserSession(user.id);
        await replaceUserConnections(req.app.get("io") as Server, user.id);

        res.cookie(SESSION_COOKIE_NAME, issueToken(user.id, sessionId), { ...sessionCookieOptions, maxAge: SESSION_TTL_MS });
        res.set("Cache-Control", "no-store");
        const response: ActionState = { success: true, message: "Signed in." };
        res.status(200).json(response);
    } catch (error) {
        console.log(error);
        next(new AppError("Could not sign in. Please try again.", 500));
    }
}

/**
 * Signs the user out: the session ends, its connections are closed, and the cookie is removed from the browser. The cookie is removed
 * whatever it contains, so a cookie that is expired or no longer valid does not stay behind.
 */
export async function signOut(req: express.Request, res: express.Response): Promise<void> {
    res.clearCookie(SESSION_COOKIE_NAME, sessionCookieOptions);
    res.set("Cache-Control", "no-store");

    const claims = verifyToken(readSessionCookie(req.headers.cookie));
    if (claims) {
        try {
            if (await endUserSession(claims.userID, claims.sessionId)) {
                await closeUserConnections(req.app.get("io") as Server, claims.userID);
            }
        } catch (error) {
            console.log(error);                 // The cookie is gone either way; the session still expires by itself
        }
    }

    res.status(204).end();
}
