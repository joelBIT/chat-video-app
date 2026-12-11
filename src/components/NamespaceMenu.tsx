import { type ReactElement } from "react";
import { useNavigate, useLocation } from "react-router";
import { useMultiplex, useNamespaces, useRoom, useSelectedNamespaceId, useSocket } from "../hooks";
import type { Namespace } from "../types";
import { HOME_URL, PROFILE_URL, ROOMS_URL } from "../serverApplication/utils/constants";

import "./NamespaceMenu.css";

/**
 * Menu containing images for the available namespaces. A user can click on each namespace image to change selected namespace.
 */
export function NamespaceMenu(): ReactElement {
    const navigate = useNavigate();
    const location = useLocation();
    const { logout } = useSocket();
    const { changeNamespace } = useRoom();
    const namespaces: Namespace[] = useNamespaces();
    const selectedNamespaceId: number = useSelectedNamespaceId();
    const { activeCall, isCalling, isAnswering } = useMultiplex();
    const isLocked: boolean = activeCall || isCalling || isAnswering;          // The user stays in the conversation of the call

    /**
     * Only change namespace if chosen namespace is not already the selected namespace. During a call the namespace cannot be changed
     * (hiding this menu in the rooms page is only styling, and the profile page shows it too): the menu only leads back to the call.
     */
    async function changeActiveNamespace(namespace: Namespace): Promise<void> {
        if (!isLocked && selectedNamespaceId !== namespace.id) {
            changeNamespace(namespace.id);
        }
        
        if (location.pathname !== ROOMS_URL) {
            navigate(ROOMS_URL);
        }
    }

    function logoutUser(): void {
        logout();
        navigate(HOME_URL, { replace: true });
    }

    return (
        <section id="namespaceMenu">
            <section className="namespace-buttons">
                {
                    namespaces.map(namespace => 
                        <section 
                            key={namespace.id} 
                            className={selectedNamespaceId === namespace.id && location.pathname === ROOMS_URL ? "active-namespace" : "namespace"} 
                            onClick={() => changeActiveNamespace(namespace)}
                        >
                            <img 
                                src={`/${namespace.image}`} 
                                className="namespace-image" 
                                title={namespace.name} 
                                alt="Namespace icon"
                            />

                            <h2 className="namespace-name"> {namespace.name} </h2>
                        </section>
                    )
                }
            </section>

            <section className="other-buttons">
                <img 
                    src="/profile.svg" 
                    alt="Profile icon" 
                    title="Profile" 
                    className={location.pathname === PROFILE_URL ? "active-profile-button" : "profile-button"} 
                    onClick={() => { if (!isLocked) navigate(PROFILE_URL); }}
                />

                <img 
                    src="/disconnect.svg" 
                    alt="Disconnect icon" 
                    title="Disconnect" 
                    className="disconnect-button" 
                    onClick={logoutUser}
                />
            </section>
        </section>
    )
}