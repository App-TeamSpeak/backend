# TeamSpeak Backend

Backend del salón de estudio colaborativo en tiempo real.

## Servicios

- `backend-api`: API REST, autenticación Firebase, Firestore y Swagger.
- `backend-realtime`: Socket.IO, presencia, chat en tiempo real y señalización WebRTC.

## Servicios desplegados

- [API REST](https://teamspeak-backend-api.onrender.com)
- [Health API](https://teamspeak-backend-api.onrender.com/health)
- [Demo Sprint 0](https://teamspeak-backend-api.onrender.com/api/sprint0/demo)
- [Health Firestore](https://teamspeak-backend-api.onrender.com/health/firestore)
- [Swagger API](https://teamspeak-backend-api.onrender.com/api/docs)
- [OpenAPI API](https://teamspeak-backend-api.onrender.com/api/openapi.json)
- [Servidor realtime](https://teamspeak-backend-realtime.onrender.com)
- [Health realtime](https://teamspeak-backend-realtime.onrender.com/health)
- [Swagger realtime](https://teamspeak-backend-realtime.onrender.com/api/docs)
- [OpenAPI realtime](https://teamspeak-backend-realtime.onrender.com/api/openapi.json)

## Arquitectura sencilla

Cada servicio mantiene la misma separación por responsabilidades:

```text
src/
├── config/          # Variables de entorno y clientes externos
├── controllers/     # Entrada HTTP y coordinación de la respuesta
├── middleware/      # Autenticación y errores (solo backend-api)
├── routes/          # Enrutamiento HTTP
├── services/        # Lógica reutilizable e integraciones
├── validators/      # Validación de entradas (solo backend-api)
├── docs/            # Contratos OpenAPI/Swagger
└── app.ts/server.ts # Composición y arranque
```

La regla de trabajo es: las rutas no contienen lógica de negocio; los controladores
validan la entrada y delegan en servicios; los servicios acceden a Firebase o a
Socket.IO. La lógica de Firestore se agregará en `services/` cuando se implemente
cada historia.

## Desarrollo local

Cada servicio se instala y ejecuta de forma independiente:

```bash
cd backend-api
npm install
npm run dev
```

```bash
cd backend-realtime
npm install
npm run dev
```

La API publica Swagger en `/api/docs` y el contrato JSON en `/api/openapi.json`.
El gateway realtime publica los mismos endpoints para su health check y contrato.

## Ejecución local con Docker

Docker es la forma recomendada para validar localmente el mismo tipo de imagen que
se despliega en Render. Los archivos `.env` son locales y están ignorados por Git.
Si todavía no existen, créalos desde las plantillas:

```bash
cp backend-api/.env.example backend-api/.env
cp backend-realtime/.env.example backend-realtime/.env
```

Para la prueba básica de los contenedores, los archivos locales deben tener como
mínimo:

`backend-api/.env`:

```dotenv
NODE_ENV=production
PORT=10000
```

`backend-realtime/.env`:

```dotenv
NODE_ENV=production
PORT=10000
```

Construye las imágenes:

```bash
docker build -t teamspeak-backend-api:local ./backend-api
docker build -t teamspeak-backend-realtime:local ./backend-realtime
```

Levanta los servicios en puertos locales diferentes:

```bash
docker run --detach \
  --name teamspeak-backend-api-local \
  --env-file backend-api/.env \
  --publish 10000:10000 \
  teamspeak-backend-api:local

docker run --detach \
  --name teamspeak-backend-realtime-local \
  --env-file backend-realtime/.env \
  --publish 10001:10000 \
  teamspeak-backend-realtime:local
```

Verifica los servicios en:

- API: `http://localhost:10000/health`
- Swagger API: `http://localhost:10000/api/docs`
- OpenAPI API: `http://localhost:10000/api/openapi.json`
- Realtime: `http://localhost:10001/health`
- Swagger realtime: `http://localhost:10001/api/docs`

Para consultar los contenedores y sus logs:

```bash
docker ps
docker logs -f teamspeak-backend-api-local
docker logs -f teamspeak-backend-realtime-local
```

También puedes usar los comandos automatizados del repositorio:

```bash
make docker-build
make up
make ps
make logs
make down
```

`make up` construye y levanta API y Realtime con `docker-compose.yml`. La API
queda disponible en `http://localhost:10000` y Realtime en
`http://localhost:10001`.

Para detenerlos y eliminarlos cuando ya no se necesiten:

```bash
docker stop teamspeak-backend-api-local teamspeak-backend-realtime-local
docker rm teamspeak-backend-api-local teamspeak-backend-realtime-local
```

## Diagnóstico de cobertura y calidad

Antes de subir cambios, ejecuta las verificaciones de cada servicio:

```bash
cd backend-api
npm run lint
npm run test:coverage
npm run build
```

```bash
cd backend-realtime
npm run lint
npm run test:coverage
npm run build
```

Cada ejecución genera `coverage/lcov.info`. Estos reportes son temporales y están
ignorados por Git; el workflow de GitHub Actions los conserva como artefactos y los
entrega a SonarQube Cloud para calcular la cobertura del análisis.

También puedes ejecutar todo el diagnóstico de un servicio con:

```bash
npm run validate
```

Para comprobar la conexión real con Firestore sin crear ni eliminar datos, configura
las variables Firebase en `backend-api/.env` y ejecuta desde la raíz del backend:

```bash
make firestore-smoke
```

La prueba lista las colecciones existentes y falla si las credenciales, el proyecto
o los permisos de Firestore no están configurados correctamente. No ejecutes esta
prueba con credenciales dentro del repositorio.

La API también expone `GET /health/firestore`. Este endpoint realiza una consulta
real de solo lectura sobre `users`, sin devolver documentos privados, y responde
`firestore: connected` cuando la integración está disponible.

La evidencia de Sprint 0 se consulta mediante `GET /api/sprint0/demo`, que lee el
documento `sprint_prueba/verificacion_sprint0` y devuelve sus campos reales dentro
de `data`. Esta ruta es pública para facilitar la verificación del despliegue;
responde `404` si el documento no existe y `503` si Firestore no está disponible.
Para desplegar las reglas que bloquean el acceso directo desde clientes Firebase,
usa Firebase CLI desde la carpeta `backend`:

```bash
firebase deploy --only firestore:rules
```

No ejecutes ese despliegue sin revisar antes el proyecto Firebase seleccionado.

El análisis de SonarCloud espera el resultado del Quality Gate y falla el workflow
cuando no se cumple. La política recomendada para configurar en SonarCloud está en
`docs/sonar-quality-policy.md`.

## Variables principales

Configura en cada servicio:

```dotenv
NODE_ENV=
PORT=
CORS_ORIGINS=
FIREBASE_PROJECT_ID=
FIREBASE_CLIENT_EMAIL=
FIREBASE_PRIVATE_KEY=
```

No guardes credenciales Firebase ni claves TURN en el repositorio.

## Integración Sprint 0 con el frontend

Clona `frontend` y `backend` en el mismo directorio padre. En este repositorio:

```bash
cp .env.example .env
cp backend-api/.env.example backend-api/.env
cp backend-realtime/.env.example backend-realtime/.env
# Completa las tres variables FIREBASE_* en backend-api/.env con valores reales locales.
docker compose up --build
```

Compose carga explícitamente los archivos locales de cada servicio. Esto es
necesario: `dotenv` dentro de la imagen no lee el archivo del equipo anfitrión.
El `.env` de la raíz configura URLs de build y CORS; las credenciales pertenecen
a los archivos de cada servicio y no se versionan ni se pasan a Vite.

La API responde `Cache-Control: no-store` en `/api/sprint0/demo` para que recargar
el frontend o pulsar Actualizar vuelva a consultar Firestore. Solo debe haber
campos públicos de demostración en `sprint_prueba/verificacion_sprint0` porque el
endpoint es público. El health check de proceso no demuestra acceso a Firestore:
verifica también `/health/firestore` y `/api/sprint0/demo`.

En Render conserva el despliegue Docker y configura las tres variables
`FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` y el origen
Vercel exacto en `CORS_ORIGINS`. La clave admite saltos de línea escapados.
Los PR de esta entrega no se fusionan ni despliegan automáticamente por esta tarea.

### Códigos cortos de sala (AAA-000)

Las respuestas de salas incluyen `roomCode` (por ejemplo, `CTK-123`). El campo
`roomId` sigue siendo la referencia interna estable de Firestore y Realtime.
Los endpoints REST de salas aceptan el código corto sin distinguir mayúsculas,
además de los identificadores anteriores. Una invitación sigue requiriendo
una cuenta activa, verificada y con perfil completo; el código no es una
contraseña ni una autorización por sí solo.

La creación y la asignación de códigos antiguos reservan el código en
`roomCodes/{roomCode}` en la misma transacción. No se reutilizan códigos de salas
eliminadas: un enlace viejo no debe llevar a otra sala. Los códigos se asignan
automáticamente en las respuestas autorizadas de crear, listar, abrir, editar
o unirse a salas; no se copian ni renombran documentos o subcolecciones.
Los intentos de ingreso por código están limitados a 30 por minuto por cuenta
en cada instancia API; para escalado horizontal se recomienda un limitador
distribuido adicional.

Para completar anticipadamente la migración de todas las salas antiguas,
desplegar primero la API y ejecutar desde su entorno administrativo (con las
credenciales Firebase ya configuradas y el proyecto esperado explícito):

```sh
cd backend-api
npm run build
npm run rooms:backfill-codes -- --project=PROYECTO_FIREBASE --dry-run
npm run rooms:backfill-codes -- --project=PROYECTO_FIREBASE --apply
npm run rooms:backfill-codes -- --project=PROYECTO_FIREBASE --dry-run
```

La última ejecución debe indicar cero pendientes. La operación es idempotente,
paginada y no cambia los IDs, miembros, mensajes, presencia ni fechas de
actividad. Puede reanudarse tras un fallo. Desplegar después el frontend:
las versiones anteriores de frontend siguen funcionando con `roomId` y
las nuevas muestran y copian `roomCode`.
