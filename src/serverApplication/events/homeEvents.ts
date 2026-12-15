import { Server } from "socket.io";
import type { ISocket } from "../interfaces";
import { CHANGE_ROOM, CHAT_MESSAGE, isReadOnlyRoom, NAMESPACE_HOME_ENDPOINT, NAMESPACE_ID_HOME, USER_JOINED } from "../utils/constants";
import { saveMessage } from "../dao/messageDAO";
import { getRoomByID, touchRoomMessage } from "../dao/roomDAO";
import { isAdmin } from "../dao/userDAO";
import { buildMessage, getClientId } from "../utils/messages";
import { safeOn, sendAck } from "../utils/safeSocket";
import { recordMessageAttempt } from "../utils/rateLimit";

/**
 * Initialize events that are specific to the "Home" namespace.
 */
export async function initializeHomeEvents(io: Server): Promise<void> {
    
    io.of(NAMESPACE_HOME_ENDPOINT).on("connection", (socket: ISocket) => {
        const userID = socket.userID;
        if (!userID) {
            socket.disconnect(true);
            return;
        }

        safeOn(socket, CHANGE_ROOM, async (roomID: unknown) => {
            if (typeof roomID !== "string") {
                return;
            }

            try {
                const room = await getRoomByID(roomID);
                if (room.namespaceId !== NAMESPACE_ID_HOME) {
                    return;
                }

                if (socket.rooms.has(roomID)) {
                    return;             // Joined when the socket connected (the common rooms), and announced then. Nothing changes by clicking it.
                }

                socket.join(roomID);
                io.of(NAMESPACE_HOME_ENDPOINT).emit(USER_JOINED, roomID, userID, NAMESPACE_ID_HOME);
            } catch (error) {
                console.log(error);
            }
        });

        safeOn(socket, CHAT_MESSAGE, async (message: unknown, ackCallback: unknown) => {
            const trusted = buildMessage(userID, message, true);
            if (!trusted) {
                return sendAck(ackCallback, false, "The message is empty, too long or invalid.");
            }
            if (!socket.rooms.has(trusted.to)) {            // Must be in the room it writes to
                return sendAck(ackCallback, false, "You are not in this room.");
            }

            if (!recordMessageAttempt(userID)) {
                return sendAck(ackCallback, false, "You have sent too many messages. Try again later.");
            }

            try {
                if (isReadOnlyRoom((await getRoomByID(trusted.to)).name) && !(await isAdmin(userID))) {
                    return sendAck(ackCallback, false, "Only administrators can write in this room.");
                }

                if (!(await saveMessage(trusted, getClientId(message)))) {
                    return sendAck(ackCallback, true, "Message sent.");         // Sent before: the first attempt was saved and sent on already
                }
            } catch (error) {
                console.log(error);
                return sendAck(ackCallback, false, "The message could not be saved.");
            }

            io.of(NAMESPACE_HOME_ENDPOINT).to(trusted.to).emit(CHAT_MESSAGE, trusted);
            sendAck(ackCallback, true, "Message sent.");
            touchRoomMessage(trusted.to, trusted.date).catch((error: unknown) => console.log(error));        // Unread counts only; the next message repeats it
        });
    });
}