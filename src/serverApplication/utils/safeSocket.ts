import type { Socket } from "socket.io";

/**
 * Registers an event handler whose failures are logged instead of crashing the server:
 * synchronous throws and rejected promises are both caught.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function safeOn(socket: Socket, event: string, handler: (...args: any[]) => unknown): void {
    socket.on(event, (...args: unknown[]) => {
        try {
            const result = handler(...args);
            if (result instanceof Promise) {
                result.catch((error: unknown) => console.log(`Error in "${event}" handler:`, error));
            }
        } catch (error) {
            console.log(`Error in "${event}" handler:`, error);
        }
    });
}

/**
 * Drops events from a socket that sends too many per second.
 *
 * - maxPerSecond caps all events of the socket together.
 * - perEventPerSecond sets a lower (or higher) cap for single events. An event that is not listed there is capped at
 *   DEFAULT_EVENT_LIMIT, so a high maxPerSecond only helps the events that name a higher limit of their own (for example ICE candidates).
 */
const DEFAULT_EVENT_LIMIT = 30;

export function limitEvents(socket: Socket, maxPerSecond: number = DEFAULT_EVENT_LIMIT, perEventPerSecond: Record<string, number> = {}): void {
    let windowStart = Date.now();
    let count = 0;
    const eventCounts = new Map<string, number>();

    socket.on("error", () => { });          // Without a listener, Socket.IO prints a warning for every rejected packet

    socket.use((packet, next) => {
        const now = Date.now();
        if (now - windowStart >= 1000) {
            windowStart = now;
            count = 0;
            eventCounts.clear();
        }

        if (++count > maxPerSecond) {
            return next(new Error("Rate limit exceeded."));
        }

        const event: unknown = packet[0];
        if (typeof event === "string") {
            const eventCount: number = (eventCounts.get(event) ?? 0) + 1;
            eventCounts.set(event, eventCount);
            if (eventCount > (perEventPerSecond[event] ?? DEFAULT_EVENT_LIMIT)) {
                return next(new Error("Rate limit exceeded."));
            }
        }
        next();
    });
}

/**
 * Answers the acknowledgement callback of an event with an ActionState. The client decides whether it supplies a callback, and anything
 * it sends could be something other than a function, so this checks first.
 */
export function sendAck(ackCallback: unknown, success: boolean, message: string): void {
    if (typeof ackCallback === "function") {
        ackCallback({ success, message });
    }
}
