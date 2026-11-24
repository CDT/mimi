import json
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
from pg_metrics import PostgresMetrics


class PostgresTests(unittest.TestCase):
    def reading(self, transactions=100, reset='initial', started=10):
        return subprocess.CompletedProcess([], 0, json.dumps({
            'started_at': started, 'reset_signature': [[1, reset]],
            'transactions': transactions, 'connections': 0, 'active': 0,
            'cache_hit': None, 'size': 0, 'databases': 1,
        }), '')

    @patch('pg_metrics.subprocess.run')
    @patch('pg_metrics.time.monotonic', side_effect=[10, 15, 20, 25, 30])
    def test_rates_and_resets(self, clock, run):
        run.side_effect = [self.reading(), self.reading(110), self.reading(5, 'reset'),
                           self.reading(2, 'reset'), self.reading(10, 'reset', 20)]
        collector = PostgresMetrics()
        self.assertIsNone(collector.collect()['transactions_per_second'])
        self.assertEqual(collector.collect()['transactions_per_second'], 2)
        for _ in range(3):
            self.assertIsNone(collector.collect()['transactions_per_second'])
        kwargs = run.call_args.kwargs
        self.assertEqual(kwargs['timeout'], 2)
        self.assertIn('default_transaction_read_only=on', kwargs['env']['PGOPTIONS'])

    @patch('pg_metrics.subprocess.run')
    def test_failure_does_not_leak_details_or_keep_rate(self, run):
        collector = PostgresMetrics()
        for failure in [FileNotFoundError('missing psql'), subprocess.TimeoutExpired('psql', 2),
                        subprocess.CalledProcessError(1, 'psql', stderr='private details')]:
            collector.previous = (10, 20, None)
            run.side_effect = failure
            data = collector.collect()
            self.assertEqual(data['status'], 'unavailable')
            self.assertEqual(set(data), {'status', 'sampled_at'})
            self.assertIsNone(collector.previous)
        run.side_effect = None
        run.return_value = subprocess.CompletedProcess([], 0, 'not json', '')
        self.assertEqual(collector.collect()['status'], 'unavailable')


if __name__ == '__main__':
    unittest.main()
