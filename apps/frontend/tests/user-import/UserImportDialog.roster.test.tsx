// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UserImportDialog } from '../../src/features/user-import/UserImportDialog';
import { importService } from '../../src/features/user-import/user-import-service';
import type { Batch } from '../../src/features/user-import/user-import-types';

const batch: Batch = {
  batch_id:'1', uploaded_by_user_id:'admin', file_name:'sample.xlsx', status:'awaiting_confirmation',
  started_at:'2026-12-15T00:00:00Z', preview_ready_at:'2026-12-15T00:00:01Z', last_activity_at:'2026-12-15T00:00:01Z',
  confirmed_at:null, finished_at:null, cancel_reason:null, total_rows:2, valid_rows:2, invalid_rows:0,
  inserted_count:0, skipped_count:0, failed_count:0, unprocessed_count:0, error_summary:null,
};
const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype,'showModal');

beforeEach(()=>{
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  vi.spyOn(document,'visibilityState','get').mockReturnValue('visible');
  Object.defineProperty(HTMLDialogElement.prototype,'showModal',{
    configurable:true,value:function(this:HTMLDialogElement){this.open=true;},
  });
});
afterEach(()=>{
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if(originalShowModal)Object.defineProperty(HTMLDialogElement.prototype,'showModal',originalShowModal);
  else Reflect.deleteProperty(HTMLDialogElement.prototype,'showModal');
});

it.each(['success','partial'] as const)('signals a confirmed %s batch once, after preview and queued confirmation',async status=>{
  vi.spyOn(importService,'preview').mockResolvedValue({
    batch, rows:[], pagination:{page:1,total_pages:1}, duplicate_rows:0, skipped_blank_rows:0,
  });
  const importing={...batch,status:'importing' as const,confirmed_at:'2026-12-15T00:01:00Z'};
  vi.spyOn(importService,'confirm').mockResolvedValue(importing);
  vi.spyOn(importService,'detail').mockResolvedValue({...importing,status,inserted_count:1});
  const host=document.createElement('div');
  document.body.append(host);
  const root=createRoot(host), onClose=vi.fn(), onCommitted=vi.fn();
  try{
    await act(async()=>root.render(<UserImportDialog userId="admin" initialBatch={batch}
      onClose={onClose} onHistory={()=>{}} onExpired={()=>{}} onCommitted={onCommitted}/>));
    expect(onCommitted).not.toHaveBeenCalled();
    const confirm=[...host.querySelectorAll('button')].find(button=>button.textContent?.startsWith('ยืนยันนำเข้า'));
    expect(confirm).toBeDefined();
    await act(async()=>confirm!.click());
    expect(onCommitted).not.toHaveBeenCalled();
    await act(async()=>vi.advanceTimersByTimeAsync(5000));
    expect(onCommitted).toHaveBeenCalledTimes(1);
    await act(async()=>vi.advanceTimersByTimeAsync(15000));
    expect(onCommitted).toHaveBeenCalledTimes(1);
    await act(async()=>host.querySelector<HTMLButtonElement>('.dialog-actions button')!.click());
    expect(onClose).toHaveBeenCalledWith(true);
  }finally{
    await act(async()=>root.unmount());
    host.remove();
  }
});

it('does not report a commit when closing an import that is still running',async()=>{
  const host=document.createElement('div');
  document.body.append(host);
  const root=createRoot(host), onClose=vi.fn(), onCommitted=vi.fn();
  try{
    await act(async()=>root.render(<UserImportDialog userId="admin" initialBatch={{...batch,status:'importing'}}
      onClose={onClose} onHistory={()=>{}} onExpired={()=>{}} onCommitted={onCommitted}/>));
    await act(async()=>host.querySelector<HTMLButtonElement>('.dialog-actions button')!.click());
    expect(onClose).toHaveBeenCalledWith(false);
    expect(onCommitted).not.toHaveBeenCalled();
  }finally{
    await act(async()=>root.unmount());
    host.remove();
  }
});
