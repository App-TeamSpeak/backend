import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  env: { MEDIA_PROVIDER: 'metered-peer' as 'legacy' | 'metered-peer' },
  verifyToken: vi.fn(),
  requireActiveAccount: vi.fn(),
  withAuthorizationTimeout: vi.fn(),
  requireCompleteProfile: vi.fn(),
  ensureRoomAccessible: vi.fn(),
  createMeteredRoomToken: vi.fn(),
  disconnectMeteredRoomSession: vi.fn(),
  hasCompetingMediaOwner: vi.fn(),
  isCurrentMediaOwner: vi.fn(),
  authorizeMediaSessionLease: vi.fn(),
  clearPendingMediaSessionRevocations: vi.fn(),
}));

vi.mock('../config/env', () => ({ env: mocks.env }));
vi.mock('../services/firebase-auth.service', () => ({ verifyToken: mocks.verifyToken }));
vi.mock('../services/account-state.service', async importOriginal => ({
  ...await importOriginal<typeof import('../services/account-state.service')>(),
  requireActiveAccount: mocks.requireActiveAccount,
  withAuthorizationTimeout: mocks.withAuthorizationTimeout,
}));
vi.mock('../services/profile-state.service', async importOriginal => ({
  ...await importOriginal<typeof import('../services/profile-state.service')>(),
  requireCompleteProfile: mocks.requireCompleteProfile,
}));
vi.mock('../services/room-chat.service', async importOriginal => ({
  ...await importOriginal<typeof import('../services/room-chat.service')>(),
  ensureRoomAccessible: mocks.ensureRoomAccessible,
}));
vi.mock('../services/metered-realtime.service', async importOriginal => ({
  ...await importOriginal<typeof import('../services/metered-realtime.service')>(),
  createMeteredRoomToken: mocks.createMeteredRoomToken,
  disconnectMeteredRoomSession: mocks.disconnectMeteredRoomSession,
}));
vi.mock('../realtime/media-session-access', () => ({
  hasCompetingMediaOwner: mocks.hasCompetingMediaOwner,
  isCurrentMediaOwner: mocks.isCurrentMediaOwner,
}));
vi.mock('../services/media-session-lease.service', async importOriginal => ({
  ...await importOriginal<typeof import('../services/media-session-lease.service')>(),
  authorizeMediaSessionLease: mocks.authorizeMediaSessionLease,
  clearPendingMediaSessionRevocations: mocks.clearPendingMediaSessionRevocations,
}));

import { meteredMediaRouter } from './metered-media.routes';
import { AccountAuthorizationError } from '../services/account-state.service';
import { ProfileAuthorizationError } from '../services/profile-state.service';
import { RoomChatError } from '../services/room-chat.service';
import { MeteredServiceError } from '../services/metered-realtime.service';
import { MediaSessionLeaseError } from '../services/media-session-lease.service';

const roomId = 'room-1';
const sessionId = 'uid-1:session-1';
const sessionProof = 'a'.repeat(64);

function app() {
  const server = express();
  server.use(express.json());
  server.use('/api/rooms', meteredMediaRouter);
  return server;
}

function issueToken() {
  return request(app()).post(`/api/rooms/${roomId}/media-token`)
    .set('Authorization', 'Bearer firebase-token').send({ sessionId, sessionProof });
}

describe('Metered media token route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.env.MEDIA_PROVIDER = 'metered-peer';
    mocks.verifyToken.mockResolvedValue({ uid: 'uid-1', email_verified: true });
    mocks.requireActiveAccount.mockResolvedValue(undefined);
    mocks.withAuthorizationTimeout.mockImplementation((operation: () => Promise<unknown>) => operation());
    mocks.requireCompleteProfile.mockResolvedValue({});
    mocks.ensureRoomAccessible.mockResolvedValue(undefined);
    mocks.createMeteredRoomToken.mockResolvedValue({ token: 'signed-token', channel: 'room-channel', expiresInSeconds: 300 });
    mocks.disconnectMeteredRoomSession.mockResolvedValue(true);
    mocks.hasCompetingMediaOwner.mockReturnValue(false);
    mocks.isCurrentMediaOwner.mockReturnValue(true);
    mocks.authorizeMediaSessionLease.mockResolvedValue([]);
    mocks.clearPendingMediaSessionRevocations.mockResolvedValue(undefined);
  });

  it('does not invalidate a session when Firebase Auth has a transient failure', async () => {
    mocks.verifyToken.mockRejectedValueOnce(Object.assign(new Error('PRIVATE'), { code: 'auth/network-request-failed' }));
    const response = await issueToken();
    expect(response.status).toBe(503);
    expect(response.headers['retry-after']).toBe('3');
    expect(response.body.code).toBe('AUTHORIZATION_UNAVAILABLE');
    expect(mocks.createMeteredRoomToken).not.toHaveBeenCalled();
    expect((await issueToken()).status).toBe(200);
  });

  it('requires Firebase bearer authentication', async () => {
    const response = await request(app()).post(`/api/rooms/${roomId}/media-token`).send({ sessionId, sessionProof });
    expect(response.status).toBe(401);
    expect(response.body.code).toBe('AUTH_REQUIRED');
    expect(mocks.verifyToken).not.toHaveBeenCalled();
  });

  it('rejects malformed room, session, and proof data', async () => {
    const response = await request(app()).post('/api/rooms/room-1/media-token')
      .set('Authorization', 'Bearer firebase-token').send({ sessionId, sessionProof: 'short' });
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('MEDIA_SESSION_INVALID');
    expect(mocks.verifyToken).not.toHaveBeenCalled();
  });

  it('issues a room token after checking auth, ownership, lease, and pending revocations', async () => {
    mocks.authorizeMediaSessionLease.mockResolvedValue(['old-session']);
    const response = await issueToken();
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body.data.token).toBe('signed-token');
    expect(mocks.verifyToken).toHaveBeenCalledWith('firebase-token', true);
    expect(mocks.authorizeMediaSessionLease).toHaveBeenCalledWith({
      roomId, uid: 'uid-1', sessionId, sessionProof, socketOwner: true,
    });
    expect(mocks.disconnectMeteredRoomSession).toHaveBeenCalledWith(roomId, 'uid-1', 'old-session');
    expect(mocks.clearPendingMediaSessionRevocations).toHaveBeenCalledWith(roomId, 'uid-1', sessionId, ['old-session']);
    expect(mocks.createMeteredRoomToken).toHaveBeenCalledWith(roomId, 'uid-1', sessionId);
  });

  it('rejects unverified email before loading the profile', async () => {
    mocks.verifyToken.mockResolvedValue({ uid: 'uid-1', email_verified: false });
    const response = await issueToken();
    expect(response.status).toBe(403);
    expect(response.body.code).toBe('EMAIL_NOT_VERIFIED');
    expect(mocks.requireCompleteProfile).not.toHaveBeenCalled();
  });

  it('maps account and profile authorization errors', async () => {
    mocks.requireActiveAccount.mockRejectedValueOnce(new AccountAuthorizationError('ACCOUNT_UNAVAILABLE'));
    expect((await issueToken()).status).toBe(403);
    mocks.requireCompleteProfile.mockRejectedValueOnce(new ProfileAuthorizationError('AUTHORIZATION_UNAVAILABLE'));
    const unavailable = await issueToken();
    expect(unavailable.status).toBe(503);
    expect(unavailable.body.code).toBe('AUTHORIZATION_UNAVAILABLE');
  });

  it('maps room access errors and authorization outages', async () => {
    mocks.ensureRoomAccessible.mockRejectedValueOnce(new RoomChatError('ROOM_NOT_FOUND'));
    expect((await issueToken()).status).toBe(404);
    mocks.ensureRoomAccessible.mockRejectedValueOnce(new RoomChatError('ROOM_ACCESS_DENIED'));
    expect((await issueToken()).status).toBe(403);
    mocks.ensureRoomAccessible.mockRejectedValueOnce(new RoomChatError('AUTHORIZATION_UNAVAILABLE'));
    expect((await issueToken()).status).toBe(503);
  });

  it('blocks legacy provider and another active Socket.IO owner', async () => {
    mocks.env.MEDIA_PROVIDER = 'legacy';
    expect((await issueToken()).body.code).toBe('MEDIA_SESSION_NOT_OWNER');
    mocks.env.MEDIA_PROVIDER = 'metered-peer';
    mocks.hasCompetingMediaOwner.mockReturnValue(true);
    const response = await issueToken();
    expect(response.status).toBe(403);
    expect(response.body.code).toBe('MEDIA_SESSION_NOT_OWNER');
    expect(mocks.authorizeMediaSessionLease).not.toHaveBeenCalled();
  });

  it('renews a detached owner from a valid lease without claiming Socket.IO ownership', async () => {
    mocks.isCurrentMediaOwner.mockReturnValue(false);
    const response = await issueToken();
    expect(response.status).toBe(200);
    expect(mocks.authorizeMediaSessionLease).toHaveBeenCalledWith(expect.objectContaining({ socketOwner: false }));
  });

  it('fails closed when a prior peer cannot be revoked', async () => {
    mocks.authorizeMediaSessionLease.mockResolvedValue(['old-session']);
    mocks.disconnectMeteredRoomSession.mockResolvedValue(false);
    const response = await issueToken();
    expect(response.status).toBe(503);
    expect(response.body.code).toBe('METERED_REVOKE_FAILED');
    expect(mocks.createMeteredRoomToken).not.toHaveBeenCalled();
  });

  it('maps provider and lease errors without exposing details', async () => {
    mocks.createMeteredRoomToken.mockRejectedValueOnce(new MeteredServiceError('METERED_UNAVAILABLE'));
    expect((await issueToken()).status).toBe(503);
    mocks.authorizeMediaSessionLease.mockRejectedValueOnce(new MediaSessionLeaseError('MEDIA_SESSION_NOT_OWNER'));
    const denied = await issueToken();
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('MEDIA_SESSION_NOT_OWNER');
    mocks.authorizeMediaSessionLease.mockRejectedValueOnce(new MediaSessionLeaseError('MEDIA_SESSION_UNAVAILABLE'));
    expect((await issueToken()).status).toBe(503);
  });

  it('rejects unexpected authentication failures as invalid credentials', async () => {
    mocks.verifyToken.mockRejectedValue(new Error('sensitive internal detail'));
    const response = await issueToken();
    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'AUTH_INVALID', message: 'La autenticación no es válida.' });
    expect(JSON.stringify(response.body)).not.toContain('sensitive internal detail');
  });
});
