import { Router } from 'express';
import { env } from '../config/env';
import { requireActiveAccount, AccountAuthorizationError, withAuthorizationTimeout } from '../services/account-state.service';
import { isTransientFirebaseAuthError } from '../services/firebase-auth-errors';
import { verifyToken } from '../services/firebase-auth.service';
import { ProfileAuthorizationError, requireCompleteProfile } from '../services/profile-state.service';
import { ensureRoomAccessible, RoomChatError } from '../services/room-chat.service';
import { createMeteredRoomToken, disconnectMeteredRoomSession, MeteredServiceError } from '../services/metered-realtime.service';
import { hasCompetingMediaOwner, isCurrentMediaOwner } from '../realtime/media-session-access';
import { authorizeMediaSessionLease, clearPendingMediaSessionRevocations, MediaSessionLeaseError } from '../services/media-session-lease.service';

export const meteredMediaRouter = Router();

meteredMediaRouter.post('/:roomId/media-token', async (request, response) => {
  const authorization = request.header('authorization');
  const match = authorization?.match(/^Bearer\s+(.+)$/i);
  if (!match?.[1]) {
    response.status(401).json({ success: false, code: 'AUTH_REQUIRED', message: 'Inicia sesión para continuar.' });
    return;
  }
  const roomId = request.params.roomId;
  const sessionId = request.body?.sessionId;
  const sessionProof = request.body?.sessionProof;
  if (typeof roomId !== 'string' || !roomId || roomId.length > 128 || roomId.includes('/')
    || typeof sessionId !== 'string' || !/^[A-Za-z0-9:_-]{1,128}$/.test(sessionId)
    || typeof sessionProof !== 'string' || !/^[a-f0-9]{64}$/.test(sessionProof)) {
    response.status(400).json({ success: false, code: 'MEDIA_SESSION_INVALID', message: 'No se pudo autorizar la sesión multimedia.' });
    return;
  }
  try {
    const user = await withAuthorizationTimeout(() => verifyToken(match[1], true));
    await requireActiveAccount(user.uid);
    if (user.email_verified !== true) {
      response.status(403).json({ success: false, code: 'EMAIL_NOT_VERIFIED', message: 'Verifica tu correo para continuar.' });
      return;
    }
    await requireCompleteProfile(user.uid);
    await ensureRoomAccessible(roomId, user.uid);
    if (env.MEDIA_PROVIDER !== 'metered-peer') {
      response.status(403).json({ success: false, code: 'MEDIA_SESSION_NOT_OWNER', message: 'Esta pestaña no es propietaria de los medios de la sala.' });
      return;
    }
    if (hasCompetingMediaOwner(roomId, user.uid, sessionId)) {
      response.status(403).json({ success: false, code: 'MEDIA_SESSION_NOT_OWNER', message: 'Otra sesión tiene los medios de la sala.' });
      return;
    }
    const pendingRevocations = await authorizeMediaSessionLease({ roomId, uid: user.uid, sessionId, sessionProof,
      socketOwner: isCurrentMediaOwner(roomId, user.uid, sessionId) });
    for (const previousSessionId of pendingRevocations) {
      const revoked = await disconnectMeteredRoomSession(roomId, user.uid, previousSessionId);
      if (!revoked) throw new MeteredServiceError('METERED_REVOKE_FAILED');
    }
    await clearPendingMediaSessionRevocations(roomId, user.uid, sessionId, pendingRevocations);
    const token = await createMeteredRoomToken(roomId, user.uid, sessionId);
    response.setHeader('Cache-Control', 'no-store');
    response.json({ success: true, data: token });
  } catch (error) {
    if (error instanceof RoomChatError) {
      const status = error.code === 'ROOM_NOT_FOUND' ? 404 : error.code === 'ROOM_ACCESS_DENIED' ? 403 : 503;
      response.status(status).json({ success: false, code: error.code, message: 'No se pudo autorizar la sala.' });
      return;
    }
    if (error instanceof AccountAuthorizationError || error instanceof ProfileAuthorizationError) {
      const status = error.code === 'AUTHORIZATION_UNAVAILABLE' ? 503 : 403;
      response.status(status).json({ success: false, code: error.code, message: 'La cuenta no está autorizada para medios.' });
      return;
    }
    if (error instanceof MeteredServiceError) {
      response.status(503).json({ success: false, code: error.code, message: 'El servicio multimedia no está disponible.' });
      return;
    }
    if (error instanceof MediaSessionLeaseError) {
      response.status(error.code === 'MEDIA_SESSION_UNAVAILABLE' ? 503 : 403)
        .json({ success: false, code: error.code, message: 'La sesión multimedia no pudo validarse.' });
      return;
    }
    if (isTransientFirebaseAuthError(error)) {
      response.set('Retry-After', '3').status(503).json({ success: false, code: 'AUTHORIZATION_UNAVAILABLE', message: 'La autenticación no está disponible.' });
      return;
    }
    response.status(401).json({ success: false, code: 'AUTH_INVALID', message: 'La autenticación no es válida.' });
  }
});
