import type { Socket } from 'socket.io';

export const messages = {
  AUTHORIZATION_BUSY: 'Hay demasiadas autorizaciones pendientes. Inténtalo más tarde.',
  AUTH_REQUIRED: 'Se requiere autenticación.',
  PROFILE_INCOMPLETE: 'Completa tu perfil y selecciona un username antes de acceder.',
  PROFILE_INCONSISTENT: 'El perfil requiere revisión.',
  EMAIL_NOT_VERIFIED: 'Verifica tu correo y actualiza el ID token para acceder.',
  AUTH_INVALID: 'La autenticación no es válida.',
  ACCOUNT_UNAVAILABLE: 'La cuenta no puede realizar esta operación.',
  AUTHORIZATION_UNAVAILABLE: 'No se pudo comprobar la autorización.',
  ROOM_ID_REQUIRED: 'roomId es obligatorio.',
  ROOM_ID_INVALID: 'Ingresa un identificador de sala válido.',
  ROOM_NOT_FOUND: 'La sala no existe.',
  ROOM_ACCESS_DENIED: 'No tienes acceso a esta sala.',
  MESSAGE_INVALID: 'El mensaje no es válido.',
  EVENT_FAILED: 'No se pudo completar el evento.',
};

export type Code = keyof typeof messages;
export type Ack = (result: { ok: boolean; error?: { code: Code; message: string } }) => void;
export type ProtectedEventHandler = (
  payload: unknown,
  allowed: () => boolean,
  ack: Ack | undefined,
  receivedRoomGeneration: number | undefined,
  receivedRevision: number,
  receivedRevocationEpoch: number,
) => void | Promise<void>;
export type ProtectEvent = (event: string, handler: ProtectedEventHandler, nextRevision?: () => number) => void;

export const field = (payload: unknown, key: string): unknown =>
  typeof payload === 'object' && payload !== null && !Array.isArray(payload)
    ? (payload as Record<string, unknown>)[key]
    : undefined;

export function report(socket: Socket, code: Code, ack?: Ack, scope: 'connection' | 'request' = 'connection') {
  const error = { code, message: messages[code] };
  if (scope === 'connection' || !ack) socket.emit('error:message', error);
  ack?.({ ok: false, error });
}
