import { expect, it, vi } from 'vitest';
import { createImportService } from '../../src/features/user-import/user-import-service';
const json = (data:unknown,status=200)=>new Response(JSON.stringify({data,meta:{request_id:'r'}}),{status,headers:{'Content-Type':'application/json'}});
it('uploads the file as multipart with CSRF and without setting its boundary',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({csrfToken:'csrf'}),{status:200})).mockResolvedValueOnce(json({batch:{batch_id:'12'}},201));
 const service=createImportService(fetcher,async()=>true);
 await service.upload(new File(['example'],'users.xlsx'));
 const options=fetcher.mock.calls[1][1] as RequestInit;
 expect(options.body).toBeInstanceOf(FormData);expect((options.body as FormData).get('file')).toBeInstanceOf(File);
 expect(new Headers(options.headers).get('X-CSRF-Token')).toBe('csrf');expect(new Headers(options.headers).has('Content-Type')).toBe(false);
});
it('does not repeat confirmation when a response is lost',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({csrfToken:'csrf'}),{status:200})).mockRejectedValueOnce(new TypeError('network error'));
 const service=createImportService(fetcher,async()=>true);
 await expect(service.confirm('12')).rejects.toThrow();expect(fetcher).toHaveBeenCalledTimes(2);
});
it('requests exact history and preview page sizes',async()=>{
 const fetcher=vi.fn().mockResolvedValue(json({batches:[],pagination:{page:2,total_pages:2}}));
 const service=createImportService(fetcher,async()=>true);await service.history(2);
 expect(String(fetcher.mock.calls[0][0])).toContain('page=2');
});
it('preserves the current batch returned with a confirmation conflict',async()=>{
 const batch={batch_id:'12',status:'importing',confirmed_at:'2026-10-29T00:00:00Z'};
 const fetcher=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({csrfToken:'csrf'}),{status:200})).mockResolvedValueOnce(new Response(JSON.stringify({error:{code:'IMPORT_STATE_CONFLICT'},data:{batch}}),{status:409}));
 const service=createImportService(fetcher,async()=>true);
 await expect(service.confirm('12')).rejects.toMatchObject({status:409,code:'IMPORT_STATE_CONFLICT',batch});
 expect(fetcher).toHaveBeenCalledTimes(2);
});
