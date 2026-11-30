import { describe, expect, it } from 'vitest';
import { environmentSchema, getWebRtcIceServers } from './env';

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
});
