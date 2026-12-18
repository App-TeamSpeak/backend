import { randomInt } from 'node:crypto';
import type { Firestore, Transaction } from 'firebase-admin/firestore';
import { AppError } from '../middleware/errors';
import type { RoomDocument } from './firestore.documents';
import { getFirestoreCollections } from './firestore.service';

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const codeSpace = 26 ** 3 * 1000;
const maxAttempts = 24;
const codePattern = /^[A-Z]{3}-[0-9]{3}$/;

export function normalizeRoomCode(value: string): string | undefined {
  const normalized = value.trim().toUpperCase();
  return codePattern.test(normalized) ? normalized : undefined;
}

export function generateRoomCode(): string {
  const value = randomInt(codeSpace);
  const letters = Math.floor(value / 1000);
  return alphabet[Math.floor(letters / (26 * 26))]
    + alphabet[Math.floor(letters / 26) % 26]
    + alphabet[letters % 26]
    + '-' + String(value % 1000).padStart(3, '0');
}

function codes(db: Firestore) {
  return db.collection('roomCodes');
}

// The registry and the room are updated in the same transaction. A collision
// (including a concurrent reservation) must never overwrite another room.
export async function reserveRoomCode(db: Firestore, tx: Transaction, code: string, roomId: string) {
  const ref = codes(db).doc(code);
  const reservation = await tx.get(ref);
  if (reservation.exists) return false;
  // Preserve any pre-existing room whose actual document ID is a short code.
  const legacy = await tx.get(getFirestoreCollections(db).rooms.doc(code));
  if (legacy.exists && code !== roomId) return false;
  tx.create(ref, { roomId });
  return true;
}

export async function withRoomCode<T>(attempt: (code: string) => Promise<T | undefined>): Promise<T> {
  for (let i = 0; i < maxAttempts; i++) {
    const result = await attempt(generateRoomCode());
    if (result !== undefined) return result;
  }
  throw new AppError(503, 'ROOM_CODE_UNAVAILABLE', 'No pudimos asignar un código único a la sala. Inténtalo de nuevo.');
}

// Assign lazily for existing rooms without touching members, messages,
// presence, timestamps, or the ID used by Realtime and media sessions.
export async function ensureRoomCode(room: RoomDocument, db: Firestore): Promise<string> {
  if (room.roomCode && codePattern.test(room.roomCode)) return room.roomCode;
  const ref = getFirestoreCollections(db).rooms.doc(room.roomId);
  return withRoomCode(code => db.runTransaction(async tx => {
    const current = (await tx.get(ref)).data();
    if (!current) throw new AppError(404, 'ROOM_NOT_FOUND', 'La sala no existe.');
    if (current.roomCode && codePattern.test(current.roomCode)) return current.roomCode;
    if (!await reserveRoomCode(db, tx, code, room.roomId)) return undefined;
    tx.update(ref, { roomCode: code });
    return code;
  }));
}

// Long IDs are case-sensitive and always remain valid. Only short codes
// are normalized. Old reservations are retained even after room deletion
// so a stale invitation can never grant access to an unrelated new room.
export async function resolveRoomId(raw: string, db: Firestore): Promise<string> {
  const id = raw.trim();
  const code = normalizeRoomCode(id);
  if (!code) return id;
  const reservation = (await codes(db).doc(code).get()).data();
  return typeof reservation?.roomId === 'string' ? reservation.roomId : id;
}
