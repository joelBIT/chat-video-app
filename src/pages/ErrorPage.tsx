import { useEffect, type ReactElement } from "react";
import { isRouteErrorResponse, useNavigate, useRouteError } from "react-router";
import { HOME_URL } from "../serverApplication/utils/constants";

import "./ErrorPage.css";

/**
 * Shown by a route error boundary when something throws while a page renders. In routes.ts it is the boundary of the pages inside App, so
 * the providers, the header and the call panel stay mounted, and also the last resort for App itself. It is therefore not allowed to use
 * the contexts: at the last resort level they do not exist.
 *
 * The text is generic. The error itself (it can contain internal IDs) is only logged, and shown in development.
 */
export function ErrorPage(): ReactElement {
    const error: unknown = useRouteError();
    const navigate = useNavigate();

    useEffect(() => {
        console.error(error);
    }, [error]);

    const title: string = isRouteErrorResponse(error) && error.status === 404 ? "Page not found." : "Something went wrong.";
    const details: string = import.meta.env.DEV && error instanceof Error ? error.message : "";

    return (
        <main id="errorPage">
            <h1 className="message-failure"> {title} </h1>

            {
                details.length > 0 ? <p className="error-details"> {details} </p> : <></>
            }

            <section className="error-buttons">
                {/* The route error is cleared by navigating, so this shows the start page again (the chat, if the user is signed in). */}
                <button className="app-button" onClick={() => navigate(HOME_URL, { replace: true })}> Back to the start page </button>
                <button className="app-button" onClick={() => window.location.reload()}> Reload the page </button>
            </section>

            <p className="error-note"> Reloading the page normally keeps you signed in. </p>
        </main>
    );
}
