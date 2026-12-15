import mongoose from 'mongoose';

/**
 * A user's view of a private conversation: one document for each of the two users. Makes the list of conversations, and how many messages
 * are unread in each, a single query instead of a search through the messages.
 */
export const conversationSchema = new mongoose.Schema({
    userId: { type: String, required: true },
    partnerId: { type: String, required: true },
    lastMessageAt: { type: Number, required: true },
    unread: { type: Number, default: 0 }                // Messages from the partner that the user has not seen
});

conversationSchema.index({ userId: 1, partnerId: 1 }, { unique: true });
conversationSchema.index({ userId: 1, lastMessageAt: -1 });      // The newest conversations of a user, and those with news since a time

const Conversation = mongoose.model('Conversation', conversationSchema);

export default Conversation;
