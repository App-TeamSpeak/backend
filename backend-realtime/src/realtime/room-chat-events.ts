import type { Server, Socket } from 'socket.io';
import { ensureRoomAccessible, persistRoomMessage, RoomChatError } from '../services/room-chat.service';
import { field, report, rejectOperation, type Code, type ProtectEvent } from './event-protocol';

type RoomAccessFailure = (roomId: string, generation: number, code: 'ROOM_NOT_FOUND' | 'ROOM_ACCESS_DENIED') => void;

export function registerRoomChatEvents(
  socket: Socket,
  io: Server,
  protect: ProtectEvent,
  revokeRoomAccess: RoomAccessFailure,
) {
  protect('chat:send', async (payload, allowed, ack, receivedRoomGeneration) => {
    // Bind the send to the room active when the event arrived, before authorization.
    if (socket.data.roomGeneration !== receivedRoomGeneration) {
      rejectOperation('ROOM_ACCESS_DENIED', ack);
      return;
    }
    const value = field(payload, 'text');
    const message = typeof value === 'string' ? value.trim() : '';
    const roomId = socket.data.roomId as string | undefined;
    const generation = socket.data.roomGeneration as number | undefined;
    if (!roomId || !message || message.length > 2000) { report(socket, 'MESSAGE_INVALID', ack); return; }
    try {
      await ensureRoomAccessible(roomId, socket.data.user.uid);
    } catch (error) {
      const code: Code = error instanceof RoomChatError ? error.code : 'AUTHORIZATION_UNAVAILABLE';
      if (!allowed() || socket.data.roomId !== roomId || socket.data.roomGeneration !== generation) {
        rejectOperation('ROOM_ACCESS_DENIED', ack); return;
      }
      if (code === 'ROOM_NOT_FOUND' || code === 'ROOM_ACCESS_DENIED') revokeRoomAccess(roomId, generation ?? 0, code);
      report(socket, code, ack);
      return;
    }
    if (!allowed() || socket.data.roomId !== roomId || socket.data.roomGeneration !== generation) {
      rejectOperation('ROOM_ACCESS_DENIED', ack);
      return;
    }
    try {
      const saved = await persistRoomMessage(roomId, socket.data.user.uid, message);
      if (!allowed() || socket.data.roomId !== roomId || socket.data.roomGeneration !== generation) {
        rejectOperation('ROOM_ACCESS_DENIED', ack);
        return;
      }
      io.to(roomId).emit('chat:message', {
        ...saved,
        authorName: (socket.data.authorName as string | null | undefined) ?? null,
      });
      ack?.({ ok: true });
    } catch (error) {
      const code: Code = error instanceof RoomChatError ? error.code : 'EVENT_FAILED';
      if (!allowed() || socket.data.roomId !== roomId || socket.data.roomGeneration !== generation) {
        rejectOperation('ROOM_ACCESS_DENIED', ack); return;
      }
      if (code === 'ROOM_NOT_FOUND' || code === 'ROOM_ACCESS_DENIED') revokeRoomAccess(roomId, generation ?? 0, code);
      report(socket, code, ack);
    }
  });
}
