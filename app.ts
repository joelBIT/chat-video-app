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
import {initializeWebRtcEvents} from "./src/serverApplication/events/webRtcEvents.ts";
import userRouter from "./src/serverApplication/routes/userRoutes.ts";
import type { ActionState } from './src/types.ts';

dotenv.config({ path: './config.env' });
mongoose.set('sanitizeFilter', true);       // Any {"$ne": ...} that reaches a filter is treated as a value, not an operator
if (!process.env.SESSION_SECRET) {
    throw new Error("SESSION_SECRET must be set");     // Fail fast instead of at the first login
}

const app = express();
app.use(express.static(import.meta.dirname + "/dist/"));
app.use(express.json());
app.use(express.urlencoded({ extended: true}));

app.use('/register', userRouter);

app.all('/{*path}', async (req, res) => {
    res.redirect(`https://${req.get('host')}`);
});

app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {      // Global error handling
    console.log(err.stack);
    err.statusCode = err.statusCode || 500;

    const response: ActionState = {
        success: err.success || false,
        message: err.message
    }

    res.status(err.statusCode).json(response);
});

const CERT_DIR: string = process.env.CERTIFICATE_LOCATION ?? '.';

const expressServer = createServer({
    key: readFileSync(`${CERT_DIR}/privkey.pem`), 
    cert: readFileSync(`${CERT_DIR}/fullchain.pem`)
}, app);

const ORIGIN: string = process.env.NODE_ENV === 'production' ? process.env.URL as string : "https://localhost";

// Create our socket.io server... it will listen to our express port
const io = new Server(expressServer, {
    maxHttpBufferSize: 1e5,     // maximum message size 100 KB
    cors: {
        origin: [
            ORIGIN
        ],
        methods: ["GET", "POST"]
    }
});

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
    await initializeWebRtcEvents(io);
}

export default expressServer;