import type { Server, Socket } from 'socket.io';
import type { createRoomMediaPresence } from './room-media-presence';
import { field, report, type Ack } from './event-protocol';
import { isValidSignal } from './signaling-validation';

type RoomMediaPresence = ReturnType<typeof createRoomMediaPresence>;
type Negotiation = { connectionId: string; negotiationId: number; retired: Set<string>; responderSession: string };

export function registerLegacySignalingEvents(
  io: Server,
  socket: Socket,
  roomPresence: RoomMediaPresence,
  canSignal: () => boolean,
) {
  for (const event of ['webrtc:offer', 'webrtc:answer', 'webrtc:ice-candidate', 'webrtc:ice-restart-request']) {
    socket.on(event, (payload: unknown, ack?: Ack) => {
      const roomId = socket.data.roomId as string | undefined;
      const allowed = socket.connected && canSignal();
      if (!allowed) { report(socket, 'ACCOUNT_UNAVAILABLE', ack); return; }
      if (!roomId || !socket.rooms.has(roomId)) { report(socket, 'ROOM_ACCESS_DENIED', ack); return; }
      // Stale peer/session operations belong to this request. The client treats a connection-wide denial as loss of room access.
      const rejectSignal = () => report(socket, 'ROOM_ACCESS_DENIED', ack, 'request');
      const toUserId = field(payload, 'toUserId');
      const sourceSession = field(payload, 'fromSessionId');
      const connectionId = field(payload, 'connectionId');
      const negotiationId = field(payload, 'negotiationId');
      if (typeof connectionId !== 'string' || connectionId.length < 1 || connectionId.length > 128
        || !Number.isSafeInteger(negotiationId) || (negotiationId as number) < 1
        || typeof sourceSession !== 'string' || typeof field(payload, 'toSessionId') !== 'string'
        || (field(payload, 'rebuild') !== undefined && typeof field(payload, 'rebuild') !== 'boolean')) {
        report(socket, 'EVENT_FAILED', ack); return;
      }
      const targetSession = field(payload, 'toSessionId');
      if (sourceSession !== undefined && (sourceSession !== socket.data.mediaSessionId
        || roomPresence.snapshot(socket, roomId).sessions[socket.data.user.uid] !== sourceSession)) {
        rejectSignal(); return;
      }
      if (typeof toUserId === 'string' && roomPresence.snapshot(socket, roomId).sessions[toUserId] !== targetSession) {
        rejectSignal(); return;
      }
      if (!isValidSignal(event, payload)) {
        report(socket, 'EVENT_FAILED', ack);
        return;
      }
      const currentRoomSockets = [...(io.sockets.adapter.rooms.get(roomId) ?? [])]
        .map(id => io.sockets.sockets.get(id))
        .filter((peer): peer is NonNullable<typeof peer> => Boolean(peer?.connected && peer.data.roomId === roomId
          && peer.rooms.has(roomId) && peer.data.user?.uid === toUserId
          && (targetSession === undefined || peer.data.mediaSessionId === targetSession)));
      if (typeof toUserId !== 'string' || !toUserId || toUserId === socket.data.user.uid || !currentRoomSockets.length) {
        rejectSignal();
        return;
      }
      const isInitiator = socket.data.user.uid < toUserId;
      if ((event === 'webrtc:offer' && !isInitiator)
        || (event === 'webrtc:answer' && isInitiator)
        || (event === 'webrtc:ice-restart-request' && isInitiator)) {
        rejectSignal(); return;
      }
      const target = currentRoomSockets[0];
      const initiator = isInitiator ? socket : target;
      const responder = initiator === socket ? target : socket;
      const pairKey = `${roomId}:${responder.data.mediaSessionId}`;
      const negotiations: Map<string, Negotiation> = initiator.data.mediaNegotiations ??= new Map();
      const current = negotiations.get(pairKey);
      if (event === 'webrtc:offer' && initiator === socket) {
        const generation = negotiationId as number;
        const newConnection = current && current.connectionId !== connectionId;
        if ((!current && generation !== 1)
          || current?.retired.has(connectionId)
          || (newConnection && generation !== 1)
          || (current?.connectionId === connectionId
            && (generation < current.negotiationId || generation > current.negotiationId + 1))) {
          rejectSignal(); return;
        }
        const retired = current?.retired ?? new Set<string>();
        if (current && current.connectionId !== connectionId) retired.add(current.connectionId);
        negotiations.set(pairKey, { connectionId, negotiationId: negotiationId as number, retired, responderSession: responder.data.mediaSessionId });
      } else if (!current || current.connectionId !== connectionId || current.negotiationId !== negotiationId
        || (event === 'webrtc:answer' && initiator === socket)
        || (event === 'webrtc:ice-restart-request' && initiator === socket)) {
        rejectSignal(); return;
      }
      for (const peer of currentRoomSockets) {
        peer.emit(event, { fromUserId: socket.data.user.uid, fromSessionId: socket.data.mediaSessionId, payload });
      }
      ack?.({ ok: true });
    });
  }
}
