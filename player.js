"use strict";

// ─── Configuration ──────────────────────────────────────────────────

const WS_URL = `ws://${location.hostname}:${location.port || 8080}/ws`;
const RECONNECT_DELAY_MS = 2000;

// ─── DOM elements ───────────────────────────────────────────────────

const canvas = document.getElementById("video-canvas");
const ctx = canvas.getContext("2d");
const statusOverlay = document.getElementById("status-overlay");
const statusIcon = document.getElementById("status-icon");
const statusText = document.getElementById("status-text");
const connectBtn = document.getElementById("connect-btn");
const statsEl = document.getElementById("stats");

// ─── State ──────────────────────────────────────────────────────────

let ws = null;
let decoder = null;
let frameCount = 0;
let lastStatsTime = 0;
let userDisconnected = false;

// Accumulation buffer for H.264 NAL unit parsing
let nalBuffer = new Uint8Array(0);

// SPS/PPS needed for decoder configuration
let spsNalu = null;
let ppsNalu = null;
let decoderConfigured = false;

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

// ─── H.264 NAL unit parsing ────────────────────────────────────────

// Find start code (0x00 0x00 0x01 or 0x00 0x00 0x00 0x01)
function findStartCodes(data) {
    const positions = [];
    for (let i = 0; i < data.length - 2; i++) {
        if (data[i] === 0 && data[i + 1] === 0) {
            if (data[i + 2] === 1) {
                positions.push({ offset: i, len: 3 });
                i += 2;
            } else if (data[i + 2] === 0 && i + 3 < data.length && data[i + 3] === 1) {
                positions.push({ offset: i, len: 4 });
                i += 3;
            }
        }
    }
    return positions;
}

// Extract individual NAL units from raw H.264 byte stream
function extractNalUnits(data) {
    // Append to accumulation buffer
    const combined = new Uint8Array(nalBuffer.length + data.length);
    combined.set(nalBuffer);
    combined.set(new Uint8Array(data), nalBuffer.length);

    const startCodes = findStartCodes(combined);
    if (startCodes.length === 0) {
        nalBuffer = combined;
        return [];
    }

    const nalus = [];
    for (let i = 0; i < startCodes.length - 1; i++) {
        const naluStart = startCodes[i].offset + startCodes[i].len;
        const naluEnd = startCodes[i + 1].offset;
        if (naluEnd > naluStart) {
            nalus.push(combined.slice(naluStart, naluEnd));
        }
    }

    // Keep the last partial NAL in the buffer
    const lastSc = startCodes[startCodes.length - 1];
    nalBuffer = combined.slice(lastSc.offset);

    return nalus;
}

// Get NAL unit type (lower 5 bits of first byte)
function nalType(nalu) {
    return nalu[0] & 0x1f;
}

// ─── WebCodecs decoder ─────────────────────────────────────────────

function createDecoder() {
    if (decoder) {
        decoder.close();
    }
    decoderConfigured = false;

    decoder = new VideoDecoder({
        output: onFrame,
        error: (e) => {
            console.error("Decoder error:", e);
        },
    });
}

function configureDecoder(sps, pps) {
    if (!decoder || decoder.state === "closed") return;

    // Build avcC box-style description from SPS + PPS
    // WebCodecs "avc1" codec needs an avcC description
    // Alternatively, use Annex B format with "avc1" codec string

    // Extract profile/level from SPS
    const profile = sps[1];
    const compatibility = sps[2];
    const level = sps[3];
    const codecString = `avc1.${hex(profile)}${hex(compatibility)}${hex(level)}`;

    // Build avcC description
    const desc = buildAvcC(sps, pps);

    try {
        decoder.configure({
            codec: codecString,
            description: desc,
            optimizeForLatency: true,
        });
        decoderConfigured = true;
        console.log("Decoder configured:", codecString);
    } catch (e) {
        console.error("Failed to configure decoder:", e);
    }
}

function hex(byte) {
    return byte.toString(16).padStart(2, "0");
}

// Build minimal avcC (AVC Decoder Configuration Record)
function buildAvcC(sps, pps) {
    const len =
        6 + // fixed header
        1 + // numSPS
        2 + sps.length + // SPS length + data
        1 + // numPPS
        2 + pps.length; // PPS length + data

    const buf = new Uint8Array(len);
    let i = 0;

    buf[i++] = 1; // configurationVersion
    buf[i++] = sps[1]; // AVCProfileIndication
    buf[i++] = sps[2]; // profile_compatibility
    buf[i++] = sps[3]; // AVCLevelIndication
    buf[i++] = 0xff; // lengthSizeMinusOne = 3 (4-byte lengths)
    buf[i++] = 0xe1; // numSPS = 1

    buf[i++] = (sps.length >> 8) & 0xff;
    buf[i++] = sps.length & 0xff;
    buf.set(sps, i);
    i += sps.length;

    buf[i++] = 1; // numPPS
    buf[i++] = (pps.length >> 8) & 0xff;
    buf[i++] = pps.length & 0xff;
    buf.set(pps, i);

    return buf;
}

function decodeNalu(nalu) {
    const type = nalType(nalu);

    // SPS (type 7)
    if (type === 7) {
        spsNalu = nalu;
        if (ppsNalu) configureDecoder(spsNalu, ppsNalu);
        return;
    }

    // PPS (type 8)
    if (type === 8) {
        ppsNalu = nalu;
        if (spsNalu) configureDecoder(spsNalu, ppsNalu);
        return;
    }

    if (!decoderConfigured) return;
    if (decoder.state !== "configured") return;

    // IDR slice (type 5) or non-IDR slice (type 1)
    if (type === 1 || type === 5) {
        const isKey = type === 5;

        // Wrap in 4-byte length-prefixed format (avcC style)
        const chunk = new Uint8Array(4 + nalu.length);
        chunk[0] = (nalu.length >> 24) & 0xff;
        chunk[1] = (nalu.length >> 16) & 0xff;
        chunk[2] = (nalu.length >> 8) & 0xff;
        chunk[3] = nalu.length & 0xff;
        chunk.set(nalu, 4);

        try {
            decoder.decode(
                new EncodedVideoChunk({
                    type: isKey ? "key" : "delta",
                    timestamp: performance.now() * 1000, // microseconds
                    data: chunk,
                })
            );
        } catch (e) {
            console.error("Decode error:", e);
        }
    }
}

// ─── Frame rendering ────────────────────────────────────────────────

function onFrame(frame) {
    // Resize canvas to match video dimensions
    if (canvas.width !== frame.displayWidth || canvas.height !== frame.displayHeight) {
        canvas.width = frame.displayWidth;
        canvas.height = frame.displayHeight;
    }

    ctx.drawImage(frame, 0, 0);
    frame.close();

    frameCount++;
    updateStats();

    // Hide overlay on first frame
    if (statusOverlay.classList.contains("hidden") === false) {
        setStatus("streaming", "");
    }
}

// ─── WebSocket connection ───────────────────────────────────────────

function connect() {
    if (ws && (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN)) {
        return;
    }

    userDisconnected = false;
    setStatus("connecting", "Connecting to server...");
    connectBtn.textContent = "Disconnect";

    ws = new WebSocket(WS_URL);
    ws.binaryType = "arraybuffer";

    ws.onopen = () => {
        setStatus("connected", "Connected. Waiting for video stream...");
        createDecoder();
        nalBuffer = new Uint8Array(0);
        spsNalu = null;
        ppsNalu = null;
    };

    ws.onmessage = (event) => {
        const data = new Uint8Array(event.data);
        const nalus = extractNalUnits(data);
        for (const nalu of nalus) {
            decodeNalu(nalu);
        }
    };

    ws.onclose = () => {
        if (userDisconnected) {
            setStatus("error", "Disconnected");
            connectBtn.textContent = "Connect";
            return;
        }
        setStatus("connecting", "Connection lost. Reconnecting...");
        setTimeout(connect, RECONNECT_DELAY_MS);
    };

    ws.onerror = () => {
        setStatus("error", "Cannot connect to streaming server");
    };
}

function disconnect() {
    userDisconnected = true;
    if (ws) {
        ws.close();
        ws = null;
    }
    if (decoder && decoder.state !== "closed") {
        decoder.close();
        decoder = null;
    }
    connectBtn.textContent = "Connect";
    setStatus("error", "Disconnected");
}

// ─── Event listeners ────────────────────────────────────────────────

connectBtn.addEventListener("click", () => {
    if (ws && ws.readyState === WebSocket.OPEN) {
        disconnect();
    } else {
        connect();
    }
});

// Check WebCodecs support
if (typeof VideoDecoder === "undefined") {
    setStatus("error", "WebCodecs API not supported in this browser.\nUse Chrome 94+ or Edge 94+.");
    connectBtn.disabled = true;
} else {
    setStatus("error", "Click Connect to start");
}
