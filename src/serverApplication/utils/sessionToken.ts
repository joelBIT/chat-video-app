import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * After the main socket logs in, the server hands the client a short-lived signed token. 
 * Each namespace socket must present it, and the server takes the user ID from the token.
 *
 * The token is tied to a session: every sign in starts a new session ID, which is stored with the user. A token only works while its
 * session is the user's current one (see isCurrentSession), so a replaced or ended session cannot be used any more.
 */

export interface TokenClaims {
    userID: string;
    sessionId: string;
}

const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

// Read lazily: app.ts calls dotenv.config() after the imports have been evaluated.
function getSecret(): string {
    const secret = process.env.SESSION_SECRET;
    if (!secret) {
        throw new Error("SESSION_SECRET is not set");
    }
    return secret;
}

function sign(data: string): string {
    return createHmac("sha256", getSecret()).update(data).digest("base64url");
}

export function issueToken(userID: string, sessionId: string): string {
    const payload = Buffer.from(JSON.stringify({ uid: userID, sid: sessionId, exp: Date.now() + TOKEN_TTL_MS })).toString("base64url");
    return `${payload}.${sign(payload)}`;
}

/**
 * @returns the user ID and session ID inside a valid, unexpired token, otherwise null. Whether the session is still the current one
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
        return typeof uid === "string" && typeof sid === "string" && sid && typeof exp === "number" && exp > Date.now() ? { userID: uid, sessionId: sid } : null;
    } catch {
        return null;
    }
}