import { type ReactElement } from "react";
import { useMultiplex, useRoom, useUser } from "../../../hooks";
import { getUserByUsername } from "../../../clientApplication/services/userService";
import type { ChatUser } from "../../../types";

import "./ConversationHeader.css";

/**
 * Looks up the other user of a conversation. Returns undefined instead of throwing if the user is unknown.
 */
function findRemoteUser(username: string | undefined): ChatUser | undefined {
    if (!username) {
        return undefined;
    }

    try {
        return getUserByUsername(username);
    } catch {
        return undefined;
    }
}

/**
 * Header in DM rooms that is used for Web RTC calls (audio, video) and showing user status (in a call, offline).
 * It should not be possible to call users that are offline. It should not be possible to call users that are already in a call.
 */
export function ConversationHeader(): ReactElement | null {
    const { user } = useUser();
    const { selectedRoom } = useRoom();
    const { activeCall, isCalling, remoteUsername, initiateCall } = useMultiplex();

    const remoteUser = findRemoteUser(selectedRoom?.name);       // Derived on every render, so it follows the selected conversation
    if (!remoteUser) {
        return null;
    }

    /**
     * Parameter 'video' is true if it is a video call, otherwise false (only audio).
     */
    function callUser(video: boolean): void {
        initiateCall(user.username, remoteUser!.username, video);
    }

    // Only a participant in the call may hang up. Other users are shown text instead of the call buttons.
    const isInACall: boolean = remoteUser.username !== remoteUsername && remoteUser.inCall;

    if (isInACall) {
        return (
            <section id="conversationHeader">
                <p className="conversationHeader__text"> {remoteUser.username} is in a call </p>
            </section>
        );
    }

    if (!remoteUser.online) {
        return (
            <section id="conversationHeader">
                <p className="conversationHeader__text"> {remoteUser.username} is not online </p>
            </section>
        );
    }

    return (
        <section id="conversationHeader">
            {
                activeCall || isCalling ? <p className="conversationHeader__text"> In a call with {remoteUser.username} </p>
                :
                <section className="chat-buttons">
                    <article className="communication-button" onClick={() => callUser(false)}>
                        <img src="/audio.svg" alt="Audio chat icon" title="Call User" className="button__icon" />
                        <h2 className="button__label"> Audio </h2>
                    </article>

                    <article className="communication-button" onClick={() => callUser(true)}>
                        <img src="/video.svg" alt="Video chat icon" title="Video conference" className="button__icon" />
                        <h2 className="button__label"> Video </h2>
                    </article>
                </section>
            }
        </section>
    );
}