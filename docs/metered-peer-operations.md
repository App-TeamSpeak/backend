# MeteredPeer operations

## Provider configuration

Set `VITE_MEDIA_PROVIDER=metered-peer` in the frontend and `MEDIA_PROVIDER=metered-peer` plus `METERED_REALTIME_KEY_ID` and `METERED_REALTIME_KEY_SECRET` in Backend Realtime. `/api/media/provider` reports the selected provider and whether its server configuration passed startup validation; it does not probe Metered availability. The browser compares the provider values and disables A/V on mismatch. The API secret stays in Backend Realtime.

## Renewal and revocation limits

Each token lasts 300 seconds. Every refresh verifies the Firebase token, account/profile, room access, and session lease. A 256-bit proof is stored only as an HMAC bound to room, UID, and session ID; it prevents another session from renewing the lease, but it is a reusable bearer proof for that same session, not a single-use nonce. Protect it as session data.

Metered's channel scope covers publish/subscribe, not direct `send`; the SDK needs `send` for WebRTC signaling. Peer IDs are therefore HMAC-derived from room, UID, and session to keep the signaling target room-specific and non-guessable.

Explicit leave, eviction, permission revocation, or a live room-access watcher uses Metered's documented `DELETE /v1/peers/:id` operation. If that request fails, revocation is best-effort and the failure is logged; a still-connected Metered peer relies on the 300-second JWT expiry, after which the SDK must obtain a newly authorized token. When Socket.IO is detached, access changes are discovered at the next refresh. The 330-second Firestore lease is a renewal window, not a remote revocation timer. The five-minute bound therefore depends on Metered enforcing JWT expiry on active connections.

## Snapshot synchronization

`room:media-sync` returns only a revisioned `room:media-snapshot`, which already
contains every participant's microphone, camera, and screen state. It must not
replay `media:state` or `screen:state`: session-aware clients request a fresh
snapshot when those events arrive, so replaying them creates an unbounded
request/response loop. With two stored media states, each sync would cause two
more sync requests. Initial room admission still announces existing media, and
actual media changes still broadcast their incremental events.

## Media performance

The public MeteredPeer SDK API used here exposes stream/track publication and subscription, but no documented per-track bitrate or resolution cap. This integration leaves media quality selection to the SDK/browser and does not claim a multiparty capacity limit. MeteredPeer remains peer-to-peer; bandwidth and encoding load can grow with participant count. No Metered multiparty receive test has been run in this checkout.
