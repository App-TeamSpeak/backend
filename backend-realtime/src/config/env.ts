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
  PORT: z.coerce.number().int().positive().default(10000),
  CORS_ORIGINS: list,
  FIREBASE_EXPECTED_PROJECT_ID: optionalSetting(z.string().min(1)),
  TEAMSPEAK_ENABLE_REALTIME_EMULATOR_TESTS: optionalSetting(z.enum(['true', 'false'])),
  FIREBASE_PROJECT_ID: optionalSetting(z.string().min(1)),
  FIREBASE_CLIENT_EMAIL: optionalSetting(z.string().email()),
  FIREBASE_PRIVATE_KEY: optionalSetting(z.string().min(1)),
  STUN_SERVER_URL: optionalSetting(z.string().min(1)),
  TURN_SERVER_URL: optionalSetting(z.string().url()),
  TURN_SERVER_USERNAME: optionalSetting(z.string().min(1)),
  TURN_SERVER_CREDENTIAL: optionalSetting(z.string().min(1)),
}).superRefine((value, context) => {
  const turnSettings = [value.TURN_SERVER_URL, value.TURN_SERVER_USERNAME, value.TURN_SERVER_CREDENTIAL];
  if (turnSettings.some(Boolean) && !turnSettings.every(Boolean)) {
    context.addIssue({
      code: 'custom',
      path: ['TURN_SERVER_URL'],
      message: 'TURN_SERVER_URL, TURN_SERVER_USERNAME y TURN_SERVER_CREDENTIAL deben configurarse juntos.',
    });
  }
});

export const env = environmentSchema.parse(process.env);

type WebRtcEnvironment = Pick<
  z.infer<typeof environmentSchema>,
  'STUN_SERVER_URL' | 'TURN_SERVER_URL' | 'TURN_SERVER_USERNAME' | 'TURN_SERVER_CREDENTIAL'
>;

export function getWebRtcIceServers(configuration: WebRtcEnvironment = env) {
  const iceServers: Array<{ urls: string | string[]; username?: string; credential?: string }> = [
    { urls: configuration.STUN_SERVER_URL ?? 'stun:stun.l.google.com:19302' },
  ];

  if (configuration.TURN_SERVER_URL && configuration.TURN_SERVER_USERNAME && configuration.TURN_SERVER_CREDENTIAL) {
    iceServers.push({
      urls: configuration.TURN_SERVER_URL,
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

  return {
    stunServerCount: urls.filter((url) => /^stun:/i.test(url)).length,
    turnServerCount: turnUrls.length,
    turnConfigured: turnUrls.length > 0,
    turnSchemes: [...new Set(turnUrls.map((url) => url.toLowerCase().startsWith('turns:') ? 'turns' : 'turn'))],
  };
}
