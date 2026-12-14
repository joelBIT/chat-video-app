import { createContext, type ReactElement, type ReactNode, useCallback, useMemo, useRef } from "react";
import type { Message, Room, ChatUser, ActionState } from "../types";
import { multiplexSockets } from "../socket-client";
import { chatStore, clearSelectedRoom, saveRoom, selectNamespace, selectRoom, selectSelectedRoom, setRoomError } from "../clientApplication/stores/chatStore";
import { isCommonRoom, CHANGE_ROOM, CHAT_MESSAGE, CREATE_ROOM, LEAVE_ROOM, NAMESPACE_ID_DM, NAMESPACE_ID_GAMES, PRIVATE_MESSAGE } from "../serverApplication/utils/constants";

/**
 * The actions of the chat. What they act on (the selected room, its participants, the last room error) is not in this context: it is read
 * from the chat store with the hooks in hooks/useChat.ts, so a component that only needs an action does not render when a message arrives.
 * The actions read the current state from the store when they run, never from a render, so they never go stale and keep the same identity.
 */
export interface RoomContextProvider {
    sendMessage: (text: string) => Promise<ActionState>;
    changeRoom: (room: Room) => void;
    leaveRoom: (room: Room) => Promise<void>;
    changeNamespace: (namespaceID: number) => void;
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
 * Sends room and message requests to the socket server, while MultiplexProvider receives the namespace data from the socket server.
 * Each room belongs to a namespace.
 */
export function RoomProvider({ children }: { children: ReactNode }): ReactElement {
    const unansweredSend = useRef<{ roomId: string, text: string, clientId: string } | undefined>(undefined);       // The last send that got no answer

    /**
     * Change the selected namespace. The selected room is cleared and the user must choose a room in the new namespace.
     */
    const changeNamespace = useCallback((namespaceID: number): void => {
        selectNamespace(namespaceID);
    }, []);

    /**
     * Join a public game room that the user is not a member of. The room is shown at once, and closed again if the join fails.
     */
    const joinPublicRoom = useCallback(async (room: Room): Promise<void> => {
        let response: ActionState;
        try {
            response = await multiplexSockets[room.namespaceId].timeout(5000).emitWithAck(CHANGE_ROOM, room.id, "");
        } catch {
            response = { success: false, message: "The room was not joined: the server did not respond." };
        }

        if (!response.success) {
            setRoomError(response.message);
            if (chatStore.getState().selectedRoomId === room.id) {
                clearSelectedRoom();
            }
        }
    }, []);

    /**
     * When user clicks on another room (than the current room), this function is invoked to change the selected room.
     */
    const changeRoom = useCallback((room: Room): void => {
        const state = chatStore.getState();
        if (state.selectedRoomId === room.id) {
            return;
        }

        setRoomError('');
        if (room.namespaceId !== NAMESPACE_ID_DM) {                 // The DM socket has no handler for it: a conversation needs no joining
            if (room.namespaceId === NAMESPACE_ID_GAMES && !isCommonRoom(room.name) && !room.members.includes(state.currentUserId)) {
                void joinPublicRoom(room);          // The server may refuse a new member
            } else {
                multiplexSockets[room.namespaceId].emit(CHANGE_ROOM, room.id);
            }
        }
        selectRoom(room.id);
    }, [joinPublicRoom]);

    /**
     * When the client leaves a room the selected room is cleared (if the user leaves the currently selected room)
     * which forces the client to select another room.
     */
    const leaveRoom = useCallback(async (room: Room): Promise<void> => {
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
        if (chatStore.getState().selectedRoomId === room.id) {      // Do not clear selected room if user leaves another room than the currently active.
            clearSelectedRoom();
        }
    }, []);

    /**
     * Create a new private room in the "DMs" namespace (id 1). Never rejects: resolves with the outcome, so the caller can decide what to do
     * when the conversation could not be opened. No answer within 5 seconds counts as a failure (e.g., the connection dropped, or the server
     * ignored the event because it was sent too fast); without the timeout the promise would never settle.
     */
    const createPrivateRoom = useCallback(async (recipient: ChatUser): Promise<ActionState> => {
        let response: { room?: Room | null } | undefined;

        try {
            response = await multiplexSockets[NAMESPACE_ID_DM].timeout(5000).emitWithAck(CREATE_ROOM, recipient.id);
        } catch {
            return { success: false, message: "The conversation could not be opened: the server did not respond." };
        }

        if (!response?.room) {
            return { success: false, message: "The conversation could not be opened." };
        }

        // The namespace changes only now that the conversation exists, and together with the room: selecting another namespace clears the room
        // that was selected in the old one (a no-op when DMs is already selected). Switching earlier would leave the old room selected in the
        // wrong namespace while waiting for the server, or for good if the server never answers.
        saveRoom(response.room);
        selectNamespace(NAMESPACE_ID_DM);
        selectRoom(response.room.id);

        return { success: true, message: "" };
    }, []);

    /**
     * Create a new room in the "Games" namespace (id 2). The room ID is not set because the room will get a unique ID on the server when persisted.
     * Resolves with the server's answer, so the caller can show why the room was not created (e.g., the name is taken). The new room itself
     * arrives through the UPDATE_ROOMS event. No answer within 5 seconds counts as a failure.
     */
    const createGameRoom = useCallback(async (roomName: string, isPrivateRoom: boolean, password: string): Promise<ActionState> => {
        const room: Room = {id: "", name: roomName, namespaceId: NAMESPACE_ID_GAMES, private: isPrivateRoom, members: [], history: []};

        try {
            return await multiplexSockets[NAMESPACE_ID_GAMES].timeout(5000).emitWithAck(CREATE_ROOM, room, password);
        } catch {
            return { success: false, message: "The room was not created: the server did not respond." };
        }
    }, []);

    /**
     * Send a message to the server. The server will forward the message to all room members. Private messages always have namespace 1.
     * Resolves with the server's answer, so the caller can keep the text and show the reason when the message was not accepted. No answer
     * within 5 seconds counts as a failure too (e.g., the connection dropped, or the server ignored the event because it was sent too fast).
     */
    const sendMessage = useCallback(async (text: string): Promise<ActionState> => {
        const state = chatStore.getState();
        const selectedRoom: Room | undefined = selectSelectedRoom(state);
        if (!selectedRoom) {
            return { success: false, message: "No room is selected." };
        }

        const isDirectMessage: boolean = state.selectedNamespaceId === NAMESPACE_ID_DM;
        const message: Message = {text, from: state.currentUserId, to: selectedRoom.id, date: Date.now(), public: !isDirectMessage};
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
    }, []);

    const joinPrivateRoom = useCallback(async (room: Room, password: string): Promise<ActionState> => {
        try {
            const response: ActionState = await multiplexSockets[room.namespaceId].timeout(5000).emitWithAck(CHANGE_ROOM, room.id, password);
            if (response.success) {
                selectRoom(room.id);
            }
            return response;
        } catch {
            return { success: false, message: "The server did not respond." };
        }
    }, []);

    const value = useMemo<RoomContextProvider>(
        () => ({ createGameRoom, createPrivateRoom, sendMessage, joinPrivateRoom, changeRoom, leaveRoom, changeNamespace }),
        [createGameRoom, createPrivateRoom, sendMessage, joinPrivateRoom, changeRoom, leaveRoom, changeNamespace]
    );

    return (
        <RoomContext.Provider value={value}>
            { children }
        </RoomContext.Provider>
    );
}
