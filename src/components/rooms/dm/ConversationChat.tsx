import { type ReactElement, useState } from "react";
import { useMultiplex, useRoom } from "../../../hooks";
import { Message, ConversationHeader } from "../..";
import type { Message as MessageType } from "../../../types";

import "./ConversationChat.css";

/**
 * A DM room chat where a user may write messages to another user directly. An initiated or active WebRTC call locks the room by disabling menu links
 * so that a user must stay in the room during the call. The call video and controls are in CallPanel (rendered in App), not here.
 */
export function ConversationChat(): ReactElement {
    const [message, setMessage] = useState<string>('');
    const { selectedRoom, sendMessage } = useRoom();
    const { activeCall, isCalling } = useMultiplex();

    /**
     * Send a DM to another user.
     */
    function sendDm(event: React.KeyboardEvent): void {
        if (event.key ==="Enter" && message.length > 0 && selectedRoom) {
            sendMessage(message);
            setMessage('');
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
        <section id="conversationChat" className={activeCall || isCalling ? "inCall-lock-room" : ""}>
            <ConversationHeader />

            <section id="message-area" className="scrollable">
                {
                    selectedRoom.history
                        .sort((message1: MessageType, message2: MessageType) => message2.date - message1.date)
                        .map((message: MessageType, index: number) => <Message key={index} message={message}/>)
                }
            </section>

            <section id="chat-message">
                <input 
                    id="text-input" 
                    className="text-input" 
                    placeholder={`Message @${selectedRoom.name}`}
                    value={message}
                    onChange={e => setMessage(e.target.value)} 
                    onKeyUp={sendDm} 
                    autoComplete="off"
                />
            </section>
        </section>
    )
}
