import { createContext, type ReactElement, type ReactNode, useRef, useState } from "react";
import type { Message, Room, ChatUser, ActionState } from "../types";
import { multiplexSockets } from "../socket-client";
import { useUser } from "../hooks";
import { getUsersInRoom } from "../clientApplication/services/userService";
import { isSelectedNamespace, setSelectedNamespaceId } from "../clientApplication/services/namespaceService";
import { clearSelectedRoom, getRoom, getSelectedRoom, isMember, isSelectedRoom, saveRoom, setSelectedRoomId } from "../clientApplication/services/roomService";
import { CHANGE_ROOM, CHAT_MESSAGE, CREATE_ROOM, LEAVE_ROOM, NAMESPACE_ID_DM, NAMESPACE_ID_GAMES, PRIVATE_MESSAGE, ROOM_ID_NONE } from "../serverApplication/utils/constants";

export interface RoomContextProvider {
    selectedRoom: Room | undefined;
    roomParticipants: ChatUser[];
    roomError: string;              // Why the last join or leave of a game room failed
    sendMessage: (text: string) => Promise<ActionState>;
    changeRoom: (room: Room) => void;
    leaveRoom: (room: Room) => void;
    setRoomParticipants: (participants: ChatUser[]) => void;
    changeNamespace: (namespaceID: number) => void;
    changeSelectedRoom: (room: Room | undefined) => void;
    createPrivateRoom: (recipient: ChatUser) => Promise<ActionState>;
    createGameRoom: (roomName: string, privateRoom: boolean, password: string) => Promise<ActionState>;
    joinPrivateRoom: (room: Room, password: string) => Promise<ActionState>;
}

/**
 * An ID that is unique among the messages of one sender.
 */
function newClientId(): string {
    return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export const RoomContext = createContext<RoomContextProvider | undefined>(undefined);

/**
 * Keep track of selected room and its namespace. Each room belongs to a namespace. This provider sends namespace data to the socket server 
 * while MultiplexProvider receives namespace data from the socket server.
 */
export function RoomProvider({ children }: { children: ReactNode }): ReactElement {
    const [selectedRoom, setSelectedRoom] = useState<Room | undefined>(getSelectedRoom());
    const [roomParticipants, setRoomParticipants] = useState<ChatUser[]>([]);
    const unansweredSend = useRef<{ roomId: string, text: string, clientId: string } | undefined>(undefined);       // The last send that got no answer
    const { user } = useUser();
    const [roomError, setRoomError] = useState<string>('');
    
    /**
     * Keep track of which room is currently selected. A room may be undefined if no room is selected.
     */
    function changeSelectedRoom(room: Room | undefined): void {
        setSelectedRoomId(room ? room.id : ROOM_ID_NONE);
        setSelectedRoom((_oldRoom: Room | undefined) => room);
    }

    /**
     * Change the selected namespace. The selected room is cleared and the user must choose a room in the new namespace. There are no room participants
     * when no room is selected.
     */
    function changeNamespace(namespaceID: number): void {
        if (!isSelectedNamespace(namespaceID)) {   // Clear selected room if changing to a different namespace
            setRoomError('');
            clearSelectedRoom();
            setSelectedRoom(getSelectedRoom());     // Set undefined as selected room meaning no room is selected
        }

        setSelectedNamespaceId(namespaceID)
        setRoomParticipants([]);                                // No room is selected so no room members are shown
    }

    /**
     * When user clicks on another room (than the current room), this function is invoked to change the selected room and retrieve the room history.
     */
    function changeRoom(room: Room): void {
        if (!isSelectedRoom(room.id)) {
            setRoomError('');
            if (room.namespaceId !== NAMESPACE_ID_DM) {                 // The DM socket has no handler for it: a conversation needs no joining
                if (room.namespaceId === NAMESPACE_ID_GAMES && !isMember(user.id, room.id)) {
                    void joinPublicRoom(room);          // The server may refuse a new member
                } else {
                    multiplexSockets[room.namespaceId].emit(CHANGE_ROOM, room.id);
                }
            }
            setRoomParticipants(getUsersInRoom(room.id, room.namespaceId));
            changeSelectedRoom(getRoom(room.id, room.namespaceId));
        }
    }

    /**
     * Join a public game room that the user is not a member of. The room is shown at once, and closed again if the join fails.
     */
    async function joinPublicRoom(room: Room): Promise<void> {
        let response: ActionState;
        try {
            response = await multiplexSockets[room.namespaceId].timeout(5000).emitWithAck(CHANGE_ROOM, room.id, "");
        } catch {
            response = { success: false, message: "The room was not joined: the server did not respond." };
        }

        if (!response.success) {
            setRoomError(response.message);
            if (isSelectedRoom(room.id)) {
                changeSelectedRoom(undefined);
                setRoomParticipants([]);
            }
        }
    }

    /**
     * When the client leaves a room the selected room is set to undefined (if the user leaves the currently selected room) 
     * which forces the client to select another room.
     */
    async function leaveRoom(room: Room): Promise<void> {
        setRoomError('');
        let response: ActionState;
        try {
            response = await multiplexSockets[room.namespaceId].timeout(5000).emitWithAck(LEAVE_ROOM, room.id);
        } catch {
            response = { success: false, message: "The server did not respond, so you may still be in the room." };
        }

        if (!response.success) {
            setRoomError(response.message);
            return;
        }
        if (isSelectedRoom(room.id)) {      // Do not clear selected room if user leaves another room than the currently active.
            clearSelectedRoom();
            setSelectedRoom(getSelectedRoom());
            setRoomParticipants([]);
        }
    }

    /**
     * Create a new private room in the "DMs" namespace (id 1). Never rejects: resolves with the outcome, so the caller can decide what to do
     * when the conversation could not be opened. No answer within 5 seconds counts as a failure (e.g., the connection dropped, or the server
     * ignored the event because it was sent too fast); without the timeout the promise would never settle.
     */
    async function createPrivateRoom(recipient: ChatUser): Promise<ActionState> {
        let response: { room?: Room | null } | undefined;

        try {
            response = await multiplexSockets[NAMESPACE_ID_DM].timeout(5000).emitWithAck(CREATE_ROOM, recipient.id);
        } catch {
            return { success: false, message: "The conversation could not be opened: the server did not respond." };
        }

        if (!response?.room) {
            return { success: false, message: "The conversation could not be opened." };
        }

        // The namespace changes only now that the conversation exists, and together with the room: changeNamespace clears the room that was
        // selected in another namespace (a no-op when DMs is already selected). Switching earlier would leave the old room selected in the
        // wrong namespace while waiting for the server, or for good if the server never answers.
        saveRoom(response.room);
        changeNamespace(NAMESPACE_ID_DM);
        changeSelectedRoom(response.room);
        setRoomParticipants([]);

        return { success: true, message: "" };
    }

    /**
     * Create a new room in the "Games" namespace (id 2). The room ID is not set because the room will get a unique ID on the server when persisted.
     * Resolves with the server's answer, so the caller can show why the room was not created (e.g., the name is taken). The new room itself
     * arrives through the UPDATE_ROOMS event. No answer within 5 seconds counts as a failure.
     */
    async function createGameRoom(roomName: string, isPrivateRoom: boolean, password: string): Promise<ActionState> {
        const room: Room = {id: "", name: roomName, namespaceId: NAMESPACE_ID_GAMES, private: isPrivateRoom, members: [], history: []};

        try {
            return await multiplexSockets[NAMESPACE_ID_GAMES].timeout(5000).emitWithAck(CREATE_ROOM, room, password);
        } catch {
            return { success: false, message: "The room was not created: the server did not respond." };
        }
    }

    /**
     * Send a message to the server. The server will forward the message to all room members. Private messages always have namespace 1.
     * Resolves with the server's answer, so the caller can keep the text and show the reason when the message was not accepted. No answer
     * within 5 seconds counts as a failure too (e.g., the connection dropped, or the server ignored the event because it was sent too fast).
     */
    async function sendMessage(text: string): Promise<ActionState> {
        if (!selectedRoom) {
            return { success: false, message: "No room is selected." };
        }

        const isDirectMessage = isSelectedNamespace(NAMESPACE_ID_DM);
        const message: Message = {text, from: user.id, to: selectedRoom.id, date: Date.now(), public: !isDirectMessage};
        const socket = multiplexSockets[isDirectMessage ? NAMESPACE_ID_DM : selectedRoom.namespaceId];

        // No answer does not mean that the message was not saved. When the same text is sent again to the same room, it keeps its ID, and the
        // server stores a message with an ID it has seen only once. An answer (accepted or refused) settles the attempt.
        const unanswered = unansweredSend.current;
        const clientId: string = unanswered && unanswered.roomId === message.to && unanswered.text === text ? unanswered.clientId : newClientId();
        unansweredSend.current = { roomId: message.to, text, clientId };

        try {
            const response: ActionState = await socket.timeout(5000).emitWithAck(isDirectMessage ? PRIVATE_MESSAGE : CHAT_MESSAGE, { ...message, clientId });
            unansweredSend.current = undefined;
            return response;
        } catch {
            return { success: false, message: "The message was not sent: the server did not respond." };
        }
    }

    async function joinPrivateRoom(room: Room, password: string): Promise<ActionState> {
        try {
            const response: ActionState = await multiplexSockets[room.namespaceId].timeout(5000).emitWithAck(CHANGE_ROOM, room.id, password);
            if (response.success) {
                setRoomParticipants(getUsersInRoom(room.id, room.namespaceId));
                changeSelectedRoom(getRoom(room.id, room.namespaceId));
            }
            return response;
        } catch {
            return { success: false, message: "The server did not respond." };
        }
    }

    return (
        <RoomContext.Provider value={{ selectedRoom, roomParticipants, roomError, createGameRoom, createPrivateRoom, sendMessage, joinPrivateRoom, changeRoom, leaveRoom, changeSelectedRoom, setRoomParticipants, changeNamespace }}>
            { children }
        </RoomContext.Provider>
    );
}