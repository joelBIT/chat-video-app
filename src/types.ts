export type Room = {
    id: string,
    name: string,
    namespaceId: number,
    private: boolean,
    members: string[],          // List of userIDs for each member of the room
    history: Message[],
    // The rest is only used by the client. The server sends rooms without their messages; they are fetched when a room is opened
    historyLoaded?: boolean,            // The newest page has been fetched
    hasOlder?: boolean,                 // There are messages before the fetched pages
    oldestLoaded?: number,              // Date of the oldest fetched message: where the next page starts
    unread?: { count: number, asOf: number },       // Unread messages up to asOf, counted by the server
    lastMessageAt?: number                          // Server only: when the room last had a message (not sent to clients)
}

export type HistoryPage = ActionState & { messages: Message[], hasOlder: boolean }

// What changed in one namespace while the client was away
export type NamespaceSync = {
    failed?: boolean,           // The changes could not be read: ask again
    truncated: boolean,         // There are more new messages than were sent, so fetched histories have a gap
    rooms: Room[],              // Rooms that are new, or whose members changed
    users: ChatUser[],          // DM only: the other users of the conversations with new messages
    messages: Message[]
}


export type Namespace = {
    id: number,
    name: string,
    image: string,
    endpoint: string,
    rooms: Room[]
}

export type Message = {
    from: string,           // User ID of the sender
    to: string,             // Room ID or user ID (DM) of the recipient
    public: boolean,        // true if the message was sent to a room, false if the message is sent in a private conversation between two users (DM).
    text: string,
    date: number
}

export type ChatUser = {
    id: string,
    username: string,
    avatar: string,
    inCall: boolean,
    online: boolean,
    lastActive?: number,    // When the user was last active (datetime when logging in/logging out). Only the user itself gets it: it is "last seen"
                            // for everybody else (see toPublicUser)
    admin?: boolean         // true for an administrator, who may write in the read-only rooms (Announcements)
}

export type ActionState = {
    message: string,
    success: boolean
}




 /***************
 * WebRTC types *
 ***************/

export type Offer = {
    offererUserName: string,
    offer: RTCSessionDescriptionInit,
    offerIceCandidates: RTCIceCandidate[],
    answererUserName: string,
    answer: RTCSessionDescriptionInit | null,       // An answer may be null if the Offer is new
    answererIceCandidates: RTCIceCandidate[],
    video:  boolean                                 // True if video, otherwise only audio
}