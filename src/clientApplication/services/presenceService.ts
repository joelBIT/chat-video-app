import { socket } from "../../socket-client";
import { chatStore, saveUsers, selectSelectedRoom, type ChatState } from "../stores/chatStore";
import { isCommonRoom, NAMESPACE_ID_DM, NAMESPACES, SYNC, WATCH_USERS } from "../../serverApplication/utils/constants";
import type { ChatUser, Namespace } from "../../types";

const SEND_DELAY_MS = 200;          // Collects quick changes (clicking through rooms) into one request
const RETRY_MS = 5_000;

/** The users whose status this client can show: the members of the open room and the other users of the conversations. */
function visibleUsers(state: ChatState): string[] {
    const room = selectSelectedRoom(state);
    const ids = new Set<string>(room && isCommonRoom(room.name) ? Object.keys(state.users) : room?.members);       // Everybody is in a common room
    state.namespaces.find((namespace: Namespace) => namespace.id === NAMESPACE_ID_DM)?.rooms.forEach((room) => ids.add(room.id));
    ids.delete(state.currentUserId);            // The server always tells a user about itself

    return [...ids].sort();
}

/**
 * Keeps the server informed about whom to send status changes of, whenever what is shown changes, and after each (re)connect.
 *
 * @returns     a function that stops this
 */
export function startPresence(): () => void {
    let sent: string = "";                  // What the server has been asked to watch on this connection
    let timer: ReturnType<typeof setTimeout> | undefined;

    function schedule(delay: number = SEND_DELAY_MS): void {
        timer ??= setTimeout(() => void send(), delay);
    }

    async function send(): Promise<void> {
        timer = undefined;
        const state: ChatState = chatStore.getState();
        const ids: string[] = visibleUsers(state);
        const key: string = ids.join();
        if (!state.currentUserId || !socket.connected || key === sent) {
            return;
        }

        sent = key;
        try {
            const users: ChatUser[] = await socket.timeout(10000).emitWithAck(WATCH_USERS, ids);
            if (chatStore.getState().currentUserId === state.currentUserId) {        // Not after a sign out
                saveUsers(users);
            }
        } catch (error) {
            console.log(error);
            sent = "";
            schedule(RETRY_MS);
        }
    }

    function onData(): void {
        sent = "";                  // A new connection watches nobody yet
        schedule();
    }

    const unsubscribe = chatStore.subscribe(() => schedule());
    socket.on(NAMESPACES, onData);
    socket.on(SYNC, onData);

    return () => {
        unsubscribe();
        socket.off(NAMESPACES, onData);
        socket.off(SYNC, onData);
        clearTimeout(timer);
    };
}
