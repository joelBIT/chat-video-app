import { createContext, useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { io, Socket } from "socket.io-client";
import { multiplexSockets, session } from "../socket-client";
import { useRoom } from "../hooks";
import { getSelectedRoom, isSelectedRoom, removeRoom, saveRoom } from "../clientApplication/services/roomService";
import { addUserToRoom, getUsersInSelectedRoom, removeUserFromRoom } from "../clientApplication/services/userService";
import { saveConversationMessage, saveMessage } from "../clientApplication/services/messageService";
import { isSelectedNamespace } from "../clientApplication/services/namespaceService";
import { addAnswer, addNewIceCandidate, answerOffer, call, closeVideoCall, ERROR_CALL_UNAVAILABLE, hasActiveCall, setConnectionFailedHandler } from "../clientApplication/services/webRtcService";
import type { Message, Namespace, Offer, Room } from "../types";
import { ANSWER_RESPONSE, CHAT_MESSAGE, DENY_CALL, END_CALL, MISSED_MESSAGES, NAMESPACE_ID_DM, NEW_OFFER_AWAITING, 
    NEW_OFFER_CANCELLED, PRIVATE_MESSAGE, RECEIVED_ICE_CANDIDATE_FROM_SERVER, ROOM_ID_NONE, 
    UPDATE_CUSTOM_GAME_ROOM, UPDATE_ROOMS, USER_JOINED, USER_LEFT } from "../serverApplication/utils/constants";
import { CallRejectedError } from "../serverApplication/errors/CallRejectedError";

export interface MultiplexContextProvider {
    connectMultiplexSockets: (namespaces: Namespace[]) => void;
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

/**
 * This provider handles the connection/disconnection of the namespaces (except the main namespace "/", see SocketContext) and related interactions.
 * A Namespace is a communication channel that allows you to split the logic of your application over a single shared 
 * connection (also called "multiplexing").
 */
export function MultiplexProvider({ children }: { children: ReactNode }): ReactElement {
    const [incomingCall, setIncomingCall] = useState<boolean>(false);
    const [isCalling, setIsCalling] = useState<boolean>(false);
    const [activeCall, setActiveCall] = useState<boolean>(false);
    const [isAnswering, setIsAnswering] = useState<boolean>(false);
    const answeringFromRef = useRef<string>('');        // The caller being answered. A ref, because the socket handlers cannot read fresh state
    const [offers, setOffers] = useState<Offer[]>([]);
    const [remoteUsername, setRemoteUsername] = useState<string>('');
    const [callError, setCallError] = useState<string>('');
    const dmDroppedRef = useRef<boolean>(false);        // The DM socket dropped unexpectedly and the server may still hold this user's call
    const { setRoomParticipants, changeNamespace, changeSelectedRoom } = useRoom();

    // The notice disappears by itself, so it is never stale when the user returns to the conversation later.
    useEffect(() => {
        if (!callError) {
            return;
        }

        const timeout = setTimeout(() => setCallError(''), 6000);
        return () => clearTimeout(timeout);
    }, [callError]);

    // webRtcService reports a media connection that failed or never came up (the sockets can still be fine). Registered once: the handler
    // only uses module state and state setters, so it does not go stale.
    useEffect(() => {
        setConnectionFailedHandler(onConnectionFailed);
        return () => setConnectionFailedHandler(null);
    }, []);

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
     * A multiplex socket is created for each namespace.
     */
    function connectMultiplexSockets(namespaces: Namespace[]): void {
        if (multiplexSockets.length === 0) {
            namespaces.forEach((namespace: Namespace) => {
                multiplexSockets[namespace.id] = createMultiplexSocket(namespace);      // Indexed by namespace ID, not by list position
            });
        } else {
            multiplexSockets.forEach((socket: Socket) => {
                socket.connect();
            });
        }
    }

    /**
     * Create a connected socket (for multiplexing) for the supplied namespace.
     */
    function createMultiplexSocket(namespace: Namespace): Socket {
        // The auth callback runs on every (re)connect, so it always sends the latest token.
        const socket = io(namespace.endpoint, { auth: (cb) => cb({ token: session.token }) });
        socket.connect();
        socket.on(CHAT_MESSAGE, (message: Message) => onChatMessage(message, namespace.id));        // A closure per socket
        socket.on(PRIVATE_MESSAGE, onPrivateMessage);
        socket.on(MISSED_MESSAGES, (messages: Message[]) => onMissedMessages(messages, namespace.id));
        socket.on(USER_JOINED, onUserJoined);
        socket.on(USER_LEFT, onUserLeft);
        socket.on(UPDATE_ROOMS, onUpdateRooms);
        socket.on(UPDATE_CUSTOM_GAME_ROOM, onUpdateCustomGameRoom);

        if (namespace.id === NAMESPACE_ID_DM) {
            socket.on(NEW_OFFER_AWAITING, onNewOfferAwaiting);
            socket.on(NEW_OFFER_CANCELLED, onNewOfferCancelled);
            socket.on(DENY_CALL, onDeniedCall);
            socket.on(ANSWER_RESPONSE, onAnswerResponse);
            socket.on(RECEIVED_ICE_CANDIDATE_FROM_SERVER, onReceivedIceCandidateFromServer);
            socket.on(END_CALL, onCallEnded);
            socket.on("disconnect", onDmDisconnect);
            socket.on("connect", onDmConnect);
        }

        return socket;
    }

    /**
     * The other party hung up (or lost the connection).
     */
    function onCallEnded(): void {
        closeVideoCall();
        answeringFromRef.current = '';
        setIsAnswering(false);
        setIncomingCall(false);
        setActiveCall(false);
        setIsCalling(false);
        setOffers([]);
        setRemoteUsername('');
    }

    /**
     * The media connection of the call failed or never came up, while the sockets are still connected. Without this the call would stay on
     * "In a call" for ever, and the server would keep both users as "in a call". END_CALL makes the server tell the other party and clear
     * the "in a call" status of both users, like a hangup. This function only uses module state and state setters (see the effect that
     * registers it).
     */
    function onConnectionFailed(): void {
        multiplexSockets[NAMESPACE_ID_DM].emit(END_CALL);
        onCallEnded();
        setCallError("The connection to the other user failed, so the call ended.");
    }

    /**
     * The DM socket dropped (lost connection, server restart, ...). The server ends the call of a user whose DM socket is gone, but it only
     * tells the other party, so this side must clean up by itself: release the camera and microphone and dismiss an incoming call that
     * can no longer be answered. Not for a socket this client closed itself (logout): disconnectMultiplexSockets has already cleaned up.
     */
    function onDmDisconnect(reason: string): void {
        if (reason === "io client disconnect") {
            return;
        }

        dmDroppedRef.current = true;
        if (hasActiveCall()) {
            setCallError("The connection was lost, so the call ended.");
        }

        onCallEnded();
    }

    /**
     * After a drop the server may still count this user as being in a call: if the dropped connection has not timed out yet, the server sees
     * the new DM socket and treats the old one as a leftover that must not end the call. Ending the call here tells the other party
     * and clears the "in a call" status. It is harmless if the server has already ended the call.
     */
    function onDmConnect(): void {
        if (dmDroppedRef.current) {
            dmDroppedRef.current = false;
            multiplexSockets[NAMESPACE_ID_DM].emit(END_CALL);
        }
    }

    /**
     * Add the user as a member of the joined room. Update participants if joined room is the client's selected room.
     */
    function onUserJoined(roomID: string, userID: string, namespaceID: number): void {
        addUserToRoom(roomID, userID, namespaceID);
        if (isSelectedRoom(roomID)) {
            setRoomParticipants(getUsersInSelectedRoom());
        }
    }

    /**
     * Update participants in room when a user leaves.
     */
    function onUserLeft(roomID: string, userID: string, namespaceID: number): void {
        removeUserFromRoom(roomID, userID, namespaceID);
        updateUI(namespaceID);
    }

    /**
     * Update list of private conversations when first message is received from a new user, or update list of game rooms 
     * when a new room has been created (since created Game rooms are visible to all users).
     */
    function onUpdateRooms(room: Room): void {
        saveRoom(room);
        updateUI(room.namespaceId);
    }

    /**
     * Updates the UI with new data when an event occurs.
     */
    function updateUI(namespaceID: number): void {
        if (isSelectedNamespace(namespaceID)) {
            changeNamespace(namespaceID);                          // Update the list of rooms in the UI
            if (!isSelectedRoom(ROOM_ID_NONE)) {
                setRoomParticipants(getUsersInSelectedRoom());      // Update list of room members in the UI since a room is selected
            }
        }
    }

    /**
     * Client that joins a game room created by another client receives the room here containing the room history etc.
     */
    function onUpdateCustomGameRoom(room: Room): void {
        removeRoom(room.id, room.namespaceId);
        saveRoom(room);
        if (isSelectedRoom(room.id)) {
            // Update chat room in the UI
            changeSelectedRoom(JSON.parse(JSON.stringify(getSelectedRoom())));
        }
    }

    /**
     * The message is stored in the namespace of the socket that received it. The room is only re-rendered if the user is
     * active in it; other rooms show their unread count next time the list renders.
     */
    function onChatMessage(message: Message, namespaceID: number): void {
        saveMessage(message, namespaceID);

        if (isSelectedRoom(message.to)) {
            changeSelectedRoom(JSON.parse(JSON.stringify(getSelectedRoom())));
        } else {
            updateUI(namespaceID);          // Only redraws if that namespace is the visible one
        }
    }

    /**
     * The room is only updated with the incoming message if the user is active in that room. Otherwise, the user
     * will get the message history later when changing to that room.
     */
    function onPrivateMessage(message: Message): void {
        saveConversationMessage(message);
        if (isSelectedRoom(message.to) || isSelectedRoom(message.from)) {
            changeSelectedRoom(JSON.parse(JSON.stringify(getSelectedRoom())));
        } else if (isSelectedNamespace(NAMESPACE_ID_DM)) {
            changeNamespace(NAMESPACE_ID_DM);          // Update list of rooms in namespace "DMs" (id 1) in case of new room
        }
    }

    /**
     * Messages sent after the initial data was loaded, before this socket could receive them. Known ones are skipped when saved.
     */
    function onMissedMessages(messages: Message[], namespaceID: number): void {
        messages.forEach((message: Message) => namespaceID === NAMESPACE_ID_DM ? saveConversationMessage(message) : saveMessage(message, namespaceID));

        if (isSelectedNamespace(namespaceID)) {
            const room: Room | undefined = getSelectedRoom();
            if (room) {
                changeSelectedRoom(JSON.parse(JSON.stringify(room)));
            } else {
                changeNamespace(namespaceID);
            }
        }
    }

    /**
     * Disconnects all multiplex sockets. A call in progress ends first: the other user is told, and the camera and
     * microphone are released. This function only uses module state and state setters, so it is safe to call from the
     * socket handlers that were registered at the first render.
     */
    function disconnectMultiplexSockets(): void {
        const dmSocket: Socket | undefined = multiplexSockets[NAMESPACE_ID_DM];
        if (hasActiveCall() && dmSocket?.connected) {
            dmSocket.emit(END_CALL);
        }

        closeVideoCall();
        answeringFromRef.current = '';
        setIsAnswering(false);
        setIncomingCall(false);
        setActiveCall(false);
        setIsCalling(false);
        setOffers([]);
        setRemoteUsername('');

        multiplexSockets.forEach((socket: Socket) => {
            if (socket.connected) {
                socket.disconnect();
            }
        });
    }

    /**
     * Answer an offer (an invitation for a WebRTC call) by sending back an answer accepting the offer for a call.
     * If the call cannot be set up (e.g., the user denies access to the microphone/camera) the offer is denied,
     * so the caller does not keep ringing.
     */
    async function answerCall(): Promise<void> {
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
                    : "Could not answer the call. Check that the browser may use your microphone and camera."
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
    }

    /**
     * Deny an incoming call (i.e., a user chooses to not answer an incoming call). Inform the offerer (remote username) that the call was denied.
     */
    function denyCall(): void {
        const offer: Offer | undefined = offers[0];
        setIncomingCall(false);
        setOffers([]);
        setRemoteUsername('');
        if (offer) {
            multiplexSockets[NAMESPACE_ID_DM].emit(DENY_CALL, offer.offererUserName);
        }
    }

    /**
     * Initiate a WebRTC call by creating and sending an offer to calleeUsername. The WebRTC call can either be a video call or an audio call.
     * The callee is remembered so the offer can be cancelled correctly even if the user selects another conversation while it rings.
     */
    function initiateCall(callerUsername: string, calleeUsername: string, video: boolean): void {
        setCallError('');
        setRemoteUsername(calleeUsername);
        setIsCalling(true);

        call(callerUsername, calleeUsername, video).catch((error: unknown) => {
            console.log(error);             // call() has already released the media devices
            setCallError(
                error instanceof CallRejectedError
                    ? error.message
                    : "Could not start the call. Check that the browser may use your microphone and camera."
            );
            setIsCalling(false);
            setRemoteUsername('');
        });
    }

    /**
     * End an ongoing call.
     */
    function hangup(username: string): void {
        closeVideoCall();
        answeringFromRef.current = '';
        setIsAnswering(false);
        setIncomingCall(false);
        setActiveCall(false);
        setIsCalling(false);
        setOffers([]);
        multiplexSockets[NAMESPACE_ID_DM].emit(END_CALL, username);
        setRemoteUsername('');
    }

    /**
     * Withdraw the call offer you initiated. The offer is cancelled for the user who was called, not for the selected conversation.
     */
    function cancelOffer(): void {
        const callee: string = remoteUsername;
        closeVideoCall();
        setIsCalling(false);
        setOffers([]);
        multiplexSockets[NAMESPACE_ID_DM].emit(NEW_OFFER_CANCELLED, callee);
        setRemoteUsername('');
    }

    /**
     * You received an offer for a WebRTC call. You then choose if you want to answer the call or deny it.
     */
    function onNewOfferAwaiting(offer: Offer): void {
        setIncomingCall(true);
        setOffers([...offers, offer]);
        setRemoteUsername(offer.offererUserName);
    }

    /**
     * The user who created the offer (callerUsername) cancelled the offer before you answered the offer.
     */
    function onNewOfferCancelled(callerUsername: string): void {
        setCallError(`${callerUsername} cancelled the call.`);
        if (answeringFromRef.current === callerUsername) {
            closeVideoCall();                       // Stops the answer that is being set up
            answeringFromRef.current = '';
            setIsAnswering(false);
        }
        const remainingOffers: Offer[] = offers.filter((offer: Offer) => offer.offererUserName !== callerUsername);
        setOffers([...remainingOffers]);
        setRemoteUsername('');
        setIncomingCall(false);
    }

    /**
     * You get an answer from another user when it was you who created the offer (initiated the call) for that user.
     */
    function onAnswerResponse(answer: Offer): void {
        if (!hasActiveCall()) {
            // This client already gave up on the call (ring timeout, cancel or an error) while the answer was on its way. The server
            // now counts the call as answered, so end it: otherwise the callee would stay in a call with nobody on the other end.
            multiplexSockets[NAMESPACE_ID_DM].emit(END_CALL);
            return;
        }

        void addAnswer(answer);             // Never rejects: if the answer cannot be applied, the connection-failed handler ends the call
        setRemoteUsername(answer.answererUserName)
        setActiveCall(true);
    }

    /**
     * The remote user denied the call you initiated.
     */
    function onDeniedCall(calleeUsername: string): void {
        setCallError(`${calleeUsername} declined the call.`);
        setOffers([]);
        setRemoteUsername('');
        closeVideoCall();
        setIsCalling(false);
    }

    function onReceivedIceCandidateFromServer(iceCandidate: RTCIceCandidate): void {
        addNewIceCandidate(iceCandidate);
    }

    return (
        <MultiplexContext.Provider value={{ incomingCall, callError, activeCall, isCalling, isAnswering, remoteUsername, connectMultiplexSockets, disconnectMultiplexSockets, cancelOffer, answerCall, denyCall, initiateCall, hangup }}>
            { children }
        </MultiplexContext.Provider>
    );
}