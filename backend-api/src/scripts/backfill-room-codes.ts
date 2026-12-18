import { FieldPath, type Firestore } from 'firebase-admin/firestore';
import { closeFirebase, getFirestoreDb } from '../config/firebase';
import { env } from '../config/env';
import { getFirestoreCollections } from '../services/firestore.service';
import { ensureRoomCode, normalizeRoomCode } from '../services/room-codes.service';

export function migrationOptions(args: string[], expectedProject: string | undefined) {
  const project = args.find(arg => arg.startsWith('--project='))?.slice('--project='.length);
  const apply = args.includes('--apply');
  if (!project || project !== expectedProject || args.some(arg => arg !== '--apply' && arg !== '--dry-run' && arg !== '--project=' + project) || (apply && args.includes('--dry-run'))) {
    throw new Error('Indica --project=<FIREBASE_PROJECT_ID> y opcionalmente --apply. Sin --apply solo se cuentan las salas pendientes.');
  }
  return { apply };
}

export async function backfillRoomCodes(db: Firestore, apply: boolean) {
  const rooms = getFirestoreCollections(db).rooms;
  let processed = 0;
  let pending = 0;
  let assigned = 0;
  let cursor: string | undefined;
  for (;;) {
    const query = rooms.orderBy(FieldPath.documentId()).limit(100);
    const page = await (cursor ? query.startAfter(cursor) : query).get();
    if (page.empty) break;
    for (const snapshot of page.docs) {
      const room = snapshot.data();
      processed++;
      if (room.roomCode && normalizeRoomCode(room.roomCode) === room.roomCode) continue;
      pending++;
      if (apply) {
        await ensureRoomCode(room, db);
        assigned++;
      }
    }
    cursor = page.docs.at(-1)!.id;
  }
  return { mode: apply ? 'apply' : 'dry-run', processed, pending, assigned };
}

async function main() {
  const { apply } = migrationOptions(process.argv.slice(2), env.FIREBASE_PROJECT_ID);
  console.log(await backfillRoomCodes(getFirestoreDb(), apply));
}
if (require.main === module) {
  void main().catch(error => {
    console.error(error instanceof Error ? error.message : 'No se pudo completar la migración.');
    process.exitCode = 1;
  }).finally(() => closeFirebase());
}
