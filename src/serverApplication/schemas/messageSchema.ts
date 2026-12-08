import mongoose from 'mongoose';

/**
 * Public messages are messages sent to a room (and anyone in that room can read the message).
 */
export const messageSchema = new mongoose.Schema({
    from: {
        type: String,       // The user ID of the sender of the message
        required: [true, "The message must be sent from a user with a supplied user ID"],
        trim: true
    },
    to: {
        type: String,       // The room ID (or recipient user ID) is used as identifier
        required: [true, "The message must have a recipient ID"],
        trim: true
    },
    public: {
        type: Boolean,
        required: [true, "True if the message is sent in a room, false if sent in a private conversation (DM)"],
        default: true
    },
    text: {
        type: String,
        required: [true, "Message must contain text"],
        trim: true
    },
    date: {
        type: Number,
        required: [true, "Must know when the message was sent from the client"]
    },
    clientId: {
        type: String        // Chosen by the sending client; the same sender and clientId can only be stored once (see the index below)
    }
}, { timestamps: true })
    .index({ to: 1, date: -1 })
    .index({ from: 1, to: 1, date: -1 })
    .index({ from: 1, clientId: 1 }, { unique: true, partialFilterExpression: { clientId: { $type: "string" } } });

export const MessageModel = mongoose.model('Message', messageSchema);