/**
 * The WebRTC types that the signaling server passes on (see types.ts). In the browser they come from the "dom" library, which the server
 * is not checked with (tsconfig.server.json), so the parts it needs are declared here.
 */
interface RTCSessionDescriptionInit {
    type: "answer" | "offer" | "pranswer" | "rollback";
    sdp?: string;
}

interface RTCIceCandidateInit {
    candidate?: string;
    sdpMid?: string | null;
    sdpMLineIndex?: number | null;
    usernameFragment?: string | null;
}

type RTCIceCandidate = RTCIceCandidateInit;
