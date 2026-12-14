import { describe, expect, it } from 'vitest';
import { environmentSchema, getWebRtcIceServerStatus, getWebRtcIceServers } from './env';

describe('WebRTC ICE environment configuration', () => {
  it('uses the default STUN server when STUN and TURN are not configured', () => {
    const configuration = environmentSchema.parse({});

    expect(getWebRtcIceServers(configuration)).toEqual([
      { urls: 'stun:stun.l.google.com:19302' },
    ]);
  });

  it('includes the configured STUN and TURN servers when all TURN settings are present', () => {
    const configuration = environmentSchema.parse({
      STUN_SERVER_URL: 'stun:stun.example.test:3478',
      TURN_SERVER_URL: 'turn:relay.example.test:3478',
      TURN_SERVER_USERNAME: 'temporary-user',
      TURN_SERVER_CREDENTIAL: 'temporary-credential',
    });

    expect(getWebRtcIceServers(configuration)).toEqual([
      { urls: 'stun:stun.example.test:3478' },
      {
        urls: 'turn:relay.example.test:3478',
        username: 'temporary-user',
        credential: 'temporary-credential',
      },
    ]);
  });

  it('reports whether TURN is configured without exposing its credentials or endpoint', () => {
    const configuration = environmentSchema.parse({
      TURN_SERVER_URL: 'turns:relay.example.test:5349?transport=tcp',
      TURN_SERVER_USERNAME: 'private-user',
      TURN_SERVER_CREDENTIAL: 'private-token',
    });

    const status = getWebRtcIceServerStatus(configuration);
    expect(status).toEqual({ stunServerCount: 1, turnServerCount: 1, turnConfigured: true, turnSchemes: ['turns'] });
    expect(JSON.stringify(status)).not.toContain('private-token');
    expect(JSON.stringify(status)).not.toContain('relay.example.test');
  });

  it('reports Cloudflare TURN availability without exposing the server key', () => {
    const configuration = environmentSchema.parse({ TURN_KEY_ID: 'private-id', TURN_KEY_API_TOKEN: 'private-token' });
    const status = getWebRtcIceServerStatus(configuration);
    expect(status).toMatchObject({ turnConfigured: true, turnServerCount: 6, turnSchemes: ['turn', 'turns'] });
    expect(JSON.stringify(status)).not.toContain('private-token');
    expect(JSON.stringify(status)).not.toContain('private-id');
  });

  it.each([
    { TURN_SERVER_URL: 'turn:relay.example.test:3478' },
    { TURN_SERVER_USERNAME: 'temporary-user' },
    { TURN_SERVER_CREDENTIAL: 'temporary-credential' },
    { TURN_SERVER_URL: 'turn:relay.example.test:3478', TURN_SERVER_USERNAME: 'temporary-user' },
    { TURN_SERVER_URL: 'turn:relay.example.test:3478', TURN_SERVER_CREDENTIAL: 'temporary-credential' },
    { TURN_SERVER_USERNAME: 'temporary-user', TURN_SERVER_CREDENTIAL: 'temporary-credential' },
  ])('rejects partial TURN configuration %j', (turnSettings) => {
    expect(environmentSchema.safeParse(turnSettings).success).toBe(false);
  });

  it.each(['stun:relay.example.test:3478', 'https://relay.example.test'])('rejects non-TURN URLs in TURN_SERVER_URL: %s', (url) => {
    expect(environmentSchema.safeParse({
      TURN_SERVER_URL: url,
      TURN_SERVER_USERNAME: 'temporary-user',
      TURN_SERVER_CREDENTIAL: 'temporary-credential',
    }).success).toBe(false);
  });

  it('allows TCP/TLS TURN fallbacks as a URL list', () => {
    const configuration = environmentSchema.parse({
      TURN_SERVER_URL: 'turn:global.relay.example.test:80?transport=tcp, turns:global.relay.example.test:443?transport=tcp',
      TURN_SERVER_USERNAME: 'temporary-user',
      TURN_SERVER_CREDENTIAL: 'temporary-credential',
    });
    expect(getWebRtcIceServers(configuration)[1]).toMatchObject({
      urls: ['turn:global.relay.example.test:80?transport=tcp', 'turns:global.relay.example.test:443?transport=tcp'],
    });
  });

  it('treats blank optional TURN settings as absent', () => {
    const configuration = environmentSchema.parse({
      TURN_SERVER_URL: '',
      TURN_SERVER_USERNAME: '',
      TURN_SERVER_CREDENTIAL: '',
    });

    expect(getWebRtcIceServers(configuration)).toEqual([
      { urls: 'stun:stun.l.google.com:19302' },
    ]);
  });

  it('requires Cloudflare TURN key ID and secret together', () => {
    expect(environmentSchema.safeParse({ TURN_KEY_ID: 'private-id' }).success).toBe(false);
    expect(environmentSchema.safeParse({ TURN_KEY_API_TOKEN: 'private-token' }).success).toBe(false);
    expect(environmentSchema.safeParse({ TURN_KEY_ID: 'private-id', TURN_KEY_API_TOKEN: 'private-token' }).success).toBe(true);
  });

  it('does not validate legacy TURN settings when Metered Peer is the media provider', () => {
    const configuration = environmentSchema.parse({
      MEDIA_PROVIDER: 'metered-peer',
      METERED_REALTIME_KEY_ID: 'key-id',
      METERED_REALTIME_KEY_SECRET: 'key-secret',
      TURN_SERVER_URL: 'https://relay.example.test',
    });

    expect(configuration.MEDIA_PROVIDER).toBe('metered-peer');
  });
});
