import { createContext, type ReactElement, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { session, socket } from "../socket-client";
import { useMultiplex } from "../hooks";
import { chatStore, finishSync, loadInitialData, resetChat, restartSync, saveUser, saveUsers, startSync } from "../clientApplication/stores/chatStore";
import { heardFromServer, markLost, markSynced, resetSyncCursor, syncAuth } from "../clientApplication/services/syncCursor";
import { startReadReceipts } from "../clientApplication/services/readService";
import { startPresence } from "../clientApplication/services/presenceService";
import { fetchUnreadCounts } from "../clientApplication/services/historyService";
import { cancelSessionCookieRemoval, removeSessionCookie, resumeSessionCookieRemoval } from "../clientApplication/services/sessionCookieRemoval";
import type { ActionState, Namespace, ChatUser } from "../types";
import { ERROR_CODE_SESSION_INVALID, NAMESPACES, NAMESPACE_DM_ENDPOINT, NAMESPACE_GAMES_ENDPOINT, NAMESPACE_HOME_ENDPOINT, PRESENCE_UPDATE, SYNC, SERVER_ERROR, SESSION_ENDPOINT, SESSION_REPLACED, USER_UPDATED } from "../serverApplication/utils/constants";

const FIRST_RETRY_MS = 1_000;
const MAX_RETRY_MS = 30_000;

export interface SocketContextProvider {
    isConnected: boolean;
    errorMessage: string;
    isReady: boolean;               // Namespaces, users and the signed-in user have been received. Stays true while the connection is being re-established
    isResuming: boolean;            // A stored session is being resumed after a page load; not ready yet, but also not signed out
    isReconnecting: boolean;        // Signed in, but the connection dropped and Socket.IO is trying to get it back
    logout: () => void;
    connect: (username: string, password: string) => Promise<void>;
    updateUser: (updatedUser: ChatUser) => Promise<ActionState>;
}

export const SocketContext = createContext<SocketContextProvider | undefined>(undefined);

/**
 * This provider handles the interaction with the socket (the main application socket, not the multiplex sockets).
 * The main socket is about connecting/disconnecting to/from the socket server, and related connection issues.
 * Signing in is a request to the server that checks the password and sets the session cookie (an httpOnly cookie: no script can read it).
 * Only then is the socket connected, and the browser sends the cookie with the connection. After a successful connection the server sends
 * the namespaces to this client (onNamespaces function).
 *
 * A dropped connection (network blip, server restart) does not sign the user out: the pages stay as they are and a banner tells that
 * the client is reconnecting. Socket.IO retries by itself and the main socket reconnects with the session cookie. If the server fails
 * temporarily while doing so, this provider tries again. The user only ends up on the sign-in page when the connection cannot come back
 * (the server closed it, or refused the session).
 */
export function SocketProvider({ children }: { children: ReactNode }): ReactElement {
    const [isConnected, setIsConnected] = useState<boolean>(false);
    const [isReady, setIsReady] = useState<boolean>(false);
    const [isResuming, setIsResuming] = useState<boolean>(() => session.active);        // This tab was signed in before a page refresh
    const isResumingRef = useRef<boolean>(session.active);
    const connecting = useRef<boolean>(false);          // Synchronous guard against signing in twice
    const isReadyRef = useRef<boolean>(false);          // The socket handlers below are registered once, so they cannot read the isReady state
    const [errorMessage, setErrorMessage] = useState<string>('');
    const { connectMultiplexSockets, disconnectMultiplexSockets } = useMultiplex();         // Both keep their identity

    const updateResuming = useCallback((resuming: boolean): void => {
        isResumingRef.current = resuming;
        setIsResuming(resuming);
    }, []);

    const updateReady = useCallback((ready: boolean): void => {
        isReadyRef.current = ready;
        setIsReady(ready);
        updateResuming(false);          // Either the session is resumed, or it is over
    }, [updateResuming]);

    /**
     * Ends the session in this tab only: the connections are closed and the chat state is reset, so no room is selected and the user must
     * select one when signing in again, and the signed-in user is the signed-out placeholder again. The session cookie is left alone: this is
     * for when the server ended or replaced the session (the cookie may already belong to a newer sign in, for example in another tab).
     */
    const clearLocalSession = useCallback((): void => {
        session.active = false;
        updateReady(false);

        disconnectMultiplexSockets();
        socket.disconnect();            // close connection

        resetChat();
        resetSyncCursor();
    }, [updateReady, disconnectMultiplexSockets]);

    /**
     * A namespace refused the session. The session ends in this tab, but the cookie is left alone: if the session was replaced, the cookie
     * belongs to the newer sign in.
     */
    const onNamespaceSessionInvalid = useCallback((message: string): void => {
        clearLocalSession();
        setErrorMessage(message);
    }, [clearLocalSession]);

    /**
     * The user signs out: the session ends here and on the server, and the session cookie is removed.
     */
    const logout = useCallback((): void => {
        clearLocalSession();                // The connection closes first, so the server sees an ordinary sign out
        removeSessionCookie();
    }, [clearLocalSession]);

    /**
     * Signs in: the server checks the password and answers with the session cookie, and then the socket connects with it. The password is
     * sent once, in the request body, and never over the socket.
     */
    const connect = useCallback(async (username: string, password: string): Promise<void> => {
        if (connecting.current) {
            return;
        }

        connecting.current = true;
        setErrorMessage('');
        let removalPending: boolean = false;
        let signedIn: boolean = false;
        try {
            removalPending = await cancelSessionCookieRemoval();        // A retry of an earlier sign out must not end the new session
            const response: Response = await fetch(SESSION_ENDPOINT, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ username, password })
            });

            // response.json() throws if the server answered with something other than JSON (e.g., an HTML page from a redirect).
            const data: { success?: unknown, message?: unknown } | null = await response.json().catch(() => null);
            if (!response.ok || data?.success !== true) {
                setErrorMessage(typeof data?.message === "string" ? data.message : "Could not sign in. Please try again.");
                return;
            }

            signedIn = true;
            session.active = true;
            socket.connect();
        } catch (error) {
            console.log(error);
            setErrorMessage("Could not reach the server. Check your connection and try again.");
        } finally {
            if (removalPending && !signedIn) {
                removeSessionCookie();          // The old cookie is still there
            }
            connecting.current = false;
        }
    }, []);

    /**
     * Send updated user information to other clients. Resolves with the server's answer. No answer within 5 seconds counts as a failure
     * (e.g., the connection dropped), because without the timeout the promise would never settle.
     */
    const updateUser = useCallback(async (updatedUser: ChatUser): Promise<ActionState> => {
        try {
            return await socket.timeout(5000).emitWithAck(USER_UPDATED, updatedUser);
        } catch {
            return { success: false, message: "The profile was not updated: the server did not respond." };
        }
    }, []);

    useEffect(() => {
        // Socket.IO does not retry a connection that the server refused or closed. After a temporary server error that is done here, waiting
        // longer after each failure. The delay starts over once the data has arrived, not merely when the socket connects.
        let retryDelay: number = FIRST_RETRY_MS;
        let retryTimer: ReturnType<typeof setTimeout> | undefined;
        let retryAfterDisconnect: boolean = false;          // The server is about to close a connection that is worth trying again

        function retryLater(): void {
            clearTimeout(retryTimer);
            retryTimer = setTimeout(() => {
                if (session.active && !socket.active) {     // Not after a sign out, and not if something else has connected it meanwhile
                    socket.connect();
                }
            }, retryDelay);
            retryDelay = Math.min(retryDelay * 2, MAX_RETRY_MS);
        }

        function onConnect(): void {
            startSync();                    // The server now sends the data: keep what arrives before it (see loadInitialData)
            setIsConnected(true);
        }

        /**
         * Only the connection is marked as lost; isReady stays as it is, so the pages, the selected room and the message drafts stay.
         * Socket.IO retries by itself after a network problem ("transport close", "ping timeout", ...). A disconnect that the server
         * asked for ("io server disconnect") is never retried, so that one ends the session like a logout.
         */
        function onDisconnect(reason: string): void {
            setIsConnected(false);
            restartSync();                  // The namespace sockets may be back, and receiving, before this one is
            if (chatStore.getState().currentUserId) {       // There is data to keep: ask only for changes when the connection is back
                ["/", NAMESPACE_HOME_ENDPOINT, NAMESPACE_DM_ENDPOINT, NAMESPACE_GAMES_ENDPOINT].forEach(markLost);
            }

            if (reason === "io server disconnect" && retryAfterDisconnect) {
                retryAfterDisconnect = false;
                retryLater();
            } else if (reason === "io server disconnect" && isReadyRef.current) {
                clearLocalSession();
                setErrorMessage("The server closed your connection. Please sign in again.");
            }
        }

        /**
         * Get available namespaces from the server. This function is invoked every time the main socket signs in: the first time, and again
         * after each automatic reconnect. A multiplex socket is created for each namespace received from the server (after a reconnect the
         * existing ones are connected again).
         *
         * First sign in: Home is selected. Reconnect: the data is replaced with the fresh data, but the selected namespace and room are kept,
         * so the user stays where they were (messages that arrived during the drop are part of the fresh history). The selection is
         * cleared by itself if the room no longer exists, for example a conversation that never got a message.
         */
        function onNamespaces(namespaces: Namespace[], user: ChatUser, members: ChatUser[], serverTime: number): void {
            heardFromServer(serverTime);
            resetSyncCursor();                  // Everything is new
            session.active = true;
            retryDelay = FIRST_RETRY_MS;

            loadInitialData(namespaces, user, members);         // One update: users, signed-in user, namespaces and the selection together
            connectMultiplexSockets(namespaces, onNamespaceSessionInvalid);
            fetchUnreadCounts(namespaces);      // The data has no messages to count them from

            setErrorMessage('');
            updateReady(true);
        }

        /**
         * After a reconnect, when the client still has its data: the users who registered meanwhile and the signed-in user. The namespace
         * sockets get what changed in their namespaces.
         */
        function onSync(newUsers: ChatUser[], user: ChatUser, serverTime: number): void {
            heardFromServer(serverTime);
            session.active = true;
            retryDelay = FIRST_RETRY_MS;

            const self: ChatUser = { ...user };
            delete self.lastActive;                     // The one from the sign in still marks what has not been seen
            saveUsers([...newUsers, self]);
            finishSync();
            markSynced("/");
            connectMultiplexSockets(chatStore.getState().namespaces, onNamespaceSessionInvalid);        // Any that the server closed

            setErrorMessage('');
            updateReady(true);
        }

        function onPing(): void {
            heardFromServer();
        }

        /**
         * Store error message on connection error. The server refuses a connection whose session cookie is missing, expired or replaced
         * (ERROR_CODE_SESSION_INVALID): that session is over, so the stale cookie is removed too. If the server refused the connection for
         * another reason (socket.active is false: Socket.IO does not retry by itself then), a user who is signed in, or whose session is being
         * resumed, stays as they are and the connection is tried again.
         */
        function onConnectError(error: Error & { data?: { code?: string } }): void {
            if (error.data?.code === ERROR_CODE_SESSION_INVALID) {
                clearLocalSession();
                removeSessionCookie();
                setErrorMessage(error.message);
                return;
            }

            if (!socket.active && (isResumingRef.current || isReadyRef.current)) {
                retryLater();
            }

            setErrorMessage(error.message);
        }

        /**
         * The server is about to close the connection, and says why. A temporary failure while reconnecting or resuming is tried again. Otherwise
         * (a new sign in whose data could not be loaded, or an expired session) clean up like a logout and show why.
         */
        function onServerError(message: string, temporary?: boolean): void {
            if (temporary && (isReadyRef.current || isResumingRef.current)) {
                retryAfterDisconnect = true;
                return;
            }

            clearLocalSession();
            setErrorMessage(message);
        }

        /**
         * The same account signed in somewhere else. Clean up like a logout and tell the user why they are back at the login page.
         */
        function onSessionReplaced(): void {
            clearLocalSession();                // Not logout(): the session cookie belongs to the newer sign in now
            setErrorMessage("You were signed out because this account signed in somewhere else.");
        }

        function onReconnect(attempt: number): void {
            console.log(`Successful reconnect on attempt ${attempt}`);
        }

        /**
         * A user has registered. Changes to users (online, in a call, avatar) arrive in batches as PRESENCE_UPDATE. The users in the
         * store are replaced, and everything that shows them (the member list, the messages, the signed-in user) follows by itself.
         */
        function onUserChanged(user: ChatUser): void {
            saveUser(user);
        }

        if (socket.connected) {
            setIsConnected(true);           // Not onConnect(): no data is on its way for a connection that was already up
        }

        socket.on("connect", onConnect);                        // You connect
        socket.on(NAMESPACES, onNamespaces);
        socket.on(SYNC, onSync);
        socket.io.on("ping", onPing);
        socket.auth = syncAuth("/");
        socket.on("disconnect", onDisconnect);
        socket.on(USER_UPDATED, onUserChanged);
        socket.on(PRESENCE_UPDATE, saveUsers);
        socket.on("connect_error", onConnectError);
        socket.on(SERVER_ERROR, onServerError)
        socket.on(SESSION_REPLACED, onSessionReplaced);
        socket.io.on("reconnect", onReconnect);     // Manager event

        resumeSessionCookieRemoval();               // A sign out that the server never got

        if (session.active && !socket.connected) {
            socket.connect();               // The browser sends the session cookie; the server refuses it if it is no longer valid
        }

        return () => {
            clearTimeout(retryTimer);
            socket.off("connect", onConnect);
            socket.off(NAMESPACES, onNamespaces);
            socket.off(SYNC, onSync);
            socket.io.off("ping", onPing);
            socket.off("disconnect", onDisconnect);
            socket.off(USER_UPDATED, onUserChanged);
            socket.off(PRESENCE_UPDATE, saveUsers);
            socket.off("connect_error", onConnectError);
            socket.off(SERVER_ERROR, onServerError)
            socket.off(SESSION_REPLACED, onSessionReplaced);
            socket.io.off("reconnect", onReconnect);
        };
    }, [clearLocalSession, connectMultiplexSockets, onNamespaceSessionInvalid, updateReady]);

    useEffect(() => startPresence(), []);
    useEffect(() => startReadReceipts(), []);       // Tells the server whose status changes to send

    const isReconnecting: boolean = isReady && !isConnected;

    const value = useMemo<SocketContextProvider>(
        () => ({ isConnected, errorMessage, isReady, isResuming, isReconnecting, logout, connect, updateUser }),
        [isConnected, errorMessage, isReady, isResuming, isReconnecting, logout, connect, updateUser]
    );

    return (
        <SocketContext.Provider value={value}>
            { children }
        </SocketContext.Provider>
    );
}