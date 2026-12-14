import Namespace from "../schemas/namespaceSchema";
import Room from "../schemas/roomSchema";
import User from "../schemas/userSchema";
import Membership from "../schemas/membershipSchema.ts";
import { NAMESPACE_DM_ENDPOINT, NAMESPACE_GAMES_ENDPOINT, NAMESPACE_HOME_ENDPOINT, NAMESPACE_ID_DM, NAMESPACE_ID_GAMES, NAMESPACE_ID_HOME, ROOM_NAME_ANNOUNCEMENTS, ROOM_NAME_GENERAL, ROOM_NAME_LOBBY, ROOM_NAME_SUPPORT, isCommonRoom } from "./constants";





/********************************************************************************************************
 * This file contains functions (interacting with the database) that are executed on server startup. *
 ********************************************************************************************************/




/**
 * Create the 3 common namespaces and the 4 common rooms if they do not exist.
 */
export async function createDatabaseCollections(): Promise<void> {
    await Membership.createIndexes();           // Before anything is added: the unique index keeps a member from being stored twice
    await moveRoomMembers();

    let exists = await Namespace.exists({ name: 'Home' });
    if (!exists) {
        await Namespace.create({
            _id: NAMESPACE_ID_HOME,
            name: 'Home',
            endpoint: NAMESPACE_HOME_ENDPOINT,
            image: 'home.svg'
        });
    }

    let roomExists = await Room.exists({ name: ROOM_NAME_GENERAL });
    if (!roomExists) {
        await Room.create({
            name: ROOM_NAME_GENERAL,
            namespaceId: NAMESPACE_ID_HOME
        });
    }

    roomExists = await Room.exists({ name: ROOM_NAME_SUPPORT });
    if (!roomExists) {
        await Room.create({
            name: ROOM_NAME_SUPPORT,
            namespaceId: NAMESPACE_ID_HOME
        });
    }

    roomExists = await Room.exists({ name: ROOM_NAME_ANNOUNCEMENTS });
    if (!roomExists) {
        await Room.create({
            name: ROOM_NAME_ANNOUNCEMENTS,
            namespaceId: NAMESPACE_ID_HOME
        });
    }

    exists = await Namespace.exists({ name: 'DMs' });
    if (!exists) {
        await Namespace.create({
            _id: NAMESPACE_ID_DM,
            name: 'DMs',
            endpoint: NAMESPACE_DM_ENDPOINT,
            image: 'dm.svg'
        });
    }

    exists = await Namespace.exists({ name: 'Games' });
    if (!exists) {
        await Namespace.create({
            _id: NAMESPACE_ID_GAMES,
            name: 'Games',
            endpoint: NAMESPACE_GAMES_ENDPOINT,
            image: 'games.svg'
        });
    }

    roomExists = await Room.exists({ name: ROOM_NAME_LOBBY });
    if (!roomExists) {
        await Room.create({
            name: ROOM_NAME_LOBBY,
            namespaceId: NAMESPACE_ID_GAMES
        });
    }
}

/**
 * Older databases keep the members in an array on each room. Moves them to the membership collection (the common rooms need none) and
 * removes the arrays. Does nothing once done, and can be run again if it is interrupted. Uses the driver's collection, because the room
 * schema no longer has the field.
 */
export async function moveRoomMembers(): Promise<void> {
    for await (const room of Room.collection.find({ members: { $exists: true } })) {
        const members: string[] = isCommonRoom(room.name) ? [] : room.members ?? [];
        if (members.length > 0) {
            const roomId: string = room._id.toString();
            await Membership.bulkWrite(members.map((userId: string) => ({
                updateOne: { filter: { roomId, userId }, update: { $setOnInsert: { roomId, userId } }, upsert: true }
            })));
        }

        await Room.collection.updateOne({ _id: room._id }, { $unset: { members: "" } });       // Only after its members are saved
    }
}

/**
 * Set all users as offline and as not 'inCall' if the server restarts for some reason.
 */
export async function setAllUsersAsOffline(): Promise<void> {
    await User.updateMany({}, { online: false, inCall: false });
}