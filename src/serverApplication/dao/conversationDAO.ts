import mongoose from 'mongoose';
import Conversation from '../schemas/conversationSchema';
import { assertString } from '../utils/validate';
import { MAX_UNREAD_COUNT } from '../utils/constants';

export interface ConversationSummary {
    partnerId: string;
    lastMessageAt: number;
    unread: number;
}

/** A unique index decides when two requests create the same document at once; the one that lost just does its update. */
async function upsert(filter: object, update: object): Promise<void> {
    try {
        await Conversation.updateOne(filter, update, { upsert: true });
    } catch (error) {
        if ((error as { code?: number }).code !== 11000) {
            throw error;
        }
        await Conversation.updateOne(filter, update);
    }
}

/**
 * Records a private message in the conversations of both users. A message that was stored before (the sender sent it again because it
 * got no answer) counts as unread only if the recipient's conversation did not exist yet: it may have been the update that failed.
 */
export async function recordConversationMessage(from: string, to: string, date: number, isNew: boolean): Promise<void> {
    assertString(from, "from");
    assertString(to, "to");
    await Promise.all([
        upsert({ userId: from, partnerId: to }, { $max: { lastMessageAt: date }, $setOnInsert: { unread: 0 } }),
        upsert({ userId: to, partnerId: from }, isNew
            ? { $max: { lastMessageAt: date }, $inc: { unread: 1 } }
            : { $max: { lastMessageAt: date }, $setOnInsert: { unread: 1 } })
    ]);
}

/** The newest conversations of a user. */
export async function getConversations(userID: string, limit: number): Promise<ConversationSummary[]> {
    assertString(userID, "userID");
    const conversations = await Conversation.find({ userId: userID }).sort({ lastMessageAt: -1 }).limit(limit);

    return conversations.map((conversation) => ({
        partnerId: conversation.partnerId,
        lastMessageAt: conversation.lastMessageAt,
        unread: Math.min(conversation.unread, MAX_UNREAD_COUNT)
    }));
}

/** The user has seen the conversation. */
export async function markConversationRead(userID: string, partnerID: string): Promise<void> {
    assertString(userID, "userID");
    assertString(partnerID, "partnerID");
    await Conversation.updateOne({ userId: userID, partnerId: partnerID }, { unread: 0 });
}

/** The users that userID has a conversation with that has had a message at `since` or later. */
export async function getConversationPartnersSince(userID: string, since: number): Promise<string[]> {
    assertString(userID, "userID");
    const conversations = await Conversation.find({ userId: userID, lastMessageAt: mongoose.trusted({ $gte: since }) });
    return conversations.map((conversation) => conversation.partnerId);
}
