import { useLayoutEffect, useMemo, useState } from 'react';
import { ApiError, type AccountService, type User } from '../../lib/account-service';

const INTERVAL = 30_000;
const READ_TIMEOUT = 20_000;
const NO_SNAPSHOT = { users: null, loading: false, error: null, staleAt: null } as const;

type View = {
  scope: string | null;
  active: boolean;
  paused: boolean;
  authorized: () => boolean;
  onExpired: () => void;
};
type Snapshot = {
  scope: string | null;
  users: User[] | null;
  loading: boolean;
  error: string | null;
  staleAt: number | null;
};
const sameUsers = (previous: User[] | null, next: User[]) =>
  previous?.length === next.length && previous.every((user, index) => {
    const other = next[index];
    return user.user_id === other.user_id && user.employee_id === other.employee_id &&
      user.full_name === other.full_name && user.role === other.role &&
      user.is_active === other.is_active && user.last_login === other.last_login;
  });

export function createUserDirectory(service: Pick<AccountService, 'listUsers'>, publish: (value: Snapshot) => void) {
  let view: View | undefined;
  let state: Snapshot = { scope: null, ...NO_SNAPSHOT };
  let flight: { controller: AbortController; manual: boolean } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let dueAt = 0, retryAt = 0, failures = 0, checkedAt = 0;
  let pendingManual = false, pendingChange = false;
  let visible = true;

  function update(patch: Partial<Snapshot>) {
    const next = { ...state, ...patch };
    if (next.scope === state.scope && next.users === state.users && next.loading === state.loading &&
        next.error === state.error && next.staleAt === state.staleAt) return;
    state = next;
    publish(state);
  }

  function stopPending() {
    clearTimeout(timer);
    flight?.controller.abort();
    pendingManual = false;
    update({ loading: false });
  }

  function ready() {
    return Boolean(view?.scope && view.active && visible && view.authorized());
  }

  function schedule() {
    clearTimeout(timer);
    if (!ready() || flight || (view?.paused && !pendingChange)) return;
    const deadline = Math.max(retryAt, pendingManual || pendingChange ? 0 : dueAt);
    if (deadline === Infinity) return;
    const delay = deadline - Date.now();
    if (delay > 0) timer = setTimeout(schedule, delay);
    else void read();
  }

  async function read() {
    const run = { controller: new AbortController(), manual: pendingManual || state.users === null };
    const scope = view?.scope;
    const current = () => scope === view?.scope && ready() && !run.controller.signal.aborted;
    flight = run;
    pendingManual = pendingChange = false;
    if (run.manual) update({ loading: true, error: null });
    const deadline = AbortSignal.timeout(READ_TIMEOUT);
    try {
      const users = await service.listUsers(AbortSignal.any([run.controller.signal, deadline]));
      if (!current()) return;
      deadline.throwIfAborted();
      checkedAt = Date.now();
      dueAt = checkedAt + INTERVAL;
      retryAt = failures = 0;
      update({ users: sameUsers(state.users, users) ? state.users : users, error: null, staleAt: null });
    } catch (error) {
      if (!current()) return;
      const status = error instanceof ApiError ? error.status : undefined;
      if (status === 401 || status === 403) {
        dueAt = Infinity;
        update({ ...NO_SNAPSHOT, error: status === 403 && error instanceof ApiError
          ? error.message : 'ไม่สามารถโหลดรายชื่อผู้ใช้ กรุณาลองอีกครั้ง' });
        if (status === 401) view?.onExpired();
      } else {
        const message = error instanceof ApiError ? error.message : 'ไม่สามารถโหลดรายชื่อผู้ใช้ กรุณาลองอีกครั้ง';
        const backoff = Math.min(120_000, INTERVAL * 2 ** Math.min(failures++, 2));
        retryAt = status === 429 && error instanceof ApiError
          ? Date.now() + Math.max(INTERVAL, (error.retryAfterSeconds ?? 0) * 1000) : 0;
        dueAt = Math.max(Date.now() + backoff, retryAt);
        update({ error: run.manual ? message : null, staleAt: state.users === null ? null : checkedAt });
      }
    } finally {
      if (current()) update({ loading: false });
      flight = undefined;
      schedule();
    }
  }

  return {
    configure(next: View) {
      const previous = view;
      view = next;
      if (next.scope !== state.scope) {
        stopPending();
        update({ scope: next.scope, ...NO_SNAPSHOT });
        dueAt = retryAt = failures = checkedAt = 0;
        pendingChange = false;
      } else if (!next.active || (next.paused && !previous?.paused)) {
        if (flight && !flight.controller.signal.aborted && dueAt !== Infinity) dueAt = 0;
        stopPending();
      }
      schedule();
    },
    setVisible(next: boolean) {
      visible = next;
      if (!visible) {
        if (flight && dueAt !== Infinity) dueAt = 0;
        stopPending();
      }
      schedule();
    },
    refresh() {
      if (!ready() || view?.paused || Date.now() < retryAt) return;
      if (flight && !flight.controller.signal.aborted) {
        flight.manual = true;
        update({ loading: true, error: null });
      } else {
        pendingManual = true;
        schedule();
      }
    },
    suspend() {
      if (!view) return;
      view = { ...view, paused: true };
      if (flight && dueAt !== Infinity) dueAt = 0;
      stopPending();
    },
    refreshAfterChange() {
      if (!view?.scope || !view.authorized()) return;
      stopPending();
      pendingChange = true;
      dueAt = 0;
      schedule();
    },
    refreshOnResume() {
      if (dueAt !== Infinity) dueAt = 0;
      schedule();
    },
    dispose() {
      view = undefined;
      stopPending();
    },
  };
}

export function useUserDirectory(service: AccountService, view: View) {
  const [snapshot, setSnapshot] = useState<Snapshot>({ scope: null, ...NO_SNAPSHOT });
  const directory = useMemo(() => createUserDirectory(service, setSnapshot), [service]);

  useLayoutEffect(() => {
    const visibility = () => directory.setVisible(document.visibilityState === 'visible');
    visibility();
    document.addEventListener('visibilitychange', visibility);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      directory.dispose();
    };
  }, [directory]);
  useLayoutEffect(() => { directory.configure(view); }, [directory, view]);

  return { directory, snapshot: snapshot.scope === view.scope ? snapshot : NO_SNAPSHOT };
}
