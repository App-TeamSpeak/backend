import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app, setApiAcceptingRequests } from './app';
import { env } from './config/env';

describe('TeamSpeak API base', () => {
  it('responde con el health check en la ruta raíz', async () => {
    const response = await request(app).get('/');
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ success: true, status: 'ok' });
  });

  it('responde al health check', async () => {
    const response = await request(app).get('/health');
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ success: true, status: 'ok' });
  });

  it('preserva CORS y distingue la indisponibilidad temporal durante el apagado', async () => {
    const origin = env.CORS_ORIGINS[0] ?? 'https://teamspeak-app.vercel.app';
    setApiAcceptingRequests(false);
    try {
      const preflight = await request(app).options('/api/users/me')
        .set('Origin', origin).set('Access-Control-Request-Method', 'GET')
        .set('Access-Control-Request-Headers', 'authorization');
      expect(preflight.status).toBe(204);
      expect(preflight.headers['access-control-allow-origin']).toBe(origin);
      expect(preflight.headers['access-control-max-age']).toBe('300');
      const response = await request(app).get('/api/users/me').set('Origin', origin);
      expect(response.status).toBe(503);
      expect(response.headers['access-control-allow-origin']).toBe(origin);
      expect(response.headers['access-control-expose-headers']).toContain('Retry-After');
      expect(response.headers['retry-after']).toBe('3');
      expect(response.body.code).toBe('SERVER_STOPPED');
      expect((await request(app).get('/health')).status).toBe(503);
    } finally {
      setApiAcceptingRequests(true);
    }
  });

  it('publica el contrato OpenAPI', async () => {
    const response = await request(app).get('/api/openapi.json');
    expect(response.status).toBe(200);
    expect(response.body.info.title).toBe('TeamSpeak Study Room API');
    expect(response.body.paths['/api/rooms']).toBeDefined();
    expect(response.body.paths['/api/rooms/{roomId}/participants']).toBeDefined();
  });

  it('protege las rutas privadas antes de acceder al servicio Firebase', async () => {
    const response = await request(app).get('/api/rooms');
    expect(response.status).toBe(401);
    expect(response.body.code).toBe('AUTH_REQUIRED');
  });
});
