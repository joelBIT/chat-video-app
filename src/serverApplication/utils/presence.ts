import type { Server, Socket } from "socket.io";
import type { ChatUser } from "../../types";
import { findPublicUsers, toPublicUser } from "../dao/userDAO";
import { MAX_WATCHED_USERS, PRESENCE_BATCH_MS, PRESENCE_UPDATE, WATCH_USERS } from "./constants";
import { safeOn } from "./safeSocket";

/**
 * Who is told about changes to a user (online, in a call, avatar). A client says which users it is showing, and its main socket joins one
 * socket room per such user. Changes are collected for a moment and sent as one list per client, so many users connecting at once (a server
 * restart) cost each client a few messages instead of one per user. Kept in memory: this server runs as one process.
 */
const PREFIX = "presence:";

const pending = new Map<string, ChatUser>();            // <userID, its newest state>
let timer: ReturnType<typeof setTimeout> | undefined;

/** Tells those who watch the user, and the user itself, with the next batch. */
export function publishPresence(io: Server, user: ChatUser): void {
    pending.set(user.id, toPublicUser(user));
    timer ??= setTimeout(() => flush(io), PRESENCE_BATCH_MS);
}

function flush(io: Server): void {
    timer = undefined;
    const batches = new Map<string, ChatUser[]>();      // <socket ID, users>
    const rooms = io.sockets.adapter.rooms;

    for (const [userID, user] of pending) {
        for (const socketID of new Set([...rooms.get(PREFIX + userID) ?? [], ...rooms.get(userID) ?? []])) {
            const batch: ChatUser[] | undefined = batches.get(socketID);
            if (batch) {
                batch.push(user);
            } else {
                batches.set(socketID, [user]);
            }
        }
    }
    pending.clear();

    batches.forEach((users: ChatUser[], socketID: string) => io.to(socketID).emit(PRESENCE_UPDATE, users));
}

/**
 * Lets a main socket choose whom it watches. Each request replaces the one before, and is answered with the current state of those users,
 * which may have changed while they were not watched.
 */
export function watchPresence(socket: Socket): void {
    safeOn(socket, WATCH_USERS, async (userIDs: unknown, ackCallback: unknown) => {
        if (!Array.isArray(userIDs) || typeof ackCallback !== "function") {
            return;
        }

        const wanted: string[] = userIDs.filter((id: unknown): id is string => typeof id === "string" && id.length <= 64).slice(0, MAX_WATCHED_USERS);
        const next = new Set<string>(wanted.map((id: string) => PREFIX + id));
        for (const room of socket.rooms) {
            if (room.startsWith(PREFIX) && !next.has(room)) {
                socket.leave(room);
            }
        }
        socket.join([...next]);             // Before the lookup, so that no change falls between

        ackCallback(await findPublicUsers(wanted));
    });
}
