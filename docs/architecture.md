# Backend architecture map

`GLOSSARY.md` defines shared domain terms. The API and Realtime packages remain independent deployables and retain separate dependencies.

```mermaid
flowchart LR
  Frontend[Frontend] --> API[backend-api REST]
  Frontend --> RT[backend-realtime Socket.IO]
  API --> Auth[Firebase Auth]
  API --> Firestore[Firestore]
  RT --> Protect[Protected event authorization]
  Protect --> RoomFlow[Room join/leave transitions]
  Protect --> ChatEvents[room-chat-events]
  Protect --> MediaEvents[room-media-state-events]
  RT --> LegacySignals[legacy-signaling-events]
  RoomFlow --> Presence[room-media-presence]
  ChatEvents --> RoomRules[room-chat service]
  MediaEvents --> Presence
  RT --> MeteredRoutes[Metered token routes]
  MeteredRoutes --> MeteredAdapter[Metered adapter]
  RoomRules --> Firestore
  API --> Firestore
```

## Module ownership

| Concern | Entry point | Owns |
| --- | --- | --- |
| REST transport | [`API server`](../backend-api/src/server.ts), routes and controllers | HTTP parsing, status codes and response shape |
| Account/profile/room rules | [`backend-api services`](../backend-api/src/services) | Eligibility, validation and Firestore transactions |
| Auth error classification | [`firebase-auth-errors`](../backend-api/src/utils/firebase-auth-errors.ts) | Shared transient Firebase Auth classification |
| Realtime connection and room transitions | [`socket.ts`](../backend-realtime/src/realtime/socket.ts) | Authentication gate, protected event admission, serialized join/leave, shutdown |
| Realtime chat | [`room-chat-events.ts`](../backend-realtime/src/realtime/room-chat-events.ts) | Authorized chat persistence and broadcast |
| Realtime media state | [`room-media-state-events.ts`](../backend-realtime/src/realtime/room-media-state-events.ts) | Ownership and generation checks before media-state broadcast |
| Legacy WebRTC signaling | [`legacy-signaling-events.ts`](../backend-realtime/src/realtime/legacy-signaling-events.ts) | Active room/session validation, per-pair negotiation generations, offer/answer/candidate routing; registered only for the legacy provider |
| Presence snapshots | [`room-media-presence.ts`](../backend-realtime/src/realtime/room-media-presence.ts) | UID aggregation, active media-session snapshot, participant notices |
| Metered access | [`Metered routes`](../backend-realtime/src/routes/metered-media.routes.ts), [`service`](../backend-realtime/src/services/metered-realtime.service.ts) | Token issuance, lease checks and provider revocation |

The REST/OpenAPI and Socket.IO payload contracts are versioned independently in their respective packages. Room generation, authorization ordering, snapshot revision and media-session ownership are invariants, not implementation details.
