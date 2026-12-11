import { Server } from "socket.io";
import express from 'express';
import type { ISocket } from "../interfaces";
import { AppError } from "../errors/AppError";
import { isCorrectPassword } from "../services/userService";
import { verifyToken } from "../utils/sessionToken";
import { findUserById, findUserByUsername, isCurrentSession, startUserSession } from "../dao/userDAO";
import type { ChatUser } from "../../types";
import { DENY_CALL, END_CALL, ERROR_CODE_RATE_LIMITED, MAX_PASSWORD_LENGTH, MAX_USERNAME_LENGTH, NAMESPACE_DM_ENDPOINT, NAMESPACE_GAMES_ENDPOINT, NAMESPACE_HOME_ENDPOINT, NEW_ANSWER, NEW_OFFER, NEW_OFFER_CANCELLED,
    SEND_ICE_CANDIDATE_TO_SIGNALING_SERVER, SESSION_REPLACED } from "../utils/constants";
import { passwordProblem, usernameProblem } from "../utils/validate";
import { limitEvents } from "../utils/safeSocket";
import { closeNamespaceSockets } from "../utils/sessionSockets.ts";
import { socketAddress } from "../utils/clientAddress";
import { clientKey, isLoginBlocked, isRegisterBlocked, recordLoginAttempt, recordLoginSuccess, recordRegisterAttempt } from "../utils/rateLimit";



const DM_EVENTS_PER_SECOND = 100;           // The other namespaces use the default of limitEvents (30)

// Only ICE candidates need the high rate. Every other DM event keeps the default per-event limit (30/s), and the call events that
// broadcast a status change to all clients get a much lower one. webRtcEvents limits calls per minute on top of this.
const DM_EVENT_LIMITS: Record<string, number> = {
    [SEND_ICE_CANDIDATE_TO_SIGNALING_SERVER]: DM_EVENTS_PER_SECOND,
    [NEW_OFFER]: 2,
    [NEW_ANSWER]: 2,
    [NEW_OFFER_CANCELLED]: 2,
    [DENY_CALL]: 2,
    [END_CALL]: 2
};

/**
 * Every custom namespace requires the signed token that the server sent to the client after a successful login.
 * The user ID comes from the token, never from anything the client claims (e.g. the query string). The token must also belong to the
 * current session of the user: a session that was replaced or ended cannot open new connections.
 */
export function authenticateNamespaces(io: Server): void {
    [NAMESPACE_HOME_ENDPOINT, NAMESPACE_DM_ENDPOINT, NAMESPACE_GAMES_ENDPOINT].forEach((endpoint: string) => {
        io.of(endpoint).use(async (socket: ISocket, next) => {
            // A call sends one event per ICE candidate, all within about a second. A machine with many network interfaces (VPN, Docker, IPv6)
            // can come close to the default limit, and a dropped candidate fails the call. The number of candidates stored per call is capped
            // in webRtcDAO, so the higher limit does not let a client fill the database.
            if (endpoint === NAMESPACE_DM_ENDPOINT) {
                limitEvents(socket, DM_EVENTS_PER_SECOND, DM_EVENT_LIMITS);
            } else {
                limitEvents(socket);
            }
            const claims = verifyToken(socket.handshake.auth?.token);
            if (!claims) {
                return next(new Error("Not authenticated."));
            }

            try {
                const user = await findUserById(claims.userID);         // The user must still exist
                if (!(await isCurrentSession(user.id, claims.sessionId))) {
                    return next(new Error("Not authenticated."));
                }

                socket.userID = user.id;
                socket.username = user.username;
                socket.data.userID = user.id;                           // Readable through fetchSockets, which closeNamespaceSockets uses
                socket.data.sessionId = claims.sessionId;
            } catch {
                return next(new Error("Not authenticated."));
            }
            next();
        });
    });
}

/**
 * Check if password matches username. Return an error if that is not the case. A user has one live session: signing in again
 * replaces the previous one. Whether a user is already connected is decided by the sockets that exist (the room named after the
 * user ID), never by a database flag that a crash or a dropped connection can leave behind.
 * The Socket instance is not actually connected when the middleware gets executed, which means that no disconnect event will be emitted 
 * if the connection eventually fails.
 */
export function login(io: Server): void {
    io.use(async (socket: ISocket, next) => {
        limitEvents(socket, 10);

        if (typeof socket.handshake.auth?.token === "string") {
            return resumeSession(io, socket, socket.handshake.auth.token, next);
        }

        const { username: rawUsername, password } = socket.handshake.auth ?? {};
        if (typeof rawUsername !== "string" || typeof password !== "string" || !rawUsername || !password
            || rawUsername.length > MAX_USERNAME_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
            return next(new Error("Invalid credentials."));
        }

        // Mobile keyboards often add a space after a suggested word. Usernames never contain spaces, so they are removed. The password is
        // never trimmed. The rate limit key ignores case, because "Bob" and "bob" are the same account (lookups ignore case).
        const username: string = rawUsername.trim();
        if (!username) {
            return next(new Error("Invalid credentials."));
        }

        const ip: string = clientKey(socketAddress(socket));
        const limitKey: string = username.toLowerCase();
        if (isLoginBlocked(ip, limitKey)) {
            const error: Error & { data?: unknown } = new Error("Too many sign-in attempts. Try again in a few minutes.");
            error.data = { code: ERROR_CODE_RATE_LIMITED };       // Not a refusal of the credentials: a signed-in client must wait and try again, not sign out
            return next(error);
        }

        // Counted before the password is checked, so parallel attempts cannot all slip in before the first failure is recorded.
        recordLoginAttempt(ip, limitKey);

        const isValidCredentials: boolean = await isCorrectPassword(username, password);
        if (!isValidCredentials) {
            return next(new Error("Invalid credentials."));
        }

        recordLoginSuccess(ip, limitKey);       // A correct password gives the budget back

        try {
            await startSession(io, socket, await findUserByUsername(username));
            return next();
        } catch (error) {
            console.log(error);
        }

        return next(new Error(`Could not sign in ${username}.`));
    });
}

/**
 * Signs a user in again with the signed token that the client keeps in sessionStorage, so a page refresh does not sign the user out.
 * The token is what the server handed out after a password sign in; nothing about it can be guessed, so this does not count against the
 * sign-in limits (a restart or a refresh of many clients behind one address must not lock them out). The user must still exist.
 */
async function resumeSession(io: Server, socket: ISocket, token: string, next: (error?: Error) => void): Promise<void> {
    const claims = verifyToken(token);
    if (!claims) {
        return next(new Error("Your session has expired. Please sign in again."));
    }

    try {
        if (!(await isCurrentSession(claims.userID, claims.sessionId))) {       // Replaced or ended: it must not replace the session that is current
            return next(new Error("Your session has expired. Please sign in again."));
        }

        await startSession(io, socket, await findUserById(claims.userID));
        return next();
    } catch (error) {
        console.log(error);
    }

    next(new Error("Could not resume your session. Please sign in again."));
}

/**
 * The user is signed in on this socket, in a new session. A user has one live session: the older sockets of the user are told that they
 * were replaced, and the namespace sockets of the older session are closed, because their token is no longer valid.
 */
async function startSession(io: Server, socket: ISocket, user: ChatUser): Promise<void> {
    const sessionId: string = await startUserSession(user.id);
    const previousSockets = await io.in(user.id).fetchSockets();

    socket.userID = user.id;                    // Set permanent user ID on the socket (since socket IDs change every connection)
    socket.username = user.username;
    socket.sessionId = sessionId;
    socket.join(user.id);                       // Joined BEFORE the old sockets are closed, so their disconnect handlers see that the user is still online

    previousSockets.forEach((previous) => {
        previous.emit(SESSION_REPLACED);
        previous.disconnect();                  // Not disconnect(true): that would close the whole shared connection and make the old client reconnect
    });

    await closeNamespaceSockets(io, user.id, sessionId);
}

/**
 * Check if POST body contains required username and password properties. Only execute the registerUser function if properties exist.
 */
export function checkBody(req: express.Request, _res: express.Response, next: express.NextFunction): void {
    const { username, password, passwordRepeat } = req.body ?? {};
    if (typeof username !== "string" || typeof password !== "string" || typeof passwordRepeat !== "string" || !username || !password) {
        return next(new AppError("Username and password must be supplied.", 400));
    }

    const problem: string | null = usernameProblem(username) ?? passwordProblem(password);
    if (problem) {
        return next(new AppError(problem, 400));
    }

    next();
}

/**
 * Limits registration requests per client address, before anything is hashed or stored.
 */
export function throttleRegister(req: express.Request, _res: express.Response, next: express.NextFunction): void {
    const ip: string = clientKey(req.ip);
    if (isRegisterBlocked(ip)) {
        return next(new AppError("Too many registration attempts. Try again later.", 429));
    }

    recordRegisterAttempt(ip);
    next();
}