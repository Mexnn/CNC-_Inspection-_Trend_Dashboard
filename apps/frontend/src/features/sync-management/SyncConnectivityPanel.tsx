import { ArrowRight, Database, Factory, Globe } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ApiError } from '../../lib/account-service';
import type { ConnectivitySnapshot, syncManagementService } from './sync-management-service';
import { formatSyncTime } from './sync-management-time';

const intervalMs = 60_000;
const names = { factory: 'ฐานโรงงาน', central: 'ฐานกลาง', website: 'ฐานเว็บไซต์' };
const targets = ['factory', 'central', 'website'] as const;
const pairs = [['factory', 'central'], ['central', 'website']] as const;
const icons = { factory: Factory, central: Database, website: Globe };
const reasons = {
  CONNECTION_FAILED: 'เปิดการเชื่อมต่อไม่สำเร็จ', ACCESS_DENIED: 'ฐานข้อมูลปฏิเสธสิทธิ์',
  VERIFICATION_FAILED: 'ตรวจสอบการเชื่อมต่อไม่ผ่าน', TIMEOUT: 'ตรวจสอบเกินเวลาที่กำหนด',
  CLEANUP_UNCONFIRMED: 'ยังยืนยันการปิดการเชื่อมต่อไม่ได้', UNAVAILABLE: 'ตรวจสอบไม่ได้ในขณะนี้',
  NOT_CHECKED: 'ยังไม่มีผลตรวจสอบ', STALE: 'ผลตรวจสอบหมดอายุ', SYNC_BUSY: 'รอจนกว่าระบบซิงก์จะพร้อม',
};
type Target = ConnectivitySnapshot['targets'][keyof ConnectivitySnapshot['targets']];
type View = { targets: ConnectivitySnapshot['targets'] | null; checking: boolean; unavailable: boolean };

export function SyncConnectivityPanel({ load, onExpired }: {
  load: typeof syncManagementService.connectivity; onExpired(): void;
}) {
  const [view, setView] = useState<View>({ targets: null, checking: true, unavailable: false });

  useEffect(() => {
    let request: AbortController | null = null;
    let poll: ReturnType<typeof setTimeout> | undefined;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    let received: { targets: ConnectivitySnapshot['targets']; at: number } | null = null;
    let due = 0;
    let stopped = false;
    let unavailable = false;
    const visible = () => document.visibilityState === 'visible';

    function publish() {
      clearTimeout(expiry);
      const age = received ? performance.now() - received.at : 0;
      const source = received?.targets;
      function current(target: Target): Target {
        if (unavailable) return { ...target, status: 'UNKNOWN', reason: 'UNAVAILABLE' };
        if (target.freshForMs > 0 && age >= target.freshForMs)
          return { ...target, status: 'UNKNOWN', reason: 'STALE', freshForMs: 0 };
        return target;
      }
      setView({ targets: source ? { factory: current(source.factory), central: current(source.central), website: current(source.website) } : null,
        checking: request !== null, unavailable });
      if (source && !unavailable && visible()) {
        const remaining = targets.map(name => source[name].freshForMs - age).filter(ms => ms > 0);
        if (remaining.length) expiry = setTimeout(publish, Math.ceil(Math.min(...remaining)));
      }
    }

    function schedule() {
      clearTimeout(poll);
      if (!stopped && visible() && !request) poll = setTimeout(check, Math.max(0, Math.ceil(due - performance.now())));
    }

    async function check() {
      if (stopped || !visible() || request) return;
      if (performance.now() < due) { schedule(); return; }
      const active = new AbortController();
      request = active;
      const started = performance.now();
      due = started + intervalMs;
      publish();
      try {
        const data = await load(active.signal);
        if (active.signal.aborted) return;
        const at = performance.now();
        received = { targets: data.targets, at: started };
        due = at + Math.max(1_000, data.refreshAfterMs);
        unavailable = false;
      } catch (error) {
        if (active.signal.aborted) return;
        unavailable = true;
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
          stopped = true;
          if (error.status === 401) onExpired();
        }
      } finally {
        if (request === active) {
          request = null;
          publish();
          schedule();
        }
      }
    }

    function visibility() {
      if (visible()) {
        publish();
        void check();
      } else {
        clearTimeout(poll);
        clearTimeout(expiry);
        request?.abort();
        request = null;
      }
    }

    document.addEventListener('visibilitychange', visibility);
    void check();
    return () => {
      stopped = true;
      clearTimeout(poll);
      clearTimeout(expiry);
      request?.abort();
      request = null;
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [load, onExpired]);

  return <section className="sync-panel sync-connectivity" aria-labelledby="sync-connectivity-title">
    <h2 id="sync-connectivity-title">สถานะการเชื่อมต่อฐานข้อมูล</h2>
    <p className="muted">ตรวจทุก 1 นาที ขณะเปิดหน้านี้ · ผลจากการทดสอบเชื่อมต่อผ่าน Backend ณ เวลาที่ตรวจ</p>
    <div className="sync-connectivity-route" aria-hidden="true">
      {targets.map((name, index) => {
        const Icon = icons[name];
        return <span key={name}>{index > 0 && <ArrowRight size={16} />}<Icon size={17} />{names[name]}</span>;
      })}
    </div>
    <div className="sync-connectivity-links" role="status" aria-atomic="true">
      {pairs.map(([left, right]) => {
        const endpoints = [left, right];
        const failure = endpoints.some(name => view.targets?.[name].status === 'DISCONNECTED');
        const connected = endpoints.every(name => view.targets?.[name].status === 'CONNECTED');
        const checking = view.checking && !failure && !connected;
        const label = failure ? 'เชื่อมต่อไม่ได้' : connected ? 'เชื่อมต่อได้' : checking ? 'กำลังตรวจสอบ' : 'ยังยืนยันไม่ได้';
        const tone = failure ? 'failure' : connected ? 'success' : checking ? 'progress' : 'warning';
        return <div className="sync-connectivity-link" key={left}>
          <div className="sync-heading"><h3>{names[left]} ↔ {names[right]}</h3>
            <span className="status-badge sync-badge" data-tone={tone}>{label}</span></div>
          <ul>{endpoints.map(name => {
            const result = view.targets?.[name];
            const previous = result?.status === 'UNKNOWN' ? result.lastConfirmed : null;
            return <li key={name}>
              {names[name]} · ตรวจสอบล่าสุด {formatSyncTime(result?.checkedAt)}
              {result?.reason && <> · {reasons[result.reason]}</>}
              {!result && view.unavailable && <> · {reasons.UNAVAILABLE}</>}
              {previous && <span className="sync-connectivity-previous">
                ผลที่ยืนยันก่อนหน้า {previous.status === 'CONNECTED' ? 'เชื่อมต่อได้' : 'เชื่อมต่อไม่ได้'} · {formatSyncTime(previous.checkedAt)}
              </span>}
            </li>;
          })}</ul>
        </div>;
      })}
    </div>
  </section>;
}
