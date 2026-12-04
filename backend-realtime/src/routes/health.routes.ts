import { Router, type RequestHandler } from 'express';
import { getWebRtcIceServerStatus } from '../config/env';

export const healthRouter = Router();

const healthHandler: RequestHandler = (_request, response) => {
  response.json({
    success: true,
    service: 'teamspeak-backend-realtime',
    status: 'ok',
    webrtc: getWebRtcIceServerStatus(),
  });
};

healthRouter.get('/', healthHandler);
healthRouter.get('/health', healthHandler);
