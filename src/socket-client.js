import { io } from "socket.io-client";

/**
 * The autoConnect=false prevents the Socket.IO client from opening a connection to the server right away.
 * Thus, you will need to call socket.connect() to make the Socket.IO client connect.
 * This is used because the user must sign in first: the sign in request sets the session cookie, and the browser sends that cookie
 * with the connection (the namespace sockets below share this connection, so they carry it too).
 * 
 * Always join the main namespace, because that is where the client gets the other namespaces from.
 */
export const socket = io({ autoConnect: false });

// Contains the multiplex sockets for namespaces "General", "DM", and "Games". The list index corresponds to the namespace ID.
export const multiplexSockets = [];

const ACTIVE_KEY = "session-active";

/**
 * The session itself is in an httpOnly cookie, which scripts cannot read: that is the point. All this keeps is a hint that this tab was
 * signed in, so that a page refresh tries to resume the session instead of showing the sign-in page. It holds nothing secret, and it is
 * only a hint: the server decides whether the cookie is still valid. It is kept in sessionStorage (per tab, gone when the tab is closed).
 * Storage can be unavailable (privacy settings), then the hint only lives until the page is refreshed.
 */
let memoryActive = false;

export const session = {
    get active() {
        try {
            return sessionStorage.getItem(ACTIVE_KEY) === "1" || memoryActive;
        } catch {
            return memoryActive;
        }
    },
    set active(value) {
        memoryActive = value;
        try {
            if (value) {
                sessionStorage.setItem(ACTIVE_KEY, "1");
            } else {
                sessionStorage.removeItem(ACTIVE_KEY);
            }
        } catch {
            // Not stored; see above
        }
    }
};