import mongoose from 'mongoose';
import expressServer, { initializeApplication } from "./app";

process.on("unhandledRejection", (reason) => {
    console.error("Unhandled rejection:", reason);
});

process.on("uncaughtException", (error) => {
    console.error("Uncaught exception:", error);
    process.exit(1);            // State may be corrupt: exit and let Docker restart the container
});

const PORT = process.env.PORT ?? 8181;

/**
 * Connects to the database, prepares the application, and only then accepts connections. A failure in any step stops the
 * process (Docker restarts the container) instead of leaving a running server without its handlers.
 */
async function start() {
    await mongoose.connect(process.env.DATABASE_URI);
    console.log('Connected to database');

    await initializeApplication();

    expressServer.listen(PORT, () => {
        console.log(`Server listening on port ${PORT}`);
    });
}

start().catch((error) => {
    console.error(error);
    process.exit(1);
});