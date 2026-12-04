import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app } from './app';

describe('TeamSpeak realtime gateway', () => {
  it('responde con el health check en la ruta raíz', async () => {
    const response = await request(app).get('/');
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ success: true, status: 'ok' });
  });

  it('responde al health check', async () => {
    const response = await request(app).get('/health');
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ success: true, status: 'ok' });
    expect(response.body.webrtc).toEqual(expect.objectContaining({
      stunServerCount: expect.any(Number),
      turnServerCount: expect.any(Number),
      turnConfigured: expect.any(Boolean),
      turnSchemes: expect.any(Array),
    }));
  });

  it('publica su contrato HTTP OpenAPI', async () => {
    const response = await request(app).get('/api/openapi.json');
    expect(response.status).toBe(200);
    expect(response.body.info.title).toBe('TeamSpeak Realtime Gateway');
  });
});
