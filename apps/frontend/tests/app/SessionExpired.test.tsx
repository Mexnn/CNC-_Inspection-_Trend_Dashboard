import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { SessionExpiredModal } from '../../src/features/auth/SessionExpiredModal';
import { createExpiryVerifier } from '../../src/lib/session-expiry';

it('renders the approved accessible session expiry dialog with one action', () => {
 const html=renderToStaticMarkup(<SessionExpiredModal onContinue={()=>{}} />);
 expect(html).toContain('role="alertdialog"');
 expect(html).toContain('aria-modal="true"');
 expect(html).toContain('เซสชันหมดอายุ');
 expect(html).toContain('เข้าสู่ระบบอีกครั้ง');
 expect((html.match(/<button/g) ?? [])).toHaveLength(1);
});
it('coalesces 401 checks and expires only after recovery cannot restore a session', async () => {
 let resolve!: (value: null) => void;
 const check=vi.fn(()=>new Promise<null>(r=>{resolve=r;}));
 const expired=vi.fn(); const verify=createExpiryVerifier(check,expired);
 const a=verify(), b=verify();
 expect(check).toHaveBeenCalledTimes(1); resolve(null);
 await Promise.all([a,b]); expect(expired).toHaveBeenCalledTimes(1);
});
it('never reports expiry for a recovered session or temporary network failure', async () => {
 const expired=vi.fn();
 await createExpiryVerifier(async()=>({user_id:'1'}),expired)();
 await createExpiryVerifier(async()=>{throw new TypeError('offline');},expired)();
 expect(expired).not.toHaveBeenCalled();
});
