import type { Message } from "../../types";
import mongoose from "mongoose";
import { MessageModel } from "../schemas/messageSchema";
import { assertString } from "../utils/validate";

/**
 * Stores a message. With a clientId, a message that the sender already stored with the same clientId is not stored again: the sender
 * sends it again when it got no answer, and the first attempt may well have been saved.
 *
 * @returns     true if the message was stored, false if it was stored before (then it must not be sent on to the clients again either)
 */
export async function saveMessage(message: Message, clientId?: string): Promise<boolean> {
    try {
        await MessageModel.create(clientId ? { ...message, clientId } : message);
        return true;
    } catch (error) {
        if (clientId && (error as { code?: number }).code === 11000) {
            return false;
        }

        throw error;            // A message that was not saved must not be acknowledged as sent
    }
}

/**
 * The newest `limit` messages of a room dated `before` or earlier (without it, the newest of all), oldest first.
 */
export async function getRoomMessages(roomID: string, before: number | undefined, limit: number): Promise<Message[]> {
    assertString(roomID, "roomID");
    const messages = await MessageModel.find({ to: roomID, ...datedUpTo(before) }).sort({ date: -1 }).limit(limit);

    return messages.reverse().map(toMessage);
}

function datedUpTo(before: number | undefined) {
    return before === undefined ? {} : { date: mongoose.trusted({ $lte: before }) };
}

/**
 * How many messages from others the room (or, with otherUserID as the sender, the conversation) has after `since`, up to `limit`.
 */
export async function countRoomMessagesSince(roomID: string, userID: string, since: number, limit: number): Promise<number> {
    assertString(roomID, "roomID");
    return MessageModel.countDocuments({ to: roomID, from: mongoose.trusted({ $ne: userID }), date: mongoose.trusted({ $gt: since }) }).limit(limit);
}

export async function countConversationMessagesSince(userID: string, otherUserID: string, since: number, limit: number): Promise<number> {
    assertString(otherUserID, "otherUserID");
    return MessageModel.countDocuments({ from: otherUserID, to: userID, public: false, date: mongoose.trusted({ $gt: since }) }).limit(limit);
}

/**
 * Messages from `since` on, in the given rooms, or (roomIDs null) in the user's private conversations. Newest `limit` at most, oldest first.
 * mongoose.trusted: these operators are written here, so sanitizeFilter must not treat them as values.
 */
export async function getMessagesSince(since: number, userID: string, roomIDs: string[] | null, limit: number = 200): Promise<Message[]> {
    const scope = roomIDs
        ? { to: mongoose.trusted({ $in: roomIDs }) }
        : { public: false, $or: [{ from: userID }, { to: userID }] };
    const messages = await MessageModel.find({ ...scope, date: mongoose.trusted({ $gte: since }) }).sort({ date: -1 }).limit(limit);

    return messages.reverse().map(toMessage);
}

function toMessage(message: any): Message {
    return { from: message.from, to: message.to, public: message.public, text: message.text, date: message.date };
}

/** IDs of the users who have exchanged private messages with userID at `since` or later. */
export async function getConversationPartnersSince(userID: string, since: number): Promise<string[]> {
    const [sentTo, receivedFrom] = await Promise.all([
        MessageModel.find({ from: userID, public: false, date: mongoose.trusted({ $gte: since }) }).distinct("to"),
        MessageModel.find({ to: userID, public: false, date: mongoose.trusted({ $gte: since }) }).distinct("from")
    ]);

    return [...new Set<string>([...sentTo, ...receivedFrom])].filter((id: string) => id !== userID);
}

/**
 * IDs of all users that userID has exchanged private messages with, in either direction.
 */
export async function getConversationsByUserID(userID: string): Promise<string[]> {
    const [sentTo, receivedFrom] = await Promise.all([
        MessageModel.find({ from: userID, public: false }).distinct("to"),
        MessageModel.find({ to: userID, public: false }).distinct("from")
    ]);

    return [...new Set<string>([...sentTo, ...receivedFrom])].filter((id: string) => id !== userID);
}

/**
 * The newest `limit` private messages between two users (either direction) dated `before` or earlier, oldest first.
 */
export async function getConversationMessages(userA: string, userB: string, before: number | undefined, limit: number): Promise<Message[]> {
    assertString(userB, "userB");
    const messages = await MessageModel.find({
        public: false,
        $or: [{ from: userA, to: userB }, { from: userB, to: userA }],
        ...datedUpTo(before)
    }).sort({ date: -1 }).limit(limit);

    return messages.reverse().map(toMessage);
}
