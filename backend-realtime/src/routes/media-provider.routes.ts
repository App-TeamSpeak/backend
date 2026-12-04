import { Router } from 'express';
import { env } from '../config/env';

export const mediaProviderRouter = Router();

mediaProviderRouter.get('/provider', (_request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.json({ success: true, data: { provider: env.MEDIA_PROVIDER, ready: true } });
});
