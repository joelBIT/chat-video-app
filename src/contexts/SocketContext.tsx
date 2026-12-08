import { createContext, type ReactElement, type ReactNode, useEffect, useRef, useState } from "react";
import { session, socket } from "../socket-client";
import { useMultiplex, useRoom, useUser } from "../hooks";
import { getSelectedRoom, isSelectedRoom } from "../clientApplication/services/roomService";
import { addAllUsers, getSignedOutUser, getUsersInSelectedRoom, isCurrentUser, resetUsers, saveUser, setCurrentUserID } from "../clientApplication/services/userService";
import { addNamespaces, isSelectedNamespace, resetNamespaces } from "../clientApplication/services/namespaceService";
import type { ActionState, Namespace, ChatUser } from "../types";
import { ERROR_CODE_RATE_LIMITED, NAMESPACE_ID_HOME, NAMESPACE_ID_NONE, NAMESPACES, ROOM_ID_NONE, SERVER_ERROR, SESSION_REPLACED, USER_CONNECTED, USER_DISCONNECTED, USER_UPDATED } from "../serverApplication/utils/constants";

export interface SocketContextProvider {
    isConnected: boolean;
    errorMessage: string;
    isReady: boolean;               // Namespaces, users and the signed-in user have been received. Stays true while the connection is being re-established
    isResuming: boolean;            // A stored session is being resumed after a page load; not ready yet, but also not signed out
    isReconnecting: boolean;        // Signed in, but the connection dropped and Socket.IO is trying to get it back
    logout: () => void;
    connect: (username: string, password: string) => void;
    updateUser: (updatedUser: ChatUser) => Promise<ActionState>;
}

/**
 * Signs in with the session token, read on every (re)connect: the token is replaced at each sign in.
 */
function tokenAuth(callback: (auth: object) => void): void {
    callback({ token: session.token });
}

export const SocketContext = createContext<SocketContextProvider | undefined>(undefined);

/**
 * This provider handles the interaction with the socket (the main application socket, not the multiplex sockets).
 * The main socket is about connecting/disconnecting to/from the socket server, and related connection issues.
 * After a successful connection the server sends the namespaces to this client (onNamespaces function).
 *
 * A dropped connection (network blip, server restart) does not sign the user out: the pages stay as they are and a banner tells that
 * the client is reconnecting. Socket.IO retries by itself and the main socket signs in again with the session token. The user
 * only ends up on the sign-in page when the connection cannot come back (the server closed it, or refused the new sign-in).
 */
export function SocketProvider({ children }: { children: ReactNode }): ReactElement {
    const [isConnected, setIsConnected] = useState<boolean>(false);
    const [isReady, setIsReady] = useState<boolean>(false);
    const retryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);       // Pending sign-in retry after a rate limit
    const [isResuming, setIsResuming] = useState<boolean>(() => session.token !== "");        // A token from before a page refresh
    const isResumingRef = useRef<boolean>(session.token !== "");
    const isReadyRef = useRef<boolean>(false);          // The socket handlers below are registered once, so they cannot read the isReady state
    const [errorMessage, setErrorMessage] = useState<string>('');
    const { setUserInformation } = useUser();
    const { setRoomParticipants, changeNamespace, changeSelectedRoom } = useRoom();
    const { connectMultiplexSockets, disconnectMultiplexSockets } = useMultiplex();

    useEffect(() => {
        if (socket.connected) {
            onConnect();
        }

        function onConnect(): void {
            setIsConnected(true);
        }

        /**
         * Only the connection is marked as lost; isReady stays as it is, so the pages, the selected room and the message drafts stay.
         * Socket.IO retries by itself after a network problem ("transport close", "ping timeout", ...). A disconnect that the server
         * asked for ("io server disconnect") is never retried, so that one ends the session like a logout.
         */
        function onDisconnect(reason: string): void {
            setIsConnected(false);

            if (reason === "io server disconnect" && isReadyRef.current) {
                logout();
                setErrorMessage("The server closed your connection. Please sign in again.");
            }
        }

        socket.on("connect", onConnect);                        // You connect
        socket.on(NAMESPACES, onNamespaces);
        socket.on("disconnect", onDisconnect);
        socket.on(USER_CONNECTED, onUserConnected);            // Another client connects
        socket.on(USER_DISCONNECTED, onUserDisconnected);
        socket.on(USER_UPDATED, onUserUpdated);
        socket.on("connect_error", onConnectError);
        socket.on(SERVER_ERROR, onServerError)
        socket.on(SESSION_REPLACED, onSessionReplaced);
        socket.io.on("reconnect", onReconnect);     // Manager event

        if (session.token && !socket.connected) {
            socket.auth = tokenAuth;
            socket.connect();
        }

        return () => {
            socket.off("connect", onConnect);
            socket.off(NAMESPACES, onNamespaces);
            socket.off("disconnect", onDisconnect);
            socket.off(USER_CONNECTED, onUserConnected);
            socket.off(USER_DISCONNECTED, onUserDisconnected);
            socket.off(USER_UPDATED, onUserUpdated);
            socket.off("connect_error", onConnectError);
            socket.off(SERVER_ERROR, onServerError)
            socket.off(SESSION_REPLACED, onSessionReplaced);
            socket.io.off("reconnect", onReconnect);
        };
    }, []);

    function updateReady(ready: boolean): void {
        isReadyRef.current = ready;
        setIsReady(ready);
        updateResuming(false);          // Either the session is resumed, or it is over
    }

    function updateResuming(resuming: boolean): void {
        isResumingRef.current = resuming;
        setIsResuming(resuming);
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
    async function onNamespaces(namespaces: Namespace[], user: ChatUser, members: ChatUser[], token: string): Promise<void> {
        const isFirstSignIn: boolean = isSelectedNamespace(NAMESPACE_ID_NONE);       // Nothing is selected until the first sign in, and again after a logout

        session.token = token;                  // Must be set before the multiplex sockets connect
        socket.auth = tokenAuth;                // Reconnects must not resend the password: that would replace a newer session on another device
        setCurrentUserID(user.id);
        setUserInformation(user);
        addAllUsers(members);
        addNamespaces(namespaces);

        connectMultiplexSockets(namespaces);
        if (isFirstSignIn) {
            changeNamespace(NAMESPACE_ID_HOME);              // Set namespace Home (id 0) as default so that these rooms get listed for the client
        } else {
            changeSelectedRoom(getSelectedRoom());           // The room object was replaced by the fresh data; undefined if the room is gone
            setRoomParticipants(getUsersInSelectedRoom());   // Empty when no room is selected
        }

        setErrorMessage('');
        updateReady(true);
    }

    /**
     * Store error message on connection error. If the server refused the connection (socket.active is false: Socket.IO does not retry
     * by itself then, for example when the stored credentials no longer work or too many sign-ins were tried), a signed-in user would stay on
     * a page that never reconnects, so the session ends.
     */
    function onConnectError(error: Error & { data?: { code?: string } }): void {
        if (!socket.active && isResumingRef.current) {
            logout();                           // The stored session is no longer valid (expired, or the user is gone): back to the sign-in page
            setErrorMessage(error.message);
            return;
        }

        if (!socket.active && isReadyRef.current) {
            if (error.data?.code === ERROR_CODE_RATE_LIMITED) {
                retryAfterRateLimit();          // Not a refusal of this user: many clients behind one address reconnect at the same time
                return;
            }

            logout();
        }

        setErrorMessage(error.message);
    }

    /**
     * The server limits sign-ins per address, and after a server restart all clients behind one address reconnect together. Socket.IO does not
     * retry an error from the server's middleware, so retry here, at a random moment so the clients do not all come back together. The banner
     * stays, and the user stays signed in. Each retry that succeeds gives its attempt back on the server, so the queue shrinks.
     */
    function retryAfterRateLimit(): void {
        if (retryTimer.current !== undefined) {
            return;
        }

        retryTimer.current = setTimeout(() => {
            retryTimer.current = undefined;
            if (isReadyRef.current && !socket.connected) {          // Not if the user signed out, or the socket came back, meanwhile
                socket.connect();
            }
        }, 3000 + Math.random() * 12000);
    }

    /**
     * The server could not load the data of this user after the sign in. Clean up like a logout and show why.
     */
    function onServerError(message: string): void {
        logout();
        setErrorMessage(message);
    }

    /**
     * The same account signed in somewhere else. Clean up like a logout and tell the user why they are back at the login page.
     */
    function onSessionReplaced(): void {
        logout();
        setErrorMessage("You were signed out because this account signed in somewhere else.");
    }

    function onReconnect(attempt: number): void {
        console.log(`Successful reconnect on attempt ${attempt}`);
    }

    /**
     * Remove user and disconnect socket when logging out. Disconnects all multiplex sockets before closing the connection.
     * Selected room is cleared so user must select room when signing in again.
     */
    function logout(): void {
        clearTimeout(retryTimer.current);
        retryTimer.current = undefined;
        session.token = "";
        updateReady(false);

        disconnectMultiplexSockets();
        socket.disconnect();            // close connection

        resetNamespaces();
        resetUsers();
        setUserInformation(getSignedOutUser());
        changeSelectedRoom(undefined);
        setRoomParticipants([]);
    }

    /**
     * Add username and password to the socket before connecting (usernames on the server should be unique).
     */
    function connect(username: string, password: string): void {
        socket.auth = { username, password };

        socket.connect();
        setErrorMessage('');
    }

    /**
     * Stores fresh information about a user. When it is about the signed-in user, the UserContext gets it too, so the two never differ
     * (the profile page builds on the UserContext).
     */
    function storeUser(user: ChatUser): void {
        saveUser(user);
        if (isCurrentUser(user.id)) {
            setUserInformation(user);
        }
    }

    /**
     * Updates users when a user connects to the application (e.g., to see updated online status).
     */
    function onUserConnected(user: ChatUser): void {
        storeUser(user);
        if (!isSelectedRoom(ROOM_ID_NONE)) {
            setRoomParticipants(getUsersInSelectedRoom());
        }
    }

    /**
     * Updates users when a user disconnects from the application (e.g., to see updated online status).
     */
    function onUserDisconnected(user: ChatUser): void {
        storeUser(user);
        if (!isSelectedRoom(ROOM_ID_NONE)) {
            setRoomParticipants(getUsersInSelectedRoom());
        }
    }

    /**
     * Update the stored information about the user. Update users in the user list to show new username or avatar (if changed).
     */
    function onUserUpdated(updatedUser: ChatUser): void {
        storeUser(updatedUser);
        setRoomParticipants(getUsersInSelectedRoom());
    }

    /**
     * Send updated user information to other clients. Resolves with the server's answer. No answer within 5 seconds counts as a failure
     * (e.g., the connection dropped), because without the timeout the promise would never settle.
     */
    async function updateUser(updatedUser: ChatUser): Promise<ActionState> {
        try {
            return await socket.timeout(5000).emitWithAck(USER_UPDATED, updatedUser);
        } catch {
            return { success: false, message: "The profile was not updated: the server did not respond." };
        }
    }

    const isReconnecting: boolean = isReady && !isConnected;

    return (
        <SocketContext.Provider value={{ isConnected, errorMessage, isReady, isResuming, isReconnecting, logout, connect, updateUser }}>
            { children }
        </SocketContext.Provider>
    );
}
