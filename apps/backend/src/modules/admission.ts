import { AsyncLocalStorage } from 'node:async_hooks';
import type { Response } from 'express';

export class Busy extends Error {
  override name = 'Busy';
}

export function clientSignal(response: Response) {
  const client = new AbortController();
  if (response.destroyed) client.abort();
  else response.once('close', () => client.abort());
  return client.signal;
}

type Job = { key: string; start: () => void };

/** FIFO among eligible keys. Only settlement of the underlying work frees a slot. */
export class Admission {
  private running = 0;
  private active = new Map<string, number>();
  private queue = new Set<Job>();

  constructor(private slots: number, private pending: number, private perKey: number,
    private perKeyPending: number) {}

  private eligible(key: string) {
    return this.running < this.slots && (this.active.get(key) ?? 0) < this.perKey;
  }

  run<T>(key: string, signal: AbortSignal, deadline: number, work: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const cancel = () => {
        remove();
        reject(new Busy());
      };
      const remove = () => {
        this.queue.delete(job);
        clearTimeout(job.timer);
        signal.removeEventListener('abort', cancel);
      };
      const job = { key, timer: undefined as NodeJS.Timeout | undefined, start: async () => {
        remove();
        if (signal.aborted || performance.now() >= deadline) return reject(new Busy());
        this.running++;
        this.active.set(key, (this.active.get(key) ?? 0) + 1);
        try { resolve(await work()); }
        catch (error) { reject(error); }
        finally {
          this.running--;
          const left = this.active.get(key)! - 1;
          if (left) this.active.set(key, left);
          else this.active.delete(key);
          for (const next of this.queue) {
            if (this.running >= this.slots) break;
            if (this.eligible(next.key)) next.start();
          }
        }
      }};
      if (this.eligible(key)) { void job.start(); return; }
      const remaining = deadline - performance.now();
      if (signal.aborted || remaining <= 0 || this.queue.size >= this.pending ||
          Array.from(this.queue).filter(entry => entry.key === key).length >= this.perKeyPending) {
        reject(new Busy());
        return;
      }
      this.queue.add(job);
      job.timer = setTimeout(cancel, Math.ceil(remaining));
      signal.addEventListener('abort', cancel, { once: true });
    });
  }
}

export const readContext = new AsyncLocalStorage<{ key: string; signal: AbortSignal; deadline: number; end?: number }>();
