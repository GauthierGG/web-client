# Web Client Design

## Architecture
Single-page application (HTML + CSS + JS) served by the Go WebRTC sidecar's HTTP server.

```
Browser ──WebRTC──> Go sidecar (port 8080)
         ←RTP H.264 video track
```

## Components

### Transport (`WebRTC`)
- Connects via HTTP signaling: `POST /api/offer` with SDP offer, receives SDP answer
- Receives H.264 video as a WebRTC media track
- Browser handles RTP depacketization and H.264 decoding natively
- Auto-reconnects on connection loss (2s delay)
- User can manually disconnect

### Renderer
- Uses a `<video>` element with `srcObject` set to the WebRTC `MediaStream`
- Auto-plays with `muted` and `playsinline` attributes
- Displays FPS counter using `requestVideoFrameCallback`

### Connection state UI
- **Disconnected**: initial state, user clicked disconnect
- **Connecting**: attempting WebRTC signaling or reconnecting
- **Connected, waiting for video**: signaling complete but no frames yet
- **Streaming**: video playing (overlay hidden)
- **Error**: cannot reach signaling server

## Dependencies
- No third-party libraries — pure HTML/CSS/JS
- Requires WebRTC API (all modern browsers)

## Specifications and status
Software specifications are tracked in `dhf/specifications/` with full traceability. See `dhf/CONVENTIONS.md` for the ID scheme.

| DHF ID | Description | Status |
|--------|-------------|--------|
| SWSPEC-008 | Display streamed video | Implemented |
| SWSPEC-009 | Auto-reconnect when server available | Implemented |
| SWSPEC-010 | Distinguish connection error types | Implemented |
| SWSPEC-011 | Manual disconnect | Implemented |
