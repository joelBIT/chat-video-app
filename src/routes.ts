import { createBrowserRouter } from "react-router";
import { HOME_URL, PROFILE_URL, ROOMS_URL } from "./serverApplication/utils/constants";
import { App } from "./App";
import LandingPage from "./pages/LandingPage";
import RoomsPage from "./pages/RoomsPage";
import ProfilePage from "./pages/ProfilePage";
import { ErrorPage } from "./pages/ErrorPage";

export const routes = createBrowserRouter([
    {
        path: HOME_URL,
        Component: App,
        ErrorBoundary: ErrorPage,           // Last resort: only an error in App itself or in one of its providers ends up here, and replaces everything
        children: [
            {
                // Pathless route that only adds an error boundary around the pages. An error in a page is caught here, below App, so the
                // providers (sockets, rooms, user), the header and the call panel stay mounted: a call goes on, and nobody is signed out.
                ErrorBoundary: ErrorPage,
                children: [
                    {
                        index: true,
                        Component: LandingPage
                    },
                    {
                        path: ROOMS_URL,
                        Component: RoomsPage
                    },
                    {
                        path: PROFILE_URL,
                        Component: ProfilePage
                    }
                ]
            }
        ]
    }
]);