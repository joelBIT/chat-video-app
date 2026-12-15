import { multiplexSockets } from "../../socket-client";
import { chatStore, selectSelectedRoom, type ChatState } from "../stores/chatStore";
import { isCommonRoom, MARK_READ, NAMESPACE_ID_DM } from "../../serverApplication/utils/constants";

/**
 * Tells the server when the user is looking at a room or conversation, so that its unread count starts again from zero: when it is opened,
 * and whenever a message arrives in it while it is open. A lost message only means that the count is too high after the next sign-in.
 */
export function startReadReceipts(): () => void {
    let sent: string = "";

    return chatStore.subscribe(() => {
        const state: ChatState = chatStore.getState();
        const room = selectSelectedRoom(state);
        const isReadable: boolean = !!room && (room.namespaceId === NAMESPACE_ID_DM || isCommonRoom(room.name) || room.members.includes(state.currentUserId));
        if (!room || !isReadable || !state.tabVisible) {
            sent = "";
            return;
        }

        const key: string = `${room.id}:${room.history.reduce((newest: number, message) => Math.max(newest, message.date), 0)}:${room.unread?.count ?? 0}`;
        if (key !== sent) {
            sent = key;
            multiplexSockets[room.namespaceId]?.emit(MARK_READ, room.id);
        }
    });
}
