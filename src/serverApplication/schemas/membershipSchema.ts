import mongoose from 'mongoose';

/**
 * Who is a member of which room, one document per pair. The common rooms have none: every user is a member of them.
 */
export const membershipSchema = new mongoose.Schema({
    roomId: { type: String, required: true },
    userId: { type: String, required: true }
});

membershipSchema.index({ roomId: 1, userId: 1 }, { unique: true });      // Members of a room, and "is this user a member?"
membershipSchema.index({ userId: 1 });                                  // Rooms of a user

const Membership = mongoose.model('Membership', membershipSchema);

export default Membership;
