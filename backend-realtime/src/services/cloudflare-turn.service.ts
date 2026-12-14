import { env, getWebRtcIceServers } from '../config/env';

const CLOUDFLARE_TURN_API = 'https://rtc.live.cloudflare.com/v1/turn/keys';
const CREDENTIAL_TTL_SECONDS = 60 * 60;

type IceServer = { urls: string | string[]; username?: string; credential?: string };

/** Returns short-lived Cloudflare ICE credentials without exposing the server key. */
export async function getRoomIceServers(): Promise<IceServer[]> {
  if (env.NODE_ENV === 'test' || !env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) return getWebRtcIceServers();

  try {
    const response = await fetch(
      `${CLOUDFLARE_TURN_API}/${encodeURIComponent(env.TURN_KEY_ID)}/credentials/generate-ice-servers`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ttl: CREDENTIAL_TTL_SECONDS }),
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!response.ok) throw new Error(`CLOUDFLARE_TURN_HTTP_${response.status}`);
    const payload: unknown = await response.json();
    const iceServers = (payload as { iceServers?: unknown } | null)?.iceServers;
    if (!Array.isArray(iceServers) || iceServers.length === 0) throw new Error('CLOUDFLARE_TURN_RESPONSE_INVALID');
    return iceServers as IceServer[];
  } catch (error) {
    // Do not log the response body, URL, Authorization header, or credentials.
    const code = error instanceof Error && /^CLOUDFLARE_TURN_(HTTP_\d+|RESPONSE_INVALID)$/.test(error.message)
      ? error.message : 'CLOUDFLARE_TURN_UNAVAILABLE';
    console.error({ event: 'turn_credentials_unavailable', code });
    // Preserve direct/STUN connectivity and any explicitly configured legacy TURN fallback.
    return getWebRtcIceServers();
  }
}
