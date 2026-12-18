import { requireCompleteProfile, ProfileAuthorizationError } from '../services/profile-state.service';
import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import { createAccountAccess } from './account-access';
import { env, getWebRtcIceServers } from '../config/env';
import { getRoomIceServers } from '../services/cloudflare-turn.service';
import { FirebaseConfigurationError } from '../config/firebase';
import { isTransientFirebaseAuthError } from '../services/firebase-auth-errors';
import { verifyToken } from '../services/firebase-auth.service';
import { AccountAuthorizationError, requireActiveAccount, startAccountAuthorization, withAuthorizationTimeout } from '../services/account-state.service';
import { ensureRoomAccessible, RoomChatError, syncRoomPresence, watchRoomAccess } from '../services/room-chat.service';
import { disconnectMeteredRoomSession } from '../services/metered-realtime.service';
import { setMediaSessionServer } from './media-session-access';
import { revokeMediaSessionLease } from '../services/media-session-lease.service';
import { createRoomMediaPresence } from './room-media-presence';
import { createPresenceSyncQueue } from './presence-sync-queue';
import { field, report, rejectOperation, type Ack, type Code } from './event-protocol';
import { registerRoomChatEvents } from './room-chat-events';
import { registerRoomMediaStateEvents } from './room-media-state-events';
import { registerLegacySignalingEvents } from './legacy-signaling-events';

const lifecycles = new WeakMap<Server, { stop(): void; drain(): Promise<void> }>();
export function getRealtimeLifecycle(io: Server) {
  const lifecycle = lifecycles.get(io);
  if (!lifecycle) throw new Error('UNKNOWN_REALTIME_SERVER');
  return lifecycle;
}

export const MAX_IN_FLIGHT_HANDSHAKES = 32;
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
  const presenceQueue = createPresenceSyncQueue((roomId, uid) =>
    syncRoomPresence(roomId, uid, roomPresence.isUserInRoom(roomId, uid)));
  const schedulePresenceSync = presenceQueue.schedule;
  const roomWatchers = new Set<() => void>();
  const closeRoomWatchers = () => {
    for (const stop of [...roomWatchers]) stop();
    roomWatchers.clear();
  };
  lifecycles.set(io, { stop: () => { stopping = true; access.close(); closeRoomWatchers(); }, drain: async () => { await Promise.all([...pendingReads]); await presenceQueue.drain(); } });
  const close = io.close.bind(io);
  io.close = ((callback?: (error?: Error) => void) => {
    stopping = true; access.close(); closeRoomWatchers();
    return close(callback);
  }) as typeof io.close;

  let handshakesInFlight = 0;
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
    if (handshakesInFlight >= MAX_IN_FLIGHT_HANDSHAKES) { deny('AUTHORIZATION_BUSY'); return; }
    handshakesInFlight++;
    try {
      // Never accept identity from the handshake payload itself.
      let user;
      try { user = await withAuthorizationTimeout(() => verifyToken(token, true)); }
      catch (error) {
        deny(error instanceof AccountAuthorizationError || error instanceof FirebaseConfigurationError || isTransientFirebaseAuthError(error) ? 'AUTHORIZATION_UNAVAILABLE' : 'AUTH_INVALID');
        return;
      }
      if (abort.signal.aborted || stopping) { deny('AUTHORIZATION_UNAVAILABLE'); return; }
      await requireActiveAccount(user.uid);
      if (abort.signal.aborted || stopping) { deny('AUTHORIZATION_UNAVAILABLE'); return; }
      if (user.email_verified !== true) { deny('EMAIL_NOT_VERIFIED'); return; }
      const profile = await requireCompleteProfile(user.uid);
      if (abort.signal.aborted || stopping) { deny('AUTHORIZATION_UNAVAILABLE'); return; }
      socket.data.user = user;
      socket.data.authorName = profile?.authorName ?? null;
      await access.attach(user.uid, {
        block: (code) => { socket.data.accountAccessBlocked = true; socket.data.accountAccessCode = code; },
        disconnect: () => {
          if (!socket.connected) return;
          if (!stopping && socket.data.accountAccessCode === 'AUTHORIZATION_UNAVAILABLE') {
            // A transport close is reconnectable; a namespace disconnect is not.
            socket.conn.close(true);
            return;
          }
          socket.emit('error:message', { code: socket.data.accountAccessCode, message: 'La sesión ya no está autorizada.' });
          socket.disconnect(true);
        },
      }, abort.signal);
      if (stopping || abort.signal.aborted || socket.data.accountAccessBlocked) { deny(socket.data.accountAccessCode ?? 'AUTHORIZATION_UNAVAILABLE'); return; }
      next();
    } catch (error) { deny(codeFor(error)); }
    finally { handshakesInFlight--; }
  });

  // Includes reads belonging to disconnected sockets until they actually settle.
  let serverInFlight = 0;
  io.on('connection', (socket) => {
    if (stopping || socket.data.accountAccessBlocked) { socket.disconnect(true); return; }
    let inFlight = 0;
    let blocked = false;
    let recoveringRoomAuthorization = false;
    const reportUnavailable = (ack?: Ack) => {
      if (recoveringRoomAuthorization || socket.data.accountAccessCode === 'AUTHORIZATION_UNAVAILABLE' || stopping) {
        rejectOperation('AUTHORIZATION_UNAVAILABLE', ack);
      } else if (socket.connected) report(socket, 'ACCOUNT_UNAVAILABLE', ack);
    };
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
        const allowed = () => socket.connected && !blocked && !recoveringRoomAuthorization && !stopping && !socket.data.accountAccessBlocked;
        if (!allowed()) { reportUnavailable(ack); return; }
        // Reconnect can flush old media packets before room:join. Discard them
        // before spending either authorization slot; no state is admitted here.
        if ((event === 'media:state' || event === 'screen:state') && !socket.data.roomId) {
          rejectOperation('ROOM_ACCESS_DENIED', ack); return;
        }
        const reportFailure = (code: Code) => {
          if (code === 'ACCOUNT_UNAVAILABLE' || event === 'room:join') report(socket, code, ack);
          else if (ack) rejectOperation(code, ack);
          else if (event !== 'media:state' && event !== 'screen:state') report(socket, code);
        };
        // Admission is synchronous, before starting the SDK read. No event queue.
        if (inFlight >= MAX_IN_FLIGHT_AUTHORIZATIONS_PER_SOCKET || serverInFlight >= MAX_IN_FLIGHT_EVENT_AUTHORIZATIONS_PER_SERVER) {
          reportFailure('AUTHORIZATION_BUSY'); return;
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
            reportFailure(code);
            if (blocked) socket.disconnect(true);
            return;
          }
          // Other concurrently authorizing events may already have detected a marker.
          if (!allowed()) { reportUnavailable(ack); return; }
          await handler(args[0], allowed, ack, receivedRoomGeneration, receivedRevision, receivedRevocationEpoch);
        })().catch(() => { reportFailure('EVENT_FAILED'); }).finally(() => {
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
    const revokeRoomAccess = (expectedRoomId: string, generation: number, code: 'ROOM_NOT_FOUND' | 'ROOM_ACCESS_DENIED' | 'AUTHORIZATION_UNAVAILABLE') => {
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
      const transient = code === 'AUTHORIZATION_UNAVAILABLE';
      if (transient) recoveringRoomAuthorization = true;
      void (async () => {
        try {
          const leaving = socket.leave(expectedRoomId);
          if (transient && socket.connected) {
            console.warn({ event: 'room_observer_unavailable', code });
            // Fail closed and force a fresh authenticated admission without a terminal denial.
            socket.conn.close(true);
          }
          await leaving;
        } catch {
          console.error({ event: 'room_membership_cleanup_failed', code: 'EVENT_FAILED' });
          if (socket.connected) socket.conn.close(true);
        } finally {
          schedulePresenceSync(expectedRoomId, socket.data.user.uid);
          roomPresence.announceRemainingMedia(socket, expectedRoomId);
          if (transient) roomPresence.notifyParticipantLeft(socket, expectedRoomId);
          else if (socket.connected) {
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
        () => revokeRoomAccess(roomId, generation, 'AUTHORIZATION_UNAVAILABLE'),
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
    const sendWebRtcConfig = (roomId: string, generation: number) => {
      if (env.MEDIA_PROVIDER !== 'legacy') return;
      const emit = (iceServers: Awaited<ReturnType<typeof getRoomIceServers>>) => {
        if (socket.connected && !stopping && socket.data.roomId === roomId
          && socket.data.roomGeneration === generation && socket.rooms.has(roomId)) {
          socket.emit('webrtc:config', { iceServers });
        }
      };
      if (env.NODE_ENV === 'test' || !env.TURN_KEY_ID) {
        emit(getWebRtcIceServers());
        return;
      }
      void getRoomIceServers().then(emit);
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
        if (!allowed()) { reportUnavailable(ack); return; }
        if (receivedRevocationEpoch !== revocationEpoch) {
          rejectOperation('ROOM_ACCESS_DENIED', ack); return;
        }
        if (receivedRevision < appliedLeaveRevision
          || (receivedRevision < appliedTransitionRevision && socket.data.roomId !== roomId)) {
          rejectOperation('ROOM_TRANSITION_SUPERSEDED', ack); return;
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
        if (!allowed()) { reportUnavailable(ack); return; }
        if (receivedRevocationEpoch !== revocationEpoch) {
          rejectOperation('ROOM_ACCESS_DENIED', ack); return;
        }
        if (receivedRevision < appliedLeaveRevision
          || (receivedRevision < appliedTransitionRevision && socket.data.roomId !== roomId)) {
          rejectOperation('ROOM_TRANSITION_SUPERSEDED', ack); return;
        }
        if (socket.data.roomId === roomId) {
          if (!socket.data.roomWatcher) {
            attachRoomWatcher(roomId, (socket.data.roomGeneration as number | undefined) ?? 0);
          }
          if (!allowed() || socket.data.roomId !== roomId) { reportUnavailable(ack); return; }
          const mediaState = roomPresence.announceMediaSnapshot(socket, roomId);
          socket.emit('room:media-snapshot', roomPresence.snapshot(socket, roomId, mediaState));
          socket.emit('room:joined', { roomId, ...roomPresence.participantDirectory(socket, roomId) });
          sendWebRtcConfig(roomId, (socket.data.roomGeneration as number | undefined) ?? 0);
          appliedTransitionRevision = Math.max(appliedTransitionRevision, receivedRevision);
          ack?.({ ok: true });
          return;
        }
        const previousRoomId = await leaveRoom(socket, roomPresence, detachRoomWatcher);
        if (previousRoomId) schedulePresenceSync(previousRoomId, socket.data.user.uid);
        if (!allowed()) { reportUnavailable(ack); return; }
        await socket.join(roomId);
        if (!allowed()) { await socket.leave(roomId); reportUnavailable(ack); return; }
        if (receivedRevocationEpoch !== revocationEpoch) {
          await socket.leave(roomId);
          rejectOperation('ROOM_ACCESS_DENIED', ack);
          return;
        }
        const generation = ((socket.data.roomGeneration as number | undefined) ?? 0) + 1;
        socket.data.roomId = roomId;
        socket.data.mediaSessionId = `${socket.id}:${generation}`;
        socket.data.roomGeneration = generation;
        attachRoomWatcher(roomId, generation);
        if (socket.data.roomId !== roomId || socket.data.roomGeneration !== generation) {
          rejectOperation(recoveringRoomAuthorization ? 'AUTHORIZATION_UNAVAILABLE' : 'ROOM_ACCESS_DENIED', ack);
          return;
        }
        roomPresence.announceParticipant(socket, roomId);
        sendWebRtcConfig(roomId, generation);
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
        if (!allowed()) { reportUnavailable(ack); return; }
        if (receivedRevision < appliedTransitionRevision) { rejectOperation('ROOM_TRANSITION_SUPERSEDED', ack); return; }
        const leftRoomId = await leaveRoom(socket, roomPresence, detachRoomWatcher);
        if (leftRoomId) schedulePresenceSync(leftRoomId, socket.data.user.uid);
        appliedTransitionRevision = receivedRevision;
        appliedLeaveRevision = receivedRevision;
        ack?.({ ok: true });
      }
      finally { release(); }
    }, () => ++transitionRevision);
    registerRoomChatEvents(socket, io, protect, revokeRoomAccess);
    // A reconnect/visibility burst may legitimately need several snapshots.
    // Bound repeated full-room serialization per socket without delaying ordinary syncs.
    let syncTokens = 8;
    let lastSyncRefill = Date.now();
    socket.on('room:media-sync', () => {
      const roomId = socket.data.roomId as string | undefined;
      if (socket.connected && !stopping && !socket.data.accountAccessBlocked && roomId && socket.rooms.has(roomId)) {
        const now = Date.now();
        syncTokens = Math.min(8, syncTokens + Math.max(0, now - lastSyncRefill) / 500);
        lastSyncRefill = now;
        if (syncTokens < 1) return;
        syncTokens--;
        const mediaState = roomPresence.readSnapshotState(socket, roomId);
        socket.emit('room:media-snapshot', roomPresence.snapshot(socket, roomId, mediaState));
        roomPresence.announceMediaSnapshot(socket, roomId, mediaState);
      }
    });
    // Legacy ICE signaling avoids per-packet Firebase reads and retains the account/room authorization gates.
    if (env.MEDIA_PROVIDER === 'legacy') {
      registerLegacySignalingEvents(io, socket, roomPresence, () => !stopping && !socket.data.accountAccessBlocked);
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
