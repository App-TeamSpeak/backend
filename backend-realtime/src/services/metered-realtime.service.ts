import { createHmac, createHash } from 'node:crypto';
import { env } from '../config/env';

const endpoint = 'https://rms.metered.ca/v1';
export const meteredTokenLifetimeSeconds = 300;

export class MeteredServiceError extends Error {
  constructor(public readonly code: 'METERED_UNAVAILABLE' | 'METERED_REVOKE_FAILED') {
    super(code);
    this.name = 'MeteredServiceError';
  }
}

export function meteredChannelForRoom(roomId: string): string {
  return `ts_room_${createHash('sha256').update(roomId).digest('hex')}`;
}

export function meteredPeerIdForSession(roomId: string, uid: string, sessionId: string): string {
  const scope = JSON.stringify([roomId, uid, sessionId]);
  const id = createHmac('sha256', env.METERED_REALTIME_KEY_SECRET!).update(scope).digest('base64url');
  return `ts_${id}`;
}

export async function createMeteredRoomToken(roomId: string, uid: string, sessionId: string) {
  const keyId = env.METERED_REALTIME_KEY_ID;
  const secret = env.METERED_REALTIME_KEY_SECRET;
  if (!keyId || !secret || env.MEDIA_PROVIDER !== 'metered-peer') throw new MeteredServiceError('METERED_UNAVAILABLE');
  const channel = meteredChannelForRoom(roomId);
  let response: Response;
  try {
    response = await fetch(`${endpoint}/tokens`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${keyId}:${secret}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        peerId: meteredPeerIdForSession(roomId, uid, sessionId),
        channels: [channel],
        permissions: ['publish', 'subscribe', 'presence', 'send'],
        expiresInSec: meteredTokenLifetimeSeconds,
        peerMetadata: { userId: uid },
      }),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new MeteredServiceError('METERED_UNAVAILABLE');
  }
  if (!response.ok) throw new MeteredServiceError('METERED_UNAVAILABLE');
  const body: unknown = await response.json().catch(() => null);
  if (!body || typeof body !== 'object' || !('token' in body) || typeof body.token !== 'string' || !body.token) {
    throw new MeteredServiceError('METERED_UNAVAILABLE');
  }
  return { token: body.token, channel, expiresInSeconds: meteredTokenLifetimeSeconds };
}

/** Metered's admin peer delete closes all sockets for this room-scoped identity. */
export async function disconnectMeteredRoomSession(roomId: string, uid: string, sessionId: string): Promise<boolean> {
  if (env.MEDIA_PROVIDER !== 'metered-peer' || !env.METERED_REALTIME_KEY_ID || !env.METERED_REALTIME_KEY_SECRET) return false;
  const peerId = meteredPeerIdForSession(roomId, uid, sessionId);
  try {
    const response = await fetch(`${endpoint}/peers/${encodeURIComponent(peerId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${env.METERED_REALTIME_KEY_ID}:${env.METERED_REALTIME_KEY_SECRET}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok && response.status !== 404) throw new MeteredServiceError('METERED_REVOKE_FAILED');
    return true;
  } catch (error) {
    console.error('[Metered] No se pudo cerrar una sesión multimedia revocada.', {
      code: error instanceof MeteredServiceError ? error.code : 'METERED_REVOKE_FAILED',
    });
    return false;
  }
}
