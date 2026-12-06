import { type ReactElement } from "react";
import { Outlet, ScrollRestoration } from "react-router";
import { MultiplexProvider, RoomProvider, SocketProvider, UserProvider } from "./contexts";
import { CallPanel, Header, ReconnectBanner } from "./components";

export function App(): ReactElement {
    return (
        <UserProvider>
            <RoomProvider>
                <MultiplexProvider>
                    <SocketProvider>
                        <Header />
                        <ReconnectBanner />
                        <CallPanel />
                        <Outlet />
                        <ScrollRestoration />
                    </SocketProvider>
                </MultiplexProvider>
            </RoomProvider>
        </UserProvider>
    )
}
