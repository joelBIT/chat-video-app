import { type ReactElement } from "react";
import { useMultiplex, useUser } from "../../hooks";

import "./CallPanel.css";

/**
 * The video elements and the call controls. This component is rendered once, in App, so it stays mounted when the user leaves the
 * conversation view during a call (browser back, the Profile page, a dropped main socket). webRtcService finds the elements by id
 * and attaches the streams to them, so they must always exist: they are hidden with CSS instead of not being rendered.
 * The local video is muted, otherwise the user hears their own microphone.
 */
export function CallPanel(): ReactElement {
    const { activeCall, isCalling, isAnswering, remoteUsername, hangup, cancelOffer } = useMultiplex();
    const { user } = useUser();

    return (
        <section id="callPanel">
            <section id="videos" className={isCalling || isAnswering || activeCall ? "show-videos" : "hide-videos"}>
                <video id="local-video" className="video-player" autoPlay playsInline muted />

                <video id="remote-video" className="video-player" autoPlay playsInline />
            </section>

            {
                activeCall ?
                    <section className="call-text__section">
                        <p className="call__text"> In a call with {remoteUsername} </p>
                        <button className="app-button" onClick={() => hangup(user.username)}> Hangup </button>
                    </section>
                :
                isAnswering ?
                    <section className="call-text__section">
                        <p className="call__text" role="status"> Connecting to {remoteUsername}... </p>
                        <button className="app-button" onClick={() => hangup(user.username)}> Hangup </button>
                    </section>
                :
                isCalling ?
                    <section className="call-text__section">
                        <p className="call__text"> Calling {remoteUsername}... </p>
                        <button className="app-button" onClick={() => cancelOffer()}> Hangup </button>
                    </section>
                :
                <></>
            }
        </section>
    )
}