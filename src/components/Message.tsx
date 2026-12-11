import { memo, type ReactElement } from "react";
import Textarea from 'rc-textarea';
import { useUserById } from "../hooks";
import type { ChatUser, Message as MessageData } from "../types";

import "./Message.css";

const DEFAULT_AVATAR = "mario.png";
const UNKNOWN_USERNAME = "Unknown user";

/**
 * A chat room message. The sender is looked up while rendering, so a changed avatar shows at once, and a sender that is not known
 * (yet) is shown as "Unknown user" instead of throwing: an exception while rendering would replace the whole page.
 */
export const Message = memo(function Message({message}: {message: MessageData}): ReactElement {
    const sender: ChatUser | undefined = useUserById(message.from);
    const avatar: string = sender?.avatar ?? DEFAULT_AVATAR;
    const username: string = sender?.username ?? UNKNOWN_USERNAME;

    return (
        <section className="message">
            <img src={"/" + avatar} alt="Avatar of the message sender" className="message-avatar" />

            <section className="message-content">
                <div className="message-metadata">
                    <h5 className="message-sender"> {username} </h5>
                    
                    <p className="message-date"> 
                        {new Date(message.date).toLocaleDateString("en-US", {weekday: "long", year: "numeric", month: "long", day: "numeric"})} 
                    </p>

                    <p className="message-date"> {new Date(message.date).toLocaleTimeString()} </p> 
                </div>

                 <Textarea name="message-text" className="message-text" value={message.text} readOnly autoSize={true}/>
            </section>
        </section>
    )
});