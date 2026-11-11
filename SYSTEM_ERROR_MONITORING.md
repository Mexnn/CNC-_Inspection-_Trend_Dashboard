# System Error Monitoring — Operational Notes

**Scope:** DashBoard_I-Reporter Web/Backend API, PostgreSQL incident writes and Import Worker. Does not monitor factory i-Reporter source, OS, hardware or independent services.

## Capture flow

1. Central Backend HTTP middleware observes all API 4xx/5xx responses, including route-owned errors; 4xx is `warning`, 5xx is `error`. Dedicated incidents mark their request so they are not double-recorded.
2. Browser errors, unhandled Promise rejections and selected API 5xx use a bounded `sessionStorage` queue, retried on reconnect/revisit and periodically. Delivery requires an authenticated session and CSRF; a telemetry POST is **not** marked saved unless it receives HTTP 202. Server-side rate limits still apply.
3. Import Worker/cleanup, Backend/Worker startup, fatal exceptions and lost API locks emit sanitized events.
4. Central logger stores incident records in PostgreSQL `system_error_logs`. If unavailable, a private bounded disk outbox retains safe event fields and retries every 30 seconds. Replayed rows preserve incident timestamp.

## Operations

- Optional `CNC_ERROR_SPOOL_DIRECTORY` is an absolute persistent, private directory outside Git, writable only by the service account. Default is `<service home>/.cnc-dashboard-error-spool`. Backend and Worker must share this location.
- Outbox cap: **2,000** pending event files. Alert on STDERR signals `SYSTEM_ERROR_SPOOL_FULL`, `SYSTEM_ERROR_SPOOL_WRITE_FAILED`, `SYSTEM_ERROR_SPOOL_INVALID_ENTRY`, `SYSTEM_ERROR_SPOOL_RELEASE_FAILED`; these can indicate missing/delayed events.
- Failed replay keeps pending files. Malformed entries are quarantined as `.rejected`, requiring privileged operator investigation. Do not erase queued incidents while PostgreSQL is unavailable.
- Browser queue cap: **200** safe events/tab; may disappear if session storage is cleared or the tab is closed. Persisted logs and pending outbox can be unavailable in the Admin view until recovery.
- The outbox is **at least once**, not exactly once. A crash between DB insert and deleting the file can result in a replay duplicate; correlate by Request ID, Error Code and time. Capture cannot be guaranteed during total disk/network loss or before client JavaScript runs.

## Privacy and interpretation

Only allowlisted source, severity, Error Code, Request ID, sanitized route, HTTP status and known component labels. No raw Exception message, SQL text, password, cookie, token, user IP, Excel data or stack trace is persisted. Numeric route segments become `_id`. The Admin page provides Thai explanations with English terminology as necessary. HTTP 4xx warnings include normal rejected requests; not all warnings indicate service failure.

## Testing

Run integration cases covering 400/404/409/500/503, deduplication for dedicated handlers, secret redaction, simulated DB outage/replay, Worker spool, Browser retry, and Thai descriptions. Do not induce production DB outages as a test.
