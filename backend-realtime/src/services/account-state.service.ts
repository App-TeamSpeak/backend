import { hasAccountDeletion } from '../config/firebase';

export type AuthorizationCode = 'ACCOUNT_UNAVAILABLE' | 'AUTHORIZATION_UNAVAILABLE';
export class AccountAuthorizationError extends Error {
  constructor(public readonly code: AuthorizationCode) { super(code); this.name = 'AccountAuthorizationError'; }
}
export const authorizationTimeoutMs = 5000;
export const maxConcurrentAccountReads = 96;
export const maxConcurrentOtherAuthorizationReads = 64;

// Separate pools preserve capacity for room/profile/token reads during event bursts.
// A timeout never releases a slot while the underlying Firebase operation is pending.
function createReadBudget(limit: number, pool: string) {
  let active = 0;
  let nextWarning = 0;
  return function start<T>(operation: () => Promise<T>): Promise<T> {
    if (active >= limit) {
      if (Date.now() >= nextWarning) {
        nextWarning = Date.now() + 60_000;
        console.warn({ event: 'authorization_read_saturated', pool, active, limit });
      }
      return Promise.reject(new AccountAuthorizationError('AUTHORIZATION_UNAVAILABLE'));
    }
    active++;
    let work: Promise<T>;
    try { work = operation(); }
    catch (error) { work = Promise.reject(error); }
    return work.finally(() => { active--; });
  };
}
const startAccountRead = createReadBudget(maxConcurrentAccountReads, 'account');
const startOtherRead = createReadBudget(maxConcurrentOtherAuthorizationReads, 'other');


// Separate the caller's deadline from the actual SDK read lifetime.
export function startAccountAuthorization(uid: string): { authorized: Promise<void>; settled: Promise<void> } {
  if (typeof uid !== 'string' || !uid || uid.length > 128 || uid.includes('/')) {
    return { authorized: Promise.reject(new AccountAuthorizationError('AUTHORIZATION_UNAVAILABLE')), settled: Promise.resolve() };
  }
  const read = startAccountRead(() => hasAccountDeletion(uid));
  const settled = read.then(() => undefined, () => undefined);
  const authorized = (async () => {
    try {
      if (await readWithDeadline(read)) throw new AccountAuthorizationError('ACCOUNT_UNAVAILABLE');
    } catch (error) {
      if (error instanceof AccountAuthorizationError) throw error;
      throw new AccountAuthorizationError('AUTHORIZATION_UNAVAILABLE');
    }
  })();
  return { authorized, settled };
}
export async function requireActiveAccount(uid: string): Promise<void> {
  await startAccountAuthorization(uid).authorized;
}
export function withAuthorizationTimeout<T>(operation: () => Promise<T>): Promise<T> {
  return readWithDeadline(startOtherRead(operation));
}
async function readWithDeadline<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new AccountAuthorizationError('AUTHORIZATION_UNAVAILABLE')), authorizationTimeoutMs);
      }),
    ]);
  } finally { if (timer) clearTimeout(timer); }
}
