type Entry = { count: number, resetAt: number };

/**
 * A fixed-window counter per key, kept in memory (this server runs as one process). Expired entries are purged regularly,
 * so the map cannot grow forever.
 */
function createRateLimiter(maxHits: number, windowMs: number) {
    const entries = new Map<string, Entry>();

    setInterval(() => {
        const now = Date.now();
        for (const [key, entry] of entries) {
            if (entry.resetAt < now) {
                entries.delete(key);
            }
        }
    }, windowMs).unref();               // Does not keep the process alive

    function current(key: string): Entry | undefined {
        const entry = entries.get(key);
        if (entry && entry.resetAt < Date.now()) {
            entries.delete(key);
            return undefined;
        }
        return entry;
    }

    return {
        isLimited(key: string): boolean {
            return (current(key)?.count ?? 0) >= maxHits;
        },
        hit(key: string): void {
            const entry = current(key);
            if (entry) {
                entry.count++;
            } else {
                entries.set(key, { count: 1, resetAt: Date.now() + windowMs });
            }
        },
        forgive(key: string): void {            // Takes back one hit
            const entry = current(key);
            if (entry && --entry.count <= 0) {
                entries.delete(key);
            }
        },
        reset(key: string): void {
            entries.delete(key);
        }
    };
}

/**
 * The address a request comes from, used as a rate limit key. IPv4-mapped IPv6 addresses become plain IPv4. A whole IPv6 /64 counts
 * as one client, because a single customer normally owns a whole /64 and could otherwise rotate addresses to get a fresh budget.
 */
export function clientKey(address: string | undefined): string {
    if (!address) {
        return "unknown";
    }

    const ip = address.split("%")[0].toLowerCase();                     // Strip an IPv6 zone id
    if (ip.startsWith("::ffff:") && ip.includes(".")) {
        return ip.slice(7);
    }
    if (!ip.includes(":")) {
        return ip;                                                       // IPv4
    }

    const [head, tail] = ip.split("::");
    const headGroups: string[] = head ? head.split(":") : [];
    const tailGroups: string[] = tail ? tail.split(":") : [];
    const groups: string[] = ip.includes("::")
        ? [...headGroups, ...Array<string>(Math.max(0, 8 - headGroups.length - tailGroups.length)).fill("0"), ...tailGroups]
        : headGroups;

    return `${groups.slice(0, 4).map((group: string) => group.padStart(4, "0")).join(":")}::/64`;
}



/******************
* Room passwords  *
******************/

// Limits failed password attempts per user (not per socket, so more connections do not give more guesses).
const roomPasswordLimiter = createRateLimiter(5, 60_000);

export function isLockedOut(key: string): boolean {
    return roomPasswordLimiter.isLimited(key);
}

/**
 * Counts an attempt. Call this BEFORE the password is checked, right after isLockedOut with no await in between: checking is slow, so
 * parallel attempts would otherwise all pass the limit before the first failure is recorded.
 */
export function recordPasswordAttempt(key: string): void {
    roomPasswordLimiter.hit(key);
}

/**
 * A correct password gives back its own attempt only. Not a reset: knowing one room's password must not buy more guesses at another's.
 */
export function recordPasswordSuccess(key: string): void {
    roomPasswordLimiter.forgive(key);
}



/**********
* Calls   *
**********/

// A call rings the callee, and starting, cancelling and ending calls updates the user's status for every client. Calling and cancelling
// over and over would therefore both harass the callee and flood everybody, so calls are limited three ways: per caller, per
// caller + callee pair (the same person cannot be rung again and again) and per callee (several callers cannot gang up on one user).
const callerLimiter = createRateLimiter(10, 60_000);
const callPairLimiter = createRateLimiter(3, 60_000);
const calleeLimiter = createRateLimiter(10, 60_000);

function callPairKey(caller: string, callee: string): string {
    return `${caller.toLowerCase()}|${callee.toLowerCase()}`;
}

export function isCallBlocked(caller: string, callee: string): boolean {
    return callerLimiter.isLimited(caller.toLowerCase())
        || callPairLimiter.isLimited(callPairKey(caller, callee))
        || calleeLimiter.isLimited(callee.toLowerCase());
}

/** Counts a call attempt. Call it right after isCallBlocked, with no await in between, so parallel attempts cannot all slip in. */
export function recordCallAttempt(caller: string, callee: string): void {
    callerLimiter.hit(caller.toLowerCase());
    callPairLimiter.hit(callPairKey(caller, callee));
    calleeLimiter.hit(callee.toLowerCase());
}



/*********************
* Room memberships   *
*********************/

// Joining and leaving a Games room is announced to every client (public rooms), so a user may only change memberships so often.
const membershipLimiter = createRateLimiter(10, 60_000);

export function isMembershipChangeBlocked(userID: string): boolean {
    return membershipLimiter.isLimited(userID);
}

export function recordMembershipChange(userID: string): void {
    membershipLimiter.hit(userID);
}



/*****************
* Room creation  *
*****************/

// A new room is stored permanently and sent to every client, so each user (not each socket) may only create a few.
const roomCreationLimiter = createRateLimiter(5, 60 * 60_000);

export function isRoomCreationBlocked(userID: string): boolean {
    return roomCreationLimiter.isLimited(userID);
}

/** Call this BEFORE the room is saved, with no await after isRoomCreationBlocked, so parallel requests cannot all slip in. */
export function recordRoomCreation(userID: string): void {
    roomCreationLimiter.hit(userID);
}

/** No room was created (for example because the name is taken). */
export function forgiveRoomCreation(userID: string): void {
    roomCreationLimiter.forgive(userID);
}



/********
* Login *
********/

// Two budgets. The address budget stops one address from trying many usernames (password spraying). The address + username budget
// stops one address from guessing one account. Neither locks an account for everybody: a lockout per username alone would let an
// attacker lock a victim out by failing on purpose. Here an attacker can only lock out their own address.
const loginAddressLimiter = createRateLimiter(20, 10 * 60_000);
const loginAccountLimiter = createRateLimiter(5, 15 * 60_000);

export function isLoginBlocked(ip: string, username: string): boolean {
    return loginAddressLimiter.isLimited(ip) || loginAccountLimiter.isLimited(`${ip}|${username}`);
}

/**
 * Counts an attempt. Call this BEFORE the password is checked: checking is slow, so parallel attempts would otherwise all
 * pass the limit before the first failure is recorded.
 */
export function recordLoginAttempt(ip: string, username: string): void {
    loginAddressLimiter.hit(ip);
    loginAccountLimiter.hit(`${ip}|${username}`);
}

/**
 * A correct password gives the budget back.
 */
export function recordLoginSuccess(ip: string, username: string): void {
    loginAddressLimiter.forgive(ip);
    loginAccountLimiter.reset(`${ip}|${username}`);
}



/************
* Messages  *
************/

// Every message is stored permanently, so what a user can send is limited per user (not per socket or namespace, see limitEvents): bursts,
// an hour of steady sending, and a day. The daily budget is what bounds how much one account can make the database grow.
const messageLimiters = [
    createRateLimiter(10, 10_000),
    createRateLimiter(600, 60 * 60_000),
    createRateLimiter(2000, 24 * 60 * 60_000)
];

/**
 * Counts a message, unless the user has used up one of the budgets. Call it BEFORE the message is saved. A refused message does not count.
 *
 * @returns     false if the message must not be accepted
 */
export function recordMessageAttempt(userID: string): boolean {
    if (messageLimiters.some((limiter) => limiter.isLimited(userID))) {
        return false;
    }

    messageLimiters.forEach((limiter) => limiter.hit(userID));
    return true;
}



/*************
* Registration *
*************/

const registerAttemptLimiter = createRateLimiter(15, 15 * 60_000);         // Every request, whatever the outcome
const registrationLimiter = createRateLimiter(5, 60 * 60_000);             // Accounts actually created

export function isRegisterBlocked(ip: string): boolean {
    return registerAttemptLimiter.isLimited(ip) || registrationLimiter.isLimited(ip);
}

export function recordRegisterAttempt(ip: string): void {
    registerAttemptLimiter.hit(ip);
}

export function recordRegistration(ip: string): void {
    registrationLimiter.hit(ip);
}