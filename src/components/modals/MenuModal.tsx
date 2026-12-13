import { useEffect, useRef, useState, type ReactElement, type RefObject } from "react";
import { useRoom } from "../../hooks";
import type { ActionState, ChatUser } from "../../types";

import "./MenuModal.css";

/**
 * This menu modal is opened when a member card is clicked. A press outside the modal closes it, except on the card that opened it (anchorRef):
 * that card toggles the modal itself with its click. Otherwise the press would close the modal and the click right after it would open it again.
 */
export function MenuModal({member, isOpen, close, anchorRef}: {member: ChatUser, isOpen: boolean, close: () => void, anchorRef?: RefObject<HTMLElement | null>}): ReactElement {
    const modalRef = useRef<HTMLDivElement>(null);
    const [errorMessage, setErrorMessage] = useState<string>('');
    const [isOpening, setIsOpening] = useState<boolean>(false);
    const openingRef = useRef<boolean>(false);          // Synchronous guard: state is not updated yet when a second click arrives
    const { createPrivateRoom } = useRoom();

     useEffect(() => {
        if (isOpen) {
            document.addEventListener("mousedown", handleClickOutside);
        }

        return () => {
            document.removeEventListener("mousedown", handleClickOutside);
        };
        
    }, [isOpen, close]);

    function handleClickOutside(e: any): void {
        const value = e.target instanceof HTMLElement ? e.target : undefined;
        if (value && modalRef.current && !modalRef.current.contains(value) && !anchorRef?.current?.contains(value)) {
            close();
        }
    };

    /**
     * Change to private room in DM namespace and change selected room to that room. createPrivateRoom switches the namespace itself,
     * and only once the conversation exists, so nothing changes if it fails. The reason is shown here instead.
     * On success the page switches to the DM view, which unmounts this modal.
     */
    async function toPrivateChatRoom(): Promise<void> {
        if (openingRef.current) {
            return;                 // The conversation is already being opened: a second click must not send a second request
        }

        openingRef.current = true;
        setIsOpening(true);
        setErrorMessage('');
        try {
            const result: ActionState = await createPrivateRoom(member);
            if (!result.success) {
                setErrorMessage(result.message);
            }
        } finally {
            openingRef.current = false;
            setIsOpening(false);
        }
    }

    return (
        <div className="menu-modal" ref={modalRef}>
            <section className="menu-modal__header">
                <img src={`/${member.avatar}`} alt="User Avatar" className="user-avatar" />
             
                <section className="menu-modal__status">
                    <h2 className="member-status"> {member.online ? "Online" : "Offline"} </h2>
             
                    <div className={member.online ? "online-status online" : "online-status"} />
                </section>
            </section>

            <section className="menu-modal__content">
                <h2 className="menu-modal__username"> {member.username} </h2>

                <article className="communication-button" onClick={toPrivateChatRoom} aria-busy={isOpening}>
                    <img 
                        src="/chat-black.svg" 
                        alt="Text chat icon" 
                        title="Send DM" 
                        className="button__icon" 
                    />

                    <h2 className="button__label"> {isOpening ? "Opening..." : "Chat"} </h2>
                </article>

                {
                    errorMessage.length > 0 ? <p className="error-message" role="alert"> {errorMessage} </p> : <></>
                }
            </section>
        </div>
    )
}