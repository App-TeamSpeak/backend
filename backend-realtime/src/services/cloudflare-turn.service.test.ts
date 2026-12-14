import { afterEach, expect, it, vi } from 'vitest';

const settings = vi.hoisted(() => ({
  NODE_ENV: 'development',
  TURN_KEY_ID: 'private-key-id' as string | undefined,
  TURN_KEY_API_TOKEN: 'private-api-token' as string | undefined,
}));
vi.mock('../config/env', () => ({
  env: settings,
  getWebRtcIceServers: () => [{ urls: 'stun:stun.example.test:3478' }],
}));

import { getRoomIceServers } from './cloudflare-turn.service';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  settings.TURN_KEY_ID = 'private-key-id';
  settings.TURN_KEY_API_TOKEN = 'private-api-token';
});

it('requests one-hour Cloudflare ICE credentials using backend-only secrets', async () => {
  const iceServers = [
    { urls: ['stun:stun.cloudflare.com:3478'] },
    { urls: ['turn:turn.cloudflare.com:3478?transport=udp'], username: 'short-lived-user', credential: 'short-lived-password' },
  ];
  const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ iceServers }) });
  vi.stubGlobal('fetch', fetch);

  await expect(getRoomIceServers()).resolves.toEqual(iceServers);
  expect(fetch).toHaveBeenCalledWith(
    'https://rtc.live.cloudflare.com/v1/turn/keys/private-key-id/credentials/generate-ice-servers',
    expect.objectContaining({
      method: 'POST',
      headers: { Authorization: 'Bearer private-api-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: 3600 }),
    }),
  );
});

it('falls back to configured non-secret ICE servers when Cloudflare fails without logging secrets', async () => {
  const fetch = vi.fn().mockResolvedValue({ ok: false, status: 503 });
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.stubGlobal('fetch', fetch);

  await expect(getRoomIceServers()).resolves.toEqual([{ urls: 'stun:stun.example.test:3478' }]);
  expect(error).toHaveBeenCalledWith({ event: 'turn_credentials_unavailable', code: 'CLOUDFLARE_TURN_HTTP_503' });
  expect(JSON.stringify(error.mock.calls)).not.toContain('private-api-token');
});

it('does not call Cloudflare when the key is not configured', async () => {
  settings.TURN_KEY_ID = undefined;
  settings.TURN_KEY_API_TOKEN = undefined;
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);

  await expect(getRoomIceServers()).resolves.toEqual([{ urls: 'stun:stun.example.test:3478' }]);
  expect(fetch).not.toHaveBeenCalled();
});

it('never makes external Cloudflare requests in test mode', async () => {
  settings.NODE_ENV = 'test';
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);

  await expect(getRoomIceServers()).resolves.toEqual([{ urls: 'stun:stun.example.test:3478' }]);
  expect(fetch).not.toHaveBeenCalled();
});
