# Backend guide

This Git repository contains `backend-api` and `backend-realtime`; keep their deployable packages independent.

## Domain map and entry points

- `backend-api/src/server.ts`: REST server. Routes are in `src/routes/`, request coordination in `src/controllers/`, domain operations in `src/services/`, input contracts in `src/validators/`, and Firestore access in `src/services/firestore.service.ts`.
- `backend-realtime/src/server.ts`: Socket.IO server and HTTP lifecycle. Event coordination is in `src/realtime/socket.ts`; room presence and media snapshot rules are in `src/realtime/room-media-presence.ts`; service operations live in `src/services/`.
- `backend-realtime/src/routes/metered-media.routes.ts` and `src/services/metered-realtime.service.ts`: Metered token/administration adapter.
- `backend-api/src/docs/openapi.ts` and `backend-realtime/src/docs/openapi.ts`: documented HTTP contracts.
- [`GLOSSARY.md`](GLOSSARY.md): canonical domain terms.

## Change map

- Authentication and account permissions: `backend-api/src/middleware/auth.ts`, account/profile services; Realtime admission: `backend-realtime/src/realtime/socket.ts` and `account-access.ts`.
- Room access and administration: API `routes/rooms.routes.ts`, `controllers/rooms.controller.ts`, `services/rooms.service.ts`; Realtime access watcher: `services/room-chat.service.ts`.
- Participant presence and media state: `backend-realtime/src/realtime/room-media-presence.ts` and Socket.IO handlers.
- Chat: API room message operations plus `backend-realtime/src/realtime/room-chat-events.ts` and `services/room-chat.service.ts`.
- Media token, lease renewal, revocation: Realtime `routes/metered-media.routes.ts`, `services/media-session-lease.service.ts`, and `services/metered-realtime.service.ts`.
- Profile/account deletion: API `services/users.service.ts` and `services/account-deletion.*.ts`.

## Conventions and invariants

- Controllers and Socket.IO handlers coordinate; domain rules stay in cohesive modules.
- Every protected Socket.IO event goes through the existing authorization wrapper. Disconnect cleanup remains unconditional.
- Preserve room generation and transition revision checks, presence synchronization order, event names/payloads, and media-session ownership.
- In Firestore transactions, complete reads and ownership checks before writes. Keep username reservations consistent with profile changes.
- Never log tokens, Firebase credentials, or Metered secrets. Do not weaken authorization or make production service calls in tests.
- Keep REST/OpenAPI and Socket.IO contracts compatible with the deployed frontend.

## Validation

- API: from `backend-api/`, `npm run typecheck`, focal `npm test -- --run <test-file>`, `npm run build`.
- Realtime: from `backend-realtime/`, `npm run typecheck`, focal `npm test -- --run <test-file>`, `npm run build`.
- Finish with `git diff --check`. Use Firebase Emulator only for tests that explicitly require it.

## Specialized instructions

- [`backend-api/AGENTS.md`](backend-api/AGENTS.md)
- [`backend-realtime/AGENTS.md`](backend-realtime/AGENTS.md)
- [`backend-realtime/src/realtime/AGENTS.md`](backend-realtime/src/realtime/AGENTS.md)
- [`docs/architecture.md`](docs/architecture.md)
- [`docs/agent-navigation.md`](docs/agent-navigation.md)
