import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  checkFirestoreConnection, withFirestore, withFirestoreRead, waitForFirestoreIdle, maxFirestoreOperations, firestoreReadTimeoutMs,
  getFirestoreCollections,
  getRoomMembersCollection,
  getRoomMessagesCollection,
  getRoomPresenceCollection,
  getSprint0DemoDocument,
} from './firestore.service';

const getFirestoreDb = vi.hoisted(() => vi.fn());
vi.mock('../config/firebase', () => ({ getFirestoreDb }));

function makeFirestore() {
  const users = {
    select: vi.fn(),
  };
  const rooms = {
    doc: vi.fn(),
  };
  const firestore = {
    collection: vi.fn((name: string) => name === 'users' ? users : rooms),
  };
  return { firestore, users, rooms };
}

describe('Firestore service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('exposes typed top-level collections', () => {
    const { firestore } = makeFirestore();
    const collections = getFirestoreCollections(firestore as never);

    expect(Object.keys(collections)).toEqual(['users', 'usernames', 'rooms', 'accountDeletions']);
    expect(firestore.collection).toHaveBeenCalledWith('users');
    expect(firestore.collection).toHaveBeenCalledWith('usernames');
    expect(firestore.collection).toHaveBeenCalledWith('rooms');
    expect(firestore.collection).toHaveBeenCalledWith('accountDeletions');
  });

  it('exposes typed room subcollections', () => {
    const members = { collection: vi.fn() };
    const messages = { collection: vi.fn() };
    const presence = { collection: vi.fn() };
    const roomDoc = {
      collection: vi.fn((name: string) => name === 'members' ? members : name === 'presence' ? presence : messages),
    };
    const rooms = { doc: vi.fn(() => roomDoc) };
    const firestore = { collection: vi.fn(() => rooms) };

    expect(getRoomMembersCollection('room-1', firestore as never)).toBe(members);
    expect(getRoomMessagesCollection('room-1', firestore as never)).toBe(messages);
    expect(getRoomPresenceCollection('room-1', firestore as never)).toBe(presence);
    expect(rooms.doc).toHaveBeenCalledWith('room-1');
    expect(roomDoc.collection).toHaveBeenCalledWith('members');
    expect(roomDoc.collection).toHaveBeenCalledWith('messages');
    expect(roomDoc.collection).toHaveBeenCalledWith('presence');
  });

  it('checks Firestore without reading document contents', async () => {
    const get = vi.fn().mockResolvedValue({});
    const limit = vi.fn(() => ({ get }));
    const select = vi.fn(() => ({ limit }));
    const firestore = { collection: vi.fn(() => ({ select })) };

    await checkFirestoreConnection(firestore as never);

    expect(select).toHaveBeenCalledTimes(1);
    expect(limit).toHaveBeenCalledWith(1);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('uses the configured Firestore client by default', async () => {
    const get = vi.fn().mockResolvedValue({});
    const firestore = { collection: vi.fn(() => ({ select: vi.fn(() => ({ limit: vi.fn(() => ({ get })) })) })) };
    getFirestoreDb.mockReturnValue(firestore);

    await checkFirestoreConnection();

    expect(getFirestoreDb).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledTimes(1);
  });
  it('reads the Sprint 0 verification document and preserves its fields', async () => {
    const data = { estado: 'ok', evidencia: 'real' };
    const get = vi.fn().mockResolvedValue({ exists: true, data: () => data });
    const doc = vi.fn(() => ({ get }));
    const collection = vi.fn(() => ({ doc }));

    await expect(getSprint0DemoDocument({ collection } as never)).resolves.toEqual(data);
    expect(collection).toHaveBeenCalledWith('sprint_prueba');
    expect(doc).toHaveBeenCalledWith('verificacion_sprint0');
  });

  it('returns null when the Sprint 0 verification document does not exist', async () => {
    const firestore = { collection: vi.fn(() => ({ doc: vi.fn(() => ({ get: vi.fn().mockResolvedValue({ exists: false }) })) })) };

    await expect(getSprint0DemoDocument(firestore as never)).resolves.toBeNull();
  });
});

it('keeps timed-out reads counted until SDK settlement, rejecting overload rather than accumulating requests', async () => {
  vi.useFakeTimers();
  try {
    let release!: () => void;
    const work = new Promise<void>(resolve => { release = resolve; });
    const operation = vi.fn(() => work);
    const reads = Array.from({ length: maxFirestoreOperations }, () =>
      expect(withFirestoreRead(operation, {} as never)).rejects.toMatchObject({ statusCode: 503 }));
    const nextOperation = vi.fn(async () => 'ok');
    await expect(withFirestore(nextOperation, {} as never)).rejects.toMatchObject({ statusCode: 503 });
    await vi.advanceTimersByTimeAsync(firestoreReadTimeoutMs);
    await Promise.all(reads);
    await expect(withFirestore(nextOperation, {} as never)).rejects.toMatchObject({ statusCode: 503 });
    expect(operation).toHaveBeenCalledTimes(maxFirestoreOperations);
    expect(nextOperation).not.toHaveBeenCalled();
    const idle = waitForFirestoreIdle(100);
    release();
    await expect(idle).resolves.toBe(true);
    await expect(withFirestore(nextOperation, {} as never)).resolves.toBe('ok');
  } finally { vi.useRealTimers(); }
});
