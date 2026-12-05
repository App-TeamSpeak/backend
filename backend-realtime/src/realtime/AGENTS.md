# Realtime event invariants

- Every protected event is admitted through `protect` in `socket.ts`; it binds account authorization and room generation to the event.
- `room:join` and `room:leave` share serialized transitions. Keep membership updates, snapshot emission, acknowledgements, and access watchers in their current order.
- `room-media-presence.ts` aggregates one active media session per account. Its revisions are observable by frontend reconciliation; do not increment or reorder them casually.
- The media-state handlers verify room generation and current media-session ownership before updating or broadcasting state.
- Chat sends bind to the room generation captured on receipt and recheck authorization after persistence before emitting.
- `legacy-signaling-events.ts` owns legacy offer/answer/candidate routing; keep negotiation identity, initiator ordering, and stale-session rejection intact. Signaling is excluded when MeteredPeer is active.
- Focused contract suite: `socket.test.ts`.
