// A deadline limits the caller's wait, not the lifetime of a non-cancellable SDK operation.
export async function withinDeadline<T>(work: Promise<T>, timeoutMs: number, unavailable: () => Error): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(unavailable()), timeoutMs); }),
    ]);
  } finally { clearTimeout(timer); }
}

export function createOperationBudget(limit: number, unavailable: () => Error) {
  let active = 0;
  let nextWarning = 0;
  return async function run<T>(operation: () => Promise<T>, timeoutMs: number): Promise<T> {
    if (active >= limit) {
      if (Date.now() >= nextWarning) {
        nextWarning = Date.now() + 60_000;
        console.warn({ event: 'auth_admission_saturated', active, limit });
      }
      throw unavailable();
    }
    active++;
    // Count the real SDK work until it settles, including after the caller times out.
    const work = Promise.resolve().then(operation).finally(() => { active--; });
    return withinDeadline(work, timeoutMs, unavailable);
  };
}
