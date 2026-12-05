# Agent task navigation

Counts describe focused production files/lines normally inspected, not token measurements. Contract changes still require the relevant HTTP or Socket.IO test.

| Task | Before phase II | After phase II | Entry point and regression |
| --- | --- | --- | --- |
| Change a Realtime chat send | `socket.ts` (525 lines) and `socket.test.ts` | `room-chat-events.ts` (53 lines), `event-protocol.ts` (41 lines), `socket.ts` registration; `socket.test.ts` | Start at [`registerRoomChatEvents`](../backend-realtime/src/realtime/room-chat-events.ts); regression: `backend-realtime/src/realtime/socket.test.ts`. |
| Change legacy WebRTC signal validation/routing | `socket.ts` (354 lines after phase III) and `signaling-validation.ts` | `legacy-signaling-events.ts` (88 lines), `signaling-validation.ts`, registration in `socket.ts`; `socket.test.ts` | Start at [`registerLegacySignalingEvents`](../backend-realtime/src/realtime/legacy-signaling-events.ts). Preserve session ownership and per-pair negotiation ordering. |
| Change media-state authorization/broadcast | `socket.ts` and `room-media-presence.ts` | `room-media-state-events.ts` (42 lines), `event-protocol.ts`, `room-media-presence.ts`, socket registration; `socket.test.ts` | Start at [`registerRoomMediaStateEvents`](../backend-realtime/src/realtime/room-media-state-events.ts). Keep generation/owner checks. |
| Change shared transient Firebase Auth handling | Duplicated checks in `backend-api/src/middleware/auth.ts` and `backend-api/src/services/users.service.ts` | `firebase-auth-errors.ts` (12 lines) and each consumer | Start at [`isTransientFirebaseAuthError`](../backend-api/src/utils/firebase-auth-errors.ts); regressions: `middleware/auth.test.ts`, `services/users.service.test.ts`, `services/email-change.test.ts`. |

## API complexity review

The seven existing functions over the AST heuristic threshold were reviewed. No additional split was made because each is an already cohesive transaction or orchestration operation, and extracting its branches would add pass-through interfaces without reducing the facts a caller must know:

- `users.service.ts`: profile creation/repair transaction, profile update/username reservation transaction, and email-change eligibility orchestration.
- `middleware/auth.ts`: one authentication operation; the exported middleware functions only choose revocation/recency policy.
- `account-deletion.service.ts`: deletion lease orchestration delegates resource work to the processor.
- `account-deletion.reconciler.ts`: reconciliation and per-scope processing already have separate modules/functions.

These modules remain candidates for future changes when a real behavior seam emerges. This is a structural judgment, not a claim that their complexity is low.
