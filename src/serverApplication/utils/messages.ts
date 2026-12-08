import type { Message } from "../../types";
import { MAX_MESSAGE_LENGTH } from "./constants";

/**
 * The ID that the client gives a message it sends, and keeps when it sends the same message again after not getting an answer. The server
 * stores it with the message, so a second send of the same ID is recognized (see saveMessage). It is not part of the message that is
 * sent on to the clients.
 */
export function getClientId(input: unknown): string | undefined {
    const id: unknown = (input as { clientId?: unknown } | null)?.clientId;
    return typeof id === "string" && id.length > 0 && id.length <= 64 ? id : undefined;
}

/**
 * Build trusted messages. The server decides from, public and date. The client only supplies to and text. 
 * This also stops whitespace-only messages, oversized text and client-forged timestamps.
 */
export function buildMessage(from: string, input: unknown, isPublic: boolean): Message | null {
    if (typeof input !== "object" || input === null) {
        return null;
    }

    const { to, text } = input as Record<string, unknown>;
    if (typeof to !== "string" || typeof text !== "string") {
        return null;
    }

    const trimmed = text.trim();
    if (trimmed.length === 0 || trimmed.length > MAX_MESSAGE_LENGTH) {
        return null;
    }

    return { from, to, public: isPublic, text: trimmed, date: Date.now() };
}