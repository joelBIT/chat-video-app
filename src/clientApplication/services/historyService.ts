import { multiplexSockets } from "../../socket-client";
import { saveHistoryPage, saveUnreadCounts, unreadMarkers } from "../stores/chatStore";
import { GET_HISTORY, GET_UNREAD, NAMESPACE_ID_DM } from "../../serverApplication/utils/constants";
import type { ActionState, HistoryPage, Namespace, UnreadCounts } from "../../types";

/** Fetches a page of a room's messages into the store: the newest ones, or those from `before` back. Never rejects. */
export async function fetchHistory(roomID: string, namespaceID: number, before?: number): Promise<ActionState> {
    try {
        const page: HistoryPage = await multiplexSockets[namespaceID].timeout(10000).emitWithAck(GET_HISTORY, roomID, before ?? null);
        if (page.success) {
            saveHistoryPage(roomID, namespaceID, page);
        }
        return page;
    } catch {
        return { success: false, message: "The messages could not be loaded: the server did not respond." };
    }
}

/** Gets the unread counts for the rooms whose messages have not been fetched. A failure only means missing badges. */
export function fetchUnreadCounts(namespaces: Namespace[]): void {
    for (const { id } of namespaces) {
        if (id === NAMESPACE_ID_DM) {
            continue;               // The conversations came with their counts
        }

        const markers: Record<string, number> = unreadMarkers(id);
        if (Object.keys(markers).length === 0) {
            continue;
        }

        multiplexSockets[id].timeout(30000).emitWithAck(GET_UNREAD, markers)
            .then((counts: UnreadCounts) => saveUnreadCounts(id, markers, counts))
            .catch((error: unknown) => console.log(error));
    }
}
