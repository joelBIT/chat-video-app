import { createServer } from 'node:https';
import { readFileSync } from 'node:fs';
import express from 'express';
import { Server } from 'socket.io';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import {authenticateNamespaces, login} from "./src/serverApplication/middleware/auth.ts";
import {initializeHomeEvents} from "./src/serverApplication/events/homeEvents.ts";
import {initializeDmEvents} from "./src/serverApplication/events/dmEvents.ts";
import {initializeGamesEvents} from "./src/serverApplication/events/gamesEvents.ts";
import {initializeCommonEvents} from "./src/serverApplication/events/commonEvents.ts";
import {initializeMainNamespaceEvents} from "./src/serverApplication/events/mainEvents.ts";
import {initializeHistoryEvents} from "./src/serverApplication/events/historyEvents.ts";
import {initializeWebRtcEvents} from "./src/serverApplication/events/webRtcEvents.ts";
import userRouter from "./src/serverApplication/routes/userRoutes.ts";
import sessionRouter from "./src/serverApplication/routes/sessionRoutes.ts";
import { assertSessionSecret } from "./src/serverApplication/utils/sessionToken.ts";
import { AppError } from "./src/serverApplication/errors/AppError.ts";
import { PROFILE_URL, REGISTER_ENDPOINT, ROOMS_URL, SESSION_ENDPOINT } from "./src/serverApplication/utils/constants.ts";
import { trustedProxyHops } from "./src/serverApplication/utils/clientAddress.ts";
import type { ActionState } from './src/types.ts';

dotenv.config({ path: './config.env' });
mongoose.set('sanitizeFilter', true);       // Any {"$ne": ...} that reaches a filter is treated as a value, not an operator
assertSessionSecret();          // Fail fast instead of at the first login: the secret must be set and long enough to be unguessable

/**
 * The address of this site, from the configuration (URL in config.env in production). It is the only origin that browsers may connect
 * from, and where visitors of unknown paths are sent. A Host header must not decide that: the client writes it.
 */
const ORIGIN: string = process.env.NODE_ENV === 'production' ? process.env.URL as string : "https://localhost";
if (process.env.NODE_ENV === 'production') {
    try {
        new URL(ORIGIN);
    } catch {
        throw new Error("URL in config.env must be the address of the site, for example https://chat.example.com");
    }
}

const app = express();

// req.ip (used by the rate limits) is the address of the other end of the connection. Behind reverse proxies that is the proxy, so every
// client would share one address and one rate limit budget. With TRUST_PROXY_HOPS set to the number of proxies, Express takes the address
// from X-Forwarded-For instead. Not set by default: with no proxy in front, that header is written by the client and would let it pick its own address.
const proxyHops: number = trustedProxyHops();
if (proxyHops > 0) {
    app.set("trust proxy", proxyHops);
}

app.use(express.static(import.meta.dirname + "/dist/"));
// JSON only, which is all the client sends. Do not add a parser for form posts: another site can submit a form to this server and so sign a
// visitor in to an account of its choice (login CSRF). It cannot send JSON, because the browser asks this server for permission first (CORS).
app.use(express.json());

app.use(REGISTER_ENDPOINT, userRouter);
app.use(SESSION_ENDPOINT, sessionRouter);

// The client-side routes get the application itself, so a refresh or a bookmark stays on that page.
app.get([PROFILE_URL, ROOMS_URL], (_req, res) => {
    res.sendFile("index.html", { root: import.meta.dirname + "/dist/" });
});

// Everything else goes to the front page. The address comes from the configuration: a redirect built from the Host header would send
// visitors wherever a request claims (an "open redirect"). Outside production there is no configured address that includes the port, so
// the Host header is used there, for a developer's own machine only.
app.all('/{*path}', (req, res) => {
    res.redirect(process.env.NODE_ENV === 'production' ? new URL(ORIGIN).origin : `https://${req.get('host')}`);
});

/**
 * The HTTP status of an error from a middleware (e.g. the body parser sets 400 or 413). An error without a valid error status is a 500.
 */
function statusOf(error: unknown): number {
    const { status, statusCode } = (error ?? {}) as { status?: unknown, statusCode?: unknown };
    const code: unknown = typeof statusCode === "number" ? statusCode : status;

    return typeof code === "number" && code >= 400 && code < 600 ? code : 500;
}

// Global error handling. Only the message of an AppError is written for the user. Any other error (a database error, a bug, a malformed request
// body) is logged in full, and the client gets a generic message, so internals such as database details or stack traces are never exposed.
app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) {
        return next(err);               // The response has already started: let Express close the connection
    }

    if (err instanceof AppError) {
        const response: ActionState = { success: false, message: err.message };
        res.status(err.statusCode).json(response);
        return;
    }

    console.log(err);
    const status: number = statusOf(err);
    const response: ActionState = {
        success: false,
        message: status < 500 ? "The request could not be processed." : "Something went wrong. Please try again later."
    };
    res.status(status).json(response);
});

const CERT_DIR: string = process.env.CERTIFICATE_LOCATION ?? '.';

const expressServer = createServer({
    key: readFileSync(`${CERT_DIR}/privkey.pem`), 
    cert: readFileSync(`${CERT_DIR}/fullchain.pem`)
}, app);

/**
 * True when a connection request has no Origin header (same-site requests often have none) or comes from this application's own origin.
 */
function isAllowedOrigin(origin: string | undefined): boolean {
    if (!origin) {
        return true;
    }

    try {
        return new URL(origin).origin === new URL(ORIGIN).origin;
    } catch {
        return false;
    }
}

// Create our socket.io server... it will listen to our express port
const io = new Server(expressServer, {
    maxHttpBufferSize: 1e5,     // maximum message size 100 KB
    // A browser sends the Origin header when a page of another site opens a connection. The session cookie is SameSite=Strict, which already keeps
    // it from such a request; this refuses the connection as well. Requests without an Origin (a page of this site polling) pass.
    allowRequest: (req, callback) => callback(null, isAllowedOrigin(req.headers.origin)),
    cors: {
        origin: [
            ORIGIN
        ],
        methods: ["GET", "POST"]
    }
});

app.set("io", io);              // The sign in and sign out requests close the connections of the session that ends
login(io);
authenticateNamespaces(io);

/**
 * Seeds the database and registers the socket event handlers. It needs the database connection, so server.js calls it once
 * connected, and starts listening only after it has finished: no client can connect to a half-initialized server.
 */
export async function initializeApplication(): Promise<void> {
    await initializeMainNamespaceEvents(io);
    await initializeCommonEvents(io);
    await initializeHomeEvents(io);
    await initializeDmEvents(io);
    await initializeGamesEvents(io);
    await initializeHistoryEvents(io);
    await initializeWebRtcEvents(io);
}

export default expressServer;