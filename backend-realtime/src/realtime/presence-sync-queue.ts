// Limit concurrent Firebase writes and replace intermediate join/leave states
// with the current membership. A running write is always followed by the latest
// state if another transition arrived while it was pending.
export function createPresenceSyncQueue(
  sync: (roomId: string, uid: string) => Promise<void>,
  concurrency = 8,
) {
  type Entry = { roomId: string; uid: string; running: boolean; dirty: boolean };
  const entries = new Map<string, Entry>();
  const waiting = new Set<string>();
  const active = new Set<Promise<void>>();

  function pump() {
    while (active.size < concurrency && waiting.size) {
      const key = waiting.values().next().value!;
      waiting.delete(key);
      const entry = entries.get(key)!;
      entry.running = true;
      entry.dirty = false;
      const task = Promise.resolve().then(() => sync(entry.roomId, entry.uid)).catch(() => {
        console.warn({ event: 'room_presence_sync_failed' });
      }).finally(() => {
        active.delete(task);
        if (entry.dirty) {
          entry.running = false;
          waiting.add(key);
        } else entries.delete(key);
        pump();
      });
      active.add(task);
    }
  }

  return {
    schedule(roomId: string, uid: string) {
      const key = JSON.stringify([roomId, uid]);
      const entry = entries.get(key);
      if (entry) {
        if (entry.running) entry.dirty = true;
        return;
      }
      entries.set(key, { roomId, uid, running: false, dirty: false });
      waiting.add(key);
      pump();
    },
    async drain() {
      while (active.size) await Promise.all([...active]);
    },
  };
}
