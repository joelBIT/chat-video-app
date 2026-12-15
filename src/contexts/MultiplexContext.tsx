import { fetchUnreadCounts } from "../clientApplication/services/historyService";
import { isLost, markLost, markSynced, syncAuth } from "../clientApplication/services/syncCursor";
import { createContext, useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { io, Socket } from "socket.io-client";
import { multiplexSockets } from "../socket-client";
import { addUserToRoom, removeUserFromRoom, saveConversationMessage, saveMessage, saveMissedMessages, saveRoom, upsertRoom, applyNamespaceSync, chatStore } from "../clientApplication/stores/chatStore";
import { addAnswer, addNewIceCandidate, answerOffer, call, closeVideoCall, ERROR_CALL_UNAVAILABLE, hasActiveCall, MediaAccessError, NoResponseError, setConnectionFailedHandler } from "../clientApplication/services/webRtcService";
import type { Message, Namespace, Offer, NamespaceSync } from "../types";
import { ANSWER_RESPONSE, CHAT_MESSAGE, DENY_CALL, END_CALL, MISSED_MESSAGES, NAMESPACE_ID_DM, NEW_OFFER_AWAITING, 
    NEW_OFFER_CANCELLED, PRIVATE_MESSAGE, RECEIVED_ICE_CANDIDATE_FROM_SERVER, 
    UPDATE_CUSTOM_GAME_ROOM, UPDATE_ROOMS, USER_JOINED, USER_LEFT , SYNC } from "../serverApplication/utils/constants";
import { CallRejectedError } from "../serverApplication/errors/CallRejectedError";
import { retryWhenRefused } from "../clientApplication/services/namespaceRetry";

export interface MultiplexContextProvider {
    connectMultiplexSockets: (namespaces: Namespace[], onSessionInvalid: (message: string) => void) => void;
    callError: string;                      // Shown to the user when a call could not be started or answered
    incomingCall: boolean;
    activeCall: boolean;
    isCalling: boolean;
    isAnswering: boolean;                   // An incoming call was accepted and is being set up
    remoteUsername: string;                 // Username of the remote user in a call/offer
    answerCall: () => Promise<void>;
    denyCall: () => void;
    hangup: (username: string) => void;
    cancelOffer: () => void;
    initiateCall: (callerUsername: string, remoteUsername: string, video: boolean) => void;
    disconnectMultiplexSockets: () => void;
}

export const MultiplexContext = createContext<MultiplexContextProvider | undefined>(undefined);

const RING_TIMEOUT_MS = 45_000;         // How long a call may ring before the caller gives up

/** What to tell the user when a call could not be set up. Only points at the microphone and camera when they are the problem. */
function callFailureMessage(failure: string, error: unknown): string {
    if (error instanceof MediaAccessError) {
        return `${failure} Check that the browser may use your microphone and camera.`;
    }
    if (error instanceof NoResponseError) {
        return `${failure} The server did not respond.`;
    }
    return `${failure} Please try again.`;
}

/**
 * This provider handles the connection/disconnection of the namespaces (except the main namespace "/", see SocketContext) and related interactions.
 * A Namespace is a communication channel that allows you to split the logic of your application over a single shared 
 * connection (also called "multiplexing").
 *
 * Messages, rooms and users that the server sends go straight into the chat store (chatStore.ts); what shows them re-renders by itself.
 * The state kept here is only the state of a call. The handlers that are registered on the sockets only use state setters, refs and
 * module functions, so they keep their identity and never see stale state.
 */
const SYNC_RETRY_MS = 5_000;

export function MultiplexProvider({ children }: { children: ReactNode }): ReactElement {
    const [incomingCall, setIncomingCall] = useState<boolean>(false);
    const [isCalling, setIsCalling] = useState<boolean>(false);
    const [activeCall, setActiveCall] = useState<boolean>(false);
    const [isAnswering, setIsAnswering] = useState<boolean>(false);
    const answeringFromRef = useRef<string>('');        // The caller being answered. A ref, because the socket handlers cannot read fresh state
    const callingRef = useRef<string>('');              // The user being called, until the call is answered or given up. A ref for the same reason
    const [offers, setOffers] = useState<Offer[]>([]);
    const [remoteUsername, setRemoteUsername] = useState<string>('');
    const [callError, setCallError] = useState<string>('');
    const dmDroppedRef = useRef<boolean>(false);        // The DM socket dropped unexpectedly and the server may still hold this user's call
    const cancelRetriesRef = useRef<(() => void)[]>([]);

    /**
     * Cleans up the call on this client, whoever ended it.
     */
    const onCallEnded = useCallback((): void => {
        closeVideoCall();
        answeringFromRef.current = '';
        setIsAnswering(false);
        setIncomingCall(false);
        setActiveCall(false);
        setIsCalling(false);
        setOffers([]);
        setRemoteUsername('');
    }, []);

    /**
     * The media connection of the call failed or never came up, while the sockets are still connected. Without this the call would stay on
     * "In a call" for ever, and the server would keep both users as "in a call". END_CALL makes the server tell the other party and clear
     * the "in a call" status of both users, like a hangup.
     */
    const onConnectionFailed = useCallback((): void => {
        multiplexSockets[NAMESPACE_ID_DM].emit(END_CALL);
        onCallEnded();
        setCallError("The connection to the other user failed, so the call ended.");
    }, [onCallEnded]);

    /**
     * The DM socket dropped (lost connection, server restart, ...). The server ends the call of a user whose DM socket is gone, but it only
     * tells the other party, so this side must clean up by itself: release the camera and microphone and dismiss an incoming call that
     * can no longer be answered. Not for a socket this client closed itself (logout): disconnectMultiplexSockets has already cleaned up.
     */
    const onDmDisconnect = useCallback((reason: string): void => {
        if (reason === "io client disconnect") {
            return;
        }

        dmDroppedRef.current = true;
        if (hasActiveCall()) {
            setCallError("The connection was lost, so the call ended.");
        }

        onCallEnded();
    }, [onCallEnded]);

    /**
     * After a drop the server may still count this user as being in a call: if the dropped connection has not timed out yet, the server sees
     * the new DM socket and treats the old one as a leftover that must not end the call. Ending the call here tells the other party
     * and clears the "in a call" status. It is harmless if the server has already ended the call.
     */
    const onDmConnect = useCallback((): void => {
        if (dmDroppedRef.current) {
            dmDroppedRef.current = false;
            multiplexSockets[NAMESPACE_ID_DM].emit(END_CALL);
        }
    }, []);

    /**
     * You received an offer for a WebRTC call. You then choose if you want to answer the call or deny it.
     */
    const onNewOfferAwaiting = useCallback((offer: Offer): void => {
        // The server only lets this through while it holds no offer of this user: a call that is still being placed (typically waiting for
        // the camera/microphone prompt) cannot succeed any more. Give it up, so it cannot disturb the state of the incoming call.
        const callee: string = callingRef.current;
        if (callee) {
            callingRef.current = '';
            closeVideoCall();                   // The pending call() is now stale: it ends silently and releases its camera/microphone
            multiplexSockets[NAMESPACE_ID_DM].emit(NEW_OFFER_CANCELLED, callee);        // In case the offer is on its way to the server
            setIsCalling(false);
            setCallError(`Your call to ${callee} was cancelled because ${offer.offererUserName} is calling you.`);
        }

        setIncomingCall(true);
        setOffers((current: Offer[]) => [...current, offer]);       // The handler is registered once: it must not read the offers of a render
        setRemoteUsername(offer.offererUserName);
    }, []);

    /**
     * The user who created the offer (callerUsername) cancelled the offer before you answered the offer.
     */
    const onNewOfferCancelled = useCallback((callerUsername: string): void => {
        setCallError(`${callerUsername} cancelled the call.`);
        if (answeringFromRef.current === callerUsername) {
            closeVideoCall();                       // Stops the answer that is being set up
            answeringFromRef.current = '';
            setIsAnswering(false);
        }
        setOffers((current: Offer[]) => current.filter((offer: Offer) => offer.offererUserName !== callerUsername));
        setRemoteUsername('');
        setIncomingCall(false);
    }, []);

    /**
     * You get an answer from another user when it was you who created the offer (initiated the call) for that user.
     */
    const onAnswerResponse = useCallback((answer: Offer): void => {
        if (!hasActiveCall()) {
            // This client already gave up on the call (ring timeout, cancel or an error) while the answer was on its way. The server
            // now counts the call as answered, so end it: otherwise the callee would stay in a call with nobody on the other end.
            multiplexSockets[NAMESPACE_ID_DM].emit(END_CALL);
            return;
        }

        void addAnswer(answer);             // Never rejects: if the answer cannot be applied, the connection-failed handler ends the call
        setRemoteUsername(answer.answererUserName)
        setActiveCall(true);
    }, []);

    /**
     * The remote user denied the call you initiated.
     */
    const onDeniedCall = useCallback((calleeUsername: string): void => {
        setCallError(`${calleeUsername} declined the call.`);
        setOffers([]);
        setRemoteUsername('');
        closeVideoCall();
        setIsCalling(false);
    }, []);

    /**
     * The other party hung up (or lost the connection): the call ends here too, and a notice says so, otherwise the call would just vanish.
     * The server sends the name of the user who ended the call.
     */
    const onRemoteCallEnded = useCallback((username?: unknown): void => {
        onCallEnded();
        setCallError(typeof username === "string" && username ? `${username} ended the call.` : "The call ended.");
    }, [onCallEnded]);

    // The notice disappears by itself, so it is never stale when the user returns to the conversation later.
    useEffect(() => {
        if (!callError) {
            return;
        }

        const timeout = setTimeout(() => setCallError(''), 6000);
        return () => clearTimeout(timeout);
    }, [callError]);

    // webRtcService reports a media connection that failed or never came up (the sockets can still be fine).
    useEffect(() => {
        setConnectionFailedHandler(onConnectionFailed);
        return () => setConnectionFailedHandler(null);
    }, [onConnectionFailed]);

    // However the outgoing call stopped ringing (answered, declined, cancelled, failed), there is no longer one to give up.
    useEffect(() => {
        if (!isCalling || activeCall) {
            callingRef.current = '';
        }
    }, [isCalling, activeCall]);

    // An unanswered call is withdrawn after RING_TIMEOUT_MS. The timer exists only while this client is calling and the call has not
    // been answered, so any answer, denial or hangup (which change these values) stops it.
    useEffect(() => {
        if (!isCalling || activeCall) {
            return;
        }

        const callee: string = remoteUsername;
        const timeout = setTimeout(() => {
            closeVideoCall();
            multiplexSockets[NAMESPACE_ID_DM].emit(NEW_OFFER_CANCELLED, callee);        // The server drops the offer and tells the callee
            setIsCalling(false);
            setOffers([]);
            setRemoteUsername('');
            setCallError(`${callee} did not answer the call.`);
        }, RING_TIMEOUT_MS);

        return () => clearTimeout(timeout);
    }, [isCalling, activeCall, remoteUsername]);

    /**
     * Create a connected socket (for multiplexing) for the supplied namespace.
     */
    const createMultiplexSocket = useCallback((namespace: Namespace, onSessionInvalid: (message: string) => void): Socket => {
        // No credentials are passed: the namespace socket shares the connection of the main socket, and the browser sends the session cookie with it.
        const socket = io(namespace.endpoint, { auth: syncAuth(namespace.endpoint) });
        socket.on("disconnect", () => markLost(namespace.endpoint));
        socket.on(SYNC, (changes: NamespaceSync) => {
            if (changes.failed) {
                socket.disconnect();                // Ask again with a new connection, unless the user has signed out by then
                setTimeout(() => { if (isLost(namespace.endpoint)) socket.connect(); }, SYNC_RETRY_MS);
                return;
            }

            applyNamespaceSync(namespace.id, changes);
            markSynced(namespace.endpoint);
            if (changes.truncated) {
                fetchUnreadCounts(chatStore.getState().namespaces.filter((other: Namespace) => other.id === namespace.id));
            }
        });
        cancelRetriesRef.current.push(retryWhenRefused(socket, onSessionInvalid));
        socket.connect();
        socket.on(CHAT_MESSAGE, (message: Message) => saveMessage(message, namespace.id));          // A closure per socket
        socket.on(PRIVATE_MESSAGE, (message: Message) => saveConversationMessage(message));
        socket.on(MISSED_MESSAGES, (messages: Message[]) => saveMissedMessages(messages, namespace.id));
        socket.on(USER_JOINED, addUserToRoom);
        socket.on(USER_LEFT, removeUserFromRoom);
        socket.on(UPDATE_ROOMS, saveRoom);                      // A new conversation, or a new game room (visible to all users)
        socket.on(UPDATE_CUSTOM_GAME_ROOM, upsertRoom);         // The room that this client joined, with its history etc.

        if (namespace.id === NAMESPACE_ID_DM) {
            socket.on(NEW_OFFER_AWAITING, onNewOfferAwaiting);
            socket.on(NEW_OFFER_CANCELLED, onNewOfferCancelled);
            socket.on(DENY_CALL, onDeniedCall);
            socket.on(ANSWER_RESPONSE, onAnswerResponse);
            socket.on(RECEIVED_ICE_CANDIDATE_FROM_SERVER, addNewIceCandidate);
            socket.on(END_CALL, onRemoteCallEnded);
            socket.on("disconnect", onDmDisconnect);
            socket.on("connect", onDmConnect);
        }

        return socket;
    }, [onNewOfferAwaiting, onNewOfferCancelled, onDeniedCall, onAnswerResponse, onRemoteCallEnded, onDmDisconnect, onDmConnect]);

    /**
     * A multiplex socket is created for each namespace.
     */
    const connectMultiplexSockets = useCallback((namespaces: Namespace[], onSessionInvalid: (message: string) => void): void => {
        if (multiplexSockets.length === 0) {
            namespaces.forEach((namespace: Namespace) => {
                multiplexSockets[namespace.id] = createMultiplexSocket(namespace, onSessionInvalid);      // Indexed by namespace ID, not by list position
            });
        } else {
            multiplexSockets.forEach((socket: Socket) => {
                if (!socket.active) {           // An active one is connected, or on its way: a second request would be a duplicate
                    socket.connect();
                }
            });
        }
    }, [createMultiplexSocket]);

    /**
     * Disconnects all multiplex sockets. A call in progress ends first: the other user is told, and the camera and
     * microphone are released.
     */
    const disconnectMultiplexSockets = useCallback((): void => {
        const dmSocket: Socket | undefined = multiplexSockets[NAMESPACE_ID_DM];
        if (hasActiveCall() && dmSocket?.connected) {
            dmSocket.emit(END_CALL);
        }

        onCallEnded();
        cancelRetriesRef.current.forEach((cancel: () => void) => cancel());

        // Every socket, also one that is not connected right now: it is still active, and would reconnect by itself when the network is back.
        multiplexSockets.forEach((socket: Socket) => {
            socket.disconnect();
            socket.sendBuffer = [];             // What was emitted while offline must not be sent after the next sign in
        });
        dmDroppedRef.current = false;
    }, [onCallEnded]);

    /**
     * Deny an incoming call (i.e., a user chooses to not answer an incoming call). Inform the offerer (remote username) that the call was denied.
     */
    const denyCall = useCallback((): void => {
        const offer: Offer | undefined = offers[0];
        setIncomingCall(false);
        setOffers([]);
        setRemoteUsername('');
        if (offer) {
            multiplexSockets[NAMESPACE_ID_DM].emit(DENY_CALL, offer.offererUserName);
        }
    }, [offers]);

    /**
     * Answer an offer (an invitation for a WebRTC call) by sending back an answer accepting the offer for a call.
     * If the call cannot be set up (e.g., the user denies access to the microphone/camera) the offer is denied,
     * so the caller does not keep ringing.
     */
    const answerCall = useCallback(async (): Promise<void> => {
        const offer: Offer | undefined = offers[0];
        if (!offer) {
            return;
        }

        setCallError('');
        setIncomingCall(false);
        answeringFromRef.current = offer.offererUserName;
        setRemoteUsername(offer.offererUserName);
        setIsAnswering(true);                       // Shows the Hangup button and locks the conversation
        try {
            if (!(await answerOffer(offer))) {
                return;                     // Abandoned meanwhile (logout, lost connection): the call state is already reset
            }
        } catch (error) {
            console.log(error);             // answerOffer() has already released the media devices
            setCallError(
                error instanceof Error && error.message === ERROR_CALL_UNAVAILABLE
                    ? ERROR_CALL_UNAVAILABLE
                    : callFailureMessage("Could not answer the call.", error)
            );
            answeringFromRef.current = '';
            setIsAnswering(false);
            denyCall();
            return;
        }

        answeringFromRef.current = '';
        setIsAnswering(false);
        setActiveCall(true);
        setOffers([]);
    }, [offers, denyCall]);

    /**
     * Initiate a WebRTC call by creating and sending an offer to calleeUsername. The WebRTC call can either be a video call or an audio call.
     * The callee is remembered so the offer can be cancelled correctly even if the user selects another conversation while it rings.
     */
    const initiateCall = useCallback((callerUsername: string, calleeUsername: string, video: boolean): void => {
        setCallError('');
        setRemoteUsername(calleeUsername);
        setIsCalling(true);
        callingRef.current = calleeUsername;

        call(callerUsername, calleeUsername, video).catch((error: unknown) => {
            console.log(error);             // call() has already released the media devices
            setCallError(
                error instanceof CallRejectedError
                    ? error.message
                    : callFailureMessage("Could not start the call.", error)
            );
            setIsCalling(false);
            setRemoteUsername('');
        });
    }, []);

    /**
     * End an ongoing call.
     */
    const hangup = useCallback((username: string): void => {
        onCallEnded();
        multiplexSockets[NAMESPACE_ID_DM].emit(END_CALL, username);
    }, [onCallEnded]);

    /**
     * Withdraw the call offer you initiated. The offer is cancelled for the user who was called, not for the selected conversation.
     */
    const cancelOffer = useCallback((): void => {
        const callee: string = remoteUsername;
        closeVideoCall();
        setIsCalling(false);
        setOffers([]);
        multiplexSockets[NAMESPACE_ID_DM].emit(NEW_OFFER_CANCELLED, callee);
        setRemoteUsername('');
    }, [remoteUsername]);

    const value = useMemo<MultiplexContextProvider>(
        () => ({ incomingCall, callError, activeCall, isCalling, isAnswering, remoteUsername, connectMultiplexSockets, disconnectMultiplexSockets, cancelOffer, answerCall, denyCall, initiateCall, hangup }),
        [incomingCall, callError, activeCall, isCalling, isAnswering, remoteUsername, connectMultiplexSockets, disconnectMultiplexSockets, cancelOffer, answerCall, denyCall, initiateCall, hangup]
    );

    return (
        <MultiplexContext.Provider value={value}>
            { children }
        </MultiplexContext.Provider>
    );
}
