import OfferSchema from "../schemas/offerSchema";
import type { Offer } from "../../types";
import { AppError } from "../errors/AppError";
import { assertString } from "../utils/validate";

const NEWEST_FIRST = { createdAt: -1 } as const;
const MAX_ICE_CANDIDATES = 100;         // Stored per side of a call. A real call sends a few dozen at most; the cap keeps the offer document small.

/**
 * Saves the offer, but only if neither the caller nor the callee is part of another offer. The unique index on "participants" (see
 * offerSchema) decides, atomically, so two calls that start at the same moment cannot both be saved.
 *
 * @returns     false if the caller or the callee is already part of another offer (nothing is saved then). Any other error propagates:
 *              do not announce an offer that was not saved.
 */
export async function saveOffer(offer: Offer): Promise<boolean> {
    try {
        await OfferSchema.create({ ...offer, participants: [offer.offererUserName, offer.answererUserName] });
        return true;
    } catch (error) {
        if ((error as { code?: number }).code === 11000) {
            return false;
        }

        throw error;
    }
}

export async function getOfferByOffererUsername(offererUserName: string): Promise<Offer> {
    assertString(offererUserName, "offererUserName");
    const offer = await OfferSchema.findOne({ offererUserName }).sort(NEWEST_FIRST);
    if (offer) {
        return mapOffer(offer);
    }

    throw new AppError(`No offerer with username ${offererUserName} found`, 404);
}

/**
 * The newest offer where the user is either the caller or the callee.
 */
export async function findOfferByParticipant(username: string): Promise<Offer | null> {
    assertString(username, "username");
    const offer = await OfferSchema.findOne({
        $or: [{ offererUserName: username }, { answererUserName: username }]
    }).sort(NEWEST_FIRST);

    return offer ? mapOffer(offer) : null;
}

export async function deleteOffersByParticipant(username: string): Promise<void> {
    assertString(username, "username");
    await OfferSchema.deleteMany({
        $or: [{ offererUserName: username }, { answererUserName: username }]
    });
}

/**
 * Atomically stores the answer, but only if the offer is addressed to answererUserName and is not answered yet.
 * Returns the offer as it was BEFORE the update, i.e. with the ICE candidates collected up to this moment.
 * Candidates pushed afterwards see the answer and are forwarded live instead.
 */
export async function saveAnswer(offererUserName: string, answererUserName: string, answer: RTCSessionDescriptionInit): Promise<Offer | null> {
    assertString(offererUserName, "offererUserName");
    assertString(answererUserName, "answererUserName");
    const previous = await OfferSchema.findOneAndUpdate(
        { offererUserName, answererUserName, answer: null },
        { $set: { answer } },
        { sort: NEWEST_FIRST, returnDocument: "before" }
    );

    return previous ? mapOffer(previous) : null;
}

/**
 * Atomically appends a candidate from the caller (at most MAX_ICE_CANDIDATES are kept). Returns the offer after the update (null if none exists).
 */
export async function addOfferIceCandidate(offererUserName: string, candidate: RTCIceCandidateInit): Promise<Offer | null> {
    assertString(offererUserName, "offererUserName");
    const updated = await OfferSchema.findOneAndUpdate(
        { offererUserName },
        { $push: { offerIceCandidates: { $each: [candidate], $slice: MAX_ICE_CANDIDATES } } },          // A positive $slice keeps the first ones
        { sort: NEWEST_FIRST, returnDocument: "after" }
    );

    return updated ? mapOffer(updated) : null;
}

export async function addAnswererIceCandidate(answererUserName: string, candidate: RTCIceCandidateInit): Promise<Offer | null> {
    assertString(answererUserName, "answererUserName");
    const updated = await OfferSchema.findOneAndUpdate(
        { answererUserName },
        { $push: { answererIceCandidates: { $each: [candidate], $slice: MAX_ICE_CANDIDATES } } },
        { sort: NEWEST_FIRST, returnDocument: "after" }
    );

    return updated ? mapOffer(updated) : null;
}

function mapOffer(offer: any): Offer {
    return {
        offererUserName: offer.offererUserName,
        offer: offer.offer,
        offerIceCandidates: [...offer.offerIceCandidates],
        answererUserName: offer.answererUserName,
        answer: offer.answer ?? null,
        answererIceCandidates: [...offer.answererIceCandidates],
        video: offer.video
    };
}

/**
 * Deletes the offers the user created as the caller. Offers addressed to the user are left alone.
 */
export async function deleteOffersByOfferer(offererUserName: string): Promise<void> {
    assertString(offererUserName, "offererUserName");
    await OfferSchema.deleteMany({ offererUserName });
}

/**
 * Atomically deletes the offer the caller made to this callee, but only while it is still unanswered. An answered offer is an
 * ongoing call and is left alone: it is ended with endCall, not withdrawn.
 *
 * @returns     true if an offer was deleted
 */
export async function deleteUnansweredOffer(offererUserName: string, answererUserName: string): Promise<boolean> {
    assertString(offererUserName, "offererUserName");
    assertString(answererUserName, "answererUserName");
    const result = await OfferSchema.deleteMany({ offererUserName, answererUserName, answer: null });

    return result.deletedCount > 0;
}

/**
 * Called once on startup. Offers cannot survive a server restart: every call ended with the old process. The unique index that keeps a
 * user in one offer at a time is created here, and awaited, so no offer is saved before it exists.
 */
export async function initializeOffers(): Promise<void> {
    await OfferSchema.deleteMany({});
    await OfferSchema.createIndexes();
}