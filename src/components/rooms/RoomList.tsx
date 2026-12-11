import { useState, type ReactElement } from "react";
import { useGameRooms, useRoomError, useSelectedNamespaceId, useSelectedNamespaceRooms } from "../../hooks";
import { HomeRoomCard, CreateRoomModal, GamesRoomCard } from "..";
import type { Room } from "../../types";
import { NAMESPACE_ID_GAMES } from "../../serverApplication/utils/constants";

import "./RoomList.css";

/**
 * Shows the existing rooms for the selected Namespace.
 */
export function RoomList(): ReactElement {
    const [openModal, setOpenModal] = useState<boolean>(false);
    const isGamesNamespace: boolean = useSelectedNamespaceId() === NAMESPACE_ID_GAMES;
    const roomError: string = useRoomError();
    const { memberRooms, otherRooms } = useGameRooms();
    const selectedNamespaceRooms: Room[] = useSelectedNamespaceRooms();

    /**
     * Create a new room within the Games namespace (id 2). If selected namespace is not 2, do nothing.
     */
    function createRoom(): void {
        if (isGamesNamespace) {
            setOpenModal(true);
        }
    }

    if (isGamesNamespace) {
        return (
            <section id="roomList">
                <h1 className="rooms-title">Rooms</h1>
                { roomError ? <p className="error-message" role="alert"> {roomError} </p> : <></> }
                <ul className="rooms-list scrollable">
                    {
                        memberRooms.map((room: Room) => <GamesRoomCard key={room.id} room={room} />)
                    }
                </ul>

                { openModal ? <CreateRoomModal close={() => setOpenModal(false)} /> : <></> }

                <section className="available-game-rooms">
                    <h1 className="rooms-title">Available Rooms</h1>

                    <img 
                        src="/create_room.svg" 
                        alt="Create Room icon" 
                        title="Create Room" 
                        className="createRoom-button"
                        onClick={createRoom}
                    />
                </section>
                
                <ul className="rooms-list scrollable">
                    {
                        otherRooms.map((room: Room) => <GamesRoomCard key={room.id} room={room} />)
                    }
                </ul>
            </section>
        );
    }

    return (
        <section id="roomList">
            <h1 className="rooms-title">Rooms</h1>
                <ul className="rooms-list scrollable">
                    {
                        selectedNamespaceRooms.map((room: Room) => <HomeRoomCard key={room.id} room={room} />)
                    }
                </ul>
        </section>
    )
}