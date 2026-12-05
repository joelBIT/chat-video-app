import { type ReactElement } from "react";
import { Outlet, ScrollRestoration } from "react-router";
import { MultiplexProvider, RoomProvider, SocketProvider, UserProvider } from "./contexts";
import { CallPanel, Header } from "./components";

export function App(): ReactElement {
    return (
        <UserProvider>
            <RoomProvider>
                <MultiplexProvider>
                    <SocketProvider>
                        <Header />
                        <CallPanel />
                        <Outlet />
                        <ScrollRestoration />
                    </SocketProvider>
                </MultiplexProvider>
            </RoomProvider>
        </UserProvider>
    )
}
