import 'dotenv/config';
import { z } from 'zod';

const list = z.string().optional().transform((value) =>
  value?.split(',').map((item) => item.trim()).filter(Boolean) ?? [],
);

const optionalSetting = (schema: z.ZodType<string>) => z.preprocess(
  (value) => typeof value === 'string' && !value.trim() ? undefined : value, schema.optional(),
);

const environmentSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(10000),
  CORS_ORIGINS: list,
  FIREBASE_EXPECTED_PROJECT_ID: optionalSetting(z.string().min(1)),
  TEAMSPEAK_ENABLE_REALTIME_EMULATOR_TESTS: optionalSetting(z.enum(['true', 'false'])),
  FIREBASE_PROJECT_ID: optionalSetting(z.string().min(1)),
  FIREBASE_CLIENT_EMAIL: optionalSetting(z.string().email()),
  FIREBASE_PRIVATE_KEY: optionalSetting(z.string().min(1)),
  STUN_SERVER_URL: optionalSetting(z.string().min(1)),
  TURN_SERVER_URL: z.string().url().optional(),
  TURN_SERVER_USERNAME: z.string().optional(),
  TURN_SERVER_CREDENTIAL: z.string().optional(),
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

export function getWebRtcIceServers() {
  const iceServers: Array<{ urls: string | string[]; username?: string; credential?: string }> = [
    { urls: env.STUN_SERVER_URL ?? 'stun:stun.l.google.com:19302' },
  ];

  if (env.TURN_SERVER_URL && env.TURN_SERVER_USERNAME && env.TURN_SERVER_CREDENTIAL) {
    iceServers.push({
      urls: env.TURN_SERVER_URL,
      username: env.TURN_SERVER_USERNAME,
      credential: env.TURN_SERVER_CREDENTIAL,
    });
  }

  return iceServers;
}
