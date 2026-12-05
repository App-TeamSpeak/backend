import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  env: {
    MEDIA_PROVIDER: 'metered-peer' as 'legacy' | 'metered-peer',
    METERED_REALTIME_KEY_ID: 'metered-key-id' as string | undefined,
    METERED_REALTIME_KEY_SECRET: 'metered-secret' as string | undefined,
  },
  fetch: vi.fn(),
}));
vi.mock('../config/env', () => ({ env: mocks.env }));

import {
  createMeteredRoomToken,
  disconnectMeteredRoomSession,
  meteredChannelForRoom,
  meteredPeerIdForSession,
  MeteredServiceError,
} from './metered-realtime.service';

describe('Metered Realtime service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', mocks.fetch);
    mocks.env.MEDIA_PROVIDER = 'metered-peer';
    mocks.env.METERED_REALTIME_KEY_ID = 'metered-key-id';
    mocks.env.METERED_REALTIME_KEY_SECRET = 'metered-secret';
    mocks.fetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({ token: 'signed-token' }) });
  });

  it('derives stable room channels and peer IDs scoped to room, UID, and session', () => {
    expect(meteredChannelForRoom('room-1')).toMatch(/^ts_room_[a-f0-9]{64}$/);
    expect(meteredChannelForRoom('room-1')).toBe(meteredChannelForRoom('room-1'));
    expect(meteredChannelForRoom('room-1')).not.toBe(meteredChannelForRoom('room-2'));
    const peer = meteredPeerIdForSession('room-1', 'uid-1', 'session-1');
    expect(peer).toMatch(/^ts_[A-Za-z0-9_-]+$/);
    expect(meteredPeerIdForSession('room-1', 'uid-1', 'session-1')).toBe(peer);
    expect(meteredPeerIdForSession('room-1', 'uid-1', 'session-2')).not.toBe(peer);
  });

  it('requires a selected and configured Metered provider before minting', async () => {
    mocks.env.MEDIA_PROVIDER = 'legacy';
    await expect(createMeteredRoomToken('room-1', 'uid-1', 'session-1'))
      .rejects.toMatchObject({ code: 'METERED_UNAVAILABLE' });
    mocks.env.MEDIA_PROVIDER = 'metered-peer';
    mocks.env.METERED_REALTIME_KEY_ID = undefined;
    await expect(createMeteredRoomToken('room-1', 'uid-1', 'session-1'))
      .rejects.toBeInstanceOf(MeteredServiceError);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('requests a short room-scoped token without returning credentials', async () => {
    const result = await createMeteredRoomToken('room-1', 'uid-1', 'session-1');
    const [url, init] = mocks.fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://rms.metered.ca/v1/tokens');
    expect(JSON.parse(String(init.body))).toMatchObject({
      channels: [meteredChannelForRoom('room-1')],
      permissions: ['publish', 'subscribe', 'presence', 'send'],
      expiresInSec: 300,
      peerMetadata: { userId: 'uid-1' },
    });
    expect(init.headers).toMatchObject({ Authorization: 'Bearer metered-key-id:metered-secret' });
    expect(result).toEqual({ token: 'signed-token', channel: meteredChannelForRoom('room-1'), expiresInSeconds: 300 });
  });

  it('maps failed requests, rejected HTTP responses, and malformed tokens to a safe error', async () => {
    mocks.fetch.mockRejectedValueOnce(new Error('private network detail'));
    await expect(createMeteredRoomToken('room-1', 'uid-1', 'session-1'))
      .rejects.toMatchObject({ code: 'METERED_UNAVAILABLE' });
    mocks.fetch.mockResolvedValueOnce({ ok: false, status: 500 });
    await expect(createMeteredRoomToken('room-1', 'uid-1', 'session-1'))
      .rejects.toMatchObject({ code: 'METERED_UNAVAILABLE' });
    mocks.fetch.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ token: '' }) });
    await expect(createMeteredRoomToken('room-1', 'uid-1', 'session-1'))
      .rejects.toMatchObject({ code: 'METERED_UNAVAILABLE' });
  });

  it('uses the official peer DELETE operation and treats 404 as already closed', async () => {
    expect(await disconnectMeteredRoomSession('room-1', 'uid-1', 'session-1')).toBe(true);
    const [url, init] = mocks.fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/^https:\/\/rms\.metered\.ca\/v1\/peers\/ts_/);
    expect(init.method).toBe('DELETE');
    mocks.fetch.mockResolvedValueOnce({ ok: false, status: 404 });
    expect(await disconnectMeteredRoomSession('room-1', 'uid-1', 'session-1')).toBe(true);
  });

  it('fails revocation closed when unavailable or the provider is not selected', async () => {
    mocks.env.MEDIA_PROVIDER = 'legacy';
    expect(await disconnectMeteredRoomSession('room-1', 'uid-1', 'session-1')).toBe(false);
    expect(mocks.fetch).not.toHaveBeenCalled();
    mocks.env.MEDIA_PROVIDER = 'metered-peer';
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.fetch.mockRejectedValueOnce(new Error('private network detail'));
    expect(await disconnectMeteredRoomSession('room-1', 'uid-1', 'session-1')).toBe(false);
    expect(log).toHaveBeenCalledWith('[Metered] No se pudo cerrar una sesión multimedia revocada.', {
      code: 'METERED_REVOKE_FAILED',
    });
    log.mockRestore();
  });
});
