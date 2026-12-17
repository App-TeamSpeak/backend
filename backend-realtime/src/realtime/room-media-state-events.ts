import type { Socket } from 'socket.io';
import { field, rejectOperation, type ProtectEvent } from './event-protocol';
import { createRoomMediaPresence } from './room-media-presence';

export function registerRoomMediaStateEvents(
  socket: Socket,
  protect: ProtectEvent,
  presence: ReturnType<typeof createRoomMediaPresence>,
) {
  for (const event of ['media:state', 'screen:state']) {
    let revision = 0;
    protect(event, (payload, allowed, ack, receivedRoomGeneration, receivedRevision) => {
      const roomId = socket.data.roomId as string | undefined;
      const generation = receivedRoomGeneration;
      const expected = event === 'media:state' ? ['microphone', 'camera'] : ['sharing'];
      const validPayload = payload && typeof payload === 'object' && !Array.isArray(payload)
        && expected.every((key) => typeof field(payload, key) === 'boolean');
      if (!roomId || !socket.rooms.has(roomId) || typeof generation !== 'number'
        || socket.data.roomGeneration !== generation || !allowed()) {
        rejectOperation('ROOM_ACCESS_DENIED', ack);
        return;
      }
      const mediaState = presence.readSnapshotState(socket, roomId);
      if (mediaState.sessions[socket.data.user.uid] !== socket.data.mediaSessionId) {
        rejectOperation('ROOM_ACCESS_DENIED', ack); return;
      }
      if (!validPayload) { rejectOperation('EVENT_FAILED', ack); return; }
      const previous = (event === 'media:state' ? socket.data.mediaState : socket.data.screenState) as
        { generation: number; revision: number } | undefined;
      if (previous?.generation === generation && previous.revision >= receivedRevision) {
        ack?.({ ok: true });
        return;
      }
      const state = { generation, revision: receivedRevision, payload };
      if (event === 'media:state') socket.data.mediaState = state;
      else socket.data.screenState = state;
      const current = presence.aggregate(socket, roomId, socket.data.user.uid, mediaState);
      socket.to(roomId).emit(event, { fromUserId: socket.data.user.uid, fromSessionId: socket.data.mediaSessionId,
        payload: event === 'media:state' ? current.media : current.screen });
      ack?.({ ok: true });
    }, () => ++revision);
  }
}
