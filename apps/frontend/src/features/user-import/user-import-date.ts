/** Format PostgreSQL timestamptz/ISO date in the factory's Bangkok time zone. */
export function formatImportDate(value:string|null):string {
 if(!value)return '—';
 const parsed=new Date(value);
 if(!Number.isFinite(parsed.getTime()))return '—';
 return new Intl.DateTimeFormat('th-TH',{timeZone:'Asia/Bangkok',dateStyle:'medium',timeStyle:'short'}).format(parsed);
}
