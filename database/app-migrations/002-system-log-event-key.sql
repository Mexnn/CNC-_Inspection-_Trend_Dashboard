CREATE UNIQUE INDEX activity_logs_durable_event_key
ON public.activity_logs (action, target_id)
WHERE action IN (
  'SYNC_RUN_ARCHIVED', 'SYNC_AUTO_CHANGED', 'SERVICE_STARTED',
  'SERVICE_STOPPED', 'WORKER_STARTED', 'WORKER_STOPPED'
);
