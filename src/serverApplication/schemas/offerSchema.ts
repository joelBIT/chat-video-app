import mongoose from 'mongoose';

export const offerSchema = new mongoose.Schema({
    offer: {
        type: Object,               // RTCSessionDescriptionInit
        required: [true, "An offer must exist when initiating an offer."]
    },
    offerIceCandidates: [],         // RTCIceCandidate[]
    offererUserName: {
        type: String,
        required: [true, "An offer must have a user that initiated the offer."],
        trim: true
    },
    answererIceCandidates: [],      // RTCIceCandidate[]
    answererUserName: {
        type: String,
        trim: true
    },
    answer: Object,                 // RTCSessionDescriptionInit | null
    video: {
        type: Boolean,
        default: false
    },
    participants: {
        type: [String],             // The offerer and the answerer. Only here for the unique index below; set by saveOffer
        default: undefined          // Not an empty array: an empty array is indexed too, and two of them would collide
    }
}, { timestamps: true });

// A user can be part of one offer at a time (an offer exists while the call rings and while it is ongoing). The database enforces that:
// on a unique index over an array, no value may occur in two documents, so saving an offer fails if the caller or the callee is already
// in another one. Checking first and saving afterwards could not do this: two users calling each other at the same moment would both pass
// the check. The partial filter keeps documents without the field out of the index.
offerSchema.index({ participants: 1 }, { unique: true, partialFilterExpression: { participants: { $exists: true } } });

const Offer = mongoose.model('Offer', offerSchema);

export default Offer;