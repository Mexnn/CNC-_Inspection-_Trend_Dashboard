\set ON_ERROR_STOP on
BEGIN READ ONLY;
\pset format unaligned
\pset tuples_only on
WITH relations AS (
 SELECT c.oid,c.relname,c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='factory_v2' AND c.relkind IN ('r','v')
)
SELECT 'CATALOG|'||jsonb_build_object(
 'tables',(SELECT jsonb_agg(jsonb_build_object('name',r.relname,'kind',r.relkind,
  'columns',(SELECT jsonb_agg(jsonb_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),
    'nullable',NOT a.attnotnull,'identity',a.attidentity,'generated',a.attgenerated,
    'default',pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum)
    FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
    WHERE a.attrelid=r.oid AND a.attnum>0 AND NOT a.attisdropped),
  'constraints',(SELECT coalesce(jsonb_agg(jsonb_build_object('name',k.conname,'kind',k.contype,
    'definition',pg_get_constraintdef(k.oid,true),
    'columns',ARRAY(SELECT a.attname FROM unnest(k.conkey) WITH ORDINALITY m(attnum,ord)
      JOIN pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=m.attnum ORDER BY m.ord),
    'refTable',(SELECT c.relname FROM pg_class c WHERE c.oid=k.confrelid),
    'refColumns',ARRAY(SELECT a.attname FROM unnest(k.confkey) WITH ORDINALITY m(attnum,ord)
      JOIN pg_attribute a ON a.attrelid=k.confrelid AND a.attnum=m.attnum ORDER BY m.ord)) ORDER BY k.conname),'[]')
    FROM pg_constraint k WHERE k.conrelid=r.oid),
  'indexes',(SELECT coalesce(jsonb_agg(pg_get_indexdef(i.indexrelid) ORDER BY i.indexrelid),'[]')
    FROM pg_index i WHERE i.indrelid=r.oid)
 ) ORDER BY r.relname) FROM relations r)
)::text;
ROLLBACK;
