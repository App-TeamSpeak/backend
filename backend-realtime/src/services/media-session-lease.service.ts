import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env';
import { getFirestoreDb } from '../config/firebase';

// 30s renewal margin beyond the 300s Metered JWT; every refresh still rechecks access.
const leaseLifetimeMs = 330_000;
const collectionName = 'realtimeMediaSessionLeases';

export class MediaSessionLeaseError extends Error {
  constructor(public readonly code: 'MEDIA_SESSION_NOT_OWNER' | 'MEDIA_SESSION_PROOF_INVALID' | 'MEDIA_SESSION_UNAVAILABLE') {
    super(code);
    this.name = 'MediaSessionLeaseError';
  }
}

type LeaseRecord = {
  roomId: string;
  uid: string;
  sessionId: string;
  proofHash: string;
  expiresAtMs: number;
  revokedAtMs?: number;
  pendingRevocations?: string[];
};

function leaseDocumentId(roomId: string, uid: string): string {
  return createHash('sha256').update(JSON.stringify([roomId, uid])).digest('hex');
}

function proofHash(roomId: string, uid: string, sessionId: string, proof: string): string {
  return createHmac('sha256', env.METERED_REALTIME_KEY_SECRET!)
    .update(JSON.stringify([roomId, uid, sessionId, proof])).digest('hex');
}

function proofMatches(stored: string, received: string): boolean {
  if (!/^[a-f0-9]{64}$/.test(stored) || !/^[a-f0-9]{64}$/.test(received)) return false;
  return timingSafeEqual(Buffer.from(stored, 'hex'), Buffer.from(received, 'hex'));
}

/** Reuses the media identity only while its detached lease and proof are still valid. */
export async function canResumeMediaSessionLease(input: {
  roomId: string;
  uid: string;
  sessionId: string;
  sessionProof: string;
}): Promise<boolean> {
  if (!/^[A-Za-z0-9:_-]{1,128}$/.test(input.sessionId) || !/^[a-f0-9]{64}$/.test(input.sessionProof)) return false;
  try {
    const db = getFirestoreDb();
    const reference = db.collection(collectionName).doc(leaseDocumentId(input.roomId, input.uid));
    const expectedProofHash = proofHash(input.roomId, input.uid, input.sessionId, input.sessionProof);
    return await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(reference);
      if (!snapshot.exists) return false;
      const existing = snapshot.data() as LeaseRecord;
      return existing.roomId === input.roomId && existing.uid === input.uid && existing.sessionId === input.sessionId
        && existing.revokedAtMs === undefined && existing.expiresAtMs > Date.now()
        && proofMatches(existing.proofHash, expectedProofHash);
    });
  } catch { return false; }
}

/** Authorizes initial ownership from Socket.IO, then renewals from a scoped lease. */
export async function authorizeMediaSessionLease(input: {
  roomId: string;
  uid: string;
  sessionId: string;
  sessionProof: string;
  socketOwner: boolean;
}): Promise<string[]> {
  if (!/^[a-f0-9]{64}$/.test(input.sessionProof)) throw new MediaSessionLeaseError('MEDIA_SESSION_PROOF_INVALID');
  const reference = getFirestoreDb().collection(collectionName).doc(leaseDocumentId(input.roomId, input.uid));
  const currentProofHash = proofHash(input.roomId, input.uid, input.sessionId, input.sessionProof);
  const now = Date.now();

  try {
    return await getFirestoreDb().runTransaction(async transaction => {
    const snapshot = await transaction.get(reference);
    const existing = snapshot.exists ? snapshot.data() as LeaseRecord : undefined;
    const sameSession = existing?.roomId === input.roomId && existing.uid === input.uid
      && existing.sessionId === input.sessionId;
    const proofValid = Boolean(existing && proofMatches(existing.proofHash, currentProofHash));
    const leaseValid = Boolean(sameSession && proofValid && existing!.expiresAtMs > now);

    if (sameSession && existing?.revokedAtMs !== undefined) {
      throw new MediaSessionLeaseError('MEDIA_SESSION_NOT_OWNER');
    }

    if (!input.socketOwner && !leaseValid) {
      throw new MediaSessionLeaseError(sameSession ? 'MEDIA_SESSION_PROOF_INVALID' : 'MEDIA_SESSION_NOT_OWNER');
    }
    if (input.socketOwner && sameSession && existing!.expiresAtMs > now && !proofValid) {
      throw new MediaSessionLeaseError('MEDIA_SESSION_PROOF_INVALID');
    }

    const pending = new Set(existing?.pendingRevocations ?? []);
    if (input.socketOwner && existing?.sessionId && existing.sessionId !== input.sessionId) {
      pending.add(existing.sessionId);
    }
    const record: LeaseRecord = {
      roomId: input.roomId,
      uid: input.uid,
      sessionId: input.sessionId,
      proofHash: currentProofHash,
      expiresAtMs: now + leaseLifetimeMs,
      pendingRevocations: [...pending],
    };
    transaction.set(reference, record);
    return record.pendingRevocations ?? [];
    });
  } catch (error) {
    if (error instanceof MediaSessionLeaseError) throw error;
    throw new MediaSessionLeaseError('MEDIA_SESSION_UNAVAILABLE');
  }
}

export async function clearPendingMediaSessionRevocations(
  roomId: string,
  uid: string,
  sessionId: string,
  revokedSessions: string[],
): Promise<void> {
  if (!revokedSessions.length) return;
  const reference = getFirestoreDb().collection(collectionName).doc(leaseDocumentId(roomId, uid));
  try {
    await getFirestoreDb().runTransaction(async transaction => {
      const snapshot = await transaction.get(reference);
      if (!snapshot.exists) return;
      const record = snapshot.data() as LeaseRecord;
      if (record.sessionId !== sessionId) return;
      const revoked = new Set(revokedSessions);
      transaction.update(reference, {
        pendingRevocations: (record.pendingRevocations ?? []).filter(id => !revoked.has(id)),
      });
    });
  } catch { throw new MediaSessionLeaseError('MEDIA_SESSION_UNAVAILABLE'); }
}

export async function revokeMediaSessionLease(roomId: string, uid: string, sessionId: string): Promise<void> {
  const reference = getFirestoreDb().collection(collectionName).doc(leaseDocumentId(roomId, uid));
  try {
    await getFirestoreDb().runTransaction(async transaction => {
      const snapshot = await transaction.get(reference);
      if (snapshot.exists && (snapshot.data() as LeaseRecord).sessionId === sessionId) {
        const record = snapshot.data() as LeaseRecord;
        transaction.set(reference, { ...record, revokedAtMs: Date.now(), expiresAtMs: Date.now() + leaseLifetimeMs,
          pendingRevocations: [] });
      }
    });
  } catch { throw new MediaSessionLeaseError('MEDIA_SESSION_UNAVAILABLE'); }
}
