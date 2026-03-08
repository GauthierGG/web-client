# Web Client Design

## Architecture
Single-page application (HTML + CSS + JS) served by the streaming server's built-in HTTP server.

```
Browser ──WebSocket──> Streaming Server (port 8080)
         ←binary frames (raw H.264 NAL units)
```

## Components

### Transport (`WebSocket`)
- Connects to `ws://host:port/ws`
- Receives binary frames containing raw H.264 byte stream
- Auto-reconnects on connection loss (2s delay)
- User can manually disconnect

### H.264 parser
- Parses Annex B byte stream from WebSocket messages
- Finds start codes (0x000001 and 0x00000001)
- Extracts individual NAL units
- Identifies SPS (type 7), PPS (type 8), IDR (type 5), and non-IDR (type 1) slices
- Accumulates partial NAL units across WebSocket messages

### Video decoder (`WebCodecs VideoDecoder`)
- Configures from SPS/PPS NAL units (builds avcC description)
- Decodes H.264 frames with `optimizeForLatency: true`
- Outputs `VideoFrame` objects

### Renderer
- Draws decoded `VideoFrame` to a `<canvas>` element
- Auto-sizes canvas to video dimensions
- Displays FPS counter

### Connection state UI
- **Disconnected**: initial state, user clicked disconnect
- **Connecting**: attempting WebSocket connection or reconnecting
- **Connected, waiting for stream**: WebSocket open but no video data yet
- **Streaming**: video frames being rendered (overlay hidden)
- **Error**: cannot reach server (distinct from "connected but no stream")

## Dependencies
- No third-party libraries — pure HTML/CSS/JS
- Requires WebCodecs API (Chrome 94+, Edge 94+)

## Essential component requirements

| ID | Requirement | Status |
|----|-------------|--------|
| WR-1 | Client displays video streamed from the server | Implemented |
| WR-2 | Client auto-reconnects when server becomes available (req #4) | Implemented |
| WR-3 | Client distinguishes "cannot connect" vs "connected but no stream" (req #5) | Implemented |
| WR-4 | User can manually disconnect (req #4) | Implemented |

## Future: WebTransport migration
The current transport uses WebSocket (TCP). The target is WebTransport (QUIC-native in browsers). Migration requires:
1. HTTP/3 support on the streaming server (on top of msquic)
2. Switching JS from `WebSocket` to `WebTransport` API
3. The H.264 parsing and WebCodecs decode layers remain unchanged
