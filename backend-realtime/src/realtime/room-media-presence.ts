import type { Server, Socket } from 'socket.io';

export function createRoomMediaPresence(io: Server) {
  function participantDirectory(socket: Socket, roomId: string, excludeSocketId?: string) {
    const participants: string[] = [];
    const participantNames: Record<string, string | null> = {};
    const seen = new Set<string>();
    for (const id of socket.nsp.adapter.rooms.get(roomId) ?? []) {
      if (id === excludeSocketId) continue;
      const data = socket.nsp.sockets.get(id)?.data;
      const uid = data?.user?.uid;
      if (data?.roomId === roomId && typeof uid === 'string') {
        if (!seen.has(uid)) {
          seen.add(uid);
          participants.push(uid);
          participantNames[uid] = (data.authorName as string | null | undefined) ?? null;
        } else if (participantNames[uid] === null && typeof data.authorName === 'string' && data.authorName.trim()) {
          participantNames[uid] = data.authorName;
        }
      }
    }
    return { participants, participantNames };
  }

  function snapshot(socket: Socket, roomId: string) {
    const sessions: Record<string, string> = {};
    const media: Record<string, { microphone: boolean; camera: boolean; sharing: boolean }> = {};
    for (const id of socket.nsp.adapter.rooms.get(roomId) ?? []) {
      const peer = socket.nsp.sockets.get(id);
      if (peer?.connected && peer.data.roomId === roomId && peer.data.mediaSessionId) {
        const uid = peer.data.user.uid as string;
        if (!sessions[uid]) {
          sessions[uid] = peer.data.mediaSessionId as string;
          media[uid] = {
            microphone: !!peer.data.mediaState?.payload.microphone,
            camera: !!peer.data.mediaState?.payload.camera,
            sharing: !!peer.data.screenState?.payload.sharing,
          };
        }
      }
    }
    const revision = ((socket.data.mediaSnapshotRevision as number | undefined) ?? 0) + 1;
    socket.data.mediaSnapshotRevision = revision;
    return { roomId, sessions, media, revision, selfSessionId: socket.data.mediaSessionId as string };
  }

  function aggregate(socket: Socket, roomId: string, uid: string) {
    let media: { microphone: boolean; camera: boolean } | undefined;
    let screen: { sharing: boolean } | undefined;
    for (const id of socket.nsp.adapter.rooms.get(roomId) ?? []) {
      const peer = socket.nsp.sockets.get(id);
      if (!peer?.connected || peer.data.roomId !== roomId || peer.data.user?.uid !== uid) continue;
      if (peer.data.mediaSessionId !== snapshot(socket, roomId).sessions[uid]) continue;
      const generation = peer.data.roomGeneration as number | undefined;
      const mediaState = peer.data.mediaState as { generation: number; payload: { microphone: boolean; camera: boolean } } | undefined;
      const screenState = peer.data.screenState as { generation: number; payload: { sharing: boolean } } | undefined;
      if (mediaState && mediaState.generation === generation) {
        media = { ...mediaState.payload, microphone: Boolean(media?.microphone || mediaState.payload.microphone),
          camera: Boolean(media?.camera || mediaState.payload.camera) };
      }
      if (screenState && screenState.generation === generation) {
        screen = { ...screenState.payload, sharing: Boolean(screen?.sharing || screenState.payload.sharing) };
      }
    }
    return { media, screen };
  }

  function announceMediaSnapshot(socket: Socket, roomId: string): void {
    const seen = new Set<string>();
    for (const id of socket.nsp.adapter.rooms.get(roomId) ?? []) {
      if (id === socket.id) continue;
      const peer = socket.nsp.sockets.get(id);
      const uid = peer?.data?.user?.uid;
      if (!peer?.connected || peer.data.roomId !== roomId || typeof uid !== 'string' || seen.has(uid)) continue;
      seen.add(uid);
      const current = aggregate(socket, roomId, uid);
      if (current.media) socket.emit('media:state', { fromUserId: uid, payload: current.media });
      if (current.screen) socket.emit('screen:state', { fromUserId: uid, payload: current.screen });
    }
  }

  function announceParticipant(socket: Socket, roomId: string): void {
    const userId = socket.data.user.uid as string;
    const authorName = (socket.data.authorName as string | null | undefined) ?? null;
    const { participants, participantNames } = participantDirectory(socket, roomId, socket.id);
    announceMediaSnapshot(socket, roomId);
    if (!participants.includes(userId)) {
      participants.push(userId);
      participantNames[userId] = authorName;
      socket.to(roomId).emit('room:participant-joined', { userId, authorName });
    }
    socket.emit('room:media-snapshot', snapshot(socket, roomId));
    socket.emit('room:joined', { roomId, participants, participantNames });
  }

  function announceRemainingMedia(socket: Socket, roomId: string): void {
    const uid = socket.data.user.uid as string;
    if (!isUserInRoom(roomId, uid)) return;
    const current = aggregate(socket, roomId, uid);
    socket.nsp.to(roomId).emit('media:state', { fromUserId: uid,
      payload: current.media ?? { microphone: false, camera: false } });
    socket.nsp.to(roomId).emit('screen:state', { fromUserId: uid,
      payload: current.screen ?? { sharing: false } });
  }

  function notifyParticipantLeft(socket: Socket, roomId: string): void {
    const userId = socket.data.user.uid as string;
    if (!participantDirectory(socket, roomId, socket.id).participants.includes(userId)) {
      socket.to(roomId).emit('room:participant-left', { userId });
    }
  }

  function isUserInRoom(roomId: string, uid: string): boolean {
    for (const id of io.sockets.adapter.rooms.get(roomId) ?? []) {
      const target = io.sockets.sockets.get(id);
      if (target?.connected && target.data.roomId === roomId && target.data.user?.uid === uid) return true;
    }
    return false;
  }

  return { participantDirectory, snapshot, aggregate, announceMediaSnapshot, announceParticipant,
    announceRemainingMedia, notifyParticipantLeft, isUserInRoom };
}
