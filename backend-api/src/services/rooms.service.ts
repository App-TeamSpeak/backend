import { Timestamp, type Firestore, type DocumentSnapshot } from 'firebase-admin/firestore';
import { AppError } from '../middleware/errors';
import { assertNoAccountDeletion } from './account-state.service';
import { getFirestoreCollections, getRoomMembersCollection, getRoomMessagesCollection, getRoomPresenceCollection, withFirestore, withFirestoreRead } from './firestore.service';
import { roomParticipantProfile } from './users.service';
import type { RoomDocument } from './firestore.documents';
import { ensureRoomCode, reserveRoomCode, resolveRoomId, withRoomCode } from './room-codes.service';
import { limitRoomCodeJoin } from './room-code-join-limit';

export async function requireRoom(identifier: string, uid: string, db: Firestore) {
  const roomId = await resolveRoomId(identifier, db);
  // Batch the independent room and membership reads into one Firestore round trip.
  const [room, member] = await db.getAll(
    getFirestoreCollections(db).rooms.doc(roomId),
    getRoomMembersCollection(roomId, db).doc(uid),
  );
  if (!room.exists) throw new AppError(404, 'ROOM_NOT_FOUND', 'La sala no existe.');
  const data = room.data() as RoomDocument;
  if (data.ownerId !== uid && !member.exists) throw new AppError(403, 'ROOM_ACCESS_DENIED', 'No tienes acceso a esta sala.');
  return data;
}
async function serialize(room: RoomDocument, db: Firestore) {
  const results = await Promise.allSettled([
    getRoomMembersCollection(room.roomId, db).count().get(),
    getRoomPresenceCollection(room.roomId, db).count().get(),
    ensureRoomCode(room, db),
  ] as const);
  const [members, presence, roomCode] = results;
  if (members.status === 'rejected') throw members.reason;
  if (presence.status === 'rejected') throw presence.reason;
  if (roomCode.status === 'rejected') throw roomCode.reason;
  const lastActivityAt = (room.lastActivityAt ?? room.createdAt).toDate().toISOString();
  return {
    ...room,
    roomCode: roomCode.value,
    createdAt: room.createdAt.toDate().toISOString(),
    lastActivityAt,
    participants: members.value.data().count,
    connected: presence.value.data().count,
  };
}

export async function listRooms(uid: string, db?: Firestore) {
  return withFirestore(async firestore => {
    const snapshot = await getFirestoreCollections(firestore).rooms.where('ownerId', '==', uid).get();
    const rooms = [];
    // Each room can require two count queries and a legacy-code transaction.
    // Wait for the entire batch to settle even when one operation fails.
    for (let index = 0; index < snapshot.docs.length; index += 4) {
      const batch = await Promise.allSettled(snapshot.docs.slice(index, index + 4).map(doc => serialize(doc.data(), firestore)));
      for (const result of batch) {
        if (result.status === 'rejected') throw result.reason;
        rooms.push(result.value);
      }
    }
    return rooms.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }, db);
}
export async function createRoom(uid: string, name: string, db?: Firestore) {
  return withFirestore(async firestore => {
    const { rooms, accountDeletions } = getFirestoreCollections(firestore);
    const ref = rooms.doc();
    const now = Timestamp.now();
    const member = getRoomMembersCollection(ref.id, firestore).doc(uid);
    const room = await withRoomCode(roomCode => firestore.runTransaction(async transaction => {
      assertNoAccountDeletion(await transaction.get(accountDeletions.doc(uid)));
      if (!await reserveRoomCode(firestore, transaction, roomCode, ref.id)) return undefined;
      const document: RoomDocument = { roomId: ref.id, roomCode, ownerId: uid, name, createdAt: now, lastActivityAt: now };
      transaction.create(ref, document);
      transaction.create(member, { uid, roomId: ref.id, role: 'host', joinedAt: now });
      return document;
    }));
    return serialize(room, firestore);
  }, db);
}
export async function getRoom(uid: string, roomId: string, db?: Firestore) { return withFirestore(async firestore => serialize(await requireRoom(roomId, uid, firestore), firestore), db); }
export async function listRoomParticipants(uid: string, roomId: string, db?: Firestore) {
  return withFirestoreRead(async firestore => {
    const room = await requireRoom(roomId, uid, firestore);
    const presence = await getRoomPresenceCollection(room.roomId, firestore).get();
    const userRefs = presence.docs
      .map(document => typeof document.data().uid === 'string' ? document.data().uid as string : document.id)
      .filter((participantUid, index, values) => participantUid.length > 0 && values.indexOf(participantUid) === index)
      .map(participantUid => getFirestoreCollections(firestore).users.doc(participantUid));
    const profiles = [];
    for (let index = 0; index < userRefs.length; index += 100) {
      profiles.push(...await firestore.getAll(...userRefs.slice(index, index + 100)));
    }
    return profiles.flatMap(snapshot => {
      if (!snapshot.exists) return [];
      const participant = roomParticipantProfile(snapshot.id, snapshot.data());
      return participant ? [participant] : [];
    });
  }, db);
}
function requireOwner(snapshot: DocumentSnapshot<RoomDocument>, uid: string): RoomDocument {
  const room = snapshot.data();
  if (!room) throw new AppError(404, 'ROOM_NOT_FOUND', 'La sala no existe.');
  if (room.ownerId !== uid) throw new AppError(403, 'ROOM_OWNER_REQUIRED', 'Solo el propietario puede gestionar la sala.');
  return room;
}

export async function updateRoom(uid: string, identifier: string, name: string, db?: Firestore) {
  return withFirestore(async firestore => {
    const { rooms, accountDeletions } = getFirestoreCollections(firestore);
    const roomId = await resolveRoomId(identifier, firestore);
    const ref = rooms.doc(roomId);
    const room = await firestore.runTransaction(async transaction => {
      assertNoAccountDeletion(await transaction.get(accountDeletions.doc(uid)));
      const current = requireOwner(await transaction.get(ref), uid);
      const lastActivityAt = Timestamp.now();
      transaction.update(ref, { name, lastActivityAt });
      return { ...current, name, lastActivityAt };
    });
    return serialize(room, firestore);
  }, db);
}

export async function deleteRoom(uid: string, identifier: string, db?: Firestore) {
  return withFirestore(async firestore => {
    const { rooms, accountDeletions } = getFirestoreCollections(firestore);
    const roomId = await resolveRoomId(identifier, firestore);
    const ref = rooms.doc(roomId);
    await firestore.runTransaction(async transaction => {
      assertNoAccountDeletion(await transaction.get(accountDeletions.doc(uid)));
      requireOwner(await transaction.get(ref), uid);
      const members = await transaction.get(getRoomMembersCollection(roomId, firestore));
      const messages = await transaction.get(getRoomMessagesCollection(roomId, firestore));
      const presence = await transaction.get(getRoomPresenceCollection(roomId, firestore));
      for (const doc of [...members.docs, ...messages.docs, ...presence.docs]) transaction.delete(doc.ref);
      transaction.delete(ref);
    });
    return { roomId };
  }, db);
}

export async function joinRoom(uid: string, rawRoomId: string, db?: Firestore) {
  const identifier = rawRoomId.trim();
  if (!identifier || identifier.length > 128 || /\/|^\.{1,2}$|^__.*__$/.test(identifier)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Ingresa un identificador de sala válido.');
  }
  limitRoomCodeJoin(uid, identifier);
  return withFirestore(async firestore => {
    const { rooms, accountDeletions } = getFirestoreCollections(firestore);
    const roomId = await resolveRoomId(identifier, firestore);
    const roomRef = rooms.doc(roomId);
    const memberRef = getRoomMembersCollection(roomId, firestore).doc(uid);
    const data = await firestore.runTransaction(async transaction => {
      assertNoAccountDeletion(await transaction.get(accountDeletions.doc(uid)));
      const room = await transaction.get(roomRef);
      if (!room.exists) throw new AppError(404, 'ROOM_NOT_FOUND', 'La sala no existe.');
      const roomData = room.data() as RoomDocument;
      const member = await transaction.get(memberRef);
      if (!member.exists) {
        const joinedAt = Timestamp.now();
        transaction.create(memberRef, {
          uid, roomId, role: roomData.ownerId === uid ? 'host' : 'member', joinedAt,
        });
        transaction.update(roomRef, { lastActivityAt: joinedAt });
        return { ...roomData, lastActivityAt: joinedAt };
      }
      return roomData;
    });
    return serialize(data, firestore);
  }, db);
}
