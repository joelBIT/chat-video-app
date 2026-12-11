import type { Socket } from "socket.io";

let cachedHops: number | undefined;

/**
 * How many reverse proxies (nginx, Caddy, a load balancer, ...) sit between the clients and this server: the TRUST_PROXY_HOPS setting.
 * The default is 0, which is right when clients connect to the server directly, as they do with the current docker compose file. Then
 * the forwarding headers of a request are only what the client wrote itself, and they are never believed. Only set it when the proxies
 * really are there, and to their exact number: every proxy appends the address it got the connection from to X-Forwarded-For, so the
 * address that the first trusted proxy saw is the one that many hops from the end of the header. A client cannot change that one.
 *
 * Read when first needed and not when the module is loaded, because config.env is loaded (dotenv) after the imports have run.
 */
export function trustedProxyHops(): number {
    if (cachedHops === undefined) {
        const value: string = process.env.TRUST_PROXY_HOPS ?? "0";
        const hops: number = Number(value);
        if (!Number.isInteger(hops) || hops < 0 || hops > 10) {
            console.warn(`TRUST_PROXY_HOPS must be a whole number from 0 to 10 (got "${value}"). Using 0.`);
            cachedHops = 0;
        } else {
            cachedHops = hops;
        }
    }

    return cachedHops;
}

/**
 * The address a socket connection comes from, for rate limiting. The handshake address is the other end of the TCP connection, which is
 * the proxy when there is one; with trusted proxies the address they report is used instead (see trustedProxyHops).
 * Express does the same for requests when "trust proxy" is set (see app.ts), so req.ip and this function agree.
 */
export function socketAddress(socket: Pick<Socket, "handshake">): string | undefined {
    const hops: number = trustedProxyHops();
    if (hops > 0) {
        const header: string | string[] | undefined = socket.handshake.headers["x-forwarded-for"];
        const addresses: string[] = (Array.isArray(header) ? header.join(",") : header ?? "")
            .split(",")
            .map((address: string) => address.trim())
            .filter((address: string) => address.length > 0);

        const forwarded: string | undefined = addresses[addresses.length - hops];
        if (forwarded) {
            return forwarded;
        }
    }

    return socket.handshake.address;
}
