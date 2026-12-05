import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { mediaProviderRouter } from './media-provider.routes';

describe('safe media provider diagnostic', () => {
  it('reports only the selected provider and readiness without credentials', async () => {
    const app = express();
    app.use('/api/media', mediaProviderRouter);
    const response = await request(app).get('/api/media/provider').expect(200);
    expect(response.body.data).toMatchObject({ provider: expect.stringMatching(/^(legacy|metered-peer)$/), ready: true });
    expect(JSON.stringify(response.body)).not.toMatch(/SECRET|KEY_ID|fixture-secret/i);
    expect(response.headers['cache-control']).toBe('no-store');
  });
});
