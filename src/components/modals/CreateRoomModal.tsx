import { type ReactElement, useEffect, useRef, useState } from 'react';
import { MAX_ROOM_PASSWORD_LENGTH } from '../../serverApplication/utils/constants';
import { useRoom } from '../../hooks';

import "./CreateRoomModal.css";

/**
 * Modal used to create rooms. It is only possible to create new rooms in the "Games" namespace (id 2).
 */
export function CreateRoomModal({ close }: { close: () => void }): ReactElement {
    const [roomName, setRoomName] = useState<string>('');
    const [password, setPassword] = useState<string>('');
    const [privateRoom, setPrivateRoom] = useState<boolean>(true);
    const [errorMessage, setErrorMessage] = useState<string>('');
    const [isCreating, setIsCreating] = useState<boolean>(false);               // Drives the disabled button
    const creating = useRef<boolean>(false);                                    // Synchronous guard against creating twice
    const dialogRef = useRef<HTMLDialogElement>(null);
    const { createGameRoom } = useRoom();

    useEffect(() => {
        if (!dialogRef.current?.open) {
            dialogRef.current?.showModal();
        }
    }, []);

    function togglePrivate(isPrivate: boolean): void {
        if (!isPrivate) {
            setPassword(_oldPass => '');
        }
        setPrivateRoom(isPrivate);
    }

    /**
     * Rooms may only be created in the "Games" namespace (id 2). The ID of the new room is an empty string because the room will get a random ID
     * on the server when the room is persisted. The modal closes when the server has created the room. If the server refuses (for example
     * because the name is taken), the modal stays open with what the user entered, and shows the reason.
     */
    async function createRoom(): Promise<void> {
        if (creating.current) {
            return;                 // A request is already in flight; a ref updates immediately, unlike state
        }

        creating.current = true;
        setIsCreating(true);
        setErrorMessage('');
        try {
            const result = await createGameRoom(roomName, privateRoom, password);
            if (result.success) {
                close();
            } else {
                setErrorMessage(result.message || "The room could not be created.");
            }
        } finally {
            creating.current = false;           // Always release the guard, whatever happened
            setIsCreating(false);
        }
    }

    return (
        <dialog id="createRoomModal" ref={dialogRef} onCancel={close}>
            <section className='create-room__header'>
                <h1 className='createRoomModal__title'> Create Room </h1>

                <input 
                    type="checkbox" 
                    name="private-room" 
                    role="switch" 
                    className="lock" 
                    checked={privateRoom}
                    onChange={event => togglePrivate(event.target.checked)}
                    title='Private room?'
                />
            </section>

            <section id="room-input">
                <h2 className='roomName__input-label'> Between 3 - 20 characters </h2>
                <input 
                    placeholder="Room Name" 
                    maxLength={20} 
                    minLength={3}
                    onChange={event => { setRoomName(event.target.value); setErrorMessage(''); }} 
                    className='roomName__input' 
                />

                <input 
                    placeholder="Password" 
                    maxLength={MAX_ROOM_PASSWORD_LENGTH} 
                    minLength={1}
                    type="password"
                    value={password}
                    disabled={!privateRoom}
                    onChange={event => setPassword(event.target.value)} 
                    className='password__input' 
                    autoComplete="new-password"
                />
            </section>

            {
                errorMessage.length > 0 ? <h2 className="error-message" role="alert"> {errorMessage} </h2> : <></>
            }

            <section className='createRoomModal__buttons'>
                <button onClick={close} className="app-button"> Cancel </button>
                <button 
                    onClick={createRoom} 
                    className="app-button" 
                    disabled={isCreating || roomName.length < 3 || (privateRoom && password.length < 1)}
                > 
                    Create 
                </button>
            </section>
        </dialog>
    );
}
