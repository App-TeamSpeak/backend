import { AppError } from '../middleware/errors';
import { normalizeRoomCode } from './room-codes.service';

const WINDOW_MS = 60_000;
const MAX_ATTEMPTS = 30;
const MAX_TRACKED_ACCOUNTS = 10_000;

// Short codes are easy to type, not secrets. Bound guessing per authenticated
// account on each API instance. No limit applies to internal reconnects.
export function createRoomCodeJoinLimiter(now: () => number = Date.now) {
  const attempts = new Map<string, { count: number; expires: number }>();
  return (uid: string, identifier: string) => {
    if (!normalizeRoomCode(identifier)) return;
    const time = now();
    let entry = attempts.get(uid);
    if (!entry || entry.expires <= time) {
      if (attempts.size >= MAX_TRACKED_ACCOUNTS) {
        for (const [key, value] of attempts) if (value.expires <= time) attempts.delete(key);
      }
      if (!attempts.has(uid) && attempts.size >= MAX_TRACKED_ACCOUNTS) {
        throw new AppError(429, 'ROOM_JOIN_RATE_LIMIT', 'Demasiados intentos de ingreso. Espera un minuto y vuelve a intentarlo.');
      }
      entry = { count: 0, expires: time + WINDOW_MS };
      attempts.set(uid, entry);
    }
    if (entry.count >= MAX_ATTEMPTS) {
      throw new AppError(429, 'ROOM_JOIN_RATE_LIMIT', 'Demasiados intentos de ingreso. Espera un minuto y vuelve a intentarlo.');
    }
    entry.count++;
  };
}
export const limitRoomCodeJoin = createRoomCodeJoinLimiter();
