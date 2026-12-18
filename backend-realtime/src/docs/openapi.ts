export const openapi = {
  openapi: '3.0.3',
  info: {
    title: 'TeamSpeak Realtime Gateway',
    version: '0.1.0',
    description: 'Health check HTTP del gateway. Los contratos de autenticación, payloads, acknowledgements y eventos Socket.IO están publicados en la extensión x-socketio-events del documento OpenAPI. La señalización WebRTC se retransmite a los sockets conectados del UID destino dentro de la sala activa.',
  },
  paths: {
    '/': {
      get: {
        summary: 'Comprueba que el gateway responde en la ruta raíz',
        responses: { 200: { description: 'Servicio disponible' } },
      },
    },
    '/health': {
      get: {
        summary: 'Comprueba el gateway y expone un resumen seguro de la configuración ICE',
        responses: { 200: { description: 'Servicio disponible; incluye cantidad de servidores STUN/TURN y esquemas TURN, nunca hosts ni credenciales' } },
      },
    },
  },
  'x-socketio-events': {
    authentication: {
      handshake: 'El cliente envía el Firebase ID token como auth.token; se exige cuenta activa, correo verificado y perfil completo.',
    },
    acknowledgement: {
      success: { ok: true },
      failure: { ok: false, error: { code: 'EVENT_ERROR', message: 'Descripción legible del error.' } },
      note: 'El callback es opcional. Los errores también se emiten como error:message { code, message }.',
    },
    clientToServer: [
      {
        event: 'room:join',
        authorization: 'Socket autenticado; revalida la membresía de sala en cada ingreso.',
        payload: { type: 'object', required: ['roomId'], properties: { roomId: { type: 'string', minLength: 1, maxLength: 128, description: 'Se recorta; rechaza separadores / y segmentos reservados.' } } },
        result: ['room:joined', 'webrtc:config'],
      },
      { event: 'room:leave', authorization: 'Socket autenticado.', payload: null },
      {
        event: 'chat:send',
        authorization: 'Socket autenticado con membresía activa; persiste antes de emitir.',
        payload: { type: 'object', required: ['text'], properties: { text: { type: 'string', minLength: 1, maxLength: 2000, description: 'Se recortan espacios exteriores.' } } },
        result: ['chat:message'],
      },
      {
        event: 'webrtc:offer',
        authorization: 'Socket autenticado dentro de una sala activa; retransmite a todos los sockets conectados del UID destino en esa sala.',
        payload: { type: 'object', required: ['toUserId', 'description'], properties: { toUserId: { type: 'string', minLength: 1, maxLength: 128 }, description: { type: 'object', required: ['type', 'sdp'], properties: { type: { type: 'string', enum: ['offer'] }, sdp: { type: 'string', minLength: 1, maxLength: 262144 } } } } },
      },
      {
        event: 'webrtc:answer',
        authorization: 'Igual a webrtc:offer.',
        payload: { type: 'object', required: ['toUserId', 'description'], properties: { toUserId: { type: 'string', minLength: 1, maxLength: 128 }, description: { type: 'object', required: ['type', 'sdp'], properties: { type: { type: 'string', enum: ['answer'] }, sdp: { type: 'string', minLength: 1, maxLength: 262144 } } } } },
      },
      {
        event: 'webrtc:ice-candidate',
        authorization: 'Socket autenticado dentro de una sala activa; retransmite a todos los sockets del UID destino en esa sala.',
        payload: { type: 'object', required: ['toUserId', 'candidate'], properties: { toUserId: { type: 'string', minLength: 1, maxLength: 128 }, candidate: { type: 'object', required: ['candidate'], properties: { candidate: { type: 'string', maxLength: 4096 }, sdpMid: { type: 'string', nullable: true, maxLength: 256 }, sdpMLineIndex: { type: 'integer', minimum: 0, nullable: true }, usernameFragment: { type: 'string', nullable: true, maxLength: 256 } } } } },
      },
      {
        event: 'webrtc:ice-restart-request',
        authorization: 'Socket autenticado dentro de una sala activa; retransmite a todos los sockets del UID destino en esa sala.',
        payload: { type: 'object', required: ['toUserId'], properties: { toUserId: { type: 'string', minLength: 1, maxLength: 128 } }, description: 'No acepta description ni candidate.' },
      },
      {
        event: 'media:state',
        authorization: 'Socket autenticado con membresía y generación vigentes.',
        payload: { type: 'object', required: ['microphone', 'camera'], properties: { microphone: { type: 'boolean' }, camera: { type: 'boolean' } } },
        result: ['media:state'],
      },
      {
        event: 'screen:state',
        authorization: 'Socket autenticado con membresía y generación vigentes.',
        payload: { type: 'object', required: ['sharing'], properties: { sharing: { type: 'boolean' } } },
        result: ['screen:state'],
      },
    ],
    serverToClient: [
      { event: 'room:joined', payload: { type: 'object', required: ['roomId', 'participants', 'participantNames'], properties: { roomId: { type: 'string' }, participants: { type: 'array', items: { type: 'string' } }, participantNames: { type: 'object', additionalProperties: { type: 'string', nullable: true } } } } },
      { event: 'room:media-snapshot', payload: { type: 'object', required: ['roomId', 'sessions', 'participantNames', 'media', 'revision', 'selfSessionId'], description: 'Presencia autorizada con nombres de cuenta verificados durante la autenticación; revisión monotónica por socket.', properties: { roomId: { type: 'string' }, sessions: { type: 'object', additionalProperties: { type: 'string' } }, participantNames: { type: 'object', additionalProperties: { type: 'string', nullable: true } }, media: { type: 'object', additionalProperties: { type: 'object', properties: { microphone: { type: 'boolean' }, camera: { type: 'boolean' }, sharing: { type: 'boolean' } } } }, revision: { type: 'integer' }, selfSessionId: { type: 'string' } } } },
      { event: 'webrtc:config', payload: { type: 'object', required: ['iceServers'], description: 'Se envía solo al socket autenticado tras cada ingreso/reingreso. Con TURN_KEY_ID y TURN_KEY_API_TOKEN, el backend genera credenciales Cloudflare temporales de una hora; las claves nunca salen del backend.', properties: { iceServers: { type: 'array', items: { type: 'object', required: ['urls'], properties: { urls: { oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] }, username: { type: 'string', description: 'Usuario TURN temporal.' }, credential: { type: 'string', description: 'Contraseña TURN temporal; no es la clave Cloudflare.' } } } } } } },
      { event: 'room:updated', payload: { type: 'object', required: ['roomId', 'name'], properties: { roomId: { type: 'string' }, name: { type: 'string' } } } },
      { event: 'room:participant-joined', payload: { type: 'object', required: ['userId'], properties: { userId: { type: 'string' }, authorName: { type: 'string', nullable: true } } } },
      { event: 'room:participant-left', payload: { type: 'object', required: ['userId'], properties: { userId: { type: 'string' } } } },
      { event: 'room:access-revoked', payload: { type: 'object', required: ['roomId', 'code'], properties: { roomId: { type: 'string' }, code: { type: 'string', enum: ['ROOM_NOT_FOUND', 'ROOM_ACCESS_DENIED'] } } } },
      { event: 'chat:message', payload: { type: 'object', required: ['messageId', 'authorId', 'text', 'createdAt', 'authorName'], description: 'Mensaje persistido y retransmitido a la sala activa.', properties: { messageId: { type: 'string' }, authorId: { type: 'string' }, text: { type: 'string' }, createdAt: { type: 'string', format: 'date-time' }, authorName: { type: 'string', nullable: true } } } },
      { event: 'media:state', payload: { type: 'object', required: ['fromUserId', 'payload'], properties: { fromUserId: { type: 'string' }, payload: { type: 'object', required: ['microphone', 'camera'], properties: { microphone: { type: 'boolean' }, camera: { type: 'boolean' } } } } } },
      { event: 'screen:state', payload: { type: 'object', required: ['fromUserId', 'payload'], properties: { fromUserId: { type: 'string' }, payload: { type: 'object', required: ['sharing'], properties: { sharing: { type: 'boolean' } } } } } },
      { event: 'error:message', payload: { type: 'object', required: ['code', 'message'], properties: { code: { type: 'string' }, message: { type: 'string' } } } },
      { event: 'webrtc:offer', payload: { type: 'object', required: ['fromUserId', 'payload'], description: 'La señal original se envuelve con el UID autenticado del emisor.' } },
      { event: 'webrtc:answer', payload: { type: 'object', required: ['fromUserId', 'payload'], description: 'La señal original se envuelve con el UID autenticado del emisor.' } },
      { event: 'webrtc:ice-candidate', payload: { type: 'object', required: ['fromUserId', 'payload'], description: 'La señal original se envuelve con el UID autenticado del emisor.' } },
      { event: 'webrtc:ice-restart-request', payload: { type: 'object', required: ['fromUserId', 'payload'], description: 'La señal original se envuelve con el UID autenticado del emisor.' } },
    ],
  },
} as const;
