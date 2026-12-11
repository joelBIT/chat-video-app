import { type ReactElement } from "react";
import { useSelectedNamespaceRooms } from "../../../hooks";
import { ConversationCard } from "./ConversationCard";
import type { Room } from "../../../types";

import "./ConversationList.css";

/**
 * Shows the existing DM conversations for a user (Only namespace 1 (DMs)).
 */
export function ConversationList(): ReactElement {
    const rooms: Room[] = useSelectedNamespaceRooms();

    return (
        <section id="conversationList">
            <h1 className="conversations-title"> Conversations </h1>
            
                <ul className="conversations-list">
                    {
                        rooms.map((room: Room) => <ConversationCard key={room.id} room={room} />)
                    }
                </ul>
        </section>
    )
}