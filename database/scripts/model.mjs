import assert from 'node:assert/strict';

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
  return sections.map(section => {
    const label = section.name.toUpperCase();
    const values = new Map([
      ['rep_top_id','d * 30 + v'], ['rep_top_name',`'MOCK ${label} inspection'`],
      ['sys_regist_time', "timestamp '2026-10-23 08:00:00' + d * interval '1 day' + v * interval '1 minute'"],
      ['sys_update_time',"timestamp '2026-10-23 08:00:00' + d * interval '1 day' + v * interval '1 minute'"],
      ['sys_regist_user',"'MOCK'"],['top_remarks1',"'SYNTHETIC MOCK ONLY - NOT REAL CNC DATA'"],
      ['public_status','(v % 2)'],['edit_refer_status','(v % 2)'],
      [section.model,`'MOCK-${label}'`],
      [section.serial,`'MOCK-${label}-' || lpad(v::text, 3, '0')`],
      [section.date,"timestamp '2026-10-23' + d * interval '1 day'"],
    ]);
    for (const [i,p] of points[section.name].entries()) {
      if (p.kind === 'choice') values.set(p.actual, p.actual.endsWith('_t') ? `((v + ${i}) % 2)::text` : `(v + ${i}) % 2`);
      else {
        // Synthetic bounds are deliberately invented fixture values, never real specifications.
        values.set(p.actual, `CASE WHEN v = 1 THEN 0::numeric ELSE ((v + ${i}) % 25 - 12)::numeric / 10 END`);
        values.set(p.std, "'MOCK 0 +/- 1'");
        values.set(p.min, '-1::numeric'); values.set(p.max, '1::numeric');
      }
    }
    return `CREATE TEMP TABLE expected_${section.table} (LIKE public.${section.table}) ON COMMIT DROP;
INSERT INTO expected_${section.table} (${[...values.keys()].join(', ')})
SELECT ${[...values.values()].join(', ')} FROM generate_series(0, 4) AS d CROSS JOIN generate_series(1, 30) AS v;`;
  }).join('\n');
}

export function seedValidationSQL() {
  return sections.map(s => `IF EXISTS ((SELECT * FROM public.${s.table} EXCEPT ALL SELECT * FROM expected_${s.table})
    UNION ALL (SELECT * FROM expected_${s.table} EXCEPT ALL SELECT * FROM public.${s.table}))
    THEN RAISE EXCEPTION 'Mock snapshot differs: ${s.table}; no overwrite permitted'; END IF;`).join('\n');
}
