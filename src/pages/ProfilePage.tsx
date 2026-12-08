import { type ReactElement, useRef, useState } from "react";
import { Navigate } from "react-router";
import { useMultiplex, useRoom, useSocket, useUser } from "../hooks";
import { findUserByID, getUsersInSelectedRoom, saveUser } from "../clientApplication/services/userService";
import { NamespaceMenu } from "../components";
import type { ActionState, ChatUser } from "../types";
import { HOME_URL, ROOMS_URL } from "../serverApplication/utils/constants";

import "./ProfilePage.css";

/**
 * Page for viewing and updating profile information.
 */
export default function ProfilePage(): ReactElement {
    const { user, setUserInformation } = useUser();
    const { isReady, isResuming, updateUser } = useSocket();
    const { setRoomParticipants } = useRoom();
    const { activeCall, isCalling, isAnswering } = useMultiplex();
    const [pickedAvatar, setSelectedAvatar] = useState<string | null>(null);      // null until the user picks one
    const selectedAvatar: string = pickedAvatar ?? user.avatar;                 // The user may arrive after mounting (session resume)
    const [updatedResponse, setUpdatedResponse] = useState<ActionState>({message: '', success: false});
    const [isUpdating, setIsUpdating] = useState<boolean>(false);               // Drives the disabled button
    const updating = useRef<boolean>(false);                                    // Synchronous guard against updating twice

    if (isResuming) {
        return <main id="profilePage"><p role="status" className="restore-text"> Restoring your session... </p></main>;        // After a page refresh: do not send the user to the sign-in page
    }

    if (!isReady) {
        return <Navigate to={HOME_URL} replace />;
    }

    if (activeCall || isCalling || isAnswering) {
        return <Navigate to={ROOMS_URL} replace />;         // The user stays in the conversation of the call
    }

    /**
     * Updates the user by storing the information locally and sending the updated information to other clients.
     * Only update the profile information if the server sends back "success" = true. updateUser always settles (a missing answer counts as
     * a failure), so the button is released again whatever happened.
     */
    async function updateUserProfile(): Promise<void> {
        if (updating.current) {
            return;                 // A request is already in flight; a ref updates immediately, unlike state
        }

        updating.current = true;
        setIsUpdating(true);
        setUpdatedResponse({ message: '', success: false });
        try {
            // Only the avatar is changed. The rest comes from the store, which receives the server's updates (online, inCall, lastActive),
            // and not from the UserContext, whose copy can be older.
            const updatedUser: ChatUser = { ...(findUserByID(user.id) ?? user), avatar: selectedAvatar };
            const response: ActionState = await updateUser(updatedUser);
            if (response.success) {
                setUserInformation(updatedUser);
                saveUser(updatedUser);
                setRoomParticipants(getUsersInSelectedRoom());
            }
            setUpdatedResponse(response);
        } finally {
            updating.current = false;           // Always release the guard, whatever happened
            setIsUpdating(false);
        }
    }

    return (
        <main id="profilePage">
            <NamespaceMenu />

            <section id="profile-information">
                <h1 className="profile-title"> Profile information </h1>

                 <section id="select-avatar">
                    <h2 className="avatar-title"> Select Avatar </h2>

                    <section className="avatars">
                        <img 
                            src="/mario.png" 
                            alt="Mario avatar" 
                            onClick={() => setSelectedAvatar("mario.png")}
                            className={selectedAvatar === "mario.png" ? "selected-avatar": ""}
                        />

                        <img 
                            src="/wario.png" 
                            alt="Wario avatar" 
                            onClick={() => setSelectedAvatar("wario.png")} 
                            className={selectedAvatar === "wario.png" ? "selected-avatar": ""}
                        />

                        <img 
                            src="/mushroom.png" 
                            alt="Mushroom avatar" 
                            onClick={() => setSelectedAvatar("mushroom.png")} 
                            className={selectedAvatar === "mushroom.png" ? "selected-avatar": ""}
                        />
                    </section>
                </section>

                <button className="app-button" onClick={updateUserProfile} disabled={isUpdating}> Update </button>

                {
                    updatedResponse.message.length > 0 ?
                        <h2 className={updatedResponse.success ? "message" : "error-message"}> {updatedResponse.message} </h2>
                        : <></>
                }
            </section>
        </main>
    )
}