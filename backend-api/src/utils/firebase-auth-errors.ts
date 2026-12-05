const transientAuthCodes = new Set([
  'app/network-error',
  'app/network-timeout',
  'auth/network-request-failed',
  'auth/too-many-requests',
  'auth/quota-exceeded',
]);

export function isTransientFirebaseAuthError(error: unknown): boolean {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
  return typeof code === 'string' && transientAuthCodes.has(code);
}
