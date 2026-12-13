import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * After a successful sign in, the server hands the browser a short-lived signed token in an httpOnly cookie (see sessionCookie.ts), so
 * scripts on the page cannot read it. The browser sends it with every connection of the main socket and of the namespace sockets, and the
 * server takes the user ID from it.
 *
 * The token is tied to a session: every sign in starts a new session ID, which is stored with the user. A token only works while its
 * session is the user's current one (see isCurrentSession), so a replaced or ended session cannot be used any more.
 */

export interface TokenClaims {
    userID: string;
    sessionId: string;
    expiresAt: number;          // Open connections are closed at this time (see auth.ts)
}

export const SESSION_TTL_MS = 24 * 60 * 60 * 1000;           // The cookie lives as long as the token

export const MIN_SESSION_SECRET_LENGTH = 32;

// Read lazily: app.ts calls dotenv.config() after the imports have been evaluated.
function getSecret(): string {
    const secret = process.env.SESSION_SECRET;
    if (!secret) {
        throw new Error("SESSION_SECRET is not set");
    }
    if (secret.length < MIN_SESSION_SECRET_LENGTH) {
        throw new Error(`SESSION_SECRET must be at least ${MIN_SESSION_SECRET_LENGTH} characters. Generate one with: openssl rand -hex 32`);
    }
    return secret;
}

/**
 * Throws if SESSION_SECRET is missing or too short. Called once at start-up, so a weak secret stops the server instead of signing tokens
 * that can be guessed.
 */
export function assertSessionSecret(): void {
    getSecret();
}

function sign(data: string): string {
    return createHmac("sha256", getSecret()).update(data).digest("base64url");
}

export function issueToken(userID: string, sessionId: string): string {
    const payload = Buffer.from(JSON.stringify({ uid: userID, sid: sessionId, exp: Date.now() + SESSION_TTL_MS })).toString("base64url");
    return `${payload}.${sign(payload)}`;
}

/**
 * @returns the user ID, session ID and expiry time inside a valid, unexpired token, otherwise null. Whether the session is still the current one
 *          is not checked here.
 */
export function verifyToken(token: unknown): TokenClaims | null {
    if (typeof token !== "string") {
        return null;
    }

    const parts = token.split(".");
    if (parts.length !== 2) {
        return null;
    }

    const [payload, signature] = parts;
    const expected = Buffer.from(sign(payload));
    const actual = Buffer.from(signature);
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
        return null;
    }

    try {
        const { uid, sid, exp } = JSON.parse(Buffer.from(payload, "base64url").toString());
        return typeof uid === "string" && typeof sid === "string" && sid && typeof exp === "number" && exp > Date.now() ? { userID: uid, sessionId: sid, expiresAt: exp } : null;
    } catch {
        return null;
    }
}