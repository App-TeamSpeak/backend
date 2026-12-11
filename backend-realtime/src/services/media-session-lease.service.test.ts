import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getFirestoreDb: vi.fn() }));
vi.mock('../config/firebase', () => ({ getFirestoreDb: mocks.getFirestoreDb }));

let lease: typeof import('./media-session-lease.service');
let record: Record<string, unknown> | undefined;
const reference = {};

function fakeFirestore() {
  const transaction = {
    get: vi.fn(async () => ({ exists: Boolean(record), data: () => record })),
    set: vi.fn((_ref: unknown, value: Record<string, unknown>) => { record = value; }),
    update: vi.fn((_ref: unknown, value: Record<string, unknown>) => { record = { ...record, ...value }; }),
    delete: vi.fn(() => { record = undefined; }),
  };
  const db = {
    collection: vi.fn(() => ({ doc: vi.fn(() => reference) })),
    runTransaction: vi.fn(async (operation: (tx: typeof transaction) => Promise<unknown>) => operation(transaction)),
  };
  mocks.getFirestoreDb.mockReturnValue(db);
  return { transaction, db };
}

beforeEach(async () => {
  vi.resetModules();
  vi.stubEnv('NODE_ENV', 'test');
  vi.stubEnv('MEDIA_PROVIDER', 'metered-peer');
  vi.stubEnv('METERED_REALTIME_KEY_ID', 'fixture-key-id');
  vi.stubEnv('METERED_REALTIME_KEY_SECRET', 'fixture-secret-not-real');
  vi.stubEnv('DOTENV_CONFIG_PATH', '/dev/null');
  record = undefined;
  mocks.getFirestoreDb.mockReset();
  lease = await import('./media-session-lease.service.js');
});
afterEach(() => vi.unstubAllEnvs());

describe('Metered session renewal lease', () => {
  it('resumes only an active detached lease with its original proof', async () => {
    fakeFirestore();
    const input = { roomId: 'room-a', uid: 'uid-a', sessionId: 'socket-a:1', sessionProof: 'a'.repeat(64) };
    await lease.authorizeMediaSessionLease({ ...input, socketOwner: true });
    await expect(lease.canResumeMediaSessionLease(input)).resolves.toBe(true);
    await expect(lease.canResumeMediaSessionLease({ ...input, sessionProof: 'b'.repeat(64) })).resolves.toBe(false);
    record!.expiresAtMs = Date.now() - 1;
    await expect(lease.canResumeMediaSessionLease(input)).resolves.toBe(false);
  });

  it('allows renewal after Socket.IO disconnect only with the current scoped proof', async () => {
    const { transaction } = fakeFirestore();
    const input = { roomId: 'room-a', uid: 'uid-a', sessionId: 'socket-a:1', sessionProof: 'a'.repeat(64) };
    await expect(lease.authorizeMediaSessionLease({ ...input, socketOwner: true })).resolves.toEqual([]);
    await expect(lease.authorizeMediaSessionLease({ ...input, socketOwner: false })).resolves.toEqual([]);
    expect(transaction.set).toHaveBeenCalledTimes(2);
    expect(transaction.update).not.toHaveBeenCalled();
  });

  it('rejects replay from another session and a mismatched proof', async () => {
    fakeFirestore();
    const input = { roomId: 'room-a', uid: 'uid-a', sessionId: 'socket-a:1', sessionProof: 'a'.repeat(64) };
    await lease.authorizeMediaSessionLease({ ...input, socketOwner: true });
    await expect(lease.authorizeMediaSessionLease({ ...input, sessionId: 'socket-b:1', socketOwner: false }))
      .rejects.toMatchObject({ code: 'MEDIA_SESSION_NOT_OWNER' });
    await expect(lease.authorizeMediaSessionLease({ ...input, sessionProof: 'b'.repeat(64), socketOwner: false }))
      .rejects.toMatchObject({ code: 'MEDIA_SESSION_PROOF_INVALID' });
  });

  it('marks the previous peer for revocation on owner replacement and clears only completed revocations', async () => {
    const { transaction } = fakeFirestore();
    await lease.authorizeMediaSessionLease({ roomId: 'room-a', uid: 'uid-a', sessionId: 'socket-a:1', sessionProof: 'a'.repeat(64), socketOwner: true });
    await expect(lease.authorizeMediaSessionLease({ roomId: 'room-a', uid: 'uid-a', sessionId: 'socket-b:1', sessionProof: 'b'.repeat(64), socketOwner: true }))
      .resolves.toEqual(['socket-a:1']);
    await lease.clearPendingMediaSessionRevocations('room-a', 'uid-a', 'socket-b:1', ['socket-a:1']);
    expect(record?.pendingRevocations).toEqual([]);
    expect(transaction.update).toHaveBeenCalledOnce();
  });

  it('does not let an old room session revoke the replacement lease', async () => {
    const { transaction } = fakeFirestore();
    await lease.authorizeMediaSessionLease({ roomId: 'room-a', uid: 'uid-a', sessionId: 'socket-b:1', sessionProof: 'b'.repeat(64), socketOwner: true });
    await lease.revokeMediaSessionLease('room-a', 'uid-a', 'socket-a:1');
    expect(transaction.delete).not.toHaveBeenCalled();
    expect(record?.sessionId).toBe('socket-b:1');
  });

  it('keeps a revocation tombstone so the same session proof cannot renew', async () => {
    fakeFirestore();
    const input = { roomId: 'room-a', uid: 'uid-a', sessionId: 'socket-a:1', sessionProof: 'a'.repeat(64) };
    await lease.authorizeMediaSessionLease({ ...input, socketOwner: true });
    await lease.revokeMediaSessionLease(input.roomId, input.uid, input.sessionId);
    await expect(lease.authorizeMediaSessionLease({ ...input, socketOwner: true }))
      .rejects.toMatchObject({ code: 'MEDIA_SESSION_NOT_OWNER' });
    expect(record?.revokedAtMs).toEqual(expect.any(Number));
  });
});
