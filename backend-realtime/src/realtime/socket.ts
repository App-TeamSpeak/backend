import { requireCompleteProfile, ProfileAuthorizationError } from '../services/profile-state.service';
import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import { createAccountAccess } from './account-access';
import { env, getWebRtcIceServers } from '../config/env';
import { FirebaseConfigurationError } from '../config/firebase';
import { verifyToken } from '../services/firebase-auth.service';
import { AccountAuthorizationError, requireActiveAccount, startAccountAuthorization, withAuthorizationTimeout } from '../services/account-state.service';
import { ensureRoomAccessible, RoomChatError, syncRoomPresence, watchRoomAccess } from '../services/room-chat.service';
import { disconnectMeteredRoomSession } from '../services/metered-realtime.service';
import { setMediaSessionServer } from './media-session-access';
import { revokeMediaSessionLease } from '../services/media-session-lease.service';
import { createRoomMediaPresence } from './room-media-presence';
import { isValidSignal } from './signaling-validation';
import { field, report, type Ack, type Code } from './event-protocol';
import { registerRoomChatEvents } from './room-chat-events';
import { registerRoomMediaStateEvents } from './room-media-state-events';

const lifecycles = new WeakMap<Server, { stop(): void; drain(): Promise<void> }>();
export function getRealtimeLifecycle(io: Server) {
  const lifecycle = lifecycles.get(io);
  if (!lifecycle) throw new Error('UNKNOWN_REALTIME_SERVER');
  return lifecycle;
}

export const MAX_IN_FLIGHT_AUTHORIZATIONS_PER_SOCKET = 2;
export const MAX_IN_FLIGHT_EVENT_AUTHORIZATIONS_PER_SERVER = 64;

const codeFor = (error: unknown): Code => error instanceof AccountAuthorizationError || error instanceof ProfileAuthorizationError ? error.code : 'AUTHORIZATION_UNAVAILABLE';

export function createRealtimeServer(httpServer: HttpServer): Server {
  const corsOrigin = env.CORS_ORIGINS.length ? env.CORS_ORIGINS : env.NODE_ENV === 'production' ? false : true;
  const io = new Server(httpServer, { cors: { origin: corsOrigin } });
  setMediaSessionServer(io);
  const roomPresence = createRoomMediaPresence(io);

  const access = createAccountAccess();
  let stopping = false;
  const pendingReads = new Set<Promise<void>>();
  const presenceQueues = new Map<string, Promise<void>>();
  const schedulePresenceSync = (roomId: string, uid: string) => {
    const key = `${roomId}:${uid}`;
    const previous = presenceQueues.get(key) ?? Promise.resolve();
    const task = previous.then(async () => {
      await syncRoomPresence(roomId, uid, roomPresence.isUserInRoom(roomId, uid));
    }).finally(() => {
      if (presenceQueues.get(key) === task) presenceQueues.delete(key);
    });
    presenceQueues.set(key, task);
    pendingReads.add(task);
    void task.then(() => { pendingReads.delete(task); });
  };
  const roomWatchers = new Set<() => void>();
  const closeRoomWatchers = () => {
    for (const stop of [...roomWatchers]) stop();
    roomWatchers.clear();
  };
  lifecycles.set(io, { stop: () => { stopping = true; access.close(); closeRoomWatchers(); }, drain: async () => { await Promise.all([...pendingReads]); } });
  const close = io.close.bind(io);
  io.close = ((callback?: (error?: Error) => void) => {
    stopping = true; access.close(); closeRoomWatchers();
    return close(callback);
  }) as typeof io.close;

  io.use(async (socket, next) => {
    if (stopping) { next(new Error('AUTHORIZATION_UNAVAILABLE')); return; }
    const abort = new AbortController();
    const gone = () => abort.abort();
    socket.conn.once('close', gone);
    const disconnected = () => { gone(); socket.conn.off('close', gone); };
    socket.once('disconnect', disconnected);
    const token = typeof socket.handshake.auth?.token === 'string' ? socket.handshake.auth.token : undefined;
    const deny = (code: Code) => { gone(); socket.conn.off('close', gone); socket.off('disconnect', disconnected); next(Object.assign(new Error(code), { data: { code } })); };
    if (!token) { deny('AUTH_REQUIRED'); return; }
    try {
      // Never accept identity from the handshake payload itself.
      let user;
      try { user = await withAuthorizationTimeout(() => verifyToken(token, true)); }
      catch (error) {
        deny(error instanceof AccountAuthorizationError || error instanceof FirebaseConfigurationError ? 'AUTHORIZATION_UNAVAILABLE' : 'AUTH_INVALID');
        return;
      }
      await requireActiveAccount(user.uid);
      if (user.email_verified !== true) { deny('EMAIL_NOT_VERIFIED'); return; }
      const profile = await requireCompleteProfile(user.uid);
      socket.data.user = user;
      socket.data.authorName = profile?.authorName ?? null;
      await access.attach(user.uid, {
        block: (code) => { socket.data.accountAccessBlocked = true; socket.data.accountAccessCode = code; },
        disconnect: () => { if (socket.connected) { socket.emit('error:message', { code: socket.data.accountAccessCode, message: 'La sesión ya no está autorizada.' }); socket.disconnect(true); } },
      }, abort.signal);
      if (stopping || abort.signal.aborted || socket.data.accountAccessBlocked) { deny(socket.data.accountAccessCode ?? 'AUTHORIZATION_UNAVAILABLE'); return; }
      next();
    } catch (error) { deny(codeFor(error)); }
  });

  // Includes reads belonging to disconnected sockets until they actually settle.
  let serverInFlight = 0;
  io.on('connection', (socket) => {
    if (stopping || socket.data.accountAccessBlocked) { socket.disconnect(true); return; }
    let inFlight = 0;
    let blocked = false;
    let transitionRevision = 0;
    let appliedTransitionRevision = 0;
    let appliedLeaveRevision = 0;
    let revocationEpoch = 0;
    // One wrapper covers every application handler, including room:leave.
    // Internal disconnect cleanup never passes through this authorization gate.
    function protect(event: string, handler: (payload: unknown, allowed: () => boolean, ack: Ack | undefined, receivedRoomGeneration: number | undefined, receivedRevision: number, receivedRevocationEpoch: number) => void | Promise<void>, nextRevision?: () => number) {
      socket.on(event, (...args: unknown[]) => {
        const receivedRoomGeneration = socket.data.roomGeneration as number | undefined;
        const receivedRevocationEpoch = revocationEpoch;
        const last = args[args.length - 1];
        const ack = typeof last === 'function' ? last as Ack : undefined;
        const allowed = () => socket.connected && !blocked && !stopping && !socket.data.accountAccessBlocked;
        if (!allowed()) { report(socket, 'ACCOUNT_UNAVAILABLE', ack); return; }
        // Admission is synchronous, before starting the SDK read. No event queue.
        if (inFlight >= MAX_IN_FLIGHT_AUTHORIZATIONS_PER_SOCKET || serverInFlight >= MAX_IN_FLIGHT_EVENT_AUTHORIZATIONS_PER_SERVER) {
          report(socket, 'AUTHORIZATION_BUSY', ack); return;
        }
        inFlight++; serverInFlight++;
        const receivedRevision = nextRevision?.() ?? 0;
        let readSettled = false;
        let eventFinished = false;
        let released = false;
        const release = () => {
          if (!released && readSettled && eventFinished) { released = true; inFlight--; serverInFlight--; }
        };
        void (async () => {
          try {
            const operation = startAccountAuthorization(socket.data.user?.uid);
            // settled never rejects, and represents the read rather than Promise.race.
            pendingReads.add(operation.settled);
            void operation.settled.then(() => { pendingReads.delete(operation.settled); readSettled = true; release(); });
            await operation.authorized;
          }
          catch (error) {
            const code = codeFor(error);
            if (code === 'ACCOUNT_UNAVAILABLE') blocked = true;
            report(socket, code, ack);
            if (blocked) socket.disconnect(true);
            return;
          }
          // Other concurrently authorizing events may already have detected a marker.
          if (!allowed()) { report(socket, 'ACCOUNT_UNAVAILABLE', ack); return; }
          await handler(args[0], allowed, ack, receivedRoomGeneration, receivedRevision, receivedRevocationEpoch);
        })().catch(() => { report(socket, 'EVENT_FAILED', ack); }).finally(() => {
          eventFinished = true; release();
        });
      });
    }

    const detachRoomWatcher = () => {
      const stop = socket.data.roomWatcher as (() => void) | undefined;
      delete socket.data.roomWatcher;
      if (stop) {
        roomWatchers.delete(stop);
        stop();
      }
    };
    const revokeRoomAccess = (expectedRoomId: string, generation: number, code: 'ROOM_NOT_FOUND' | 'ROOM_ACCESS_DENIED') => {
      if (socket.data.roomId !== expectedRoomId || socket.data.roomGeneration !== generation) return;
      const sessionId = socket.data.mediaSessionId as string | undefined;
      if (sessionId) {
        void disconnectMeteredRoomSession(expectedRoomId, socket.data.user.uid, sessionId);
        if (env.MEDIA_PROVIDER === 'metered-peer') void revokeMediaSessionLease(expectedRoomId, socket.data.user.uid, sessionId)
          .catch(() => console.error({ event: 'media_lease_revoke_failed', code: 'MEDIA_SESSION_REVOKE_FAILED' }));
      }
      revocationEpoch++;
      socket.data.roomGeneration = generation + 1;
      delete socket.data.roomId;
      clearMediaState(socket);
      detachRoomWatcher();
      void (async () => {
        try { await socket.leave(expectedRoomId); }
        finally {
          schedulePresenceSync(expectedRoomId, socket.data.user.uid);
          roomPresence.announceRemainingMedia(socket, expectedRoomId);
          if (socket.connected) {
            socket.emit('room:access-revoked', { roomId: expectedRoomId, code });
            roomPresence.notifyParticipantLeft(socket, expectedRoomId);
          }
        }
      })();
    };
    const attachRoomWatcher = (roomId: string, generation: number) => {
      detachRoomWatcher();
      const stop = watchRoomAccess(
        roomId,
        socket.data.user.uid,
        (code) => revokeRoomAccess(roomId, generation, code),
        () => revokeRoomAccess(roomId, generation, 'ROOM_ACCESS_DENIED'),
        ({ name }) => {
          if (socket.data.roomId === roomId && socket.data.roomGeneration === generation && socket.connected) {
            socket.emit('room:updated', { roomId, name });
          }
        },
      );
      if (socket.data.roomId === roomId && socket.data.roomGeneration === generation && socket.connected && !stopping) {
        socket.data.roomWatcher = stop;
        roomWatchers.add(stop);
      } else {
        stop();
      }
    };

    protect('room:join', async (payload, allowed, ack, _receivedRoomGeneration, receivedRevision, receivedRevocationEpoch) => {
      const value = field(payload, 'roomId');
      const roomId = typeof value === 'string' ? value.trim() : '';
      if (!roomId) { report(socket, 'ROOM_ID_REQUIRED', ack); return; }
      if (roomId.length > 128 || /\/|^\.{1,2}$|^__.*__$/.test(roomId)) {
        report(socket, 'ROOM_ID_INVALID', ack);
        return;
      }
      // Serialize room transitions; asynchronous adapters must not leave old memberships.
      const previous = transitions;
      let release!: () => void;
      transitions = new Promise<void>((resolve) => { release = resolve; });
      await previous;
      try {
        if (!allowed()) { report(socket, 'ACCOUNT_UNAVAILABLE', ack); return; }
        if (receivedRevocationEpoch !== revocationEpoch || receivedRevision < appliedLeaveRevision
          || (receivedRevision < appliedTransitionRevision && socket.data.roomId !== roomId)) {
          report(socket, 'ROOM_ACCESS_DENIED', ack);
          return;
        }
        try {
          await ensureRoomAccessible(roomId, socket.data.user.uid);
        } catch (error) {
          const code = error instanceof RoomChatError ? error.code : 'AUTHORIZATION_UNAVAILABLE';
          if (socket.data.roomId === roomId && (code === 'ROOM_NOT_FOUND' || code === 'ROOM_ACCESS_DENIED')) {
            revocationEpoch++;
            const leftRoomId = await leaveRoom(socket, roomPresence, detachRoomWatcher);
            if (leftRoomId) schedulePresenceSync(leftRoomId, socket.data.user.uid);
            if (socket.connected) socket.emit('room:access-revoked', { roomId, code });
          }
          report(socket, code, ack);
          return;
        }
        if (!allowed()) { report(socket, 'ACCOUNT_UNAVAILABLE', ack); return; }
        if (receivedRevocationEpoch !== revocationEpoch || receivedRevision < appliedLeaveRevision
          || (receivedRevision < appliedTransitionRevision && socket.data.roomId !== roomId)) {
          report(socket, 'ROOM_ACCESS_DENIED', ack);
          return;
        }
        if (socket.data.roomId === roomId) {
          if (!socket.data.roomWatcher) {
            attachRoomWatcher(roomId, (socket.data.roomGeneration as number | undefined) ?? 0);
          }
          roomPresence.announceMediaSnapshot(socket, roomId);
          socket.emit('room:media-snapshot', roomPresence.snapshot(socket, roomId));
          socket.emit('room:joined', { roomId, ...roomPresence.participantDirectory(socket, roomId) });
          if (env.MEDIA_PROVIDER === 'legacy') socket.emit('webrtc:config', { iceServers: getWebRtcIceServers() });
          appliedTransitionRevision = Math.max(appliedTransitionRevision, receivedRevision);
          ack?.({ ok: true });
          return;
        }
        const previousRoomId = await leaveRoom(socket, roomPresence, detachRoomWatcher);
        if (previousRoomId) schedulePresenceSync(previousRoomId, socket.data.user.uid);
        if (!allowed()) { report(socket, 'ACCOUNT_UNAVAILABLE', ack); return; }
        await socket.join(roomId);
        if (!allowed()) { await socket.leave(roomId); report(socket, 'ACCOUNT_UNAVAILABLE', ack); return; }
        if (receivedRevocationEpoch !== revocationEpoch) {
          await socket.leave(roomId);
          report(socket, 'ROOM_ACCESS_DENIED', ack);
          return;
        }
        const generation = ((socket.data.roomGeneration as number | undefined) ?? 0) + 1;
        socket.data.roomId = roomId;
        socket.data.mediaSessionId = `${socket.id}:${generation}`;
        socket.data.roomGeneration = generation;
        attachRoomWatcher(roomId, generation);
        if (socket.data.roomId !== roomId || socket.data.roomGeneration !== generation) {
          report(socket, 'ROOM_ACCESS_DENIED', ack);
          return;
        }
        roomPresence.announceParticipant(socket, roomId);
        if (env.MEDIA_PROVIDER === 'legacy') socket.emit('webrtc:config', { iceServers: getWebRtcIceServers() });
        schedulePresenceSync(roomId, socket.data.user.uid);
        appliedTransitionRevision = receivedRevision;
        ack?.({ ok: true });
      } finally { release(); }
    }, () => ++transitionRevision);
    let transitions = Promise.resolve();
    protect('room:leave', async (_payload, allowed, ack, _receivedRoomGeneration, receivedRevision) => {
      const previous = transitions;
      let release!: () => void;
      transitions = new Promise<void>((resolve) => { release = resolve; });
      await previous;
      try {
        if (!allowed()) { report(socket, 'ACCOUNT_UNAVAILABLE', ack); return; }
        if (receivedRevision < appliedTransitionRevision) { report(socket, 'ROOM_ACCESS_DENIED', ack); return; }
        const leftRoomId = await leaveRoom(socket, roomPresence, detachRoomWatcher);
        if (leftRoomId) schedulePresenceSync(leftRoomId, socket.data.user.uid);
        appliedTransitionRevision = receivedRevision;
        appliedLeaveRevision = receivedRevision;
        ack?.({ ok: true });
      }
      finally { release(); }
    }, () => ++transitionRevision);
    registerRoomChatEvents(socket, io, protect, revokeRoomAccess);
    socket.on('room:media-sync', () => {
      const roomId = socket.data.roomId as string | undefined;
      if (socket.connected && !stopping && !socket.data.accountAccessBlocked && roomId && socket.rooms.has(roomId)) {
        socket.emit('room:media-snapshot', roomPresence.snapshot(socket, roomId));
        roomPresence.announceMediaSnapshot(socket, roomId);
      }
    });
    // ICE candidates arrive in bursts. Keep the long-lived Firebase account
    // watcher and active-room membership as the authorization boundary, but
    // do not perform a Firestore read for every signaling packet.
    for (const event of env.MEDIA_PROVIDER === 'legacy'
      ? ['webrtc:offer', 'webrtc:answer', 'webrtc:ice-candidate', 'webrtc:ice-restart-request'] : []) {
      socket.on(event, (payload: unknown, ack?: Ack) => {
        const roomId = socket.data.roomId as string | undefined;
        const allowed = socket.connected && !stopping && !socket.data.accountAccessBlocked;
        if (!allowed) { report(socket, 'ACCOUNT_UNAVAILABLE', ack); return; }
        if (!roomId || !socket.rooms.has(roomId)) { report(socket, 'ROOM_ACCESS_DENIED', ack); return; }
        const toUserId = field(payload, 'toUserId');
        const sourceSession = field(payload, 'fromSessionId');
        const connectionId = field(payload, 'connectionId');
        const negotiationId = field(payload, 'negotiationId');
        if (typeof connectionId !== 'string' || connectionId.length < 1 || connectionId.length > 128
          || !Number.isSafeInteger(negotiationId) || (negotiationId as number) < 1
          || typeof sourceSession !== 'string' || typeof field(payload, 'toSessionId') !== 'string'
          || (field(payload, 'rebuild') !== undefined && typeof field(payload, 'rebuild') !== 'boolean')) {
          report(socket, 'EVENT_FAILED', ack); return;
        }
        const targetSession = field(payload, 'toSessionId');
        if (sourceSession !== undefined && (sourceSession !== socket.data.mediaSessionId
          || roomPresence.snapshot(socket, roomId).sessions[socket.data.user.uid] !== sourceSession)) {
          report(socket, 'ROOM_ACCESS_DENIED', ack); return;
        }
        if (typeof toUserId === 'string' && roomPresence.snapshot(socket, roomId).sessions[toUserId] !== targetSession) {
          report(socket, 'ROOM_ACCESS_DENIED', ack); return;
        }
        if (!isValidSignal(event, payload)) {
          report(socket, 'EVENT_FAILED', ack);
          return;
        }
        const currentRoomSockets = [...(io.sockets.adapter.rooms.get(roomId) ?? [])]
          .map((id) => io.sockets.sockets.get(id))
          .filter((peer): peer is NonNullable<typeof peer> => Boolean(peer?.connected && peer.data.roomId === roomId
            && peer.rooms.has(roomId) && peer.data.user?.uid === toUserId
            && (targetSession === undefined || peer.data.mediaSessionId === targetSession)));
        if (typeof toUserId !== 'string' || !toUserId || toUserId === socket.data.user.uid || !currentRoomSockets.length) {
          report(socket, 'ROOM_ACCESS_DENIED', ack);
          return;
        }
        const isInitiator = socket.data.user.uid < toUserId;
        if ((event === 'webrtc:offer' && !isInitiator)
          || (event === 'webrtc:answer' && isInitiator)
          || (event === 'webrtc:ice-restart-request' && isInitiator)) {
          report(socket, 'ROOM_ACCESS_DENIED', ack);
          return;
        }
        const target = currentRoomSockets[0];
        const initiator = isInitiator ? socket : target;
        const responder = initiator === socket ? target : socket;
        const pairKey = `${roomId}:${responder.data.mediaSessionId}`;
        type Negotiation = { connectionId: string; negotiationId: number; retired: Set<string>; responderSession: string };
        const negotiations: Map<string, Negotiation> = initiator.data.mediaNegotiations ??= new Map();
        const current = negotiations.get(pairKey);
        if (event === 'webrtc:offer' && initiator === socket) {
          const generation = negotiationId as number;
          const newConnection = current && current.connectionId !== connectionId;
          if ((!current && generation !== 1)
            || current?.retired.has(connectionId)
            || (newConnection && generation !== 1)
            || (current?.connectionId === connectionId
              && (generation < current.negotiationId || generation > current.negotiationId + 1))) {
            report(socket, 'ROOM_ACCESS_DENIED', ack); return;
          }
          const retired = current?.retired ?? new Set<string>();
          if (current && current.connectionId !== connectionId) retired.add(current.connectionId);
          negotiations.set(pairKey, { connectionId, negotiationId: negotiationId as number, retired, responderSession: responder.data.mediaSessionId });
        } else if (!current || current.connectionId !== connectionId || current.negotiationId !== negotiationId
          || (event === 'webrtc:answer' && initiator === socket)
          || (event === 'webrtc:ice-restart-request' && initiator === socket)) {
          report(socket, 'ROOM_ACCESS_DENIED', ack); return;
        }
        for (const peer of currentRoomSockets) {
          peer.emit(event, { fromUserId: socket.data.user.uid, fromSessionId: socket.data.mediaSessionId, payload });
        }
        ack?.({ ok: true });
      });
    }
    registerRoomMediaStateEvents(socket, protect, roomPresence);
    socket.on('disconnect', () => {
      // Socket.IO removes memberships itself. Notify using retained logical room ID.
      const roomId = socket.data.roomId as string | undefined;
      socket.data.roomGeneration = ((socket.data.roomGeneration as number | undefined) ?? 0) + 1;
      delete socket.data.roomId;
      clearMediaState(socket);
      detachRoomWatcher();
      if (roomId) {
        roomPresence.notifyParticipantLeft(socket, roomId);
        roomPresence.announceRemainingMedia(socket, roomId);
        schedulePresenceSync(roomId, socket.data.user.uid);
      }
    });
  });
  return io;
}
async function leaveRoom(socket: Socket, roomPresence: ReturnType<typeof createRoomMediaPresence>, detachWatcher?: () => void): Promise<string | undefined> {
  const roomId = socket.data.roomId as string | undefined;
  const sessionId = socket.data.mediaSessionId as string | undefined;
  if (roomId && sessionId) {
    void disconnectMeteredRoomSession(roomId, socket.data.user.uid, sessionId);
    if (env.MEDIA_PROVIDER === 'metered-peer') void revokeMediaSessionLease(roomId, socket.data.user.uid, sessionId)
      .catch(() => console.error({ event: 'media_lease_revoke_failed', code: 'MEDIA_SESSION_REVOKE_FAILED' }));
  }
  socket.data.roomGeneration = ((socket.data.roomGeneration as number | undefined) ?? 0) + 1;
  clearMediaState(socket);
  detachWatcher?.();
  if (!roomId) return undefined;
  delete socket.data.roomId;
  await socket.leave(roomId);
  // No protected action may resume after a disconnect. Cleanup itself is unconditional.
  if (socket.connected) roomPresence.notifyParticipantLeft(socket, roomId);
  roomPresence.announceRemainingMedia(socket, roomId);
  return roomId;
}

function clearMediaState(socket: Socket): void {
  delete socket.data.mediaState;
  delete socket.data.screenState;
  delete socket.data.mediaNegotiations;
}
