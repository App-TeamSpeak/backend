import type { Server, Socket } from 'socket.io';

export function createRoomMediaPresence(io: Server) {
  type MediaSnapshotState = {
    members: Set<string>;
    sessions: Record<string, string>;
    participantNames: Record<string, string | null>;
    media: Record<string, { microphone: boolean; camera: boolean; sharing: boolean }>;
  };
  type Aggregate = {
    media?: { microphone: boolean; camera: boolean };
    screen?: { sharing: boolean };
  };

  function mergePeerMedia(aggregate: Aggregate, peer: Socket) {
    const generation = peer.data.roomGeneration as number | undefined;
    const mediaState = peer.data.mediaState as { generation: number; payload: { microphone: boolean; camera: boolean } } | undefined;
    const screenState = peer.data.screenState as { generation: number; payload: { sharing: boolean } } | undefined;
    if (mediaState && mediaState.generation === generation) {
      aggregate.media = { ...mediaState.payload,
        microphone: Boolean(aggregate.media?.microphone || mediaState.payload.microphone),
        camera: Boolean(aggregate.media?.camera || mediaState.payload.camera) };
    }
    if (screenState && screenState.generation === generation) {
      aggregate.screen = { ...screenState.payload,
        sharing: Boolean(aggregate.screen?.sharing || screenState.payload.sharing) };
    }
  }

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

  function readSnapshotState(socket: Socket, roomId: string): MediaSnapshotState {
    const members = socket.nsp.adapter.rooms.get(roomId) ?? new Set<string>();
    const sessions: Record<string, string> = {};
    const participantNames: Record<string, string | null> = {};
    const media: Record<string, { microphone: boolean; camera: boolean; sharing: boolean }> = {};
    for (const id of members) {
      const peer = socket.nsp.sockets.get(id);
      if (peer?.connected && peer.data.roomId === roomId && peer.data.mediaSessionId) {
        const uid = peer.data.user.uid as string;
        if (!sessions[uid]) {
          sessions[uid] = peer.data.mediaSessionId as string;
          participantNames[uid] = typeof peer.data.authorName === 'string' ? peer.data.authorName.trim() || null : null;
          media[uid] = {
            microphone: !!peer.data.mediaState?.payload.microphone,
            camera: !!peer.data.mediaState?.payload.camera,
            sharing: !!peer.data.screenState?.payload.sharing,
          };
        }
      }
    }
    return { members, sessions, participantNames, media };
  }

  function aggregateAll(socket: Socket, roomId: string, state: MediaSnapshotState) {
    const aggregates = new Map<string, Aggregate>();
    for (const id of state.members) {
      const peer = socket.nsp.sockets.get(id);
      const uid = peer?.data?.user?.uid;
      if (!peer?.connected || peer.data.roomId !== roomId || typeof uid !== 'string'
        || peer.data.mediaSessionId !== state.sessions[uid]) continue;
      let aggregate = aggregates.get(uid);
      if (!aggregate) { aggregate = {}; aggregates.set(uid, aggregate); }
      mergePeerMedia(aggregate, peer);
    }
    return aggregates;
  }

  function snapshot(socket: Socket, roomId: string, state = readSnapshotState(socket, roomId)) {
    const revision = ((socket.data.mediaSnapshotRevision as number | undefined) ?? 0) + 1;
    socket.data.mediaSnapshotRevision = revision;
    return { roomId, sessions: state.sessions, participantNames: state.participantNames, media: state.media, revision, selfSessionId: socket.data.mediaSessionId as string };
  }

  function aggregate(socket: Socket, roomId: string, uid: string, state = readSnapshotState(socket, roomId)) {
    const aggregate: Aggregate = {};
    for (const id of state.members) {
      const peer = socket.nsp.sockets.get(id);
      if (!peer?.connected || peer.data.roomId !== roomId || peer.data.user?.uid !== uid
        || peer.data.mediaSessionId !== state.sessions[uid]) continue;
      mergePeerMedia(aggregate, peer);
    }
    return { media: aggregate.media, screen: aggregate.screen };
  }

  function announceMediaSnapshot(socket: Socket, roomId: string, state = readSnapshotState(socket, roomId)) {
    const aggregates = aggregateAll(socket, roomId, state);
    const seen = new Set<string>();
    for (const id of state.members) {
      if (id === socket.id) continue;
      const peer = socket.nsp.sockets.get(id);
      const uid = peer?.data?.user?.uid;
      if (!peer?.connected || peer.data.roomId !== roomId || typeof uid !== 'string' || seen.has(uid)) continue;
      seen.add(uid);
      const current = aggregates.get(uid) ?? {};
      if (current.media) socket.emit('media:state', { fromUserId: uid, payload: current.media });
      if (current.screen) socket.emit('screen:state', { fromUserId: uid, payload: current.screen });
    }
    return state;
  }

  function announceParticipant(socket: Socket, roomId: string): void {
    const userId = socket.data.user.uid as string;
    const authorName = (socket.data.authorName as string | null | undefined) ?? null;
    const { participants, participantNames } = participantDirectory(socket, roomId, socket.id);
    const state = announceMediaSnapshot(socket, roomId);
    if (!participants.includes(userId)) {
      participants.push(userId);
      participantNames[userId] = authorName;
      socket.to(roomId).emit('room:participant-joined', { userId, authorName });
    }
    socket.emit('room:media-snapshot', snapshot(socket, roomId, state));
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

  return { participantDirectory, readSnapshotState, snapshot, aggregate, announceMediaSnapshot, announceParticipant,
    announceRemainingMedia, notifyParticipantLeft, isUserInRoom };
}
