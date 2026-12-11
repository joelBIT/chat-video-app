import { type ReactElement } from "react";
import { Navigate } from "react-router";
import { useRoomParticipants, useSelectedNamespaceId, useSelectedRoom, useSocket } from "../hooks";
import { ConversationList, ConversationChat, MobileHeader, NamespaceMenu, RoomChat, RoomList, UserList } from "../components";
import { HOME_URL, NAMESPACE_ID_DM } from "../serverApplication/utils/constants";

import "./RoomsPage.css";

/**
 * Page containing the namespace menu and list of rooms (including the chat of the selected room).
 */
export default function RoomsPage(): ReactElement {
    const { isReady, isResuming } = useSocket();
    const selectedRoom = useSelectedRoom();
    const roomParticipants = useRoomParticipants();
    const selectedNamespaceId: number = useSelectedNamespaceId();

    if (isResuming) {
        return <main id="roomsPage"><p role="status" className="restoring-text"> Restoring your session... </p></main>;          // After a page refresh: do not send the user to the sign-in page
    }

    if (!isReady) {
        return <Navigate to={HOME_URL} replace />;
    }

    if (selectedNamespaceId === NAMESPACE_ID_DM) {
        return (
            <main id="roomsPage">
                <NamespaceMenu />

                <MobileHeader isDmNamespace={true} />
                
                <ConversationList />
                {/* The key remounts the chat when another conversation is selected, so a draft or send error never carries over to it. */}
                <ConversationChat key={selectedRoom?.id} />
            </main>
        )
    }

    return (
        <main id="roomsPage">
            <NamespaceMenu />

            <MobileHeader isDmNamespace={false} />

            <RoomList />
            {/* The key remounts the chat when another room is selected, so a draft or send error never carries over to it. */}
            <RoomChat key={selectedRoom?.id} />

            {
                roomParticipants.length === 0 ? <></> : <UserList />
            }
        </main>
    )
}