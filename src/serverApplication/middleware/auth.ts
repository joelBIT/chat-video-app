import { Server } from "socket.io";
import express from 'express';
import type { ISocket } from "../interfaces";
import { AppError } from "../errors/AppError";
import { verifyToken, type TokenClaims } from "../utils/sessionToken";
import { readSessionCookie } from "../utils/sessionCookie";
import { findUserById, isCurrentSession } from "../dao/userDAO";
import type { ChatUser } from "../../types";
import { DENY_CALL, END_CALL, ERROR_CODE_SESSION_INVALID, NAMESPACE_DM_ENDPOINT, NAMESPACE_GAMES_ENDPOINT, NAMESPACE_HOME_ENDPOINT, NEW_ANSWER, NEW_OFFER, NEW_OFFER_CANCELLED,
    SEND_ICE_CANDIDATE_TO_SIGNALING_SERVER, SERVER_ERROR, SESSION_REPLACED } from "../utils/constants";
import { passwordProblem, usernameProblem } from "../utils/validate";
import { limitEvents } from "../utils/safeSocket";
import { closeNamespaceSockets, connectionId } from "../utils/sessionSockets.ts";
import { clientKey, isRegisterBlocked, recordRegisterAttempt } from "../utils/rateLimit";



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
 * The signed session token that the browser sends in the session cookie of this connection, checked against the current session of the
 * user. Namespace sockets share the connection of the main socket, so they carry the same cookie. The user ID comes from the token, never
 * from anything the client claims (e.g. the query string). A session that was replaced or ended cannot open new connections.
 * Resolves with the claims and the user, or with an error that tells the client to drop its session (the cookie is removed by the sign out request).
 */
async function authenticate(socket: ISocket): Promise<{ claims: TokenClaims, user: ChatUser } | Error> {
    const token: string | undefined = readSessionCookie(socket.handshake.headers.cookie);
    if (!token) {
        return sessionError("You are not signed in.");
    }

    const claims: TokenClaims | null = verifyToken(token);
    if (!claims) {
        return sessionError("Your session has expired. Please sign in again.");
    }

    try {
        const user: ChatUser = await findUserById(claims.userID);         // The user must still exist
        if (!(await isCurrentSession(user.id, claims.sessionId))) {       // Replaced or ended
            return sessionError("Your session has expired. Please sign in again.");
        }

        return { claims, user };
    } catch (error) {
        console.log(error);
        return new Error("Could not check your session. Please try again.");        // Not a refusal of the session: the cookie stays
    }
}

function sessionError(message: string): Error & { data: { code: string } } {
    return Object.assign(new Error(message), { data: { code: ERROR_CODE_SESSION_INVALID } });
}

/**
 * The token is only checked when a socket connects, so a connection that is open when the token expires is closed here.
 * Call this from a "connection" handler, not from the middleware: a connection that fails after the middleware emits no
 * disconnect event, which would leave the timer behind.
 */
function disconnectWhenExpired(socket: ISocket, notify?: () => void): void {
    const timer = setTimeout(() => {
        notify?.();
        socket.disconnect();                    // Not disconnect(true): the other sockets of the connection have their own timers
    }, Math.max(0, socket.data.expiresAt - Date.now()));

    socket.on("disconnect", () => clearTimeout(timer));
}

/**
 * Every custom namespace requires the session cookie (see authenticate).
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

            const result = await authenticate(socket);
            if (result instanceof Error) {
                return next(result);
            }

            socket.userID = result.user.id;
            socket.username = result.user.username;
            socket.data.userID = result.user.id;                        // Readable through fetchSockets, which closeNamespaceSockets uses
            socket.data.sessionId = result.claims.sessionId;
            socket.data.connectionId = connectionId(socket);                  // The connection that this socket belongs to (shared with the main socket)
            socket.data.expiresAt = result.claims.expiresAt;
            next();
        });

        io.of(endpoint).on("connection", (socket: ISocket) => disconnectWhenExpired(socket));
    });
}

/**
 * Signs the user in on the main socket with the session cookie. The password is checked by the sign in request (sessionController.ts),
 * which sets the cookie; no password travels over a socket. A user has one live connection: connecting replaces the older connections
 * of the user. Whether a user is already connected is decided by the sockets that exist (the room named after the user ID), never by a
 * database flag that a crash or a dropped connection can leave behind. Connecting does not count against the sign in limits: the
 * cookie cannot be guessed, and a restart or a refresh of many clients behind one address must not lock them out.
 * The Socket instance is not actually connected when the middleware gets executed, which means that no disconnect event will be emitted 
 * if the connection eventually fails.
 */
export function login(io: Server): void {
    io.use(async (socket: ISocket, next) => {
        limitEvents(socket, 10);

        const result = await authenticate(socket);
        if (result instanceof Error) {
            return next(result);
        }

        socket.data.expiresAt = result.claims.expiresAt;

        try {
            await startConnection(io, socket, result.user, result.claims.sessionId);
            return next();
        } catch (error) {
            console.log(error);
        }

        next(new Error("Could not sign you in. Please try again."));
    });

    // The main socket also says why: the client shows this message and returns to the sign-in page.
    io.on("connection", (socket: ISocket) => disconnectWhenExpired(socket,
        () => socket.emit(SERVER_ERROR, "Your session has expired. Please sign in again.")));
}

/**
 * The user is connected on this socket. The older connections of the user are told that they were replaced, and their namespace sockets
 * are closed. The session itself does not change: it belongs to the sign in, not to a connection.
 */
async function startConnection(io: Server, socket: ISocket, user: ChatUser, sessionId: string): Promise<void> {
    const previousSockets = await io.in(user.id).fetchSockets();

    socket.userID = user.id;                    // Set permanent user ID on the socket (since socket IDs change every connection)
    socket.username = user.username;
    socket.sessionId = sessionId;
    socket.join(user.id);                       // Joined BEFORE the old sockets are closed, so their disconnect handlers see that the user is still online

    previousSockets.forEach((previous) => {
        previous.emit(SESSION_REPLACED);
        previous.disconnect();                  // Not disconnect(true): that would close the whole shared connection and make the old client reconnect
    });

    await closeNamespaceSockets(io, user.id, connectionId(socket));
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