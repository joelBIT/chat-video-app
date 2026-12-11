import { createContext, type ReactElement, type ReactNode, useMemo } from "react";
import { useCurrentUser } from "../hooks/useChat";
import type { ChatUser } from "../types";

export interface UserContextProvider {
    user: ChatUser;
}

export const UserContext = createContext<UserContextProvider | undefined>(undefined);

/**
 * The signed-in user. The chat store holds every user, so this is only the one that is signed in (a placeholder with an empty username
 * when nobody is), and it follows the store: an update about the user from the server or from the profile page shows here at once.
 */
export function UserProvider({ children }: { children: ReactNode }): ReactElement {
    const user: ChatUser = useCurrentUser();
    const value = useMemo<UserContextProvider>(() => ({ user }), [user]);

    return (
        <UserContext.Provider value={value}>
            { children }
        </UserContext.Provider>
    );
}
