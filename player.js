"use strict";

// ─── Configuration ──────────────────────────────────────────────────

const SIGNALING_URL = `${location.origin}/api/offer`;
const RECONNECT_DELAY_MS = 2000;

// ─── DOM elements ───────────────────────────────────────────────────

const video = document.getElementById("video");
const statusOverlay = document.getElementById("status-overlay");
const statusIcon = document.getElementById("status-icon");
const statusText = document.getElementById("status-text");
const connectBtn = document.getElementById("connect-btn");
const statsEl = document.getElementById("stats");

// ─── State ──────────────────────────────────────────────────────────

let pc = null;
let frameCount = 0;
let lastStatsTime = 0;
let userDisconnected = false;

// ─── UI helpers ─────────────────────────────────────────────────────

function setStatus(state, message) {
    statusOverlay.classList.toggle("hidden", state === "streaming");
    statusIcon.className = "";

    switch (state) {
        case "connecting":
            statusIcon.classList.add("spinning");
            break;
        case "connected":
            statusIcon.classList.add("connected");
            break;
        case "error":
            statusIcon.classList.add("error");
            break;
        case "streaming":
            break;
    }
    statusText.textContent = message;
}

function updateStats() {
    const now = performance.now();
    if (now - lastStatsTime >= 1000) {
        const fps = Math.round(frameCount / ((now - lastStatsTime) / 1000));
        statsEl.textContent = `${fps} fps`;
        frameCount = 0;
        lastStatsTime = now;
    }
}

// ─── WebRTC connection ──────────────────────────────────────────────

async function connect() {
    if (pc) return;

    userDisconnected = false;
    setStatus("connecting", "Connecting to server...");
    connectBtn.textContent = "Disconnect";

    try {
        pc = new RTCPeerConnection({});

        // Receive video track from server.
        pc.ontrack = (event) => {
            const stream = event.streams[0] || new MediaStream([event.track]);
            video.srcObject = stream;
            video.play().catch(() => {});
            setStatus("streaming", "");

            // Count frames for FPS display using requestVideoFrameCallback.
            if ("requestVideoFrameCallback" in video) {
                const countFrame = () => {
                    frameCount++;
                    updateStats();
                    video.requestVideoFrameCallback(countFrame);
                };
                video.requestVideoFrameCallback(countFrame);
            }
        };

        pc.oniceconnectionstatechange = () => {
            const state = pc.iceConnectionState;
            if (state === "failed" || state === "disconnected" || state === "closed") {
                onConnectionClosed();
            }
        };

        // Add a recvonly video transceiver so the offer requests video.
        pc.addTransceiver("video", { direction: "recvonly" });

        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);

        // Send offer to signaling server.
        const resp = await fetch(SIGNALING_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(pc.localDescription),
        });

        if (!resp.ok) {
            throw new Error(`Signaling error: ${resp.status} ${resp.statusText}`);
        }

        const answer = await resp.json();

        setStatus("connected", "Waiting for video...");
        await pc.setRemoteDescription(answer);
    } catch (e) {
        console.error("Connection failed:", e);
        setStatus("error", "Cannot connect to streaming server");
        cleanup();

        if (!userDisconnected) {
            setTimeout(connect, RECONNECT_DELAY_MS);
        }
    }
}

function onConnectionClosed() {
    cleanup();
    if (userDisconnected) {
        setStatus("error", "Disconnected");
        connectBtn.textContent = "Connect";
        return;
    }
    setStatus("connecting", "Connection lost. Reconnecting...");
    setTimeout(connect, RECONNECT_DELAY_MS);
}

function cleanup() {
    if (pc) {
        pc.close();
        pc = null;
    }
    video.srcObject = null;
}

function disconnect() {
    userDisconnected = true;
    cleanup();
    connectBtn.textContent = "Connect";
    setStatus("error", "Disconnected");
}

// ─── Event listeners ────────────────────────────────────────────────

connectBtn.addEventListener("click", () => {
    if (pc) {
        disconnect();
    } else {
        connect();
    }
});

// Check WebRTC support.
if (typeof RTCPeerConnection === "undefined") {
    setStatus("error", "WebRTC not supported in this browser.");
    connectBtn.disabled = true;
} else {
    setStatus("error", "Click Connect to start");
}
