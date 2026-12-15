import { Admission, Busy, readContext } from '../admission.js';

type Flight = { controller: AbortController; promise: Promise<unknown>; joined: number; callers: number };

export function createReadAdmission() {
  const jobs = new Admission(12, 100, 4, 12);
  const flights = new Map<string, Flight>();
  const callers = new Map<string, number>();
  let count = 0;

  return async function read(key: string, signal: AbortSignal,
    identify: () => Promise<string | null>, load: () => Promise<unknown>) {
    if (signal.aborted || count >= 160 || (callers.get(key) ?? 0) >= 16) throw new Busy();
    count++;
    callers.set(key, (callers.get(key) ?? 0) + 1);
    const deadline = performance.now() + 1400;
    try {
      const id = await identify();
      if (signal.aborted || performance.now() >= deadline) throw new Busy();
      let flight = id === null ? undefined : flights.get(id);
      if (!flight) {
        const controller = new AbortController();
        const context = { key, signal: controller.signal, deadline, end: deadline + 8100 };
        const promise = jobs.run(key, controller.signal, deadline, () =>
          readContext.run(context, load)).finally(() => {
            if (id !== null && flights.get(id)?.controller === controller) flights.delete(id);
          });
        flight = { controller, promise, joined: 0, callers: 0 };
        if (id !== null) flights.set(id, flight);
      }
      if (++flight.joined > 16) throw new Busy();
      flight.callers++;
      // Detach immediately on disconnect, but let a real transaction retain its permit.
      const current = flight;
      let cancel!: () => void;
      const closed = new Promise<never>((_, reject) => {
        cancel = () => reject(new Busy());
        signal.addEventListener('abort', cancel, { once: true });
      });
      try { return await Promise.race([current.promise, closed]); }
      finally {
        signal.removeEventListener('abort', cancel);
        if (--current.callers === 0) {
          if (id !== null && flights.get(id) === current) flights.delete(id);
          current.controller.abort();
        }
      }
    } finally {
      count--;
      const left = callers.get(key)! - 1;
      if (left) callers.set(key, left);
      else callers.delete(key);
    }
  };
}
