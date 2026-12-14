import mongoose from 'mongoose';
import Membership from '../schemas/membershipSchema.ts';
import type { Room } from '../../types';
import { isCommonRoom } from '../utils/constants';
import { assertString } from '../utils/validate';

/** Adding a member twice changes nothing. */
export async function addMembership(roomID: string, userID: string): Promise<void> {
    assertString(roomID, "roomID");
    assertString(userID, "userID");
    try {
        await Membership.updateOne({ roomId: roomID, userId: userID }, { $setOnInsert: { roomId: roomID, userId: userID } }, { upsert: true });
    } catch (error) {
        if ((error as { code?: number }).code !== 11000) {          // Added by another request at the same moment
            throw error;
        }
    }
}

export async function removeMembership(roomID: string, userID: string): Promise<void> {
    assertString(roomID, "roomID");
    assertString(userID, "userID");
    await Membership.deleteOne({ roomId: roomID, userId: userID });
}

export async function membershipExists(roomID: string, userID: string): Promise<boolean> {
    assertString(roomID, "roomID");
    assertString(userID, "userID");
    return (await Membership.exists({ roomId: roomID, userId: userID })) !== null;
}

/** The rooms the user has joined (the common rooms are not among them). */
export async function findRoomIdsOfUser(userID: string): Promise<Set<string>> {
    assertString(userID, "userID");
    const memberships = await Membership.find({ userId: userID });
    return new Set<string>(memberships.map((membership) => membership.roomId));
}

/** Fills in the members of the rooms that are not common rooms, with one query. The common rooms keep an empty list. */
export async function withMembers(rooms: Room[]): Promise<Room[]> {
    const ids: string[] = rooms.filter((room: Room) => !isCommonRoom(room.name)).map((room: Room) => room.id);
    const members = new Map<string, string[]>(ids.map((id: string) => [id, []]));
    if (ids.length > 0) {
        for (const { roomId, userId } of await Membership.find({ roomId: mongoose.trusted({ $in: ids }) })) {
            members.get(roomId)?.push(userId);
        }
    }

    return rooms.map((room: Room) => ({ ...room, members: members.get(room.id) ?? [] }));
}
