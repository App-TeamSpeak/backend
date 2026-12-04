export const openapi = {
  openapi: '3.0.3',
  info: {
    title: 'TeamSpeak Realtime Gateway',
    version: '0.1.0',
    description: 'Health check HTTP del gateway y referencia de eventos Socket.IO/WebRTC. Eventos Socket.IO: room:join ({ roomId }) recorta y valida roomId y revalida acceso en Firestore en cada ingreso/reingreso; room:leave (); chat:send ({ text }) recorta y valida entre 1 y 2000 caracteres, usa el UID autenticado y la sala activa al recibir el evento, y emite chat:message solo a esa sala tras persistir; webrtc:offer/answer/ice-candidate/ice-restart-request, media:state y screen:state retransmiten solo en sala activa. room:joined devuelve los participantes y webrtc:config envía iceServers STUN/TURN al socket autenticado al unirse. Eventos emitidos al cliente: room:joined ({ roomId, participants }) con los UID únicos presentes, room:updated ({ roomId, name }) cuando cambia el nombre, room:participant-joined ({ userId }), room:participant-left ({ userId }), chat:message ({ messageId, authorId, text, createdAt }), room:access-revoked ({ roomId, code: "ROOM_NOT_FOUND" | "ROOM_ACCESS_DENIED" }) cuando la sala se elimina o se revoca la membresía en vivo, y error:message ({ code, message }).',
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
} as const;
