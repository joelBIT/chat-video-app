import { type ReactElement, useEffect, useRef, useState } from 'react';
import { useNavigate } from "react-router";
import { useMultiplex, useRoom } from '../../hooks';
import { NAMESPACE_ID_DM, ROOMS_URL } from '../../serverApplication/utils/constants';
import { chatStore, selectSelectedRooms } from '../../clientApplication/stores/chatStore';
import type { ChatUser, Room } from '../../types';

import "./AnswerCallModal.css";

/**
 * Modal used to answer an incoming call. A user can either hangup or take the call.
 */
export function AnswerCallModal({ answerCall, denyCall }: { answerCall: () => void, denyCall: () => void }): ReactElement {
    const dialogRef = useRef<HTMLDialogElement>(null);
    const [isAccepting, setIsAccepting] = useState<boolean>(false);         // Drives the disabled button
    const accepting = useRef<boolean>(false);                               // Synchronous guard against answering twice
    const isOpen = useRef<boolean>(false);                                  // False once the modal is gone (denied, or the caller cancelled)
    const navigate = useNavigate();
    const { changeRoom, changeNamespace, createPrivateRoom } = useRoom();
    const { remoteUsername } = useMultiplex();

    useEffect(() => {
        isOpen.current = true;
        if (!dialogRef.current?.open) {
            dialogRef.current?.showModal();
        }
        return () => { isOpen.current = false; };
    }, []);

    /**
     * Go to the conversation with the caller (creating it if this is the first contact) and answer the call. The call does not depend on
     * the conversation, so a conversation that cannot be opened (the server did not answer, or the caller is unknown) never stops the
     * call from being answered: the call panel is shown on every page.
     */
    async function acceptCall(): Promise<void> {
        if (accepting.current) {
            return;
        }
        accepting.current = true;
        setIsAccepting(true);

        changeNamespace(NAMESPACE_ID_DM);

        try {
            // The store is read now, after the namespace changed: a value from the render that started this function would be the old one
            const state = chatStore.getState();
            const conversation: Room | undefined = selectSelectedRooms(state).find((room: Room) => room.name === remoteUsername);
            const caller: ChatUser | undefined = Object.values(state.users).find((user: ChatUser) => user.username === remoteUsername);
            if (conversation) {
                changeRoom(conversation);
            } else if (caller) {
                await createPrivateRoom(caller);        // Resolves with the outcome, never hangs
            }
        } catch (error) {
            console.log(error);
        }

        if (!isOpen.current) {
            return;                 // Hung up or cancelled while the conversation was being opened: do not answer
        }

        navigate(ROOMS_URL, { replace: true });
        answerCall();
    }

    return (
        <dialog id="answerCallModal" ref={dialogRef} onCancel={() => denyCall()}>
            <h1 className='answerCallModal__title'> Incoming call from {remoteUsername} </h1>

            <section className='answerCallModal__buttons'>
                <button onClick={denyCall} className="app-button"> Hangup </button>
                <button onClick={acceptCall} className="app-button" disabled={isAccepting}> Answer </button>
            </section>
        </dialog>
    );
}