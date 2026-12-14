import 'dotenv/config';
import { z } from 'zod';

const list = z.string().optional().transform((value) =>
  value?.split(',').map((item) => item.trim()).filter(Boolean) ?? [],
);

const optionalSetting = (schema: z.ZodType<string>) => z.preprocess(
  (value) => typeof value === 'string' && !value.trim() ? undefined : value, schema.optional(),
);

export const environmentSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  MEDIA_PROVIDER: z.enum(['legacy', 'metered-peer']).default('legacy'),
  METERED_REALTIME_KEY_ID: optionalSetting(z.string().min(1)),
  METERED_REALTIME_KEY_SECRET: optionalSetting(z.string().min(1)),
  TURN_KEY_ID: optionalSetting(z.string().min(1)),
  TURN_KEY_API_TOKEN: optionalSetting(z.string().min(1)),
  PORT: z.coerce.number().int().positive().default(10000),
  CORS_ORIGINS: list,
  FIREBASE_EXPECTED_PROJECT_ID: optionalSetting(z.string().min(1)),
  TEAMSPEAK_ENABLE_REALTIME_EMULATOR_TESTS: optionalSetting(z.enum(['true', 'false'])),
  FIREBASE_PROJECT_ID: optionalSetting(z.string().min(1)),
  FIREBASE_CLIENT_EMAIL: optionalSetting(z.string().email()),
  FIREBASE_PRIVATE_KEY: optionalSetting(z.string().min(1)),
  STUN_SERVER_URL: optionalSetting(z.string().min(1)),
  TURN_SERVER_URL: optionalSetting(z.string().min(1)),
  TURN_SERVER_USERNAME: optionalSetting(z.string().min(1)),
  TURN_SERVER_CREDENTIAL: optionalSetting(z.string().min(1)),
}).superRefine((value, context) => {
  const turnSettings = [value.TURN_SERVER_URL, value.TURN_SERVER_USERNAME, value.TURN_SERVER_CREDENTIAL];
  if (Boolean(value.TURN_KEY_ID) !== Boolean(value.TURN_KEY_API_TOKEN)) {
    context.addIssue({ code: 'custom', path: ['TURN_KEY_ID'], message: 'TURN_KEY_ID y TURN_KEY_API_TOKEN deben configurarse juntos.' });
  }
  // Metered Peer handles media transport itself; legacy TURN settings must not
  // prevent that provider from starting.
  if (value.MEDIA_PROVIDER === 'legacy' && turnSettings.some(Boolean) && !turnSettings.every(Boolean)) {
    context.addIssue({
      code: 'custom',
      path: ['TURN_SERVER_URL'],
      message: 'TURN_SERVER_URL, TURN_SERVER_USERNAME y TURN_SERVER_CREDENTIAL deben configurarse juntos.',
    });
  }
  if (value.MEDIA_PROVIDER === 'legacy' && value.TURN_SERVER_URL
    && !value.TURN_SERVER_URL.split(',').every((url) => {
      const normalized = url.trim();
      return /^turns?:/i.test(normalized) && z.string().url().safeParse(normalized).success;
    })) {
    context.addIssue({
      code: 'custom',
      path: ['TURN_SERVER_URL'],
      message: 'TURN_SERVER_URL debe contener URLs turn: o turns: válidas, separadas por comas.',
    });
  }
  if (value.MEDIA_PROVIDER === 'metered-peer'
    && (!value.METERED_REALTIME_KEY_ID || !value.METERED_REALTIME_KEY_SECRET)) {
    context.addIssue({ code: 'custom', path: ['METERED_REALTIME_KEY_ID'], message: 'Metered Realtime requiere KEY_ID y KEY_SECRET.' });
  }
});

export const env = environmentSchema.parse(process.env);

type WebRtcEnvironment = Pick<
  z.infer<typeof environmentSchema>,
  'STUN_SERVER_URL' | 'TURN_SERVER_URL' | 'TURN_SERVER_USERNAME' | 'TURN_SERVER_CREDENTIAL' | 'TURN_KEY_ID' | 'TURN_KEY_API_TOKEN'
>;

export function getWebRtcIceServers(configuration: WebRtcEnvironment = env) {
  const iceServers: Array<{ urls: string | string[]; username?: string; credential?: string }> = [
    { urls: configuration.STUN_SERVER_URL ?? 'stun:stun.l.google.com:19302' },
  ];

  if (configuration.TURN_SERVER_URL && configuration.TURN_SERVER_USERNAME && configuration.TURN_SERVER_CREDENTIAL) {
    iceServers.push({
      urls: configuration.TURN_SERVER_URL.includes(',')
        ? configuration.TURN_SERVER_URL.split(',').map((url) => url.trim())
        : configuration.TURN_SERVER_URL,
      username: configuration.TURN_SERVER_USERNAME,
      credential: configuration.TURN_SERVER_CREDENTIAL,
    });
  }

  return iceServers;
}

export function getWebRtcIceServerStatus(configuration: WebRtcEnvironment = env) {
  const urls = getWebRtcIceServers(configuration).flatMap((server) =>
    Array.isArray(server.urls) ? server.urls : [server.urls],
  );
  const turnUrls = urls.filter((url) => /^turns?:/i.test(url));

  const cloudflareConfigured = Boolean(configuration.TURN_KEY_ID && configuration.TURN_KEY_API_TOKEN);
  const staticTurnConfigured = turnUrls.length > 0;
  return {
    stunServerCount: urls.filter((url) => /^stun:/i.test(url)).length,
    turnServerCount: cloudflareConfigured && !staticTurnConfigured ? 6 : turnUrls.length,
    turnConfigured: staticTurnConfigured || cloudflareConfigured,
    turnSchemes: cloudflareConfigured && !staticTurnConfigured
      ? ['turn', 'turns']
      : [...new Set(turnUrls.map((url) => url.toLowerCase().startsWith('turns:') ? 'turns' : 'turn'))],
  };
}
