/** Non-destructive presentation taxonomy: the original audit severity and records are never rewritten. */
export type IncidentCategory = 'authentication' | 'authorization' | 'database' | 'worker' | 'frontend' | 'application';
export type IncidentPriority = 'context' | 'review' | 'urgent';
export type IncidentView = 'all' | 'attention' | 'authentication';

type IncidentFacts = {
  source: string;
  severity: string;
  errorCode: string | null;
  pagePath: string | null;
  httpStatus: number | null;
};
/** Ordinary unauthenticated /auth/me discovery is context, NOT an active system outage. */
export const routineAuthCheck = {errorCode:'UNAUTHENTICATED',pagePath:'/api/v1/auth/me',httpStatus:401} as const;

export function classifyIncident(event: IncidentFacts): { category: IncidentCategory; priority: IncidentPriority } {
  const code=event.errorCode;
  const path=event.pagePath ?? '';
  const authentication = code === 'UNAUTHENTICATED' || code === 'INVALID_CREDENTIALS' || code === 'LOGIN_COOLDOWN' || path.startsWith('/api/v1/auth/');
  const category:IncidentCategory =
    code === 'FORBIDDEN' || code === 'CSRF_REJECTED' || code === 'LOGIN_FAILURE_BURST' ? 'authorization'
    : authentication ? 'authentication'
    : event.source === 'worker' || code?.startsWith('WORKER_') ? 'worker'
    : event.source === 'database' || code === 'DASHBOARD_QUERY_FAILED' ? 'database'
    : event.source === 'frontend' || code?.startsWith('CLIENT_') ? 'frontend' : 'application';
  const routine = code === routineAuthCheck.errorCode && event.httpStatus === routineAuthCheck.httpStatus && path === routineAuthCheck.pagePath;
  const urgent = event.severity === 'critical' || (event.httpStatus !== null && event.httpStatus >= 500) || event.severity === 'error';
  return {category,priority:routine?'context':urgent?'urgent':'review'};
}
