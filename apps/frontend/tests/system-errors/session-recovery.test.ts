import {afterEach,expect,it,vi} from 'vitest';
import {accountService} from '../../src/lib/account-service';
import {systemErrorService} from '../../src/features/system-errors/system-error-service';
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});
it('retries the system errors read after a recoverable 401',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(new Response('',{status:401})).mockResolvedValueOnce(new Response(JSON.stringify({data:{total:0}}),{status:200}));
 vi.stubGlobal('fetch',fetcher);
 vi.spyOn(accountService,'currentSession').mockResolvedValue({user_id:'1',employee_id:'1',full_name:'A',role:'admin',is_active:true});
 await expect(systemErrorService.overview(new AbortController().signal)).resolves.toEqual({total:0});
 expect(fetcher).toHaveBeenCalledTimes(2);
});
