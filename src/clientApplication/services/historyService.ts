import { multiplexSockets } from "../../socket-client";
import { saveHistoryPage } from "../stores/chatStore";
import { GET_HISTORY } from "../../serverApplication/utils/constants";
import type { ActionState, HistoryPage } from "../../types";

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
