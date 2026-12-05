# Agent task navigation

The reproducible comparison uses `git rev-parse` at the phase III checkpoint, `wc -l` on the listed source files at that revision and at HEAD, and `git grep` for the named behavior. Counts are files and source lines normally inspected, not token measurements. Contract changes require the listed HTTP or Socket.IO tests.

| Task | Before phase III | After phase III | Modules, dependencies, and tests |
| --- | --- | --- | --- |
| Modify Realtime message send | `room-chat-events.ts` (53), `event-protocol.ts` (41), `socket.ts` (429) | Same modules; `socket.ts` is 354 lines after extracting signaling | Start in chat event module. Dependencies: protected event wrapper and `room-chat.service.ts` (198). Test: `backend-realtime/src/realtime/socket.test.ts`. |
| Change room entry, exit, or re-entry | `socket.ts` (429), `room-media-presence.ts` (123), `room-chat.service.ts` (198) | `socket.ts` (354), presence (123), room policy (198) | Transition serialization remains in socket module due shared revisions, watchers, and cleanup. Dependencies: Socket.IO, Firestore, presence. Tests: socket contract and room service tests. |
| Change camera/microphone/screen publication state | `socket.ts` (429), presence (123) | `room-media-state-events.ts` (42), `event-protocol.ts` (41), socket (354), presence (123) | Start at media state registration. Dependencies: protected authorization and media-session ownership. Test: `socket.test.ts`. |
| Change legacy signaling or peer negotiation routing | `socket.ts` (429), `signaling-validation.ts` | `legacy-signaling-events.ts` (88), `signaling-validation.ts`, socket registration (354) | Active room/session checks and per-pair negotiation generations are local. Dependency: Socket.IO room membership and presence snapshot. Test: `socket.test.ts`. |
| Improve reconnect revocation or participant presence | `socket.ts` (429), presence (123), `media-session-lease.service.ts` (128), Metered service | Same lifecycle/lease modules; signaling registration is now isolated in an 88-line module | Presence aggregation remains in `room-media-presence.ts`; lease/revocation remains in services. Dependencies: session generation, account watcher, Socket.IO. Tests: socket suite and Metered route/service tests. |
| Change access permissions | `backend-api/src/services/rooms.service.ts` (142), Realtime `socket.ts` (429), `room-chat.service.ts` (198), `account-state.service.ts` (39) | Same domain modules; Realtime socket registration is 354 lines | Dependencies: Firebase Auth/Firestore and protected event admission. Tests: API room HTTP/service tests and Realtime socket tests. |

The user/session lifecycle rows are unchanged in scope; they are recorded to make their remaining navigation cost explicit rather than imply the signaling extraction localized them.

## API complexity review

The seven existing functions over the AST heuristic threshold were reviewed. No additional split was made because each is an already cohesive transaction or orchestration operation, and extracting its branches would add pass-through interfaces without reducing the facts a caller must know:

- `users.service.ts`: profile creation/repair transaction, profile update/username reservation transaction, and email-change eligibility orchestration.
- `middleware/auth.ts`: one authentication operation; the exported middleware functions only choose revocation/recency policy.
- `account-deletion.service.ts`: deletion lease orchestration delegates resource work to the processor.
- `account-deletion.reconciler.ts`: reconciliation and per-scope processing already have separate modules/functions.

These modules remain candidates for future changes when a real behavior seam emerges. This is a structural judgment, not a claim that their complexity is low.

## Realtime responsibility review

Connection admission, shared protected-event authorization, room join/leave serialization, revocation, and disconnect cleanup remain in `socket.ts`. These paths share per-socket transition revisions, the authorization gate, watcher ownership, and cleanup ordering; splitting them into separate registrations would widen the interface with mutable lifecycle state and make ordering harder to verify. Chat, media state, and legacy signaling are extracted because each has a narrower event contract and can preserve those shared gates through a small registration interface.
