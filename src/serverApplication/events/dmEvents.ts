import { Server } from "socket.io";
import type { Room, ChatUser } from "../../types";
import type { ISocket } from "../interfaces";
import { recordConversationMessage, markConversationRead } from "../dao/conversationDAO";
import { MARK_READ, CREATE_ROOM, NAMESPACE_DM_ENDPOINT, NAMESPACE_ID_DM, PRIVATE_MESSAGE } from "../utils/constants";
import { saveMessage } from "../dao/messageDAO";
import { buildMessage, getClientId } from "../utils/messages";
import { findUserById } from "../dao/userDAO";
import { safeOn, sendAck } from "../utils/safeSocket";
import { recordMessageAttempt } from "../utils/rateLimit";

/**
 * Initialize events that are specific to the "DMs" namespace (id 1).
 * Private conversations are always in namespace 1 (DMs). Private conversations includes two (and only two) users in a private chat.
 */
export async function initializeDmEvents(io: Server): Promise<void> {

  io.of(NAMESPACE_DM_ENDPOINT).on("connection", (socket: ISocket) => {
        const userID = socket.userID;
        if (!userID) {
            socket.disconnect(true);
            return;
        }

        socket.join(userID);            // Personal room

        // Opens a conversation for the sender only: the answer is the conversation as the sender sees it (its messages are fetched like any other history).
        // The recipient is NOT told. A conversation appears in the recipient's list when the first message arrives (the client creates it
        // from PRIVATE_MESSAGE), so nobody can fill another user's list with empty conversations.
        safeOn(socket, CREATE_ROOM, async (recipientID: unknown, ackCallback: unknown) => {
            if (typeof recipientID !== "string" || typeof ackCallback !== "function") {
                return;
            }

            try {
                if (recipientID === userID) {
                    return ackCallback({ room: null });
                }

                const recipient: ChatUser = await findUserById(recipientID);          // The recipient must exist. The sender is the signed-in user, no lookup needed
                const members = [userID, recipient.id];

                const room: Room = { id: recipient.id, name: recipient.username, namespaceId: NAMESPACE_ID_DM, private: true, members, history: [] };
                ackCallback({ room });
            } catch (error) {
                console.log(error);
                ackCallback({ room: null });
            }
        });

        // The user has seen the conversation with the given user
        safeOn(socket, MARK_READ, async (partnerID: unknown) => {
            if (typeof partnerID === "string") {
                await markConversationRead(userID, partnerID);
            }
        });

        safeOn(socket, PRIVATE_MESSAGE, async (message: unknown, ackCallback: unknown) => {
            const trusted = buildMessage(userID, message, false);
            if (!trusted) {
                return sendAck(ackCallback, false, "The message is empty, too long or invalid.");
            }
            if (trusted.to === userID) {
                return sendAck(ackCallback, false, "You cannot send a message to yourself.");
            }

            if (!recordMessageAttempt(userID)) {
                return sendAck(ackCallback, false, "You have sent too many messages. Try again later.");
            }

            try {
                await findUserById(trusted.to);         // The recipient must exist
                const isNew: boolean = await saveMessage(trusted, getClientId(message));        // false: sent before, and already sent on to both users
                if (isNew) {
                    io.of(NAMESPACE_DM_ENDPOINT).to(trusted.to).to(trusted.from).emit(PRIVATE_MESSAGE, trusted);
                }
                await recordConversationMessage(trusted.from, trusted.to, trusted.date, isNew);     // If this fails, sending again repeats it
                sendAck(ackCallback, true, "Message sent.");
            } catch (error) {
                console.log(error);
                sendAck(ackCallback, false, "The message could not be sent.");
            }
        });
    });
}