import type { Server } from 'socket.io';

let realtimeServer: Server | undefined;

export function setMediaSessionServer(server: Server): void {
  realtimeServer = server;
}

/** Only the first live Socket.IO session for a user owns media in a room. */
export function isCurrentMediaOwner(roomId: string, uid: string, sessionId: string): boolean {
  const io = realtimeServer;
  if (!io) return false;
  for (const socketId of io.sockets.adapter.rooms.get(roomId) ?? []) {
    const socket = io.sockets.sockets.get(socketId);
    if (!socket?.connected || socket.data.roomId !== roomId || socket.data.user?.uid !== uid) continue;
    return socket.data.mediaSessionId === sessionId;
  }
  return false;
}

/** A detached lease may renew only when no newer Socket.IO session owns media. */
export function hasCompetingMediaOwner(roomId: string, uid: string, sessionId: string): boolean {
  const io = realtimeServer;
  if (!io) return false;
  for (const socketId of io.sockets.adapter.rooms.get(roomId) ?? []) {
    const socket = io.sockets.sockets.get(socketId);
    if (!socket?.connected || socket.data.roomId !== roomId || socket.data.user?.uid !== uid) continue;
    return socket.data.mediaSessionId !== sessionId;
  }
  return false;
}
