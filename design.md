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

## Specifications and status
Software specifications are tracked in `dhf/specifications/` with full traceability. See `dhf/CONVENTIONS.md` for the ID scheme.

| DHF ID | Description | Status |
|--------|-------------|--------|
| SWSPEC-008 | Display streamed video | Implemented |
| SWSPEC-009 | Auto-reconnect when server available | Implemented |
| SWSPEC-010 | Distinguish connection error types | Implemented |
| SWSPEC-011 | Manual disconnect | Implemented |

## Future: WebTransport migration
The current transport uses WebSocket (TCP). The target is WebTransport (QUIC-native in browsers). Migration requires:
1. HTTP/3 support on the streaming server (on top of msquic)
2. Switching JS from `WebSocket` to `WebTransport` API
3. The H.264 parsing and WebCodecs decode layers remain unchanged
