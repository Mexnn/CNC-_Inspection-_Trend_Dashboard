\set ON_ERROR_STOP on
SELECT current_database() = 'postgres' AND inet_server_port() = 55439 AND inet_server_addr() = '127.0.0.1'::inet AS target_ok \gset
\if :target_ok
SELECT 'CREATE DATABASE data_center' WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'data_center') \gexec
\else
\echo ERROR: unexpected maintenance target
\quit 3
\endif
