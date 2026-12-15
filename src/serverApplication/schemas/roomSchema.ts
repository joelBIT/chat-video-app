import mongoose from 'mongoose';
import { PasswordManager } from '../utils/passwordManager';

/** Room names are unique without regard to case: a user cannot create "general" next to "General". */
export const ROOM_NAME_COLLATION = { locale: "en", strength: 2 } as const;

export const roomSchema = new mongoose.Schema({ 
    name: { 
        type: String,
        required: [true, "A room must have a name"],
        maxLength: [20, "A room name is limited to 20 characters"],
        minLength: [3, "A room name must consist of at least 3 characters"],
        trim: true
    },
    namespaceId: {
        type: Number,
        required: [true, "A room must belong to a namespace"]
    },
    private: {
        type: Boolean,
        required: [true, "A room is either public or private"],
        default: false
    },
    password: {
        type: String,
        required: [false, "A private room has a password"],
        default: ""
    },                                  // The members are in membershipSchema
    lastMessageAt: {                    // When the last message was sent: tells which rooms have unread messages without counting
        type: Number,
        default: 0
    },
    changedAt: {                        // When the room was created or its members last changed: what a reconnecting client asks for
        type: Number,
        default: Date.now
    }
});

// Unique, ignoring case. Older databases also still have the case-sensitive index (name_1), which does no harm. This index cannot be built
// while two rooms differ only in case: rename or delete one of them, then restart.
roomSchema.index({ name: 1 }, { unique: true, name: "name_ci", collation: ROOM_NAME_COLLATION });

roomSchema.pre('save', async function() {
    if (this.isModified('password') && this.get('password').length > 0) {
        this.password = await PasswordManager.toHash(this.get('password'));
    }
});

roomSchema.index({ namespaceId: 1, changedAt: 1 });

const Room = mongoose.model('Room', roomSchema);

export default Room;