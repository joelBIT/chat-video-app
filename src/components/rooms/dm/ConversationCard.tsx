import { type ReactElement } from "react";
import { useIsSelectedRoom, useMultiplex, useRoom, useUnreadCount } from "../../../hooks";
import type { Room } from "../../../types";

import "./ConversationCard.css";

/**
 * A DM Card showing the name of the other user in this conversation.
 */
export function ConversationCard({room}: {room: Room}): ReactElement {
    const { changeRoom } = useRoom();
    const { activeCall, isCalling, isAnswering } = useMultiplex();
    const isSelected: boolean = useIsSelectedRoom(room.id);
    const unreadMessages: number = useUnreadCount(room);

    // The list is hidden during a call, but that is only styling: the click itself must not change the room either

    return (
        <section className="conversationCard" onClick={() => { if (!activeCall && !isCalling && !isAnswering) changeRoom(room); }}>
            <h2 className={isSelected ? "active-dm" : "remote-username"}>
                {room.name}
            </h2>

            {
                unreadMessages > 0 ? <h1 className="unreadMessages"> {unreadMessages} </h1> : <></>
            }
        </section>
    )
}