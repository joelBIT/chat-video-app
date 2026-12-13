import type { Socket } from "socket.io-client";
import { ERROR_CODE_SESSION_INVALID } from "../../serverApplication/utils/constants";

const FIRST_RETRY_MS = 1_000;
const MAX_RETRY_MS = 30_000;

/**
 * Socket.IO retries a lost connection by itself, but not one that a server middleware refused (e.g. the session could not be checked
 * because of a database error): the socket would stay disconnected for good. This connects it again, waiting longer after each refusal.
 * A refusal of the session itself is not retried, it cannot succeed: onSessionInvalid is called instead.
 *
 * @returns     a function that cancels a pending retry, to be called when the socket is disconnected on purpose
 */
export function retryWhenRefused(socket: Socket, onSessionInvalid: (message: string) => void): () => void {
    let delay: number = FIRST_RETRY_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function cancel(): void {
        clearTimeout(timer);
        delay = FIRST_RETRY_MS;
    }

    socket.on("connect", cancel);
    socket.on("connect_error", (error: Error & { data?: { code?: string } }) => {
        if (socket.active) {
            return;                 // A network problem: Socket.IO is already retrying
        }

        if (error.data?.code === ERROR_CODE_SESSION_INVALID) {
            cancel();
            onSessionInvalid(error.message);
            return;
        }

        console.log(error);
        clearTimeout(timer);
        timer = setTimeout(() => {
            if (!socket.active) {
                socket.connect();
            }
        }, delay);
        delay = Math.min(delay * 2, MAX_RETRY_MS);
    });

    return cancel;
}
