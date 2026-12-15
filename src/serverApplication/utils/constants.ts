/**
 * Names of custom events used in the application.
 */
export const CHAT_MESSAGE = 'chat-message';
export const MISSED_MESSAGES = 'missed-messages';
export const PRIVATE_MESSAGE = 'private-message';
export const CHANGE_ROOM = 'change-room';
export const USER_JOINED = 'user-joined';
export const CREATE_ROOM = 'create-room';
export const LEAVE_ROOM = 'leave-room';
export const USER_LEFT = 'user-left';
export const UPDATE_ROOMS = 'update-rooms';
export const UPDATE_CUSTOM_GAME_ROOM = 'update-custom-game-room';
export const WATCH_USERS = 'watch-users';
export const PRESENCE_UPDATE = 'presence-update';
export const USER_UPDATED = 'user-updated';
export const NAMESPACES = 'namespaces';
export const NEW_OFFER = 'new-offer';
export const NEW_ANSWER = 'new-answer';
export const ANSWER_RESPONSE = 'answer-response';
export const NEW_OFFER_AWAITING = 'new-offer-awaiting';
export const NEW_OFFER_CANCELLED = 'new-offer-cancelled';
export const END_CALL = 'end-call';
export const DENY_CALL = 'deny-call';
export const RECEIVED_ICE_CANDIDATE_FROM_SERVER = 'receivedIceCandidateFromServer';
export const SEND_ICE_CANDIDATE_TO_SIGNALING_SERVER = 'sendIceCandidateToSignalingServer';
export const SESSION_REPLACED = 'session-replaced';
export const SERVER_ERROR = 'server-error';
export const GET_HISTORY = 'get-history';
export const GET_UNREAD = 'get-unread';
export const SYNC = 'sync';
export const MARK_READ = 'mark-read';
export const MAX_CONVERSATIONS = 200;               // The most recent conversations sent when signing in

export const SYNC_MESSAGE_LIMIT = 500;                   // New messages sent per namespace on a reconnect
export const MAX_SYNC_AGE_MS = 24 * 60 * 60 * 1000;      // Older than this, everything is loaded again

export const HISTORY_PAGE_SIZE = 50;
export const MAX_WATCHED_USERS = 5000;
export const PRESENCE_BATCH_MS = 1000;
export const MAX_UNREAD_COUNT = 100;            // Counting stops here

// Namespace IDs can only be these.
export const NAMESPACE_ID_NONE = -1;        // ID -1 means no namespace is selected.
export const NAMESPACE_ID_HOME = 0;
export const NAMESPACE_ID_DM = 1;
export const NAMESPACE_ID_GAMES = 2;

export const NAMESPACE_GAMES_ENDPOINT = "/games";
export const NAMESPACE_DM_ENDPOINT = "/dm";
export const NAMESPACE_HOME_ENDPOINT = "/home";

// These are the common rooms that all users are members of. Other client-created rooms have long random strings as IDs.
export const ROOM_ID_NONE = "-1";           // ID "-1" means no room is selected.

export const ROOM_NAME_GENERAL = "General";
export const ROOM_NAME_SUPPORT = "Support";
export const ROOM_NAME_ANNOUNCEMENTS = "Announcements";
export const ROOM_NAME_LOBBY = "Lobby";

export function isCommonRoom(roomName: string): boolean {
    return [ROOM_NAME_GENERAL, ROOM_NAME_SUPPORT, ROOM_NAME_ANNOUNCEMENTS, ROOM_NAME_LOBBY].includes(roomName);
}

/**
 * Rooms that only administrators can write to (see ChatUser.admin); everybody else can only read them.
 */
export function isReadOnlyRoom(roomName: string): boolean {
    return roomName === ROOM_NAME_ANNOUNCEMENTS;
}

export const HOME_URL = "/";
export const PROFILE_URL = "/profile";
export const ROOMS_URL = "/rooms";

export const ALLOWED_AVATARS = ["mario.png", "wario.png", "mushroom.png"];

// Relative on purpose: the page and the API are served by the same Express server, so the request always goes to the
// origin (host and port) the page was loaded from, in development and in production, and no CORS configuration is needed.
export const REGISTER_ENDPOINT = "/register";
export const SESSION_ENDPOINT = '/session';         // POST signs in (and sets the session cookie), DELETE signs out (and clears it)

// Validation values
export const MIN_PASSWORD_LENGTH = 6;
export const MAX_PASSWORD_LENGTH = 256;         // Login rejects longer passwords, so registration must too
export const MAX_ROOM_PASSWORD_LENGTH = 20;  // The server rejects longer room passwords; the password inputs stop at this length
export const MAX_MESSAGE_LENGTH = 2000;         // The server rejects longer messages; the chat input stops at this length
export const ERROR_CODE_SESSION_INVALID = "SESSION_INVALID";     // Carried in the data of a refused connection: the session cookie is missing, expired or replaced, so the client must drop it
export const MAX_USERNAME_LENGTH = 64;         // Far above the real limit (10): this only bounds what is hashed and stored as a rate limit key