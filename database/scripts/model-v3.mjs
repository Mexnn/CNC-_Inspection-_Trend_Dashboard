import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';

export const fixtureProfile=JSON.parse(readFileSync(new URL('../fixture-profile-v3.json',import.meta.url),'utf8'));

export function parseSourceDDL(sql, table, count) {
  sql = sql.replaceAll('\r\n','\n');
  assert.match(table, /^report_(1562|1597)$/);
  const create = sql.match(new RegExp(`CREATE TABLE public\\.${table} \\(([\\s\\S]*?)\\n\\);`));
  assert.ok(create, `missing CREATE TABLE ${table}`);
  const columns = create[1].trim().split(',\n').map(line => {
    const m = line.trim().match(/^(\w+) (.+?)( NOT NULL)?$/);
    assert.ok(m, 'unsupported source column');
    return { name: m[1], type: m[2], notNull: Boolean(m[3]) };
  });
  assert.equal(columns.length, count, `${table} column count`);
  assert.match(sql, new RegExp(`ADD CONSTRAINT ${table}_pkey PRIMARY KEY \\(rep_top_id\\);`), 'missing primary key');
  return { columns, primaryKey: ['rep_top_id'] };
}

export function validateTarget(args, info) {
  assert.equal(args.host, '127.0.0.1', 'explicit IPv4 loopback host required');
  assert.match(args.port ?? '', /^\d{4,5}$/, 'explicit port required');
  assert.ok(args.database === 'CNC-_Inspection-_Trend_Dashboard'
    || /^cnc_mock_(qa|drift|rollback)_\d{14}$/.test(args.database ?? ''), 'approved project or isolated QA database name required');
  assert.ok(!/irepodb|prod/i.test(args.database), 'production target forbidden');
  assert.match(args.user ?? '', /^[a-z][a-z0-9_]+$/, 'explicit setup role required');
  assert.equal(info.db, args.database, 'database mismatch');
  assert.equal(info.port, Number(args.port), 'server port mismatch');
  assert.equal(info.address, '127.0.0.1', 'server must be loopback');
  assert.equal(info.marker, 'cnc-dashboard:mock:v1', 'missing mock database marker');
  assert.equal(info.user, args.user, 'connected user mismatch');
  assert.equal(info.owner, args.user, 'setup must own target database');
  assert.equal(info.superuser, false, 'setup must not be superuser');
  assert.equal(info.createdb, false, 'setup must not create databases');
  assert.equal(info.createrole, false, 'setup must not create roles');
  assert.equal(info.runtimeSafe, true, 'runtime role attributes/membership are unsafe');
}

const col = (i, suffix = 'n') => `cluster_1_${i}_${suffix}`;
const measure = (actual, std, min, max) => ({ kind: 'measurement', actual: col(actual), std: col(std, 't'), min: col(min), max: col(max) });
const choice = (i, suffix = 'n') => ({ kind: 'choice', actual: col(i, suffix) });
export const points = {
  center: [11,12,13,14].map(i => choice(i)).concat(
    [18,19].map(i => measure(i,15,16,17)), [25,26].map(i => measure(i,22,23,24)),
    [measure(61,64,65,60)], [32,34].map(i => measure(i,29,30,31)),
    [37,38,39].map(i => choice(i))),
  arm: [[93,94,95,96,148,146,147],[97,98,99,100,150,144,145],
    [101,102,103,104,149,142,143],[105,106,107,108,151,140,141],
    [109,110,111,112,152,138,139]].flatMap(a => a.slice(0,4).map(i => measure(i,a[4],a[5],a[6])))
    .concat([measure(113,154,135,136),measure(114,155,133,134),measure(115,156,131,132)],
      [117,118].map(i => measure(i,157,129,130)),[120,121].map(i => measure(i,158,127,128)),
      [123,124].map(i => measure(i,159,125,126)),[161,162,164,163,165,166].map(i => choice(i,'t'))),
};

export const sections = [
  { name: 'center', table: 'report_1562', model: 'cluster_1_0_t', serial: 'cluster_1_1_t', date: 'cluster_1_4_d' },
  { name: 'arm', table: 'report_1597', model: 'cluster_1_1_t', serial: 'cluster_1_2_t', date: 'cluster_1_5_d' },
];

export function seedSQL() {
  const literal=s=>`'${s.replaceAll("'","''")}'`;
  const numeric=s=>{assert.match(s,/^-?\d+(?:\.\d+)?$/);return `${s}::numeric`;};
  return sections.map(section => {
    const profile=fixtureProfile.sections[section.name];
    const dailyTotal=profile.models.reduce((n,m)=>n+m.perDay,0);
    assert.ok(profile.models.every(model=>model.perDay===120),'every model needs 120 candidates per day');
    let offset=0;
    const inserts=profile.models.map(model=>{
    const ordinal=`(${offset}+v)`;
    const values = new Map([
      ['rep_top_id',`${profile.primaryKeyStart} + d * ${dailyTotal} + ${ordinal}`],
      ['rep_top_name',literal(`CNC ${section.name} synthetic inspection`)],
      ['sys_regist_time', `timestamp '2026-10-23 08:00:00' + d * interval '1 day' + ${ordinal} * interval '1 minute'`],
      ['sys_update_time',`timestamp '2026-10-23 08:00:00' + d * interval '1 day' + ${ordinal} * interval '1 minute'`],
      ['sys_regist_user',"'fixture'"],['top_remarks1',"'SYNTHETIC MOCK ONLY - NOT REAL CNC DATA'"],
      ['public_status','(v % 2)'],['edit_refer_status','(v % 2)'],
      [section.model,literal(model.name)],
      [section.serial,`${literal(model.serial.prefix)} || lpad((${model.serial.start}+v)::text,${model.serial.digits},'0')`],
      [section.date,"timestamp '2026-10-23' + d * interval '1 day'"],
    ]);
    for (const [i,p] of points[section.name].entries()) {
      if (p.kind === 'choice') {
        const expr=`CASE WHEN ((v*37+d+${i}) % ${model.perDay}) < ${model.choices[p.actual].ngPerDay} THEN 1 ELSE 0 END`;
        values.set(p.actual,p.actual.endsWith('_t') ? `(${expr})::text` : expr);
      }
      else {
        const spec=model.specs[p.std],actual=model.actuals[p.actual];
        values.set(p.actual, `${numeric(actual.anchor)} + (((v+d+${i})%7)-3)*${numeric(actual.step)}`);
        values.set(p.std,literal(spec.std));
        values.set(p.min,numeric(spec.min)); values.set(p.max,numeric(spec.max));
      }
    }
    offset+=model.perDay;
    return `INSERT INTO expected_${section.table} (${[...values.keys()].join(', ')})
SELECT ${[...values.values()].join(', ')} FROM generate_series(0, 4) AS d CROSS JOIN generate_series(1, ${model.perDay}) AS v;`;
    });
    return `CREATE TEMP TABLE expected_${section.table} (LIKE public.${section.table}) ON COMMIT DROP;\n${inserts.join('\n')}`;
  }).join('\n');
}

export function snapshotSQL() {
  return `SELECT jsonb_object_agg(name,state) FROM (${sections.map(s=>`SELECT '${s.table}' AS name,
   jsonb_build_object('rows',count(*),'digest',md5(coalesce(jsonb_agg(to_jsonb(r) ORDER BY rep_top_id)::text,'[]')),
   'marker',obj_description('public.${s.table}'::regclass,'pg_class')) AS state FROM public.${s.table} r`).join(' UNION ALL ')}) snapshot;`;
}

export function completenessSQL() {
  const checks=sections.map(s=>{
    const full=points[s.name].map(p=>p.kind==='choice'
      ? `${p.actual} IS NOT NULL AND ${p.actual}::text IN (${p.actual.endsWith('_t') ? "'0','1'" : "'0.0000000000','1.0000000000'"})`
      : `${p.actual} IS NOT NULL AND ${p.std} IS NOT NULL AND btrim(${p.std})<>'' AND ${p.min} IS NOT NULL AND ${p.max} IS NOT NULL`).join(' AND ');
    const total=fixtureProfile.sections[s.name].models.reduce((n,m)=>n+m.perDay,0);
    const days=fixtureProfile.dates.days;
    return `IF (SELECT count(*) FROM public.${s.table})<>${days*total}
      OR EXISTS(SELECT 1 FROM public.${s.table} WHERE NOT (${full}))
      OR EXISTS(SELECT 1 FROM public.${s.table} GROUP BY sys_regist_time::date HAVING count(*)<>${total} OR count(DISTINCT (${s.model},${s.serial}))<>${total})
      OR EXISTS(SELECT 1 FROM public.${s.table} GROUP BY sys_regist_time::date, ${s.model} HAVING count(*)<>120 OR count(DISTINCT ${s.serial})<>120)
      OR (SELECT count(DISTINCT sys_regist_time::date) FROM public.${s.table})<>${days}
      THEN RAISE EXCEPTION 'snapshot completeness/count/dedup mismatch: ${s.table}'; END IF;`;
  });
  return `DO $complete$ BEGIN ${checks.join('\n')} END $complete$;`;
}

export function seedValidationSQL() {
  return sections.map(s => `IF EXISTS ((SELECT * FROM public.${s.table} EXCEPT ALL SELECT * FROM expected_${s.table})
    UNION ALL (SELECT * FROM expected_${s.table} EXCEPT ALL SELECT * FROM public.${s.table}))
    THEN RAISE EXCEPTION 'Mock snapshot differs: ${s.table}; no overwrite permitted'; END IF;`).join('\n');
}
