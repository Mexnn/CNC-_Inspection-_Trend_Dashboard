// All relation names are fixed except an independently discovered numeric projection.
const reportColumns = `rep_top_id AS id, rep_top_org AS original, rev_no AS revision, def_top_id AS "formId",
  edit_refer_status::text AS status, deleted::text, sys_regist_time::text AS "registeredAt",
  sys_update_time::text AS "updatedAt"`;
export const identitySql = `SELECT host(inet_server_addr()) AS host, inet_server_port() AS port,
  current_database() AS database, current_user AS "user", session_user AS login,
  current_setting('transaction_read_only') AS read_only, r.rolsuper AS superuser,
  s.ssl AS tls, transaction_timestamp()::text AS token,
  (SELECT shobj_description(oid,'pg_database') FROM pg_database WHERE datname=current_database()) AS marker
  FROM pg_catalog.pg_roles r LEFT JOIN pg_catalog.pg_stat_ssl s ON s.pid=pg_backend_pid()
  WHERE r.rolname=current_user`;

export const sql = {
  'source-indexes': `WITH scoped AS (SELECT (row_number() OVER (ORDER BY c.relname, idx.relname))::int AS id,
      c.relname AS relation, idx.relname AS index, i.indisvalid AS valid,
      pg_catalog.pg_get_indexdef(i.indexrelid) AS definition
    FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid=i.indrelid
    JOIN pg_catalog.pg_class idx ON idx.oid=i.indexrelid
    JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname IN ('def_top','def_sheet','def_cluster','rep_top','rep_sheet','rep_cluster')
    AND $1::int IN (893,1394,1389))
    SELECT * FROM scoped WHERE id>$2::int ORDER BY id LIMIT $3::int`,
  forms: `SELECT /* forms */ def_top_id AS id, def_top_org AS original, rev_no AS revision,
   def_top_name AS name, public_status::text AS publication, deleted::text,
   sys_regist_time::text AS "registeredAt", sys_update_time::text AS "updatedAt",
   (SELECT c.oid::regclass::text FROM pg_catalog.pg_class c
    WHERE c.oid=pg_catalog.to_regclass('public.report_'||def_top_id::text) AND c.relkind IN ('r','p')) AS projection
   FROM public.def_top WHERE (def_top_org=$1::int OR def_top_id=$1::int) AND def_top_id>$2::int
   ORDER BY def_top_id LIMIT $3::int`,
  'definition-sheets': `SELECT /* definition-sheets */ def_sheet_id AS id, def_top_id AS "formId", def_sheet_no AS number
   FROM public.def_sheet WHERE def_top_id=$1::int AND def_sheet_id>$2::int ORDER BY def_sheet_id LIMIT $3::int`,
  'definition-fields': `SELECT /* definition-fields */ cluster_id AS id, def_sheet_id AS "sheetId",
   cluster_type::text AS type, cell_addr AS address,
   CASE WHEN octet_length(input_parameter::text)<=8192 THEN input_parameter::text END AS parameters,
   coalesce(octet_length(input_parameter::text)>8192,false) AS oversize
   FROM public.def_cluster WHERE def_sheet_id=$1::int AND cluster_id>$2::int ORDER BY cluster_id LIMIT $3::int`,
  reports: `SELECT /* reports */ ${reportColumns} FROM public.rep_top
   WHERE def_top_id=$1::int AND rep_top_id>$2::int
   ORDER BY rep_top_id LIMIT $3::int`,
  lineage: `SELECT /* lineage */ ${reportColumns} FROM public.rep_top
   WHERE (rep_top_id=$1::int OR rep_top_org=$1::int) AND rep_top_id>$2::int
   ORDER BY rep_top_id LIMIT $3::int`,
  'report-sheets': `SELECT /* report-sheets */ rep_sheet_id AS id, rep_top_id AS "reportId", rep_sheet_no AS number
   FROM public.rep_sheet WHERE rep_top_id=$1::int AND rep_sheet_id>$2::int ORDER BY rep_sheet_id LIMIT $3::int`,
  cells: `SELECT /* cells */ cluster_id AS id, rep_sheet_id AS "sheetId", cluster_type::text AS type,
   CASE WHEN octet_length(input_value::text)<=8192 THEN input_value::text END AS value,
   coalesce(octet_length(input_value::text)>8192,false) AS oversize
   FROM public.rep_cluster WHERE rep_sheet_id=$1::int AND cluster_id>$2::int ORDER BY cluster_id LIMIT $3::int`,
  'projection-schema': `SELECT /* projection-schema */ a.attnum AS id,a.attname AS name,
   pg_catalog.format_type(a.atttypid,a.atttypmod) AS type FROM pg_catalog.pg_attribute a
   WHERE a.attrelid=pg_catalog.to_regclass('public.report_'||$1::int::text)
   AND a.attnum>$2::smallint AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attnum LIMIT $3::int`,
} as const;

export type ReadOperation = keyof typeof sql | 'projection-row';
export function projectionSql(formId:number) {
  if(!Number.isSafeInteger(formId) || formId<=0 || formId>2_147_483_647) throw Error('FACTORY_FORM_SCOPE');
  return `SELECT /* projection-row */ p.rep_top_id AS id,
    CASE WHEN octet_length(selected.payload::text)<=8192 THEN selected.payload END AS payload,
    coalesce(octet_length(selected.payload::text)>8192,false) AS oversize
    FROM public.report_${formId} p CROSS JOIN LATERAL (
      SELECT jsonb_object_agg(name,to_jsonb(p)->name) AS payload FROM unnest($3::text[]) fields(name)
    ) selected WHERE p.rep_top_id=$1::int AND p.rep_top_id>$2::int AND p.def_top_id=$5::int
    ORDER BY p.rep_top_id LIMIT $4::int`;
}
