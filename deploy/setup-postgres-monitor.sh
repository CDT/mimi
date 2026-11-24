#!/bin/sh
# Run once with sudo on the device; peer authentication keeps passwords out of the app.
set -eu
config=/etc/postgresql/15/main
backup=/var/backups/mi3-monitor
mkdir -p "$backup"
stamp=$(date +%Y%m%d-%H%M%S)
cp "$config/pg_hba.conf" "$backup/pg_hba-$stamp.conf"
cp "$config/pg_ident.conf" "$backup/pg_ident-$stamp.conf"
su -s /bin/sh postgres -c 'psql -X -v ON_ERROR_STOP=1 -d postgres' <<'SQL'
SELECT 'CREATE ROLE mi3_monitor LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION CONNECTION LIMIT 2'
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'mi3_monitor') \gexec
GRANT pg_monitor TO mi3_monitor;
ALTER ROLE mi3_monitor SET default_transaction_read_only = on;
ALTER ROLE mi3_monitor SET statement_timeout = '1200ms';
GRANT CONNECT ON DATABASE postgres TO mi3_monitor;
SQL
if ! grep -q '^mi3_metrics[[:space:]]' "$config/pg_ident.conf"; then
    printf '\nmi3_metrics diy mi3_monitor\n' >> "$config/pg_ident.conf"
fi
if ! grep -q '^local postgres mi3_monitor peer map=mi3_metrics$' "$config/pg_hba.conf"; then
    sed -i '1i local postgres mi3_monitor peer map=mi3_metrics' "$config/pg_hba.conf"
fi
su -s /bin/sh postgres -c "psql -X -v ON_ERROR_STOP=1 -d postgres -c 'SELECT pg_reload_conf();'"
