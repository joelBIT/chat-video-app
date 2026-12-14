import { type ReactElement, useRef, useState } from "react";
import { useMultiplex, useHistory, useRoom, useSelectedRoom, useSortedMessages } from "../../../hooks";
import { Message, ConversationHeader } from "../..";
import { MAX_MESSAGE_LENGTH } from "../../../serverApplication/utils/constants";
import { isComposing } from "../../../clientApplication/utils/keyboard";
import type { ActionState } from "../../../types";

import "./ConversationChat.css";

/**
 * A DM room chat where a user may write messages to another user directly. An initiated or active WebRTC call locks the room by disabling menu links
 * so that a user must stay in the room during the call. The call video and controls are in CallPanel (rendered in App), not here.
 */
export function ConversationChat(): ReactElement {
    const [message, setMessage] = useState<string>('');
    const [sendError, setSendError] = useState<string>('');
    const [isSending, setIsSending] = useState<boolean>(false);                 // Drives the read-only input
    const sending = useRef<boolean>(false);                                     // Synchronous guard against sending twice
    const { sendMessage } = useRoom();
    const selectedRoom = useSelectedRoom();
    const sortedMessages = useSortedMessages(selectedRoom?.history);
    const history = useHistory(selectedRoom);
    const { activeCall, isCalling, isAnswering } = useMultiplex();

    /**
     * Send a DM to another user. The text stays in the input until the server has accepted the message. If the server rejects it,
     * the text is kept and the reason is shown.
     */
    async function sendDm(event: React.KeyboardEvent): Promise<void> {
        if (event.key !== "Enter" || isComposing(event) || message.length === 0 || !selectedRoom || sending.current) {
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
            <main id="conversationChat">
                <h1 className="select-room__text"> Select a conversation </h1>
            </main>
        )
    }
    
    return (
        <section id="conversationChat" className={activeCall || isCalling || isAnswering ? "inCall-lock-room" : ""}>
            <ConversationHeader />

            <section id="message-area" className="scrollable">
                {
                    sortedMessages.map(({ key, message }) => <Message key={key} message={message}/>)
                }
                {/* The list is newest first, so older messages are loaded from its end */}
                {
                    history.error ? <p className="error-message" role="alert"> {history.error} </p> : <></>
                }
                {
                    history.isLoading ? <p role="status"> Loading messages... </p>
                    : history.error || selectedRoom.hasOlder ? <button type="button" className="app-button" onClick={history.loadMore}> {history.error ? "Try again" : "Load older messages"} </button>
                    : <></>
                }
            </section>

            {
                sendError.length > 0 ? <p className="error-message" role="alert"> {sendError} </p> : <></>
            }

            <section id="chat-message">
                <input 
                    id="text-input" 
                    className="text-input" 
                    placeholder={`Message @${selectedRoom.name}`}
                    value={message}
                    maxLength={MAX_MESSAGE_LENGTH}
                    readOnly={isSending}
                    onChange={e => { setMessage(e.target.value); setSendError(''); }} 
                    onKeyDown={sendDm} 
                    autoComplete="off"
                />
            </section>
        </section>
    )
}
