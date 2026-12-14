import type { Server } from "socket.io";
import { ANSWER_RESPONSE, DENY_CALL, END_CALL, NAMESPACE_DM_ENDPOINT, NEW_ANSWER, NEW_OFFER, 
    NEW_OFFER_AWAITING, NEW_OFFER_CANCELLED, RECEIVED_ICE_CANDIDATE_FROM_SERVER, 
    SEND_ICE_CANDIDATE_TO_SIGNALING_SERVER } from "../utils/constants";
import type { ChatUser, Offer } from "../../types";
import type { ISocket } from "../interfaces";
import { addAnswererIceCandidate, addOfferIceCandidate, initializeOffers, deleteOffersByOfferer, deleteOffersByParticipant, deleteUnansweredOffer, 
    findOfferByParticipant, getOfferByOffererUsername, saveAnswer, saveOffer } from "../dao/webRtcDAO";
import { findUserByUsername, updateInCallStatus } from "../dao/userDAO";
import { isCallBlocked, recordCallAttempt } from "../utils/rateLimit";
import { publishPresence } from "../utils/presence";

/**
 * Initializes events related to WebRTC. WebRTC is only used in namespace 1 (DMs).
 */
export async function initializeWebRtcEvents(io: Server): Promise<void> {
    await initializeOffers();

    io.of(NAMESPACE_DM_ENDPOINT).on("connection", (socket: ISocket) => {
        const username = socket.username;
        if (!username) {
            socket.disconnect(true);
            return;
        }

        // This socket's events run strictly in the order they arrived. The handlers are async, and an ICE candidate
        // must not be processed before the offer (or answer) it belongs to has been saved.
        let queue: Promise<void> = Promise.resolve();
        function on(event: string, handler: (...args: unknown[]) => Promise<void>): void {
            socket.on(event, (...args: unknown[]) => {
                queue = queue.then(() => handler(...args)).catch((error) => console.log(error));
            });
        }

        on(NEW_OFFER, async (toUsername: unknown, video: unknown, newOffer: unknown, ackFunction: unknown) => {
            const description = toSessionDescription(newOffer, "offer");
            if (typeof toUsername !== "string" || typeof video !== "boolean" || !description || toUsername === username) {
                return reply(ackFunction, false, "Invalid call.");
            }

            // No await between the check and the count. Done before any database work, so a flood of calls is cheap to refuse.
            if (isCallBlocked(username, toUsername)) {
                return reply(ackFunction, false, "Too many calls. Try again in a minute.");
            }
            recordCallAttempt(username, toUsername);

            try {
                const callee: ChatUser = await findUserByUsername(toUsername);        // Ignores case, so this is the registered spelling
                if (callee.username === username) {
                    return reply(ackFunction, false, "Invalid call.");              // "Bob" and "bob" are the same user
                }
                if (!callee.online) {
                    return reply(ackFunction, false, `${callee.username} is offline.`);
                }

                // An offer row exists while a call rings and while it is ongoing, so it tells who is busy. These checks give the user a clear
                // reason, but they cannot be the guard: another call can start between them and the save below. The guard is saveOffer.
                const callerOffer: Offer | null = await findOfferByParticipant(username);
                if (callerOffer?.answer) {
                    return reply(ackFunction, false, "You are already in a call.");
                }
                if (callerOffer && callerOffer.answererUserName === username) {
                    return reply(ackFunction, false, "You have an incoming call.");
                }

                const calleeOffer: Offer | null = await findOfferByParticipant(callee.username);
                if (calleeOffer && calleeOffer.offererUserName !== username) {
                    return reply(ackFunction, false, `${callee.username} is busy.`);
                }

                if (callerOffer) {
                    // An earlier offer of this user that was never answered is replaced. Its callee is told, so they stop ringing.
                    await deleteOffersByOfferer(username);
                    try {
                        const previousCallee: ChatUser = await findUserByUsername(callerOffer.answererUserName);
                        io.of(NAMESPACE_DM_ENDPOINT).to(previousCallee.id).emit(NEW_OFFER_CANCELLED, username);
                    } catch (error) {
                        console.log(error);
                    }
                }

                const offer: Offer = {
                    offererUserName: username,
                    offer: description,
                    offerIceCandidates: [],
                    answererUserName: callee.username,
                    answer: null,
                    answererIceCandidates: [],
                    video
                };
                if (!(await saveOffer(offer))) {
                    // The caller or the callee got into another offer after the checks above (two users calling each other at the same
                    // moment, or two callers ringing the same user). Nothing was saved. Say who is the problem.
                    const current: Offer | null = await findOfferByParticipant(username);
                    if (current?.answererUserName === username) {
                        return reply(ackFunction, false, "You have an incoming call.");
                    }
                    if (current?.offererUserName === username) {
                        return reply(ackFunction, false, "You are already in a call.");
                    }
                    return reply(ackFunction, false, `${callee.username} is busy.`);
                }

                updateUserStatus(io, username, true);
                io.of(NAMESPACE_DM_ENDPOINT).to(callee.id).emit(NEW_OFFER_AWAITING, offer);
                reply(ackFunction, true, "Calling.");
            } catch (error) {
                console.log(error);
                reply(ackFunction, false, "Could not start the call.");
            }
        });

        on(NEW_OFFER_CANCELLED, async (recipientUsername: unknown) => {
            if (typeof recipientUsername !== "string") {
                return;
            }

            // Only the caller's own offer to this recipient, and only while it is unanswered, can be withdrawn. An ongoing call is ended
            // with END_CALL instead. Without a matching offer nothing happens and nobody is notified, so a client cannot make the
            // server tell an arbitrary user that a call was cancelled.
            const withdrawn: boolean = await deleteUnansweredOffer(username, recipientUsername);
            if (!withdrawn) {
                return;
            }

            try {
                const recipient: ChatUser = await findUserByUsername(recipientUsername);
                io.of(NAMESPACE_DM_ENDPOINT).to(recipient.id).emit(NEW_OFFER_CANCELLED, username);
            } catch (error) {
                console.log(error);
            }

            await updateUserStatus(io, username, false);
        });

        on(DENY_CALL, async (offererUsername: unknown) => {
            if (typeof offererUsername !== "string") {
                return;
            }

            const offer: Offer = await getOfferByOffererUsername(offererUsername);
            if (offer.answererUserName !== username) {
                return;                                     // Only the callee can deny a call
            }

            // Already answered: the callee gave up without getting the server's confirmation (the ack timed out). Both are marked as in a
            // call and the caller is in it, so end it like a call. DENY_CALL would only reset the caller.
            if (offer.answer) {
                await endCall(io, username, true);
                return;
            }

            await deleteOffersByParticipant(offererUsername);
            const offerer: ChatUser = await findUserByUsername(offererUsername);
            io.of(NAMESPACE_DM_ENDPOINT).to(offerer.id).emit(DENY_CALL, username);
            await updateUserStatus(io, offererUsername, false);
        });

        on(NEW_ANSWER, async (sentOffer: unknown, ackFunction: unknown) => {
            if (typeof ackFunction !== "function") {
                return;
            }

            // The ack carries the caller's ICE candidates (an array, possibly empty) on success, and null when the answer was not accepted.
            const { offererUserName, answer: sentAnswer } = (sentOffer ?? {}) as Partial<Offer>;
            const answer = toSessionDescription(sentAnswer, "answer");
            if (typeof offererUserName !== "string" || !answer) {
                return ackFunction(null);
            }

            // Only the callee of this offer can answer it, and only once.
            let previous: Offer | null = null;
            try {
                previous = await saveAnswer(offererUserName, username, answer);
            } catch (error) {
                console.log(error);
            }

            if (!previous) {
                return ackFunction(null);           // The offer was cancelled, denied, already answered, or never existed
            }

            // The callee gets the caller's candidates collected so far...
            ackFunction(previous.offerIceCandidates);

            // ...and the caller gets the answer together with the callee's candidates collected so far.
            const offerer: ChatUser = await findUserByUsername(previous.offererUserName);
            io.of(NAMESPACE_DM_ENDPOINT).to(offerer.id).emit(ANSWER_RESPONSE, { ...previous, answer });
            await updateUserStatus(io, username, true);
        });

        on(SEND_ICE_CANDIDATE_TO_SIGNALING_SERVER, async (payload: unknown) => {
            const { didIOffer, iceCandidate: rawCandidate } = (payload ?? {}) as { didIOffer?: unknown, iceCandidate?: unknown };
            const iceCandidate = toIceCandidate(rawCandidate);
            if (!iceCandidate) {
                return;
            }

            const fromOfferer: boolean = didIOffer === true;
            const offer: Offer | null = fromOfferer
                ? await addOfferIceCandidate(username, iceCandidate)
                : await addAnswererIceCandidate(username, iceCandidate);

            // Not answered yet: the candidate is stored and travels with the answer / the NEW_ANSWER ack.
            if (!offer?.answer) {
                return;
            }

            const peerUsername: string = fromOfferer ? offer.answererUserName : offer.offererUserName;
            const peer: ChatUser = await findUserByUsername(peerUsername);
            io.of(NAMESPACE_DM_ENDPOINT).to(peer.id).emit(RECEIVED_ICE_CANDIDATE_FROM_SERVER, iceCandidate);
        });

        on(END_CALL, async () => {
            await endCall(io, username, true);
        });

        on("disconnect", async () => {
            // A dropped connection can linger on the server for a while. If the user already has a newer DM socket (they reconnected),
            // this one is only a leftover, and it must not end a call the user is part of: that call may have been started after the drop.
            // Socket.IO removes a socket from its rooms before it emits "disconnect", so this socket does not count itself.
            const userID = socket.userID;
            if (userID && (await io.of(NAMESPACE_DM_ENDPOINT).in(userID).fetchSockets()).length > 0) {
                return;
            }

            await endCall(io, username, false);         // A closed tab or lost connection ends the call too
        });
    });
}

/**
 * Ends the call the user is part of: tells the other party, deletes the offer and clears both users' "in a call" status.
 * With alwaysReset the user's own status is cleared even if no offer exists.
 */
async function endCall(io: Server, username: string, alwaysReset: boolean): Promise<void> {
    const offer: Offer | null = await findOfferByParticipant(username);

    if (offer) {
        const peerUsername: string = offer.offererUserName === username ? offer.answererUserName : offer.offererUserName;
        await deleteOffersByParticipant(username);

        try {
            const peer: ChatUser = await findUserByUsername(peerUsername);
            io.of(NAMESPACE_DM_ENDPOINT).to(peer.id).emit(END_CALL, username);     // The name lets the other client say who ended the call
        } catch (error) {
            console.log(error);
        }

        await updateUserStatus(io, peerUsername, false);
    }

    if (offer || alwaysReset) {
        await updateUserStatus(io, username, false);
    }
}

/**
 * Update if a user is in a call or not, and inform application users about the state change.
 */
async function updateUserStatus(io: Server, username: string, inCall: boolean): Promise<void> {
    try {
        const user: ChatUser = await findUserByUsername(username);
        await updateInCallStatus(user.id, inCall);
        user.inCall = inCall;
        publishPresence(io, user);
    } catch (error) {
        console.log(error);
    }
}

function toIceCandidate(value: unknown): RTCIceCandidateInit | null {
    if (typeof value !== "object" || value === null) {
        return null;
    }

    const { candidate, sdpMid, sdpMLineIndex, usernameFragment } = value as Record<string, unknown>;
    if (typeof candidate !== "string" || candidate.length >= 2000) {
        return null;
    }

    return {
        candidate,
        sdpMid: typeof sdpMid === "string" ? sdpMid : null,
        sdpMLineIndex: typeof sdpMLineIndex === "number" ? sdpMLineIndex : null,
        usernameFragment: typeof usernameFragment === "string" ? usernameFragment : null
    };
}

function reply(ackFunction: unknown, success: boolean, message: string): void {
    if (typeof ackFunction === "function") {
        ackFunction({ success, message });
    }
}

function toSessionDescription(value: unknown, type: "offer" | "answer"): RTCSessionDescriptionInit | null {
    if (typeof value !== "object" || value === null) {
        return null;
    }

    const { type: actualType, sdp } = value as Record<string, unknown>;
    if (actualType !== type || typeof sdp !== "string" || sdp.length > 20_000) {
        return null;
    }

    return { type, sdp };
}