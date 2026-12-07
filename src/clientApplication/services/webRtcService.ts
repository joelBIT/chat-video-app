import { multiplexSockets } from "../../socket-client";
import { NAMESPACE_ID_DM, NEW_ANSWER, NEW_OFFER, NEW_OFFER_CANCELLED, SEND_ICE_CANDIDATE_TO_SIGNALING_SERVER } from "../../serverApplication/utils/constants";
import type { ActionState, Offer } from "../../types";
import { CallRejectedError } from "../../serverApplication/errors/CallRejectedError";

export const ERROR_CALL_UNAVAILABLE = "The call is no longer available.";

/**
 * The client will send a request to a STUN server on the Internet who will reply with the 
 * client's public address and whether or not the client is accessible behind the router's NAT.
 */
const peerConfiguration = {
    iceServers:[
        {
            urls:[
                'stun:stun.l.google.com:19302',
                'stun:stun1.l.google.com:19302'
            ]
        }
    ]
}

let pendingCandidates: RTCIceCandidateInit[] = [];      // Candidates that arrived before the remote description was set
let localStream: MediaStream;                           // Hold the local video stream
let remoteStream: MediaStream;                          // Hold the remote video stream
let peerConnection: RTCPeerConnection | null;           // The peer connection that the two clients use to talk
let didIOffer: boolean = false;                         // True if you initiated the call

const CONNECT_TIMEOUT_MS = 30_000;          // How long the media connection may take to come up once the offer and the answer have been exchanged
const DISCONNECT_GRACE_MS = 10_000;         // How long a dropped media connection may take to recover (a network blip) before the call is given up

let connectTimer: ReturnType<typeof setTimeout> | undefined;
let disconnectTimer: ReturnType<typeof setTimeout> | undefined;
let connectionFailedHandler: (() => void) | null = null;        // Set by MultiplexProvider, which owns the call state

/**
 * Registers the function that ends the call in the UI when the media connection fails. The sockets can be perfectly fine while the media
 * connection is not (blocked UDP, no route between the two peers, a peer that lost its network), so nothing else would notice.
 */
export function setConnectionFailedHandler(handler: (() => void) | null): void {
    connectionFailedHandler = handler;
}

function clearConnectionTimers(): void {
    clearTimeout(connectTimer);
    clearTimeout(disconnectTimer);
    connectTimer = undefined;
    disconnectTimer = undefined;
}

/**
 * Gives up the call. Does nothing for a connection that is not the current one any more (a call that already ended).
 */
function failCall(connection: RTCPeerConnection): void {
    if (connection !== peerConnection) {
        return;
    }

    clearConnectionTimers();
    connectionFailedHandler?.();
}

/**
 * "failed" ends the call at once. "connecting" must not last longer than CONNECT_TIMEOUT_MS, and "disconnected" (which often recovers by
 * itself) not longer than DISCONNECT_GRACE_MS. "connected" cancels both timers.
 */
function onConnectionStateChange(connection: RTCPeerConnection): void {
    if (connection !== peerConnection) {
        return;
    }

    switch (connection.connectionState) {
        case "connected":
            clearConnectionTimers();
            break;
        case "connecting":
            connectTimer ??= setTimeout(() => failCall(connection), CONNECT_TIMEOUT_MS);
            break;
        case "disconnected":
            disconnectTimer ??= setTimeout(() => failCall(connection), DISCONNECT_GRACE_MS);
            break;
        case "failed":
            failCall(connection);
            break;
    }
}

async function addIceCandidates(candidates: RTCIceCandidateInit[] = []): Promise<void> {
    for (const candidate of candidates) {
        try {
            await peerConnection?.addIceCandidate(candidate);
        } catch (error) {
            console.log(error);
        }
    }
}

async function flushPendingCandidates(): Promise<void> {
    const candidates = pendingCandidates;
    pendingCandidates = [];
    await addIceCandidates(candidates);
}

/**
 * A user must approve that the application uses media devices. 
 * The 'video' parameter is true if it is a video call, otherwise false (audio only).
 */
function fetchUserMedia(video: boolean): Promise<void> {
    return new Promise( async(resolve, reject) => {
        try {
            const videosEl: HTMLElement | null = document.querySelector('#videos');
            if (videosEl) {
                videosEl.style.display = "flex";
            }
            
            const localVideoEl: HTMLVideoElement | null = document.querySelector('#local-video');
            const stream: MediaStream = await navigator.mediaDevices.getUserMedia(video ? {
                video: true,
                audio: true
            } : {
                audio: true
            });

            if (localVideoEl) {
                localVideoEl.style.display = "flex";
                localVideoEl.srcObject = stream;
            }
            
            localStream = stream;    
            resolve();          // User approved
        } catch (error) {
            console.log(error);
            reject(error);          // User did not approve
        }
    });
}

/**
 * Is called by socket listeners when an 'answer-response' event is emitted.
 * At this point, the offer and answer have been exchanged and client 1 needs to set the remote.
 */
export async function addAnswer(offer: Offer) {
    if (offer && offer.answer && peerConnection) {
        await peerConnection.setRemoteDescription(offer.answer);
        await addIceCandidates(offer.answererIceCandidates);      // The callee's candidates collected before the answer
        await flushPendingCandidates();
    }
}

/**
 * RTCPeerConnection creates the connection.
 * We can pass a config object, and that config object can contain stun servers which will fetch us ICE candidates.
 * A WebRTC track represents a single media stream, often audio and video.
 * Tracks are the fundamental, individual components of real-time communication sent between peers, 
 * enabling functionalities like pausing video while keeping audio active, or managing multi-camera setups.
 */
function createPeerConnection(username: string, offer?: Offer): Promise<void> {
    return new Promise( async(resolve, reject) => {
        try {
            peerConnection = await new RTCPeerConnection(peerConfiguration);
            remoteStream = new MediaStream();

            const remoteVideoEl: HTMLVideoElement | null = document.querySelector('#remote-video');
            if (remoteVideoEl) {
                remoteVideoEl.srcObject = remoteStream;
            }

            localStream.getTracks().forEach((track: MediaStreamTrack) => {
                //add localtracks so that they can be sent once the connection is established
                peerConnection?.addTrack(track, localStream);
            })

            peerConnection.addEventListener("signalingstatechange", e => {
                console.log(e);
                console.log(peerConnection?.signalingState);
            });

            peerConnection.addEventListener('icecandidate', (e: RTCPeerConnectionIceEvent) => {
                if (e.candidate) {
                    multiplexSockets[NAMESPACE_ID_DM].emit(SEND_ICE_CANDIDATE_TO_SIGNALING_SERVER, {
                        iceCandidate: e.candidate,
                        iceUserName: username,
                        didIOffer
                    });
                }
            })
            
            peerConnection.addEventListener('track', (e: RTCTrackEvent) => {
                e.streams[0].getTracks().forEach((track: MediaStreamTrack) => {
                    remoteStream.addTrack(track);
                });
            })

            const connection: RTCPeerConnection = peerConnection;
            connection.addEventListener("connectionstatechange", () => onConnectionStateChange(connection));
            connection.addEventListener("iceconnectionstatechange", () => {
                if (connection.iceConnectionState === "failed") {
                    failCall(connection);
                }
            });

            if (offer) {
                // This won't be set when called from call();
                // Will be set when we call from answerOffer()
                await peerConnection.setRemoteDescription(offer.offer);
                await flushPendingCandidates();
            }

            resolve();
        } catch (error) {
            console.log(error);
            reject(error);
        }
    });
}

/**
 * addIceCandidate() fails before the remote description is set, so such candidates wait in a queue.
 */
export function addNewIceCandidate(iceCandidate: RTCIceCandidateInit): void {
    if (!peerConnection) {
        return;             // The call is over: a late candidate must not wait in the queue and end up in the next call's connection
    }

    if (peerConnection.remoteDescription) {
        addIceCandidates([iceCandidate]);
    } else {
        pendingCandidates.push(iceCandidate);
    }
}

/**
 * Answer an incoming offer. Throws if the call could not be set up (for example when the user denies access to the
 * microphone/camera). Everything that was set up is released before the error is rethrown.
 */
export async function answerOffer(offer: Offer): Promise<void> {
    try {
        await fetchUserMedia(offer.video);                     // Block the application until the user approves
        await createPeerConnection(offer.answererUserName, offer);

        const connection: RTCPeerConnection | null = peerConnection;
        if (!connection) {
            throw new Error("Could not create the peer connection.");
        }

        const answer: RTCSessionDescriptionInit = await connection.createAnswer({});
        await connection.setLocalDescription(answer);           // This is CLIENT2, and CLIENT2 uses the answer as the localDesc

        offer.answer = answer;                    // Add the answer to the offer so the server knows which offer this is related to

        // Emit the answer to the signaling server, so it can emit to CLIENT1
        // The server replies with the already existing ICE candidates, or with null if the offer no longer exists
        // (cancelled, denied, or answered elsewhere). Give up if the server never answers.
        const offerIceCandidates: RTCIceCandidateInit[] | null = await multiplexSockets[NAMESPACE_ID_DM].timeout(10000).emitWithAck(NEW_ANSWER, offer);
        if (!Array.isArray(offerIceCandidates)) {
            throw new Error(ERROR_CALL_UNAVAILABLE);
        }
        await addIceCandidates(offerIceCandidates);

        const localVideoEl: HTMLVideoElement | null = document.querySelector('#local-video');
        if (localVideoEl) {
            localVideoEl.srcObject = localStream;
        }

        const remoteVideoEl: HTMLVideoElement | null = document.querySelector('#remote-video');
        if (remoteVideoEl) {
            remoteVideoEl.srcObject = remoteStream;
        }
    } catch (error) {
        closeVideoCall();               // Camera/mic off, peer connection closed, video elements hidden
        throw error;
    }
}

/**
 * Initiate a video or audio (video = false) call to a remote user. Throws if the call could not be started (for example when the
 * user denies access to the microphone/camera). Everything that was set up is released before the error is rethrown.
 */
export async function call(fromUsername: string, toUsername: string, video: boolean): Promise<void> {
    let offerSent: boolean = false;

    try {
        await fetchUserMedia(video);

        // peerConnection is all set with our STUN servers sent over
        await createPeerConnection(fromUsername);

        const connection: RTCPeerConnection | null = peerConnection;
        if (!connection) {
            throw new Error("Could not create the peer connection.");
        }

        const offer: RTCSessionDescriptionInit = await connection.createOffer();

        // The offer must reach the server before the first ICE candidate does, so it is emitted before setLocalDescription
        // (which starts candidate gathering) is awaited. The server's answer is awaited afterwards.
        const localDescription: Promise<void> = connection.setLocalDescription(offer);
        didIOffer = true;
        const response: Promise<ActionState> = multiplexSockets[NAMESPACE_ID_DM].timeout(10000).emitWithAck(NEW_OFFER, toUsername, video, offer);
        response.catch(() => { });          // Handled where it is awaited below; this only avoids an unhandled rejection if an earlier step fails
        offerSent = true;

        await localDescription;
        const result: ActionState = await response;
        if (!result?.success) {
            offerSent = false;              // The server did not accept the offer, so there is nothing to withdraw
            throw new CallRejectedError(result?.message || "The call could not be started.");
        }
    } catch (error) {
        closeVideoCall();               // Camera/mic off, peer connection closed, video elements hidden
        if (offerSent) {
            multiplexSockets[NAMESPACE_ID_DM].emit(NEW_OFFER_CANCELLED, toUsername);        // The server may have saved the offer: withdraw it
        }
        throw error;
    }
}

export function closeVideoCall(): void {
    clearConnectionTimers();
    localStream?.getTracks().forEach((track: MediaStreamTrack) => track.stop());    // Camera/mic off even if the <video> element is gone
    didIOffer = false;                                                              // Otherwise a later answerer tags its candidates as the caller's
    pendingCandidates = [];

    if (peerConnection) {
        peerConnection.ontrack = null;
        peerConnection.onicecandidate = null;
        peerConnection.oniceconnectionstatechange = null;
        peerConnection.onsignalingstatechange = null;
        peerConnection.onicegatheringstatechange = null;
        peerConnection.onnegotiationneeded = null;

        const remoteVideoEl: HTMLVideoElement | null = document.querySelector('#remote-video');
        if (remoteVideoEl && remoteVideoEl.srcObject && remoteVideoEl.srcObject instanceof MediaStream) {
            remoteVideoEl.srcObject.getTracks().forEach((track: MediaStreamTrack) => track.stop());
            remoteVideoEl.srcObject = null;
            remoteVideoEl.removeAttribute("src");
            remoteVideoEl.removeAttribute("srcObject");
        }

        const localVideoEl: HTMLVideoElement | null = document.querySelector('#local-video');
        if (localVideoEl && localVideoEl.srcObject && localVideoEl.srcObject instanceof MediaStream) {
            localVideoEl.srcObject.getTracks().forEach((track: MediaStreamTrack) => track.stop());
            localVideoEl.srcObject = null;
            localVideoEl.removeAttribute("src");
            localVideoEl.removeAttribute("srcObject");
        }

        peerConnection.close();
        peerConnection = null;
    }

    const videosEl: HTMLElement | null = document.querySelector('#videos');
    if (videosEl) {
        videosEl.style.display = "none";
    }
}

/**
 * True while a call is being set up or is ongoing (a peer connection exists).
 */
export function hasActiveCall(): boolean {
    return Boolean(peerConnection);         // Boolean(): the variable is undefined, not null, until the first call
}