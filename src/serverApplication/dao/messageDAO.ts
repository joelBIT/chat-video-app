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

export async function getMessagesByRoomId(roomID: string, limit: number = 50): Promise<Message[]> {
    assertString(roomID, "roomID");
    const messages = await MessageModel.find({ to: roomID }).sort({ date: -1 }).limit(limit);

    return messages.reverse().map(toMessage);
}

/**
 * Messages from `since` on, in the given rooms, or (roomIDs null) in the user's private conversations. Newest 200 at most, oldest first.
 * mongoose.trusted: these operators are written here, so sanitizeFilter must not treat them as values.
 */
export async function getMessagesSince(since: number, userID: string, roomIDs: string[] | null): Promise<Message[]> {
    const scope = roomIDs
        ? { to: mongoose.trusted({ $in: roomIDs }) }
        : { public: false, $or: [{ from: userID }, { to: userID }] };
    const messages = await MessageModel.find({ ...scope, date: mongoose.trusted({ $gte: since }) }).sort({ date: -1 }).limit(200);

    return messages.reverse().map(toMessage);
}

function toMessage(message: any): Message {
    return { from: message.from, to: message.to, public: message.public, text: message.text, date: message.date };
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
 * The newest `limit` private messages between two users (either direction), oldest first.
 */
export async function getConversationMessages(userA: string, userB: string, limit: number = 100): Promise<Message[]> {
    const messages = await MessageModel.find({
        public: false,
        $or: [{ from: userA, to: userB }, { from: userB, to: userA }]
    }).sort({ date: -1 }).limit(limit);

    return messages.reverse().map(toMessage);
}