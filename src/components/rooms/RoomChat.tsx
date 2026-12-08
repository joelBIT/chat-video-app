import { type ReactElement, useRef, useState } from "react";
import { useRoom, useUser } from "../../hooks";
import { Message } from "..";
import { isReadOnlyRoom, MAX_MESSAGE_LENGTH } from "../../serverApplication/utils/constants";
import type { ActionState, Message as MessageType } from "../../types";

import "./RoomChat.css";

/**
 * A chat where a user may write messages to other users in the same room.
 */
export function RoomChat(): ReactElement {
    const [message, setMessage] = useState<string>('');
    const [sendError, setSendError] = useState<string>('');
    const [isSending, setIsSending] = useState<boolean>(false);                 // Drives the read-only input
    const sending = useRef<boolean>(false);                                     // Synchronous guard against sending twice
    const { selectedRoom, sendMessage } = useRoom();
    const { user } = useUser();
    const isReadOnly: boolean = !!selectedRoom && isReadOnlyRoom(selectedRoom.name) && !user.admin;

    /**
     * Send message to selected room. The text stays in the input until the server has accepted the message. If the server rejects it,
     * the text is kept and the reason is shown.
     */
    async function sendChatMessage(event: React.KeyboardEvent): Promise<void> {
        if (event.key !== "Enter" || message.length === 0 || !selectedRoom || isReadOnly || sending.current) {
            return;
        }

        const text: string = message.trim();
        if (text.length === 0) {
            setMessage('');                 // Only spaces: there is nothing to send
            return;
        }
        if (text.length > MAX_MESSAGE_LENGTH) {
            setSendError(`A message can be at most ${MAX_MESSAGE_LENGTH} characters.`);
            return;
        }

        sending.current = true;
        setIsSending(true);
        setSendError('');
        try {
            const result: ActionState = await sendMessage(text);
            if (result.success) {
                setMessage('');
            } else {
                setSendError(result.message || "The message could not be sent.");
            }
        } finally {
            sending.current = false;
            setIsSending(false);
        }
    }

    if (!selectedRoom) {
        return (
            <main id="roomChat">
                <h1 className="select-room__text"> Select a room </h1>
            </main>
        )
    }
    
    return (
        <section id="roomChat">
            <section id="message-area" className="scrollable">
                {
                    selectedRoom.history
                        .sort((message1: MessageType, message2: MessageType) => message2.date - message1.date)
                        .map((message: MessageType, index: number) => <Message key={index} message={message}/>)
                }
            </section>

            {
                sendError.length > 0 ? <p className="error-message" role="alert"> {sendError} </p> : <></>
            }

            {
                isReadOnly ?
                    <p className="read-only__text"> #{selectedRoom.name} is read-only. </p>
                :
                    <section id="chat-message">
                        <input 
                            id="text-input" 
                            className="text-input" 
                            placeholder={`Message #${selectedRoom.name}`}
                            value={message}
                            maxLength={MAX_MESSAGE_LENGTH}
                            readOnly={isSending}
                            onChange={e => { setMessage(e.target.value); setSendError(''); }} 
                            onKeyUp={sendChatMessage} 
                            autoComplete="off"
                        />
                    </section>
            }
        </section>
    )
}
