# Agent task navigation

The reproducible comparison uses `git rev-parse` at the phase III checkpoint, `wc -l` on the listed source files at that revision and at HEAD, and `git grep` for the named behavior. Counts are files and source lines normally inspected, not token measurements. Contract changes require the listed HTTP or Socket.IO tests.

| Task | Before phase III | After phase III | Modules, dependencies, and tests |
| --- | --- | --- | --- |
| Modify Realtime message send | `room-chat-events.ts` (53), `event-protocol.ts` (41), `socket.ts` (429) | `room-chat-events.ts` (53), `event-protocol.ts` (41), `socket.ts` (354) | Depends on protected event wrapper and `room-chat.service.ts` (198). Test: `backend-realtime/src/realtime/socket.test.ts`. |
| Change room entry, exit, or re-entry | `socket.ts` (429), `room-media-presence.ts` (123), `room-chat.service.ts` (198) | `socket.ts` (354), `room-media-presence.ts` (123), `room-chat.service.ts` (198) | Transition serialization stays in socket due shared revisions/watchers/cleanup. Dependencies: Socket.IO and Firestore. Tests: `backend-realtime/src/realtime/socket.test.ts`, `backend-realtime/src/services/room-chat.service.test.ts`. |
| Change camera/microphone/screen publication state | `socket.ts` (429), `room-media-presence.ts` (123) | `room-media-state-events.ts` (42), `event-protocol.ts` (41), `socket.ts` (354), `room-media-presence.ts` (123) | Depends on protected authorization and media-session ownership. Test: `backend-realtime/src/realtime/socket.test.ts`. |
| Improve reconnect and media-session revocation | `socket.ts` (429), `media-session-lease.service.ts` (128), `metered-realtime.service.ts` (75) | `socket.ts` (354), `media-session-lease.service.ts` (128), `metered-realtime.service.ts` (75), `legacy-signaling-events.ts` (88) | Depends on session generation, account watcher, Socket.IO, Metered. Tests: `backend-realtime/src/realtime/socket.test.ts`, `backend-realtime/src/services/media-session-lease.service.test.ts`, `backend-realtime/src/services/metered-realtime.service.test.ts`, `backend-realtime/src/routes/metered-media.routes.test.ts`. |
| Modify participant presence and snapshots | `socket.ts` (429), `room-media-presence.ts` (123) | `socket.ts` (354), `room-media-presence.ts` (123) | Depends on Socket.IO rooms and session ownership. Test: `backend-realtime/src/realtime/socket.test.ts`. |
| Change access permissions | `backend-api/src/services/rooms.service.ts` (142), Realtime `socket.ts` (429), `room-chat.service.ts` (198), `account-state.service.ts` (39) | Same four modules at the same sizes, with `socket.ts` reduced to 354 lines | Dependencies: Firebase Auth/Firestore and protected event admission. Tests: `backend-api/src/controllers/rooms-participants.http.test.ts`, `backend-api/src/services/rooms-messages.service.test.ts`, `backend-realtime/src/realtime/socket.test.ts`, `backend-realtime/src/services/account-state.service.test.ts`. |
| Change legacy signaling or peer negotiation routing | `socket.ts` (429), `signaling-validation.ts` (30) | `legacy-signaling-events.ts` (88), `signaling-validation.ts` (30), `socket.ts` (354) | Active room/session checks and per-pair negotiation generations are local. Dependency: Socket.IO room membership and presence snapshot. Test: `backend-realtime/src/realtime/socket.test.ts`. |

Baseline is backend checkpoint `a384c99`; the source snapshot used for after counts is `78506ed` (subsequent commits only update these navigation docs). Reproduce a path count with `git show a384c99:path | wc -l` and `git show 78506ed:path | wc -l`. Locate behaviors with `git grep -n -E 'chat:send' a384c99 -- backend-realtime/src` (use the same expressions for each row: `room:join|room:leave`, `media:state|screen:state`, `disconnect|revokeMediaSessionLease`, `announceParticipant|snapshot`, or `ROOM_ACCESS_DENIED|ensureRoomAccessible`). These file/line counts do not estimate tokens. The lifecycle rows are documented to make unchanged navigation cost explicit, not to imply those areas were localized by the signaling extraction.

## API complexity review

The seven existing functions over the AST heuristic threshold were reviewed. No additional split was made because each is an already cohesive transaction or orchestration operation, and extracting its branches would add pass-through interfaces without reducing the facts a caller must know:

- `users.service.ts`: profile creation/repair transaction, profile update/username reservation transaction, and email-change eligibility orchestration.
- `middleware/auth.ts`: one authentication operation; the exported middleware functions only choose revocation/recency policy.
- `account-deletion.service.ts`: deletion lease orchestration delegates resource work to the processor.
- `account-deletion.reconciler.ts`: reconciliation and per-scope processing already have separate modules/functions.

These modules remain candidates for future changes when a real behavior seam emerges. This is a structural judgment, not a claim that their complexity is low.

## Realtime responsibility review

Connection admission, shared protected-event authorization, room join/leave serialization, revocation, and disconnect cleanup remain in `socket.ts`. These paths share per-socket transition revisions, the authorization gate, watcher ownership, and cleanup ordering; splitting them into separate registrations would widen the interface with mutable lifecycle state and make ordering harder to verify. Chat, media state, and legacy signaling are extracted because each has a narrower event contract and can preserve those shared gates through a small registration interface.
