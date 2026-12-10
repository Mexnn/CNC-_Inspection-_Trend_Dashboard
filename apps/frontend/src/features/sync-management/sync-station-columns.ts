export const stageColumns = {
  direct: ['ข้อมูลจากโรงงาน', 'ข้อมูลในเว็บไซต์'],
  sync1: ['ข้อมูลจากโรงงาน', 'ข้อมูลในฐานกลาง'],
  sync2: ['ข้อมูลจากฐานกลาง', 'ข้อมูลในเว็บไซต์'],
} as const;

export type StageKey = keyof typeof stageColumns;
