import mongoose from "mongoose";
import type { Room } from "../../types";
import RoomSchema, { ROOM_NAME_COLLATION } from "../schemas/roomSchema";
import { AppError } from "../errors/AppError";
import { assertString } from "../utils/validate";

/**
 * Add a newly created room, if it does not already exist. A private Game Room has a password that is stored as a hash.
 *
 * @param room      the room to be persisted
 * @returns         the room with its new ID
 */
export async function saveRoom(room: Room, password: string): Promise<Room> {
    assertString(room.name, "room.name");
    const exists = await RoomSchema.exists({ name: room.name }).collation(ROOM_NAME_COLLATION);        // Ignores case, like the unique index
    if (!exists) {
        const result = await RoomSchema.create({
            name: room.name,
            namespaceId: room.namespaceId,
            private: room.private,
            password
        });

        return mapDatabaseRoom(result);
    }

    throw new AppError(`A room with the name ${room.name} already exists.`, 400);
}

/**
 * Deletes a room (found by ID). Used to undo the creation of a room whose creator could not be added to it.
 */
export async function deleteRoom(roomID: string): Promise<void> {
    assertString(roomID, "roomID");
    await RoomSchema.deleteOne({ _id: roomID });
}

/** Records that a message was sent in the room. */
export async function touchRoomMessage(roomID: string, date: number): Promise<void> {
    assertString(roomID, "roomID");
    await RoomSchema.updateOne({ _id: roomID }, { $max: { lastMessageAt: date } });
}

/** Records that the members of a room changed. */
export async function touchRoom(roomID: string): Promise<void> {
    assertString(roomID, "roomID");
    await RoomSchema.updateOne({ _id: roomID }, { changedAt: Date.now() });
}

export async function getRoomsChangedSince(namespaceId: number, since: number): Promise<Room[]> {
    const rooms = await RoomSchema.find({ namespaceId, changedAt: mongoose.trusted({ $gte: since }) });
    return rooms.map(mapDatabaseRoom);
}

export async function getRoomByID(roomID: string): Promise<Room> {
    assertString(roomID, "roomID");
    const room: Room | null = await RoomSchema.findById(roomID);

    if (room) {
        return mapDatabaseRoom(room);
    }

    throw new AppError(`No room with ID ${roomID} found`, 404);
}

export async function getHashedPasswordForRoomName(roomName: string): Promise<string> {
    assertString(roomName, "roomName");
    return (await RoomSchema.findOne({name: roomName}))?.password ?? "";
}

export async function getRoomsInNamespace(namespaceId: number): Promise<Room[]> {
    const mappedRooms: Room[] = [];
    const rooms = await RoomSchema.find({ namespaceId });

    for (let i = 0; i < rooms.length; i++) {
        mappedRooms.push(mapDatabaseRoom(rooms[i]));
    }

    return mappedRooms;
}

/**
 * Map a database room object to a Room object used by the chat application.
 */
function mapDatabaseRoom(room: any): Room {
    return {
        id: room.id.toString(),
        name: room.name,
        namespaceId: room.namespaceId,
        private: room.private,
        members: [],            // Stored separately, see membershipDAO
        history: [],
        lastMessageAt: room.lastMessageAt ?? 0
    }
}