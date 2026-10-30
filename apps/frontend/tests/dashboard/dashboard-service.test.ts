import { expect, it, vi } from 'vitest';
import { createDashboardService } from '../../src/features/dashboard/dashboard-service';
it('unwraps the confirmed envelope and encodes the selected model', async () => {
 const fetcher=vi.fn().mockResolvedValue(new Response(JSON.stringify({data:{models:['A+B']},meta:{request_id:'r'}}),{status:200}));
 const service=createDashboardService(fetcher);
 expect(await service.models('center','2026-10-27',new AbortController().signal)).toEqual(['A+B']);
 expect(String(fetcher.mock.calls[0][0])).toContain('section=center');
});
it('preserves backend error code and request ID', async () => {
 const fetcher=vi.fn().mockResolvedValue(new Response(JSON.stringify({error:{code:'DASHBOARD_QUERY_FAILED',message_th:'โหลดไม่ได้'},request_id:'r1'}),{status:500}));
 await expect(createDashboardService(fetcher).sections(new AbortController().signal)).rejects.toMatchObject({code:'DASHBOARD_QUERY_FAILED',requestId:'r1'});
});
