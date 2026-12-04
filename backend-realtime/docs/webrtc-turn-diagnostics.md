# Diagnóstico de TURN en producción

El gateway realtime carga `TURN_SERVER_URL`, `TURN_SERVER_USERNAME` y `TURN_SERVER_CREDENTIAL` cuando están configuradas en conjunto, y entrega esa configuración ICE al navegador. El gateway no retransmite el audio ni el video: los clientes contactan el servidor TURN directamente cuando necesitan una ruta relay.

## Verificación

1. Consulta `/health`. El objeto `webrtc` informa cantidades de servidores y esquemas TURN. `turnConfigured: true` confirma que el proceso cargó al menos una URL TURN; no comprueba conectividad ni autenticación contra el proveedor.
2. En el frontend, `event: "config"` confirma cuántas URLs TURN recibió el navegador.
3. En `event: "ice-stats"`, revisa los tipos de candidatos por participante. `relay` significa que se reunió un candidato mediante TURN. `host` y `srflx` corresponden a rutas locales y reflexivas.
4. Si el cliente recibió TURN pero no aparece `relay`, verifica en el proveedor la URL, protocolo/puerto y vigencia de las credenciales, además de la accesibilidad desde la red del cliente. No incluyas secretos en logs o reportes.
5. Si el estado de señalización queda en `have-local-offer` o faltan candidatos remotos, investiga también la entrega de oferta, respuesta y candidatos ICE por Socket.IO; es un problema distinto al acceso TURN.
