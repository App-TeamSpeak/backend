import type { Firestore } from 'firebase-admin/firestore';
import { describe, expect, it, vi } from 'vitest';
import { backfillRoomCodes, migrationOptions } from './backfill-room-codes';
import { ensureRoomCode } from '../services/room-codes.service';

vi.mock('../services/room-codes.service', async importOriginal => ({
  ...await importOriginal<typeof import('../services/room-codes.service')>(),
  ensureRoomCode: vi.fn().mockResolvedValue('CTK-123'),
}));

describe('backfill room codes', () => {
  it('requires an explicit matching project and defaults to a read-only dry run', () => {
    expect(migrationOptions(['--project=test'], 'test')).toEqual({ apply: false });
    expect(migrationOptions(['--project=test', '--apply'], 'test')).toEqual({ apply: true });
    expect(migrationOptions(['--project=test', '--dry-run'], 'test')).toEqual({ apply: false });
    for (const args of [[], ['--project=wrong'], ['--project=test', '--apply', '--dry-run'], ['--project=test', '--typo']]) {
      expect(() => migrationOptions(args, 'test')).toThrow();
    }
  });

  it.each([false, true])('paginates legacy rooms and only assigns codes when apply=%s', async apply => {
    vi.mocked(ensureRoomCode).mockClear();
    const legacy = { roomId: 'legacy' };
    const docs = [{ id: 'coded', data: () => ({ roomId: 'coded', roomCode: 'ABC-123' }) },
      { id: 'legacy', data: () => legacy }];
    const pages = [{ empty: false, docs }, { empty: true, docs: [] }];
    const query = { get: vi.fn(async () => pages.shift()), startAfter: vi.fn(() => query) };
    const db = { collection: vi.fn(() => ({ orderBy: vi.fn(() => ({ limit: vi.fn(() => query) })) })) } as unknown as Firestore;
    await expect(backfillRoomCodes(db, apply)).resolves.toEqual({ mode: apply ? 'apply' : 'dry-run', processed: 2, pending: 1, assigned: apply ? 1 : 0 });
    expect(query.startAfter).toHaveBeenCalledWith('legacy');
    if (apply) expect(ensureRoomCode).toHaveBeenCalledWith(legacy, db);
    else expect(ensureRoomCode).not.toHaveBeenCalled();
  });
});
