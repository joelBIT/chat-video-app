import { type ReactElement } from "react";
import { useSocket } from "../../hooks";

import "./ReconnectBanner.css";

/**
 * Shown while the user is signed in but the connection dropped and Socket.IO is trying to get it back. The pages stay as they are
 * meanwhile (selected room, message drafts), so this banner is the only sign that anything is wrong.
 */
export function ReconnectBanner(): ReactElement | null {
    const { isReconnecting } = useSocket();

    if (!isReconnecting) {
        return null;
    }

    return (
        <section id="reconnectBanner" role="status" aria-live="polite">
            <p className="reconnect-text"> Connection lost. Trying to reconnect... </p>
        </section>
    );
}
