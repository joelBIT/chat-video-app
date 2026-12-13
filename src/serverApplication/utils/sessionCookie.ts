import type { CookieOptions } from "express";

/**
 * The session cookie: it holds the signed token (see sessionToken.ts) that proves who the user is.
 *  - httpOnly: scripts on the page cannot read it, so a cross-site scripting bug cannot steal the session.
 *  - secure: only sent over HTTPS. The "__Host-" prefix makes browsers refuse the cookie unless it is secure, has path "/" and no domain.
 *  - sameSite strict: not sent with requests that other sites start, which stops cross-site request forgery and cross-site WebSocket hijacking.
 */
export const SESSION_COOKIE_NAME = "__Host-session";

export const sessionCookieOptions: CookieOptions = {
    httpOnly: true,
    secure: true,
    sameSite: "strict",
    path: "/"
};

/**
 * The session token in a Cookie request header, or undefined.
 */
export function readSessionCookie(cookieHeader: string | undefined): string | undefined {
    if (!cookieHeader) {
        return undefined;
    }

    for (const part of cookieHeader.split(";")) {
        const separator: number = part.indexOf("=");
        if (separator > 0 && part.slice(0, separator).trim() === SESSION_COOKIE_NAME) {
            try {
                return decodeURIComponent(part.slice(separator + 1).trim());
            } catch {
                return undefined;           // Not a value that this server wrote
            }
        }
    }

    return undefined;
}
