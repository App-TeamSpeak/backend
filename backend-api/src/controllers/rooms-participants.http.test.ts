import request from 'supertest';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ verify: vi.fn(), active: vi.fn(), getUserProfile: vi.fn(), listRoomParticipants: vi.fn() }));
vi.mock('../config/firebase', () => ({ getFirebaseAuth: () => ({ verifyIdToken: mocks.verify }) }));
vi.mock('../services/account-state.service', () => ({ ensureAccountActive: mocks.active }));
vi.mock('../services/users.service', () => ({ getUserProfile: mocks.getUserProfile }));
vi.mock('../services/rooms.service', () => ({ listRoomParticipants: mocks.listRoomParticipants }));

import { app } from '../app';

beforeEach(() => {
  vi.resetAllMocks();
  mocks.verify.mockResolvedValue({ uid: 'member-1', email_verified: true });
  mocks.active.mockResolvedValue(undefined);
  mocks.getUserProfile.mockResolvedValue({ profileStatus: 'complete', profile: {} });
  mocks.listRoomParticipants.mockResolvedValue([{ uid: 'member-2', name: 'Luis Herrera', avatarUrl: 'https://cdn.example.test/luis.png' }]);
});

it('returns only the room participant fields and disables caching', async () => {
  const response = await request(app).get('/api/rooms/room-1/participants').set('Authorization', 'Bearer fixture');

  expect(response.status).toBe(200);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.body).toEqual({ success: true, data: [{ uid: 'member-2', name: 'Luis Herrera', avatarUrl: 'https://cdn.example.test/luis.png' }] });
  expect(mocks.listRoomParticipants).toHaveBeenCalledExactlyOnceWith('member-1', 'room-1');
});

it('requires authentication before listing room participants', async () => {
  const response = await request(app).get('/api/rooms/room-1/participants');

  expect(response.status).toBe(401);
  expect(response.body.code).toBe('AUTH_REQUIRED');
  expect(mocks.listRoomParticipants).not.toHaveBeenCalled();
});
