"""Bounded, read-only PostgreSQL sampling through the installed psql client."""
import json
import os
import subprocess
import time


QUERY = """
WITH db AS (
  SELECT d.oid, pg_database_size(d.oid) AS bytes,
         s.xact_commit + s.xact_rollback AS transactions,
         s.blks_hit, s.blks_read, s.deadlocks, s.stats_reset
  FROM pg_database d JOIN pg_stat_database s ON s.datid = d.oid
  WHERE NOT d.datistemplate AND d.datallowconn
), activity AS (
  SELECT count(*) AS connections,
         count(*) FILTER (WHERE state = 'active') AS active
  FROM pg_stat_activity
  WHERE backend_type = 'client backend' AND pid <> pg_backend_pid()
)
SELECT json_build_object(
  'version', current_setting('server_version'),
  'started_at', extract(epoch FROM pg_postmaster_start_time()),
  'uptime', extract(epoch FROM clock_timestamp() - pg_postmaster_start_time()),
  'connections', activity.connections, 'active', activity.active,
  'max_connections', current_setting('max_connections')::int,
  'databases', (SELECT count(*) FROM db),
  'size', (SELECT coalesce(sum(bytes), 0) FROM db),
  'transactions', (SELECT coalesce(sum(transactions), 0) FROM db),
  'cache_hit', (SELECT round(100.0 * sum(blks_hit) /
                      nullif(sum(blks_hit + blks_read), 0), 1) FROM db),
  'deadlocks', (SELECT coalesce(sum(deadlocks), 0) FROM db),
  'reset_signature', (SELECT json_agg(json_build_array(oid, stats_reset) ORDER BY oid) FROM db)
) FROM activity;
"""


class PostgresMetrics:
    def __init__(self):
        self.previous = None

    def collect(self):
        env = dict(os.environ, PGCONNECT_TIMEOUT='1',
                   PGAPPNAME='mi3-monitor',
                   PGOPTIONS='-c default_transaction_read_only=on -c statement_timeout=1200')
        try:
            result = subprocess.run(
                ['psql', '-X', '-w', '-qAt', '-v', 'ON_ERROR_STOP=1',
                 '-h', '/var/run/postgresql', '-U', 'mi3_monitor', '-d', 'postgres',
                 '-c', QUERY], env=env, capture_output=True, text=True,
                timeout=2, check=True)
            data = json.loads(result.stdout)
            now = time.monotonic()
            signature = (data.pop('started_at'), data.pop('reset_signature'))
            transactions = data.pop('transactions')
            data['transactions_per_second'] = None
            if self.previous:
                old_time, old_transactions, old_signature = self.previous
                if signature == old_signature and transactions >= old_transactions and now > old_time:
                    data['transactions_per_second'] = round((transactions - old_transactions) / (now - old_time), 2)
            self.previous = (now, transactions, signature)
            data.update(status='online', sampled_at=time.time())
            return data
        except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError):
            self.previous = None
            # Do not expose SQL, connection details, or stderr through the public API.
            return {'status': 'unavailable', 'sampled_at': time.time()}
