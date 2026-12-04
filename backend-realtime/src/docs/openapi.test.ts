import { describe, expect, it } from 'vitest';
import { openapi } from './openapi';

describe('Socket.IO event documentation', () => {
  const contract = openapi['x-socketio-events'];
  type Schema = { properties?: Record<string, Schema>; maxLength?: number } | null;
  type ClientEvent = { event: string; payload: Schema };
  const inbound = new Map<string, ClientEvent>(contract.clientToServer.map((event) => [event.event, event as ClientEvent]));
  const outbound = new Set(contract.serverToClient.map((event) => event.event));
  const property = (event: string, name: string): Exclude<Schema, null> | undefined =>
    inbound.get(event)?.payload?.properties?.[name] ?? undefined;

  it('documents every client event handled by the gateway', () => {
    expect([...inbound.keys()]).toEqual(expect.arrayContaining([
      'room:join', 'room:leave', 'chat:send', 'webrtc:offer', 'webrtc:answer',
      'webrtc:ice-candidate', 'webrtc:ice-restart-request', 'media:state', 'screen:state',
    ]));
  });

  it('records validation limits and independent media state payloads', () => {
    expect(property('webrtc:offer', 'description')?.properties?.sdp?.maxLength).toBe(262144);
    expect(property('webrtc:ice-candidate', 'candidate')?.properties?.candidate?.maxLength).toBe(4096);
    expect(property('media:state', 'camera')).toBeDefined();
    expect(property('media:state', 'microphone')).toBeDefined();
    expect(property('media:state', 'sharing')).toBeUndefined();
    expect(property('screen:state', 'sharing')).toBeDefined();
    expect(property('screen:state', 'camera')).toBeUndefined();
  });

  it('documents the gateway events received by clients', () => {
    expect([...outbound]).toEqual(expect.arrayContaining([
      'room:joined', 'webrtc:config', 'room:updated', 'room:participant-joined',
      'room:participant-left', 'room:access-revoked', 'chat:message', 'media:state',
      'screen:state', 'error:message', 'webrtc:offer', 'webrtc:answer',
      'webrtc:ice-candidate', 'webrtc:ice-restart-request',
    ]));
  });
});
