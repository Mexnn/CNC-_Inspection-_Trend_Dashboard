/** PostgreSQL date keys follow Gregorian date validation, including BE-encoded years. */
export const validDate = (v:unknown):v is string => typeof v==='string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v+'T00:00:00Z')) && new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;

const buddhistOffset = 543;
// Website uses Buddhist years for contemporary inspection keys. Keep the corresponding
// Gregorian band disjoint, and display other years as recorded when the era is unknown.
export function inspectionYearOffset(year: number) {
  return year >= 1900 + buddhistOffset && year <= 2199 + buddhistOffset ? buddhistOffset : 0;
}

function buddhistYear(year: number) {
  if (inspectionYearOffset(year)) return year;
  return year >= 1900 && year <= 2199 ? year + buddhistOffset : null;
}

export function thaiInspectionYear(year: number) {
  const converted = buddhistYear(year);
  return converted ? `พ.ศ. ${converted}` : `ปี ${year} ตามข้อมูล`;
}

export function thaiInspectionDate(value: string) {
  if (!validDate(value)) return '';
  const [year, month, day] = value.split('-').map(Number);
  const converted = buddhistYear(year);
  return converted ? `${day}/${month}/${converted}` : `${day}/${month} ปี ${year} ตามข้อมูล`;
}
