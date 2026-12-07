import { io } from "socket.io-client";

/**
 * The autoConnect=false prevents the Socket.IO client from opening a connection to the server right away.
 * Thus, you will need to call socket.connect() to make the Socket.IO client connect.
 * This can be useful for example when the user must provide some kind of credentials before connecting.
 * 
 * Always join the main namespace, because that is where the client gets the other namespaces from.
 */
export const socket = io({ autoConnect: false });

// Contains the multiplex sockets for namespaces "General", "DM", and "Games". The list index corresponds to the namespace ID.
export const multiplexSockets = [];

const TOKEN_KEY = "session-token";

/**
 * The signed token from the server, set after login and read whenever a namespace socket (re)connects. It is kept in sessionStorage
 * (per tab, gone when the tab is closed), so that a page refresh can resume the session instead of asking for the password again.
 * Storage can be unavailable (privacy settings), then the token only lives until the page is refreshed.
 */
let memoryToken = "";

export const session = {
    get token() {
        try {
            return sessionStorage.getItem(TOKEN_KEY) ?? memoryToken;
        } catch {
            return memoryToken;
        }
    },
    set token(value) {
        memoryToken = value;
        try {
            if (value) {
                sessionStorage.setItem(TOKEN_KEY, value);
            } else {
                sessionStorage.removeItem(TOKEN_KEY);
            }
        } catch {
            // Not stored; see above
        }
    }
};