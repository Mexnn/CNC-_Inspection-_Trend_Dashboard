import { createHash } from 'node:crypto';

const axisLabels = [
  ['lh_x', 'LH · X'], ['lh_y', 'LH · Y'], ['rh_x', 'RH · X'], ['rh_y', 'RH · Y'],
] as const;

const boreGroups = [
  ['b1', '1 ขนาดรู Machine จุด Top boss', 93, 148, 146, 147],
  ['b2', '2 ขนาดรู Machine จุด Bracket', 97, 150, 144, 145],
  ['b3', '3 ขนาดรู Machine จุด Center boss', 101, 149, 142, 143],
  ['b4', '4 ขนาดรู Machine จุด Foot boss', 105, 151, 140, 141],
] as const;

type PointIdentity = { id: string; group: string; label: string; component: string };
export type BoomPointMapping = PointIdentity & ({ kind: 'choice'; actual: number } |
  { kind: 'measurement'; actual: number; std: number; min: number; max: number });

// Factory cluster IDs on sheet 1. Each approved Form fingerprint binds these
// IDs to the Check Sheet cells and definition parameters, including choice codes.
export const boomMapping: readonly BoomPointMapping[] = [
  ...boreGroups.flatMap(([group, label, first, std, min, max]) =>
    axisLabels.map(([side, component], index) => ({
      id: group + '_' + side, group, label, component,
      kind: 'measurement' as const, actual: first + index, std, min, max,
    }))),
  { id:'b5_width', group:'b5', label:'5 ความกว้างด้านใน Top boss', component:'ความกว้าง', kind:'measurement', actual:113, std:154, min:135, max:136 },
  { id:'b6_width', group:'b6', label:'6 ความกว้างด้านนอก Foot boss', component:'ความกว้าง', kind:'measurement', actual:115, std:155, min:133, max:134 },
  { id:'b7_bushing', group:'b7', label:'7 ตรวจสอบการอัดบูช Foot boss', component:'การอัดบูช', kind:'choice', actual:89 },
  { id:'b7_pin', group:'b7', label:'7 ตรวจด้วยการสวม Pin จุด Foot boss', component:'การสวม Pin', kind:'choice', actual:90 },
  { id:'b7_gap_lh', group:'b7_gap', label:'7 ความลึกบ่าของบูช Foot boss (Gap)', component:'LH', kind:'measurement', actual:123, std:159, min:125, max:126 },
  { id:'b7_gap_rh', group:'b7_gap', label:'7 ความลึกบ่าของบูช Foot boss (Gap)', component:'RH', kind:'measurement', actual:124, std:159, min:125, max:126 },
];
export const boomFields = { model:1, serial:2, date:5 } as const;
export const boomClusterIds = [...new Set([
  ...Object.values(boomFields), ...boomMapping.flatMap(point => point.kind === 'choice'
    ? [point.actual] : [point.actual, point.std, point.min, point.max]),
])].sort((a,b) => a-b);

export const boomFormOrigin = 1389;
export const boomHistory = [1389,1391,1393,1395,1396,1397,1398,1399,1400,1444,1445,1463,1508,1510,1558,1595,1644,1647,1650,1652,1653,1729] as const;
export const boomFormLimit = 128;

export function coversBoomFormHistory(formIds: readonly number[]): boolean {
  const unique = new Set(formIds);
  return formIds.length <= boomFormLimit && unique.size === formIds.length &&
    formIds.every(id => Number.isSafeInteger(id) && id > 0) &&
    boomHistory.every(id => unique.has(id));
}

const earlier = 'af9b2ff916aa102388d3ded4d7b7bf6cd4739b7cb93d6499f14996b0df57ac0c';
const current = '1461427a06e58431af24d2782e5fe110ce0f8e6aa7d12293cf8335eb899e63a4';
const latestTemplate = '2a21a2c2d3eff8363395b020938a3dc300412bb505711c8507f3e575de7cdfe5';
const formEvidence = [
  [1463, earlier, '022fa65f991af0836ebcafe653e2ab10bbd85dd6fa001ea506cb6bf32af8ffa9'],
  [1508, earlier, 'b3a8ff1c6c83a551a293f2271ee6201ebb1b7e4159a2a164a4b6ab6deb030d20'],
  [1510, earlier, 'b3a8ff1c6c83a551a293f2271ee6201ebb1b7e4159a2a164a4b6ab6deb030d20'],
  [1558, earlier, 'c96020fd1c691b96569e6d3c6a421249a801914b1e8bfc0d0241941c6bcb77ba'],
  [1595, earlier, '734dcf49cbea2d396c113e0e5778c8db0939ffe7374945c7c24aced6f209d524'],
  [1652, current, 'df5ce65e78b8c7fc00ead4fc07237b4edb520573cca9cd5741183f0ed74dd466'],
  [1653, current, '4deb007e729808e748ae776241fecf72bc33829ba0dc0dd9ca145790337684e3'],
  [1729, current, latestTemplate],
] as const;
export const registeredBoomForms: ReadonlyMap<number,string> = new Map(
  formEvidence.map(([id,fields,template])=>[id,fields+':'+template]),
);

export type BoomFormField = {
  cluster_id: number;
  cluster_type: string;
  cell_addr: string;
  params: string;
};
export function boomFormFingerprint(fields: readonly BoomFormField[]): string | null {
  const ordered = [...fields].sort((a,b) => a.cluster_id-b.cluster_id);
  if (ordered.length !== boomClusterIds.length ||
      ordered.some((field,index) => field.cluster_id !== boomClusterIds[index])) return null;
  const canonical = ordered.map(({cluster_id,cluster_type,cell_addr,params}) =>
    ({cluster_id,cluster_type,cell_addr,params}));
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

export function verifiedBoomMapping(form: number, revision: number, fields: string | null, template: string | null): string | null {
  if (fields === null || template === null) return null;
  const fingerprint = fields+':'+template;
  const expected = registeredBoomForms.get(form);
  if (expected !== undefined) return fingerprint === expected ? expected : null;
  // Earlier unverified historical definitions stay quarantined. A new
  // revision must be independently linked to BOOM by Source discovery first.
  return revision > boomHistory.length && fields === current && template === latestTemplate ? fingerprint : null;
}
