# Plan y resultados de pruebas de backend — Sprint 4

Fecha del registro: 2026-11-30. Alcance: S4-C06 (señalización/configuración ICE del gateway) y S4-C07 (infraestructura y documentación backend).

## Diagnóstico

Realtime autentica el socket con Firebase, vuelve a autorizar los eventos protegidos y valida acceso a la sala antes de admitir `room:join`. `webrtc:offer`, `webrtc:answer` y `webrtc:ice-candidate` son retransmitidos como payload opaco a los otros sockets de la sala activa; el gateway asigna `fromUserId` desde la identidad verificada. La entrada/salida de los últimos sockets de un UID se publica con `room:participant-joined` y `room:participant-left`.

El PR #30 agrega `webrtc:config` y la configuración STUN/TURN del servidor. La validación automatizada del gateway no crea `RTCPeerConnection`: las pruebas sintéticas miden señalización Socket.IO, no conectividad P2P, audio/video, NAT traversal ni uso real de TURN. El frontend actual no crea conexiones peer ni consume `webrtc:config`; por ello la rúbrica de conexión estable con cuatro personas/redes sigue pendiente de la implementación frontend y pruebas manuales reales.

## Resultados automatizados

Ejecución local del 2026-11-30:

```text
pnpm exec tsc -p tsconfig.json --noEmit
Resultado: correcto

pnpm exec tsc -p tsconfig.json
Resultado: correcto

docker compose config --quiet
Resultado: correcto; valida la configuración sin iniciar servicios.

pnpm exec vitest run --coverage
Test Files  12 passed (12)
Tests       221 passed (221)
Cobertura global: 95.08% statements/lines, 88.80% branches, 95.12% functions.
env.ts: 100% statements/branches/functions; socket.ts: 96.07% statements/lines.
```

Los tests usan el cliente WebSocket Socket.IO propio y servicios Firebase simulados. No son evidencia de conectividad con Firebase/Render, calidad multimedia ni redes externas.

| ID / criterio | Precondición y entrada | Dado / Cuando / Entonces | Esperado | Observado / métrica | Estado / evidencia |
| --- | --- | --- | --- | --- | --- |
| BE-01 / S4-C06 | Dos usuarios autenticados en una sala; SDP offer sintética | Dado el emisor y peer en la misma sala, cuando se emite `webrtc:offer`, entonces el peer recibe el payload y UID autenticado | Relay opaco al peer; sin eco al emisor | Payload conservado; no se miden tiempos WebRTC | Aprobado; `socket.test.ts` |
| BE-02 / S4-C06 | Dos usuarios autenticados en una sala; SDP answer sintética | Dado el emisor y peer en la misma sala, cuando se emite `webrtc:answer`, entonces el peer recibe la respuesta | Relay opaco al peer; sin eco al emisor | Payload conservado; no se miden tiempos WebRTC | Aprobado; `socket.test.ts` |
| BE-03 / S4-C06 | Dos usuarios autenticados en una sala; candidato ICE sintético | Dado el emisor y peer en la misma sala, cuando se emite `webrtc:ice-candidate`, entonces el peer recibe el candidato | Relay opaco al peer; sin eco al emisor | Payload conservado; no se miden tiempos WebRTC | Aprobado; `socket.test.ts` |
| BE-04 / S4-C06 | Dos sockets autenticados; offer y answer sintéticas | Dada una sala compartida, cuando Alice envía offer y Bob responde, entonces ambos reciben la señal del otro | Flujo bidireccional de señalización | Sin `RTCPeerConnection` ni medios | Aprobado, solo señalización; `socket.test.ts` |
| BE-05 / S4-C06 | Cuatro sockets autenticados; una offer sintética | Dada una sala con cuatro sockets, cuando Alice envía offer, entonces los otros tres la reciben | Fan-out solo dentro de la sala; no se afirma malla P2P | 3 entregas de señal por 4 sockets | Aprobado, solo fan-out; `socket.test.ts` |
| BE-06 / S4-C06 | Cuatro dispositivos con Wi-Fi y datos móviles | Dadas cuatro sesiones publicadas, cuando se habilitan medios, entonces todos se conectan y transmiten | Conexión entre redes reales | Pendiente hasta que frontend implemente WebRTC; sin métricas | Pendiente manual |
| BE-07 / S4-C06 | Cuatro dispositivos reales conectados | Dada una llamada publicada, cuando se mantiene 10 minutos, entonces no hay desconexiones inesperadas | Sesión estable de 10 min | RTT/jitter/pérdida/FPS no disponibles todavía | Pendiente manual; requiere frontend y redes reales |
| BE-08 / S4-C06 | Miembros existentes y un usuario que reingresa con nuevo socket | Dada una sala activa, cuando ingresa el último participante, entonces recibe el directorio vigente | Snapshot con todos los UID únicos y configuración ICE | Orden observado: Alice, Carol y luego Bob reingresa | Aprobado; `socket.test.ts` |
| BE-09 / S4-C06 | Tres sockets en una sala; uno sale explícitamente | Dada la sala activa, cuando Bob sale, entonces Alice y Carol continúan intercambiando señal | No se afecta la señalización de los restantes; se anuncia salida | Carol recibe candidato sintético de Alice | Aprobado, solo señalización; `socket.test.ts` |
| BE-10 / S4-C06 | Un dispositivo con llamada activa | Dada una llamada real, cuando se interrumpe Internet y se restaura, entonces la sesión se recupera | Reconexión real en ≤10 s como meta interna | WebSocket local no equivale a desconexión de datos móviles | Pendiente manual |
| BE-11 / S4-C06 | Usuario presente; conexión WebSocket cerrada y nuevo socket con mismo UID | Dado que se cierra la conexión, cuando el usuario reingresa, entonces recupera presencia y config ICE | Directorio actual, config enviada y señales disponibles | Reconexión de transporte simulada | Aprobado, simulación; `socket.test.ts` |
| BE-12 / S4-C06 | Schema con STUN omitido o personalizado | Dada la configuración, cuando se construye `iceServers`, entonces se incluye default STUN o el URL definido | Config ICE correcta | Config validada; alcance de red no medido | Aprobado, solo configuración; `env.test.ts` |
| BE-13 / S4-C06 | TURN ausente, completo o parcial; credenciales sintéticas | Dada una configuración, cuando se valida, entonces TURN completo se incluye y parcial se rechaza | Parser y contrato correctos; relay real requiere frontend | No se ejecutó allocation TURN | Configuración aprobada; relay pendiente; `env.test.ts` |
| BE-14 / S4-C06 | Emisor/peer en sala A y outsider en sala B; payload offer/answer/candidate | Dadas dos salas, cuando se emite cada señal, entonces solo la recibe el peer de A | No hay eco ni fuga entre salas | 3 tipos de señal verificados | Aprobado; `socket.test.ts` |
| BE-15 / S4-C06 | Socket/evento sin autorización activa | Dado un evento protegido, cuando falla la autorización, entonces no se retransmite | Rechazo controlado; ningún broadcast | Payload RTC es opaco; no existe esquema inválido establecido | Aprobado para autorización; `socket.test.ts` |
| BE-16 / S4-C06 | Usuario entra, sale y reingresa; conexiones duplicadas posibles | Dada una secuencia repetida de join/leave/disconnect, cuando termina, entonces no hay membresía residual ni evento de salida duplicado | Limpieza y presencia consistentes | Validado con suite Socket.IO existente y escenario de reconexión | Aprobado; `socket.test.ts` |

## Verificación S4-C07

| ID | Precondición / entrada | Cuando | Esperado | Observado | Estado / evidencia |
| --- | --- | --- | --- | --- | --- |
| INF-01 | URL del servicio Realtime y cuenta Render del equipo | Consultar deployment y `/health` | Deployment Live y health disponible | No consultado en esta ejecución | Pendiente manual |
| INF-02 | URL Vercel del frontend | Abrir la aplicación publicada | Frontend disponible con la versión prevista | WebRTC FE aún no está implementado | Pendiente manual |
| INF-03 | Docker instalado; contexto `backend-realtime` | Ejecutar build del Dockerfile | Imagen compila sin errores | No se ejecutó build Docker local; CI del PR lo comprobará | Pendiente CI |
| INF-04 | Docker instalado; contexto frontend | Ejecutar build del Dockerfile FE | Imagen compila sin errores | Fuera del scope del código backend | Pendiente CI |
| INF-05 | Compose y archivos `.env` locales ya existentes | Ejecutar `docker compose config --quiet` y luego, con entorno revisado, levantar servicios | Config valida; servicios healthy | Validación silenciosa pasó; no se levantaron servicios | Config aprobada; arranque pendiente |
| INF-06 | Variables vacías, completas y parciales; no incluir secretos en fixtures | Validar schema y revisar Render sin revelar valores | TURN ausente/completo válido; parcial rechazado; secretos no versionados | 9 tests de schema pasaron; dashboard Render no inspeccionado | Parser aprobado; Render pendiente |
| INF-07 | Realtime/API desplegados | Abrir `/api/openapi.json` y `/api/docs` | Contrato HTTP responde; rutas documentadas | Suite local pasó; endpoint público no verificado | Local aprobado; producción pendiente |
| INF-08 | README del gateway | Revisar emisor, receptor, payload y fallos de eventos Socket.IO | Contrato de señalización separado de Swagger HTTP | Tabla y límites documentados | Aprobado documental; README |
| INF-09 | Llamada real publicada y acceso a logs/consola | Observar durante las pruebas | Cero errores inesperados | No hay llamada real WebRTC | Pendiente manual |
| INF-10 | Código fuente frontend | Buscar SDK/imports/lecturas Firestore | El navegador no lee Firestore directamente | No se encontraron imports/lecturas Firestore en `frontend/src` | Aprobado por inspección estática |

### Límites y siguientes pasos

- La rúbrica no impone umbrales numéricos de RTT, jitter, pérdida, FPS o bitrate. Los objetivos sugeridos en la propuesta son metas internas y no se reportan como resultados.
- No se generaron CSV, gráficas ni estadísticas `getStats()`: requieren `RTCPeerConnection` y medios reales, todavía ausentes del frontend.
- Para completar evidencia S4-C06, implementar primero WebRTC en frontend; luego ejecutar tres sesiones de 10 minutos con cuatro dispositivos y redes distintas, guardar exportaciones verificables y rellenar los estados/resultados pendientes de esta matriz.
- Antes de declarar S4-C07 completo, confirmar Render/Vercel, configuración TURN en el despliegue, Swagger, logs y Compose con un entorno autorizado y sin volcar secretos.
