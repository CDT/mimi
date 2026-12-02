import json
import sys
import time
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
from crypto_market import MarketMonitor, comparison_prices, quote, sina_history, sina_quotes


class MarketTests(unittest.TestCase):
    @patch('crypto_market.sina_quotes')
    @patch('crypto_market.bitcoin_quote')
    def test_independent_sources_and_preserved_quotes(self, bitcoin, sina):
        market = MarketMonitor()
        self.assertEqual(market.snapshot()['assets'], [])
        original = quote('GC', 3600, 3580, time.time())
        sina.return_value = [original]
        bitcoin.side_effect = OSError('Offline')
        market.refresh()
        self.assertEqual(market.snapshot()['assets'][0]['price'], 3600)
        sina.return_value = [quote('GC', 3590, 3580, original['updated'] - 10)]
        market.refresh()
        self.assertEqual(market.snapshot()['assets'][0]['price'], 3600)

    def test_reference_date_uses_last_available_close_on_or_before_target(self):
        closes = [(date(2026, 11, 6), '100'), (date(2026, 11, 30), '105'),
                  (date(2026, 12, 4), 'bad'), (date(2026, 12, 3), '110'),
                  (date(2026, 12, 7), '120')]
        self.assertEqual(comparison_prices(closes, date(2026, 12, 11)), {'7d': 110, '30d': 100})
        self.assertEqual(comparison_prices(closes[1:], date(2026, 12, 11)), {'7d': 110})

    @patch('crypto_market.daily_closes')
    def test_snapshot_calculates_all_three_returns(self, daily_closes):
        daily_closes.return_value = [(date(2026, 11, 1), '80'), (date(2026, 11, 25), '100')]
        market = MarketMonitor()
        market.assets['BTC'] = quote('BTC', 120, 125, 1796169600)
        market.refresh_references()
        market.refresh_references()
        self.assertEqual(daily_closes.call_count, 1)
        changes = market.snapshot()['assets'][0]['changes']
        for period, value in {'1d': -4, '7d': 20, '30d': 50}.items():
            self.assertAlmostEqual(changes[period], value)

    @patch('crypto_market.fetch_text')
    def test_sina_quote_parsing(self, request):
        china = [''] * 32
        china[2:4] = ['100', '101']
        china[30:32] = ['2026-12-02', '15:00:00']
        data = {
            'sh000001': china,
            'gb_aapl': ['Apple', '110', '10', '2026-12-02 10:00:00', '10'],
            'gb_msft': ['Microsoft', 'NaN', '1', '2026-12-02 10:00:00', '1'],
        }
        request.return_value = '\n'.join(f'var hq_str_{symbol}="{",".join(fields)}";' for symbol, fields in data.items())
        rows = {row['symbol']: row for row in sina_quotes()}
        self.assertEqual(set(rows), {'000001', 'AAPL'})
        self.assertEqual(rows['000001']['price'], 101)
        self.assertEqual(rows['AAPL']['reference'], 100)

    @patch('crypto_market.fetch_text')
    def test_gold_history_parses_session_header_and_minute_rows(self, request):
        request.return_value = 'var data=(' + json.dumps({'minLine_1d': [
            ['2026-12-02', '3600', 'cme', '', '07:00', '3605', '0', '0', '3605', '2026-12-02 07:00:00'],
            ['07:01', '3610', '0', '0', '3610', '2026-12-02 07:01:00'],
        ]}) + ');'
        self.assertEqual([point['price'] for point in sina_history('GC', '1D')], [3605, 3610])

    @patch('crypto_market.bitcoin_history')
    def test_history_cache_and_validation(self, history):
        market = MarketMonitor()
        history.return_value = [{'time': 2000, 'price': 110}, {'time': 1000, 'price': 100}]
        result = market.history('BTC', '1D')
        self.assertEqual(result['points'][0]['price'], 100)
        self.assertFalse(market.history('BTC', '1D')['stale'])
        self.assertEqual(history.call_count, 1)
        for symbol, period in [('http://localhost', '1D'), ('BTC', 'invalid')]:
            with self.assertRaises(ValueError):
                market.history(symbol, period)
        market.histories[('BTC', '1D')]['fetched_at'] -= 130
        history.side_effect = OSError('Offline')
        self.assertTrue(market.history('BTC', '1D')['stale'])


if __name__ == '__main__':
    unittest.main()
