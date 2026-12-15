import { Server } from "socket.io";
import mongoose from "mongoose";
import { addUserToRoom, isCorrectPassword, isMember, removeUserFromRoom, roomForUser } from "../services/roomService";
import type { ActionState, Room } from "../../types";
import type { ISocket } from "../interfaces";
import { CHANGE_ROOM, CHAT_MESSAGE, CREATE_ROOM, isCommonRoom, LEAVE_ROOM, MAX_ROOM_PASSWORD_LENGTH, NAMESPACE_GAMES_ENDPOINT, NAMESPACE_ID_GAMES, UPDATE_CUSTOM_GAME_ROOM, UPDATE_ROOMS, USER_JOINED, USER_LEFT } from "../utils/constants";
import { deleteRoom, getRoomByID, saveRoom, touchRoomMessage } from "../dao/roomDAO";
import { saveMessage } from "../dao/messageDAO";
import { buildMessage, getClientId } from "../utils/messages";
import { forgiveRoomCreation, isRoomCreationBlocked, recordRoomCreation, isLockedOut, isMembershipChangeBlocked, recordMembershipChange, recordPasswordAttempt, recordPasswordSuccess, recordMessageAttempt } from "../utils/rateLimit";
import { withMembers } from "../dao/membershipDAO";
import { safeOn, sendAck } from "../utils/safeSocket";
import { AppError } from "../errors/AppError";

/**
 * Initialize events that are specific to the "Games" namespace (id 2).
 */
export async function initializeGamesEvents(io: Server): Promise<void> {
    
    io.of(NAMESPACE_GAMES_ENDPOINT).on("connection", (socket: ISocket) => {
        const userID = socket.userID;
        if (!userID) {
            socket.disconnect(true);
            return;
        }

        safeOn(socket, CREATE_ROOM, async (room: Room, password: unknown, ackCallback: unknown) => {
            if (typeof room?.name !== "string" || typeof room.private !== "boolean" || typeof password !== "string") {
                return sendAck(ackCallback, false, "The room is not valid.");
            }
            if (room.private && password.length === 0) {
                return sendAck(ackCallback, false, "A private room must have a password.");
            }

            if (password.length > MAX_ROOM_PASSWORD_LENGTH) {
                return sendAck(ackCallback, false, `The password can be at most ${MAX_ROOM_PASSWORD_LENGTH} characters.`);
            }

            if (isRoomCreationBlocked(userID)) {
                return sendAck(ackCallback, false, "You have created too many rooms. Try again later.");
            }
            recordRoomCreation(userID);

            let isSaved: boolean = false;
            try {
                // The namespace is forced; the client cannot create rooms elsewhere.
                const persistedRoom: Room = await saveRoom({ ...room, namespaceId: NAMESPACE_ID_GAMES }, password);
                isSaved = true;
                try {
                    await addUserToRoom(userID, persistedRoom.id);    // The creator is the first member
                } catch (error) {
                    // A room without its creator would be left behind, owned by nobody and with the name taken. Undo it, so that the user can try again.
                    await deleteRoom(persistedRoom.id).catch((deleteError: unknown) => console.log(deleteError));
                    isSaved = false;
                    throw error;
                }
                persistedRoom.members = [userID];

                // Everyone gets the new room, but only the creator is told who its member is (the members of a private room are hidden).
                socket.join(persistedRoom.id);
                socket.broadcast.emit(UPDATE_ROOMS, roomForUser(persistedRoom, null));
                socket.emit(UPDATE_ROOMS, persistedRoom);
                sendAck(ackCallback, true, "Room created.");
            } catch (error) {
                console.log(error);
                if (!isSaved) {
                    forgiveRoomCreation(userID);
                }
                sendAck(ackCallback, false, createRoomErrorMessage(error));
            }
        });

        safeOn(socket, CHAT_MESSAGE, async (message: unknown, ackCallback: unknown) => {
            const trusted = buildMessage(userID, message, true);
            if (!trusted) {
                return sendAck(ackCallback, false, "The message is empty, too long or invalid.");
            }
            if (!socket.rooms.has(trusted.to)) {
                return sendAck(ackCallback, false, "You are not in this room.");
            }

            if (!recordMessageAttempt(userID)) {
                return sendAck(ackCallback, false, "You have sent too many messages. Try again later.");
            }

            try {
                if (!(await saveMessage(trusted, getClientId(message)))) {
                    return sendAck(ackCallback, true, "Message sent.");         // Sent before: the first attempt was saved and sent on already
                }
            } catch (error) {
                console.log(error);
                return sendAck(ackCallback, false, "The message could not be saved.");
            }

            io.of(NAMESPACE_GAMES_ENDPOINT).to(trusted.to).emit(CHAT_MESSAGE, trusted);
            sendAck(ackCallback, true, "Message sent.");
            touchRoomMessage(trusted.to, trusted.date).catch((error: unknown) => console.log(error));        // Unread counts only; the next message repeats it
        });

        safeOn(socket, CHANGE_ROOM, async (roomID: unknown, password: unknown, ackCallback: unknown) => {
            const reply = (response: ActionState): void => {
                if (typeof ackCallback === "function") {
                    ackCallback(response);
                }
            };

            if (typeof roomID !== "string") {
                return reply({ success: false, message: "Invalid room." });
            }

            try {
                const room: Room = await getRoomByID(roomID);
                if (room.namespaceId !== NAMESPACE_ID_GAMES) {
                    return reply({ success: false, message: "Invalid room." });
                }

                const isRoomMember: boolean = await isMember(userID, room);
                if (room.private && !isRoomMember) {
                    if (isLockedOut(userID)) {
                        return reply({ success: false, message: "Too many wrong passwords. Try again in a minute." });
                    }

                    recordPasswordAttempt(userID);          // Before the slow check
                    if (typeof password !== "string" || password.length > MAX_ROOM_PASSWORD_LENGTH || !(await isCorrectPassword(room.name, password))) {
                        return reply({ success: false, message: `Wrong password for room ${room.name}` });
                    }
                    recordPasswordSuccess(userID);
                }

                if (!isRoomMember && isMembershipChangeBlocked(userID)) {
                    return reply({ success: false, message: "You joined and left too many rooms. Try again in a minute." });
                }

                if (!isRoomMember) {
                    // First, before anything is sent or joined: if the membership cannot be saved, the user must not receive the room or its messages.
                    recordMembershipChange(userID);
                    await addUserToRoom(userID, room.id);
                }

                if (!isCommonRoom(room.name) && !isRoomMember) {
                    const [joinedRoom] = await withMembers([room]);
                    io.of(NAMESPACE_GAMES_ENDPOINT).to(socket.id).emit(UPDATE_CUSTOM_GAME_ROOM, joinedRoom);
                }

                socket.join(roomID);            // Also for a member: a new connection must receive the messages of its rooms
                if (!isRoomMember) {
                    // Only a real change is announced. Choosing a room one is already in must not make every client receive an event.
                    announce(io, socket, USER_JOINED, room, userID);
                }
                reply({ success: true, message: "Joined room." });
            } catch (error) {
                console.log(error);
                reply({ success: false, message: "Could not join room." });
            }
        });

        safeOn(socket, LEAVE_ROOM, async (roomID: unknown, ackCallback: unknown) => {
            if (typeof roomID !== "string") {
                return sendAck(ackCallback, false, "Invalid room.");
            }

            try {
                // The room is needed to know who may be told. A room of another namespace cannot be left from here.
                const room: Room = await getRoomByID(roomID);
                if (room.namespaceId !== NAMESPACE_ID_GAMES) {
                    return sendAck(ackCallback, false, "Invalid room.");
                }
                if (isCommonRoom(room.name)) {
                    return sendAck(ackCallback, false, "You cannot leave this room.");      // Everybody stays a member of the common rooms
                }

                if (!(await isMember(userID, room))) {
                    return sendAck(ackCallback, true, "You are not in this room.");        // Nothing changes, so nothing is announced
                }
                if (isMembershipChangeBlocked(userID)) {
                    return sendAck(ackCallback, false, "You joined and left too many rooms. Try again in a minute.");
                }

                recordMembershipChange(userID);
                await removeUserFromRoom(userID, roomID);       // First: if this fails the user is still a member, and still in the socket room
                socket.leave(roomID);
                announce(io, socket, USER_LEFT, room, userID);
                sendAck(ackCallback, true, "Left room.");
            } catch (error) {
                console.log(error);
                sendAck(ackCallback, false, "Could not leave the room.");
            }
        });
    });
}

/**
 * Tells clients that a user joined or left a room. Who is in a private room is only for its members: they get the event through the
 * socket room (and so does the user itself, who may just have left that socket room, hence its own socket). Everything about a public
 * room goes to the whole namespace.
 */
function announce(io: Server, socket: ISocket, event: string, room: Room, userID: string): void {
    const namespace = io.of(NAMESPACE_GAMES_ENDPOINT);

    if (room.private) {
        namespace.to(room.id).to(socket.id).emit(event, room.id, userID, NAMESPACE_ID_GAMES);
    } else {
        namespace.emit(event, room.id, userID, NAMESPACE_ID_GAMES);
    }
}

/**
 * The message the user sees when a room could not be created. Only problems the user can fix are explained (a name that is taken, too
 * short or too long); everything else stays in the log.
 */
function createRoomErrorMessage(error: unknown): string {
    if (error instanceof mongoose.Error.ValidationError) {
        return Object.values(error.errors)[0]?.message ?? "The room is not valid.";
    }
    if (error instanceof AppError && error.statusCode === 400) {
        return error.message;
    }
    if ((error as { code?: number }).code === 11000) {            // Two rooms with the same name at the same moment: the unique index decides
        return "A room with that name already exists.";
    }

    return "The room could not be created.";
}
