# Realtime domain guide

- `src/realtime/socket.ts` owns connection admission, protected event authorization, room transitions, and shutdown coordination.
- `src/realtime/room-chat-events.ts` owns the protected chat-send operation; `room-media-state-events.ts` owns media state publication; `room-media-presence.ts` owns participant snapshots and aggregation.
- Do not bypass the protected-event wrapper for state-changing events. Signaling packets use the existing active-room/media-session checks and are enabled only for the legacy provider.
- Preserve room transition serialization, generation checks, event order, and unconditional disconnect cleanup.
- Metered token, lease, and revocation behavior lives in `src/routes/metered-media.routes.ts` and `src/services/`; do not invent provider operations.
- Socket contract regressions: `src/realtime/socket.test.ts`; provider authorization: `src/routes/metered-media.routes.test.ts` and service tests.
- Validate with `npm run typecheck`, focused Vitest files, and `npm run build` from this package.
