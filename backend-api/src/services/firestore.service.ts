import { FieldPath, type CollectionReference, type Firestore } from 'firebase-admin/firestore';
import { withinDeadline } from './operation-deadline';
import { AppError } from '../middleware/errors';
import { getFirestoreDb } from '../config/firebase';
import type { AccountDeletionDocument, MemberDocument, MessageDocument, RoomDocument, RoomPresenceDocument, UserDocument, UsernameDocument } from './firestore.documents';

export function getFirestoreCollections(firestore: Firestore = getFirestoreDb()) {
  return {
    users: firestore.collection('users') as CollectionReference<UserDocument>,
    usernames: firestore.collection('usernames') as CollectionReference<UsernameDocument>,
    rooms: firestore.collection('rooms') as CollectionReference<RoomDocument>,
    accountDeletions: firestore.collection('accountDeletions') as CollectionReference<AccountDeletionDocument>,
  };
}

export function getRoomMembersCollection(roomId: string, firestore: Firestore = getFirestoreDb()) {
  return firestore.collection('rooms').doc(roomId).collection('members') as CollectionReference<MemberDocument>;
}

export function getRoomMessagesCollection(roomId: string, firestore: Firestore = getFirestoreDb()) {
  return firestore.collection('rooms').doc(roomId).collection('messages') as CollectionReference<MessageDocument>;
}

export function getRoomPresenceCollection(roomId: string, firestore: Firestore = getFirestoreDb()) {
  return firestore.collection('rooms').doc(roomId).collection('presence') as CollectionReference<RoomPresenceDocument>;
}

export async function checkFirestoreConnection(firestore: Firestore = getFirestoreDb()): Promise<void> {
  // La consulta solo comprueba conectividad y permisos; nunca devuelve documentos privados.
  await withFirestoreRead(db => db.collection('users').select(FieldPath.documentId()).limit(1).get(), firestore);
}
export async function getSprint0DemoDocument(
  firestore: Firestore = getFirestoreDb(),
): Promise<Record<string, unknown> | null> {
  const snapshot = await withFirestoreRead(db => db.collection('sprint_prueba').doc('verificacion_sprint0').get(), firestore);
  return snapshot.exists ? (snapshot.data() as Record<string, unknown>) : null;
}

// Tracks actual service work, including transactions after an HTTP disconnect.
export const maxFirestoreOperations = 64;
export const firestoreReadTimeoutMs = 10000;
let activeOperations = 0;
let nextCapacityWarning = 0;
const unavailable = () => new AppError(503, 'FIRESTORE_UNAVAILABLE', 'Firestore no está disponible.');
const idleWaiters = new Set<() => void>();
export function waitForFirestoreIdle(timeoutMs: number): Promise<boolean> {
  if (activeOperations === 0) return Promise.resolve(true);
  return new Promise(resolve => {
    const finish = (idle: boolean) => { clearTimeout(timer); idleWaiters.delete(done); resolve(idle); };
    const done = () => finish(true);
    const timer = setTimeout(() => finish(false), timeoutMs);
    idleWaiters.add(done);
  });
}
export async function withFirestore<T>(operation: (db: Firestore) => Promise<T>, db?: Firestore): Promise<T> {
  if (activeOperations >= maxFirestoreOperations) {
    if (Date.now() >= nextCapacityWarning) {
      nextCapacityWarning = Date.now() + 60_000;
      console.warn({ event: 'firestore_admission_saturated', active: activeOperations, limit: maxFirestoreOperations });
    }
    throw unavailable();
  }
  activeOperations++;
  try {
    return await operation(db ?? getFirestoreDb());
  } catch (error) {
    if (error instanceof AppError) throw error;
    const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
    if (new Set<unknown>([4, 8, 10, 14, 'deadline-exceeded', 'resource-exhausted', 'aborted', 'unavailable']).has(code)) {
      throw new AppError(503, 'FIRESTORE_UNAVAILABLE', 'Firestore no está disponible.');
    }
    throw new AppError(500, 'INTERNAL_ERROR', 'Ocurrió un error interno.');
  } finally {
    activeOperations--;
    if (activeOperations === 0) for (const done of [...idleWaiters]) done();
  }
}

// Only for operations that do not mutate domain state. The underlying work
// remains counted by withFirestore until it actually finishes.
export function withFirestoreRead<T>(operation: (db: Firestore) => Promise<T>, db?: Firestore): Promise<T> {
  return withinDeadline(withFirestore(operation, db), firestoreReadTimeoutMs, unavailable);
}
