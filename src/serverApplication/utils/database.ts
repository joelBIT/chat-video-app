import Namespace from "../schemas/namespaceSchema";
import Room from "../schemas/roomSchema";
import User from "../schemas/userSchema";
import Membership from "../schemas/membershipSchema";
import Conversation from "../schemas/conversationSchema";
import ReadMarker from "../schemas/readMarkerSchema";
import { MessageModel } from "../schemas/messageSchema";
import mongoose from "mongoose";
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
    await Conversation.createIndexes();
    await createConversations();
    await ReadMarker.createIndexes();
    await recordRoomActivity();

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
 * Builds the conversations of an older database from its private messages, once. How many messages each user has not seen is taken from the
 * time that user was last active, which is what the client used to do. Safe to run again if it is interrupted.
 */
export async function createConversations(): Promise<void> {
    const migrations = mongoose.connection.collection("migrations");
    if (await migrations.findOne({ _id: "conversations" as unknown as mongoose.Types.ObjectId })) {
        return;
    }

    const pairs = MessageModel.aggregate<{ _id: { from: string, to: string }, last: number }>([
        { $match: { public: false } },
        { $group: { _id: { from: "$from", to: "$to" }, last: { $max: "$date" } } }
    ]).cursor();

    for await (const { _id: { from, to }, last } of pairs) {
        const recipient = await User.findById(to).select("lastActive").catch(() => null);
        const unread: number = await MessageModel.countDocuments({ from, to, public: false, date: mongoose.trusted({ $gt: recipient?.lastActive ?? 0 }) }).limit(100);
        await Conversation.bulkWrite([
            { updateOne: { filter: { userId: from, partnerId: to }, update: { $max: { lastMessageAt: last }, $setOnInsert: { unread: 0 } }, upsert: true } },
            { updateOne: { filter: { userId: to, partnerId: from }, update: { $max: { lastMessageAt: last }, $setOnInsert: { unread } }, upsert: true } }
        ]);
    }

    await migrations.insertOne({ _id: "conversations" as unknown as mongoose.Types.ObjectId, doneAt: Date.now() });
}

/**
 * Older databases do not know when each room last had a message. Finds out from the messages, once.
 */
export async function recordRoomActivity(): Promise<void> {
    const migrations = mongoose.connection.collection("migrations");
    if (await migrations.findOne({ _id: "roomActivity" as unknown as mongoose.Types.ObjectId })) {
        return;
    }

    const rooms = MessageModel.aggregate<{ _id: string, last: number }>([
        { $match: { public: true } },
        { $group: { _id: "$to", last: { $max: "$date" } } }
    ]).cursor();

    for await (const { _id, last } of rooms) {
        if (mongoose.isValidObjectId(_id)) {
            await Room.updateOne({ _id }, { $max: { lastMessageAt: last } });
        }
    }

    await migrations.insertOne({ _id: "roomActivity" as unknown as mongoose.Types.ObjectId, doneAt: Date.now() });
}

/**
 * Set all users as offline and as not 'inCall' if the server restarts for some reason.
 */
export async function setAllUsersAsOffline(): Promise<void> {
    await User.updateMany({}, { online: false, inCall: false });
}