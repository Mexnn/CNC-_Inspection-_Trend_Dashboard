const localTime = new Intl.DateTimeFormat('th-TH', {
  year: 'numeric', month: 'short', day: 'numeric',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Bangkok',
});
const number = new Intl.NumberFormat('th-TH');

export function formatSyncTime(value: string | null | undefined) {
  const ms = value ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? localTime.format(ms) : '—';
}

export function formatSyncDuration(ms: number | null | undefined) {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return '—';
  const minutes = Math.floor(ms / 60_000);
  if (minutes === 0) return 'น้อยกว่า 1 นาที';
  if (minutes < 60) return number.format(minutes) + ' นาที';
  return number.format(Math.floor(minutes / 60)) + ' ชั่วโมง ' + number.format(minutes % 60) + ' นาที';
}
