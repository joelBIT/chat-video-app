import { multiplexSockets } from "../../socket-client";
import { NAMESPACE_ID_DM, NEW_ANSWER, NEW_OFFER, NEW_OFFER_CANCELLED, SEND_ICE_CANDIDATE_TO_SIGNALING_SERVER } from "../../serverApplication/utils/constants";
import type { ActionState, Offer } from "../../types";
import { CallRejectedError } from "../../serverApplication/errors/CallRejectedError";

export const ERROR_CALL_UNAVAILABLE = "The call is no longer available.";

/** The camera or microphone could not be used: access was refused, there is no such device, or it is busy. */
export class MediaAccessError extends Error { }

/** The signaling server did not answer in time, or the connection to it was lost while waiting. */
export class NoResponseError extends Error { }

function noResponse(error: unknown): never {
    console.log(error);
    throw new NoResponseError("The server did not respond.");
}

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
let listenerAbort: AbortController | null = null;       // Aborting it removes the listeners that were added to the peer connection

const CONNECT_TIMEOUT_MS = 30_000;          // How long the media connection may take to come up once the offer and the answer have been exchanged
const DISCONNECT_GRACE_MS = 10_000;         // How long a dropped media connection may take to recover (a network blip) before the call is given up

let callAttempt: number = 0;                            // ID of the current call attempt. closeVideoCall() changes it, so older attempts know they are stale
let answeringAttempt: number | null = null;             // ID of the latest attempt that answers a call, while it is being set up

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
 * Starts the clock for the media connection to come up. Started when the offer and the answer have been exchanged, not only when the
 * browser reports "connecting": if setting the answer fails, or the browser never gets that far, the state would never change and the
 * call would stay on "In a call" for ever. A timer that is already running is kept.
 */
function startConnectTimer(connection: RTCPeerConnection): void {
    connectTimer ??= setTimeout(() => failCall(connection), CONNECT_TIMEOUT_MS);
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
            startConnectTimer(connection);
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
 * Returns false if the call attempt was abandoned while the user was asked; the camera and microphone are then turned off again.
 */
async function fetchUserMedia(video: boolean, attempt: number): Promise<boolean> {
    const videosEl: HTMLElement | null = document.querySelector('#videos');
    if (videosEl) {
        videosEl.style.display = "flex";
    }

    const localVideoEl: HTMLVideoElement | null = document.querySelector('#local-video');
    let stream: MediaStream;
    try {
        stream = await navigator.mediaDevices.getUserMedia(video ? {
            video: true,
            audio: true
        } : {
            audio: true
        });                         // Rejects if the user did not approve
    } catch (error) {
        console.log(error);
        throw new MediaAccessError("The camera or microphone could not be used.");
    }

    if (attempt !== callAttempt) {
        stream.getTracks().forEach((track: MediaStreamTrack) => track.stop());      // Only this attempt's own stream
        return false;
    }

    if (localVideoEl) {
        localVideoEl.style.display = "flex";
        localVideoEl.srcObject = stream;
    }

    localStream = stream;
    return true;
}

/**
 * Is called by socket listeners when an 'answer-response' event is emitted.
 * At this point, the offer and answer have been exchanged and client 1 needs to set the remote.
 */
export async function addAnswer(offer: Offer): Promise<void> {
    const connection: RTCPeerConnection | null = peerConnection;
    if (!offer?.answer || !connection) {
        return;
    }

    const attempt: number = callAttempt;
    startConnectTimer(connection);
    try {
        await connection.setRemoteDescription(offer.answer);
        if (attempt !== callAttempt) {
            return;                                                   // The call was closed meanwhile
        }
        await addIceCandidates(offer.answererIceCandidates);          // The callee's candidates collected before the answer
        await flushPendingCandidates();
    } catch (error) {
        // The answer could not be applied, so this call can never get media. Give it up now (the connection-failed handler ends the call in
        // the UI and tells the server and the callee) instead of waiting for the timeout. Never throws: the socket handler does not await this.
        console.log(error);
        failCall(connection);
    }
}

/**
 * RTCPeerConnection creates the connection.
 * We can pass a config object, and that config object can contain stun servers which will fetch us ICE candidates.
 * A WebRTC track represents a single media stream, often audio and video.
 * Tracks are the fundamental, individual components of real-time communication sent between peers, 
 * enabling functionalities like pausing video while keeping audio active, or managing multi-camera setups.
 */
async function createPeerConnection(username: string, offer?: Offer): Promise<void> {
    listenerAbort?.abort();                     // Listeners of an earlier connection must not outlive it
    const abort = new AbortController();
    listenerAbort = abort;
    const { signal } = abort;                   // Every listener below is removed together when the call is closed (see closeVideoCall)

    const connection = new RTCPeerConnection(peerConfiguration);
    peerConnection = connection;
    remoteStream = new MediaStream();

    const remoteVideoEl: HTMLVideoElement | null = document.querySelector('#remote-video');
    if (remoteVideoEl) {
        remoteVideoEl.srcObject = remoteStream;
    }

    localStream.getTracks().forEach((track: MediaStreamTrack) => {
        //add localtracks so that they can be sent once the connection is established
        connection.addTrack(track, localStream);
    });

    connection.addEventListener("signalingstatechange", () => {
        console.log(connection.signalingState);
    }, { signal });

    connection.addEventListener('icecandidate', (e: RTCPeerConnectionIceEvent) => {
        if (e.candidate) {
            multiplexSockets[NAMESPACE_ID_DM].emit(SEND_ICE_CANDIDATE_TO_SIGNALING_SERVER, {
                iceCandidate: e.candidate,
                iceUserName: username,
                didIOffer
            });
        }
    }, { signal });

    connection.addEventListener('track', (e: RTCTrackEvent) => {
        e.streams[0].getTracks().forEach((track: MediaStreamTrack) => {
            remoteStream.addTrack(track);
        });
    }, { signal });

    connection.addEventListener("connectionstatechange", () => onConnectionStateChange(connection), { signal });
    connection.addEventListener("iceconnectionstatechange", () => {
        if (connection.iceConnectionState === "failed") {
            failCall(connection);
        }
    }, { signal });

    if (offer) {
        // This won't be set when called from call();
        // Will be set when we call from answerOffer()
        await connection.setRemoteDescription(offer.offer);
        await flushPendingCandidates();
    }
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
 * Returns false, without throwing, if the attempt was abandoned (closeVideoCall) while it was being set up.
 */
export async function answerOffer(offer: Offer): Promise<boolean> {
    closeVideoCall();                       // Releases anything left over and makes older attempts stale
    const attempt: number = callAttempt;
    answeringAttempt = attempt;

    try {
        if (!(await fetchUserMedia(offer.video, attempt))) {        // Block the application until the user approves
            return false;
        }
        await createPeerConnection(offer.answererUserName, offer);
        if (attempt !== callAttempt) {
            return false;
        }

        const connection: RTCPeerConnection | null = peerConnection;
        if (!connection) {
            throw new Error("Could not create the peer connection.");
        }

        const answer: RTCSessionDescriptionInit = await connection.createAnswer({});
        if (attempt !== callAttempt) {
            return false;
        }
        await connection.setLocalDescription(answer);           // This is CLIENT2, and CLIENT2 uses the answer as the localDesc
        if (attempt !== callAttempt) {
            return false;                           // Checked before the answer is sent
        }

        offer.answer = answer;                    // Add the answer to the offer so the server knows which offer this is related to

        // Emit the answer to the signaling server, so it can emit to CLIENT1
        // The server replies with the already existing ICE candidates, or with null if the offer no longer exists
        // (cancelled, denied, or answered elsewhere). Give up if the server never answers.
        const offerIceCandidates: RTCIceCandidateInit[] | null = await multiplexSockets[NAMESPACE_ID_DM].timeout(10000).emitWithAck(NEW_ANSWER, offer).catch(noResponse);
        if (attempt !== callAttempt) {
            return false;
        }
        if (!Array.isArray(offerIceCandidates)) {
            throw new Error(ERROR_CALL_UNAVAILABLE);
        }
        await addIceCandidates(offerIceCandidates);
        if (attempt !== callAttempt) {
            return false;
        }

        startConnectTimer(connection);          // Offer and answer are exchanged: the media connection must now come up in time

        const localVideoEl: HTMLVideoElement | null = document.querySelector('#local-video');
        if (localVideoEl) {
            localVideoEl.srcObject = localStream;
        }

        const remoteVideoEl: HTMLVideoElement | null = document.querySelector('#remote-video');
        if (remoteVideoEl) {
            remoteVideoEl.srcObject = remoteStream;
        }
        return true;
    } catch (error) {
        if (attempt !== callAttempt) {
            return false;               // Already cleaned up; a newer attempt must not be closed
        }
        closeVideoCall();               // Camera/mic off, peer connection closed, video elements hidden
        throw error;
    } finally {
        if (answeringAttempt === attempt) {
            answeringAttempt = null;
        }
    }
}

/**
 * Initiate a video or audio (video = false) call to a remote user. Throws if the call could not be started (for example when the
 * user denies access to the microphone/camera). Everything that was set up is released before the error is rethrown.
 * Returns without doing anything more if the attempt was abandoned (cancel, ring timeout, logout, ...).
 */
export async function call(fromUsername: string, toUsername: string, video: boolean): Promise<void> {
    if (answeringAttempt === callAttempt) {
        throw new CallRejectedError("You are answering a call.");       // Must not replace the answer that is being set up
    }

    closeVideoCall();                       // Releases anything left over and makes older attempts stale
    const attempt: number = callAttempt;
    let offerSent: boolean = false;

    try {
        if (!(await fetchUserMedia(video, attempt))) {
            return;
        }

        // peerConnection is all set with our STUN servers sent over
        await createPeerConnection(fromUsername);
        if (attempt !== callAttempt) {
            return;
        }

        const connection: RTCPeerConnection | null = peerConnection;
        if (!connection) {
            throw new Error("Could not create the peer connection.");
        }

        const offer: RTCSessionDescriptionInit = await connection.createOffer();
        if (attempt !== callAttempt) {
            return;                         // Checked before the offer is sent
        }

        // The offer must reach the server before the first ICE candidate does, so it is emitted before setLocalDescription
        // (which starts candidate gathering) is awaited. The server's answer is awaited afterwards.
        const localDescription: Promise<void> = connection.setLocalDescription(offer);
        didIOffer = true;
        const response: Promise<ActionState> = multiplexSockets[NAMESPACE_ID_DM].timeout(10000).emitWithAck(NEW_OFFER, toUsername, video, offer).catch(noResponse);
        response.catch(() => { });          // Handled where it is awaited below; this only avoids an unhandled rejection if an earlier step fails
        offerSent = true;

        await localDescription;
        if (attempt !== callAttempt) {
            return;                         // Whoever abandoned the attempt has also told the server
        }
        const result: ActionState = await response;
        if (attempt !== callAttempt) {
            return;
        }
        if (!result?.success) {
            offerSent = false;              // The server did not accept the offer, so there is nothing to withdraw
            throw new CallRejectedError(result?.message || "The call could not be started.");
        }
    } catch (error) {
        if (attempt !== callAttempt) {
            return;                     // No error for the user, and a newer attempt must not be closed
        }
        closeVideoCall();               // Camera/mic off, peer connection closed, video elements hidden
        if (offerSent) {
            multiplexSockets[NAMESPACE_ID_DM].emit(NEW_OFFER_CANCELLED, toUsername);        // The server may have saved the offer: withdraw it
        }
        throw error;
    }
}

export function closeVideoCall(): void {
    callAttempt++;                                                                  // A call() or answerOffer() still in progress is now stale
    clearConnectionTimers();
    localStream?.getTracks().forEach((track: MediaStreamTrack) => track.stop());    // Camera/mic off even if the <video> element is gone
    didIOffer = false;                                                              // Otherwise a later answerer tags its candidates as the caller's
    pendingCandidates = [];

    listenerAbort?.abort();                                                         // Removes the listeners that createPeerConnection added
    listenerAbort = null;

    if (peerConnection) {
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