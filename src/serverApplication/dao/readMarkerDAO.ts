import ReadMarker from '../schemas/readMarkerSchema';
import { assertString } from '../utils/validate';

/** When the user last read each room, for the rooms that have a marker. */
export async function getReadMarkers(userID: string): Promise<Map<string, number>> {
    assertString(userID, "userID");
    const markers = await ReadMarker.find({ userId: userID });
    return new Map<string, number>(markers.map((marker) => [marker.roomId, marker.readAt]));
}

/**
 * Gives the rooms that have no marker one, read up to `readAt`. A room the user has never opened would otherwise start again from "now" at
 * every sign-in. Markers that exist are not changed.
 */
export async function createReadMarkers(userID: string, roomIDs: string[], readAt: number): Promise<void> {
    assertString(userID, "userID");
    if (roomIDs.length === 0) {
        return;
    }

    try {
        await ReadMarker.bulkWrite(roomIDs.map((roomId: string) => ({
            updateOne: { filter: { userId: userID, roomId }, update: { $setOnInsert: { readAt } }, upsert: true }
        })), { ordered: false });
    } catch (error) {
        if ((error as { code?: number }).code !== 11000) {          // Created by another request at the same moment
            throw error;
        }
    }
}

export async function markRoomRead(userID: string, roomID: string, readAt: number): Promise<void> {
    assertString(userID, "userID");
    assertString(roomID, "roomID");
    try {
        await ReadMarker.updateOne({ userId: userID, roomId: roomID }, { $max: { readAt } }, { upsert: true });
    } catch (error) {
        if ((error as { code?: number }).code !== 11000) {
            throw error;
        }
        await ReadMarker.updateOne({ userId: userID, roomId: roomID }, { $max: { readAt } });
    }
}
