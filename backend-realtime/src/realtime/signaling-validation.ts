function field(payload: unknown, key: string): unknown {
  return typeof payload === 'object' && payload !== null && !Array.isArray(payload)
    ? (payload as Record<string, unknown>)[key]
    : undefined;
}

export function isValidSignal(event: string, payload: unknown): boolean {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
  const toUserId = field(payload, 'toUserId');
  if (typeof toUserId !== 'string' || !toUserId || toUserId.length > 128) return false;
  if (event === 'webrtc:ice-restart-request') return field(payload, 'description') === undefined && field(payload, 'candidate') === undefined;
  if (event === 'webrtc:offer' || event === 'webrtc:answer') {
    const description = field(payload, 'description');
    const expectedType = event === 'webrtc:offer' ? 'offer' : 'answer';
    const sdp = field(description, 'sdp');
    return field(description, 'type') === expectedType && typeof sdp === 'string' && sdp.length > 0 && sdp.length <= 262_144;
  }
  if (event === 'webrtc:ice-candidate') {
    const candidate = field(payload, 'candidate');
    const value = field(candidate, 'candidate');
    const mid = field(candidate, 'sdpMid');
    const line = field(candidate, 'sdpMLineIndex');
    const fragment = field(candidate, 'usernameFragment');
    return typeof value === 'string' && value.length <= 4096
      && (mid === undefined || mid === null || (typeof mid === 'string' && mid.length <= 256))
      && (line === undefined || line === null || (typeof line === 'number' && Number.isInteger(line) && line >= 0))
      && (fragment === undefined || fragment === null || (typeof fragment === 'string' && fragment.length <= 256));
  }
  return false;
}
