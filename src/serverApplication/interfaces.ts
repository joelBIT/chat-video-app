import { Socket } from "socket.io";

export interface ISocket extends Socket {
    userID?: string;
    username?: string;
    sessionId?: string;             // Only on the main socket: the session that this sign in started
}