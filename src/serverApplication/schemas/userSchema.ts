import mongoose from 'mongoose';
import { PasswordManager } from '../utils/passwordManager';

/** Usernames are compared without regard to case: "Admin" and "admin" are the same name. */
export const USERNAME_COLLATION = { locale: "en", strength: 2 } as const;

export const userSchema = new mongoose.Schema({
    username: { 
        type: String,
        required: [true, "A user must have a username"],
        maxLength: [10, "A username cannot be longer than 10 characters"],
        trim: true
    },
    password: {
        type: String,
        required: [true, "A user must have a password"]
    },
    avatar: {
        type: String,
        default: "mario.png",
        trim: true
    },
    inCall: {
        type: Boolean,
        default: false
    },
    online: {
        type: Boolean,
        default: false
    },
    role: {                         // Set in the database only (db.users.updateOne({ username }, { $set: { role: "admin" } })): the chat cannot grant it
        type: String,
        enum: ["user", "admin"],
        default: "user"
    },
    sessionId: {                    // The current session of the user: null when signed out. Only the token of this session is accepted
        type: String,
        default: null
    },
    lastActive: Number,             // When the user was last active (datetime when logging in/logging out)
}, { timestamps: true });

userSchema.pre('save', async function() {
    if (this.isModified('password')) {
        this.password = await PasswordManager.toHash(this.get('password'));
    }
});

// Unique, ignoring case. This replaces the plain unique index (username_1) that older databases still have; see the note on dropping it.
userSchema.index({ username: 1 }, { unique: true, name: "username_ci", collation: USERNAME_COLLATION });

userSchema.index({ createdAt: 1 });

const User = mongoose.model('User', userSchema);

export default User;