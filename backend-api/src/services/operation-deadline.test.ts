import { afterEach, expect, it, vi } from 'vitest';
import { createOperationBudget, withinDeadline } from './operation-deadline';

afterEach(() => vi.useRealTimers());
const unavailable = () => new Error('unavailable');

it('rejects saturated admission, retains capacity after deadlines and recovers on real SDK settlement', async () => {
  vi.useFakeTimers();
  const run = createOperationBudget(2, unavailable);
  let resolve!: (value: number) => void;
  let reject!: (error: Error) => void;
  const first = new Promise<number>(done => { resolve = done; });
  const second = new Promise<number>((_, fail) => { reject = fail; });
  const a = expect(run(() => first, 5000)).rejects.toThrow('unavailable');
  const b = expect(run(() => second, 5000)).rejects.toThrow('unavailable');
  const next = vi.fn(async () => 3);
  await expect(run(next, 5000)).rejects.toThrow('unavailable');
  await vi.advanceTimersByTimeAsync(5000);
  await Promise.all([a, b]);
  await expect(run(next, 5000)).rejects.toThrow('unavailable');
  expect(next).not.toHaveBeenCalled();
  resolve(1); reject(new Error('late SDK failure'));
  await vi.advanceTimersByTimeAsync(0);
  await expect(run(next, 5000)).resolves.toBe(3);
  expect(vi.getTimerCount()).toBe(0);
});

it('preserves an early SDK rejection and disposes the deadline', async () => {
  vi.useFakeTimers();
  await expect(withinDeadline(Promise.reject(new Error('original')), 5000, unavailable)).rejects.toThrow('original');
  expect(vi.getTimerCount()).toBe(0);
});
