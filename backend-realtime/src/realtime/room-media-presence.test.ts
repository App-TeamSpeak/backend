import type { Server, Socket } from 'socket.io';
import { describe, expect, it, vi } from 'vitest';
import { createRoomMediaPresence } from './room-media-presence';

function createPresenceFixture(participantCount = 4) {
  const memberIds = new Set(Array.from({ length: participantCount }, (_, index) => `socket-${index}`));
  const getMembers = vi.fn(() => memberIds);
  const rooms = { get: getMembers };
  const sockets = new Map<string, unknown>();
  const namespace = { adapter: { rooms }, sockets };
  const emit = vi.fn();
  const peers = Array.from({ length: participantCount }, (_, index) => {
    const uid = `user-${index}`;
    const peer = {
      id: `socket-${index}`,
      connected: true,
      data: {
        user: { uid }, roomId: 'room-1', mediaSessionId: `session-${uid}`, roomGeneration: 1,
        mediaState: { generation: 1, payload: { microphone: true, camera: index % 2 === 0 } },
        screenState: { generation: 1, payload: { sharing: index === 2 } },
        mediaSnapshotRevision: 0,
      },
      nsp: namespace,
      emit,
    };
    sockets.set(peer.id, peer);
    return peer;
  });
  const io = { sockets: { adapter: { rooms }, sockets } };
  return { presence: createRoomMediaPresence(io as unknown as Server), peers, getMembers, emit,
    socket: peers[0] as unknown as Socket };
}

describe('createRoomMediaPresence', () => {
  it('aggregates media without advancing the revision of an emitted snapshot', () => {
    const { presence, socket, getMembers } = createPresenceFixture();
    const snapshot = presence.snapshot(socket, 'room-1');
    expect(snapshot.revision).toBe(1);
    getMembers.mockClear();

    expect(presence.aggregate(socket, 'room-1', 'user-2')).toEqual({
      media: { microphone: true, camera: true }, screen: { sharing: true },
    });
    expect(getMembers).toHaveBeenCalledTimes(1);
    expect(socket.data.mediaSnapshotRevision).toBe(1);
    expect(presence.snapshot(socket, 'room-1').revision).toBe(2);
  });

  it.each([2, 4, 6])('reads room membership once for a %i participant announcement', participantCount => {
    const { presence, socket, getMembers, emit } = createPresenceFixture(participantCount);

    presence.announceMediaSnapshot(socket, 'room-1');

    expect(getMembers).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledTimes((participantCount - 1) * 2);
    expect(emit).toHaveBeenCalledWith('media:state', expect.objectContaining({ fromUserId: 'user-1' }));
    expect(emit).toHaveBeenCalledWith('screen:state', expect.objectContaining({ fromUserId: `user-${participantCount - 1}` }));
    expect(socket.data.mediaSnapshotRevision).toBe(0);
  });

  it('reuses one captured state for a snapshot and its media announcements', () => {
    const { presence, socket, getMembers } = createPresenceFixture();
    const state = presence.readSnapshotState(socket, 'room-1');

    const snapshot = presence.snapshot(socket, 'room-1', state);
    presence.announceMediaSnapshot(socket, 'room-1', state);

    expect(snapshot.revision).toBe(1);
    expect(socket.data.mediaSnapshotRevision).toBe(1);
    expect(getMembers).toHaveBeenCalledTimes(1);
  });
});
