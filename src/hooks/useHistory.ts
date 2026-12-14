import { useCallback, useEffect, useRef, useState } from "react";
import { fetchHistory } from "../clientApplication/services/historyService";
import { useCurrentUser } from "./useChat";
import { isCommonRoom, NAMESPACE_ID_DM } from "../serverApplication/utils/constants";
import type { ActionState, Room } from "../types";

/**
 * Fetches the newest messages of the open room, and older ones on request. A game room is only fetched once the user is a member: while it
 * is being joined the server would refuse.
 */
export function useHistory(room: Room | undefined): { isLoading: boolean, error: string, loadMore: () => void } {
    const [isLoading, setIsLoading] = useState<boolean>(false);
    const [error, setError] = useState<string>('');
    const loading = useRef<boolean>(false);                 // Synchronous guard against fetching a page twice
    const userID: string = useCurrentUser().id;

    const roomID: string | undefined = room?.id;
    const namespaceID: number | undefined = room?.namespaceId;
    const isLoaded: boolean = room?.historyLoaded === true;
    const before: number | undefined = room?.oldestLoaded;
    const canRead: boolean = !!room && (room.namespaceId === NAMESPACE_ID_DM || isCommonRoom(room.name) || room.members.includes(userID));

    const load = useCallback(async (from?: number): Promise<void> => {
        if (roomID === undefined || namespaceID === undefined || loading.current) {
            return;
        }

        loading.current = true;
        setIsLoading(true);
        setError('');
        const result: ActionState = await fetchHistory(roomID, namespaceID, from);
        loading.current = false;
        setIsLoading(false);
        setError(result.success ? '' : result.message);
    }, [roomID, namespaceID]);

    useEffect(() => {
        if (canRead && !isLoaded) {
            void load();
        }
    }, [canRead, isLoaded, load]);

    const loadMore = useCallback((): void => { void load(isLoaded ? before : undefined); }, [load, isLoaded, before]);

    return { isLoading, error, loadMore };
}
