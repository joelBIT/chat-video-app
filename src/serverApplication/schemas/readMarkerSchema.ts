import mongoose from 'mongoose';

/**
 * Up to when a user has read a room. A room that has had messages after that has unread ones. The conversations (DMs) count their own.
 */
export const readMarkerSchema = new mongoose.Schema({
    userId: { type: String, required: true },
    roomId: { type: String, required: true },
    readAt: { type: Number, required: true }
});

readMarkerSchema.index({ userId: 1, roomId: 1 }, { unique: true });

const ReadMarker = mongoose.model('ReadMarker', readMarkerSchema);

export default ReadMarker;
