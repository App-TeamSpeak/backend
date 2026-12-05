import type { Server } from 'socket.io';
import { beforeEach, describe, expect, it } from 'vitest';
import { hasCompetingMediaOwner, isCurrentMediaOwner, setMediaSessionServer } from './media-session-access';

function fakeServer(entries: Array<{ id: string; connected: boolean; roomId: string; uid: string; sessionId: string }>): Server {
  const sockets = new Map(entries.map(entry => [entry.id, {
    id: entry.id,
    connected: entry.connected,
    data: { roomId: entry.roomId, user: { uid: entry.uid }, mediaSessionId: entry.sessionId },
  }]));
  return {
    sockets: {
      adapter: { rooms: new Map([['room-1', new Set(entries.map(entry => entry.id))]]) },
      sockets,
    },
  } as unknown as Server;
}

describe('media session Socket.IO ownership', () => {
  beforeEach(() => setMediaSessionServer(undefined as unknown as Server));

  it('returns false without an initialized server', () => {
    expect(isCurrentMediaOwner('room-1', 'uid-1', 'session-1')).toBe(false);
    expect(hasCompetingMediaOwner('room-1', 'uid-1', 'session-1')).toBe(false);
  });

  it('finds the active matching session and ignores disconnected or unrelated sockets', () => {
    const server = fakeServer([
      { id: 'old', connected: false, roomId: 'room-1', uid: 'uid-1', sessionId: 'session-old' },
      { id: 'other-room', connected: true, roomId: 'room-2', uid: 'uid-1', sessionId: 'session-2' },
      { id: 'other-user', connected: true, roomId: 'room-1', uid: 'uid-2', sessionId: 'session-3' },
      { id: 'owner', connected: true, roomId: 'room-1', uid: 'uid-1', sessionId: 'session-1' },
    ]);
    setMediaSessionServer(server);
    expect(isCurrentMediaOwner('room-1', 'uid-1', 'session-1')).toBe(true);
    expect(isCurrentMediaOwner('room-1', 'uid-1', 'wrong-session')).toBe(false);
    expect(hasCompetingMediaOwner('room-1', 'uid-1', 'session-1')).toBe(false);
    expect(hasCompetingMediaOwner('room-1', 'uid-1', 'another-session')).toBe(true);
  });

  it('does not treat unrelated or missing sockets as competing owners', () => {
    const server = fakeServer([
      { id: 'other-user', connected: true, roomId: 'room-1', uid: 'uid-2', sessionId: 'session-2' },
    ]);
    setMediaSessionServer(server);
    expect(isCurrentMediaOwner('room-1', 'uid-1', 'session-1')).toBe(false);
    expect(hasCompetingMediaOwner('room-1', 'uid-1', 'session-1')).toBe(false);
  });
});
