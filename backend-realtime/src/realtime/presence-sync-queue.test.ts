import { describe, expect, it, vi } from 'vitest';
import { createPresenceSyncQueue } from './presence-sync-queue';

describe('presence sync queue', () => {
  it('coalesces repeated transitions to the latest membership after an in-flight write', async () => {
    let present = true;
    let release!: () => void;
    const writes: boolean[] = [];
    const sync = vi.fn(async () => {
      writes.push(present);
      if (writes.length === 1) await new Promise<void>(resolve => { release = resolve; });
    });
    const queue = createPresenceSyncQueue(sync);
    queue.schedule('room', 'user');
    await vi.waitFor(() => expect(sync).toHaveBeenCalledTimes(1));
    for (let i = 0; i < 50; i++) {
      present = i % 2 === 0;
      queue.schedule('room', 'user');
    }
    release();
    await queue.drain();
    expect(writes).toEqual([true, false]);
  });

  it('bounds concurrent writes for a burst of participants and drains queued work', async () => {
    let inFlight = 0;
    let peak = 0;
    const releases: Array<() => void> = [];
    const sync = vi.fn(async () => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise<void>(resolve => releases.push(resolve));
      inFlight--;
    });
    const queue = createPresenceSyncQueue(sync, 3);
    for (let i = 0; i < 12; i++) queue.schedule('room', String(i));
    const done = queue.drain();
    for (let batch = 0; batch < 4; batch++) {
      await vi.waitFor(() => expect(releases.length).toBe(3));
      releases.splice(0).forEach(release => release());
    }
    await done;
    expect(peak).toBe(3);
    expect(sync).toHaveBeenCalledTimes(12);
  });

  it('continues draining when one write rejects', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const sync = vi.fn().mockRejectedValueOnce(new Error('temporary failure')).mockResolvedValue(undefined);
      const queue = createPresenceSyncQueue(sync, 1);
      queue.schedule('room', 'a');
      queue.schedule('room', 'b');
      await queue.drain();
      expect(sync.mock.calls).toEqual([['room', 'a'], ['room', 'b']]);
    } finally { warn.mockRestore(); }
  });
});
