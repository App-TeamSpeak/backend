import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../middleware/errors';
vi.mock('../services/account-state.service', () => ({ ensureAccountActive: async () => undefined }));
const mocks = vi.hoisted(() => ({ verifyIdToken: vi.fn(), getFirebaseAuth: vi.fn(), getUserProfile: vi.fn(), getUserProfileAndSyncEmail: vi.fn(), createUserProfile: vi.fn(), updateUserProfile: vi.fn(), validateEmailChangeEligibility: vi.fn(), requestAccountDeletion: vi.fn(), getAccountDeletionStatus: vi.fn() }));
vi.mock('../config/firebase', () => ({ getFirebaseAuth: mocks.getFirebaseAuth }));
vi.mock('../services/users.service', () => ({ getUserProfile: mocks.getUserProfile, getUserProfileAndSyncEmail: mocks.getUserProfileAndSyncEmail, createUserProfile: mocks.createUserProfile, updateUserProfile: mocks.updateUserProfile, validateEmailChangeEligibility: mocks.validateEmailChangeEligibility }));
vi.mock('../services/account-deletion.service', () => ({ requestAccountDeletion: mocks.requestAccountDeletion, getAccountDeletionStatus: mocks.getAccountDeletionStatus }));
import { app } from '../app';
const body = { nombre: 'Ana', apellido: 'Pérez', username: ' ANA_User1 ' };
const data = { uid: 'uid-1', profileStatus: 'complete', profile: { uid: 'uid-1', email: 'ana@example.com', nombre: 'Ana', apellido: 'Pérez', username: 'ANA_User1', usernameKey: 'ana_user1', avatarUrl: null, profileStatus: 'complete', createdAt: '2026-11-09T00:00:00.000Z', updatedAt: '2026-11-09T00:00:00.000Z' } };
const post = () => request(app).post('/api/users/me').set('Authorization', 'Bearer test-token');
describe('authenticated user profile HTTP contracts', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getFirebaseAuth.mockReturnValue({ verifyIdToken: mocks.verifyIdToken });
    mocks.verifyIdToken.mockResolvedValue({ uid: 'uid-1', email: 'ana@example.com' });
  });
  it.each(['get', 'post'] as const)('requires authentication for %s', async (method) => {
    const response = await request(app)[method]('/api/users/me');
    expect(response.status).toBe(401); expect(response.body.code).toBe('AUTH_REQUIRED');
    expect(mocks.getFirebaseAuth).not.toHaveBeenCalled();
  });
  it('rejects an invalid token before accessing profiles', async () => {
    mocks.verifyIdToken.mockRejectedValue(new Error('invalid'));
    const response = await post().send(body);
    expect(response.status).toBe(401); expect(response.body.code).toBe('AUTH_INVALID');
    expect(mocks.createUserProfile).not.toHaveBeenCalled();
  });
  it('returns 503 when authentication is not configured', async () => {
    mocks.getFirebaseAuth.mockImplementation(() => { throw new Error('configuration'); });
    expect((await post().send(body)).body.code).toBe('AUTH_UNAVAILABLE');
  });
  it.each([data, { uid: 'uid-1', profileStatus: 'incomplete', profile: null }])('returns authenticated profile state', async (state) => {
    mocks.getUserProfileAndSyncEmail.mockResolvedValue(state);
    const response = await request(app).get('/api/users/me').set('Authorization', 'Bearer test-token');
    expect(response.status).toBe(200); expect(response.body).toEqual({ success: true, data: state });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(mocks.getUserProfileAndSyncEmail).toHaveBeenCalledWith({ uid: 'uid-1', email: 'ana@example.com' });
  });
  it.each([true, false])('returns correct creation/idempotency status (%s)', async (created) => {
    mocks.createUserProfile.mockResolvedValue({ created, data });
    const response = await post().send(body);
    expect(response.status).toBe(created ? 201 : 200);
    expect(response.body).toEqual({ success: true, data });
    expect(mocks.createUserProfile).toHaveBeenCalledWith({ uid: 'uid-1', email: 'ana@example.com' }, { ...body, username: 'ANA_User1', avatarUrl: null });
  });
  it.each([{ ...body, avatarUrl: '' }, { ...body, avatarUrl: 'not-a-url' }, { ...body, avatarUrl: 'http://example.com' }, { ...body, uid: 'attacker' }, { ...body, username: '../' }, {}])('validates before calling the service', async (input) => {
    const response = await post().send(input);
    expect(response.status).toBe(400); expect(response.body.code).toBe('VALIDATION_ERROR');
    expect(mocks.createUserProfile).not.toHaveBeenCalled();
  });
  it.each([[409, 'PROFILE_INCONSISTENT'], [500, 'INTERNAL_ERROR'], [409, 'USERNAME_TAKEN'], [409, 'PROFILE_ALREADY_EXISTS'], [503, 'FIRESTORE_UNAVAILABLE'], [400, 'AUTH_EMAIL_REQUIRED']] as const)('preserves controlled errors %s %s', async (status, code) => {
    mocks.createUserProfile.mockRejectedValue(new AppError(status, code, 'Error controlado.'));
    const response = await post().send(body);
    expect(response.status).toBe(status); expect(response.body).toEqual({ success: false, code, message: 'Error controlado.' });
  });
  it('rejects malformed JSON with a controlled 400', async () => {
    const response = await post().set('Content-Type', 'application/json').send('{');
    expect(response.status).toBe(400); expect(response.body.code).toBe('INVALID_JSON');
  });
  it('handles Firestore read errors', async () => {
    mocks.getUserProfileAndSyncEmail.mockRejectedValue(new AppError(503, 'FIRESTORE_UNAVAILABLE', 'No disponible.'));
    const response = await request(app).get('/api/users/me').set('Authorization', 'Bearer test-token');
    expect(response.status).toBe(503);
  });
});


describe('PATCH /api/users/me', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getUserProfile.mockResolvedValue(data);
    mocks.getFirebaseAuth.mockReturnValue({ verifyIdToken: mocks.verifyIdToken });
    mocks.verifyIdToken.mockResolvedValue({ uid: 'uid-1', email: 'ana@example.com', email_verified: true });
  });
  const patch = () => request(app).patch('/api/users/me').set('Authorization', 'Bearer test-token');
  it.each([{ nombre: ' Ana María ' }, { apellido: 'García' }, { avatarUrl: null }, { username: 'Ana-User2' }])('updates allowed partial input %j', async (input) => {
    mocks.updateUserProfile.mockResolvedValue(data);
    const response = await patch().send(input);
    expect(response.status).toBe(200); expect(response.body).toEqual({ success: true, data });
    expect(response.headers['cache-control']).toBe('no-store');
    const expected = 'nombre' in input ? { nombre: 'Ana María' } : input;
    expect(mocks.updateUserProfile).toHaveBeenCalledWith({ uid: 'uid-1', email: 'ana@example.com', emailVerified: true }, expected);
    if (!('avatarUrl' in input)) expect(mocks.updateUserProfile.mock.calls[0][1]).not.toHaveProperty('avatarUrl');
  });
  it.each([{}, { uid: 'other' }, { email: 'other@example.com' }, { createdAt: 'x' }, { updatedAt: 'x' }, { profileStatus: 'complete' }, { usernameKey: 'ana-user2' }, { other: 1 }, { nombre: ' ' }, { apellido: 4 }, { username: 'short' }, { avatarUrl: '' }, { avatarUrl: 'not-a-url' }, { avatarUrl: 'http://example.com' }])('rejects invalid input %j', async (input) => {
    const response = await patch().send(input); expect(response.status).toBe(400); expect(response.body.code).toBe('VALIDATION_ERROR'); expect(mocks.updateUserProfile).not.toHaveBeenCalled();
  });
  it('requires authentication', async () => {
    const response = await request(app).patch('/api/users/me').send({ nombre: 'Ana' });
    expect(response.status).toBe(401); expect(response.body.code).toBe('AUTH_REQUIRED');
  });
  it('rejects invalid tokens before calling the service', async () => {
    mocks.verifyIdToken.mockRejectedValueOnce(new Error('private'));
    expect((await patch().send({ nombre: 'Ana' })).body.code).toBe('AUTH_INVALID'); expect(mocks.updateUserProfile).not.toHaveBeenCalled();
  });
  it.each([[404, 'PROFILE_NOT_FOUND'], [409, 'PROFILE_INCOMPLETE'], [409, 'PROFILE_INCONSISTENT'], [409, 'USERNAME_TAKEN'], [409, 'EMAIL_TAKEN'], [503, 'FIRESTORE_UNAVAILABLE'], [500, 'INTERNAL_ERROR']] as const)('preserves %s %s', async (status, code) => {
    mocks.updateUserProfile.mockRejectedValueOnce(new AppError(status, code, 'Error controlado.'));
    const response = await patch().send({ nombre: 'Ana' }); expect(response.status).toBe(status); expect(response.body).toEqual({ success: false, code, message: 'Error controlado.' });
  });
});

describe('DELETE /api/users/me', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getFirebaseAuth.mockReturnValue({ verifyIdToken: mocks.verifyIdToken });
    mocks.verifyIdToken.mockResolvedValue({ uid: 'uid-1', email: 'ana@example.com', auth_time: 1800000000 });
  });
  const remove = () => request(app).delete('/api/users/me').set('Authorization', 'Bearer test-token');

  it('requires authentication', async () => {
    const response = await request(app).delete('/api/users/me');
    expect(response.status).toBe(401);
    expect(response.body.code).toBe('AUTH_REQUIRED');
    expect(mocks.requestAccountDeletion).not.toHaveBeenCalled();
  });

  it('rejects any request body with 400 VALIDATION_ERROR', async () => {
    const response = await remove().send({ confirm: true });
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('VALIDATION_ERROR');
    expect(mocks.requestAccountDeletion).not.toHaveBeenCalled();
  });

  it('deletes account and returns 200 with status completed and statusToken', async () => {
    mocks.requestAccountDeletion.mockResolvedValueOnce({ status: 'completed', statusToken: 'tok-1' });
    const response = await remove();
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toEqual({ success: true, data: { status: 'completed', statusToken: 'tok-1' } });
    expect(mocks.requestAccountDeletion).toHaveBeenCalledWith(expect.objectContaining({ uid: 'uid-1', authTime: 1800000000 }));
  });

  it('returns 202 when deletion remains pending for recovery', async () => {
    mocks.requestAccountDeletion.mockResolvedValueOnce({ status: 'pending', statusToken: 'tok-1' });
    const response = await remove();
    expect(response.status).toBe(202);
    expect(response.body).toEqual({ success: true, data: { status: 'pending', statusToken: 'tok-1' } });
  });

  it('queries deletion status via X-Deletion-Status-Token without Firebase Auth', async () => {
    mocks.getAccountDeletionStatus.mockResolvedValueOnce({ status: 'completed' });
    const response = await request(app).get('/api/users/me/deletion-status').set('X-Deletion-Status-Token', 'tok-1');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ success: true, data: { status: 'completed' } });
    expect(mocks.getAccountDeletionStatus).toHaveBeenCalledExactlyOnceWith({ statusToken: 'tok-1' });
  });

  it.each([[409, 'ACCOUNT_DELETION_BLOCKED'], [401, 'AUTH_RECENT_REQUIRED'], [503, 'AUTH_UNAVAILABLE'], [503, 'FIRESTORE_UNAVAILABLE']] as const)('preserves controlled error %s %s', async (status, code) => {
    mocks.requestAccountDeletion.mockRejectedValueOnce(new AppError(status, code, 'Error controlado.'));
    const response = await remove();
    expect(response.status).toBe(status);
    expect(response.body).toEqual({ success: false, code, message: 'Error controlado.' });
  });
});
