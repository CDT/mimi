"""Shared quotes and on-demand price history for Mimi's market watch."""
import gzip
import json
import math
import re
import threading
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

CHINA = timezone(timedelta(hours=8))
SINA_SYMBOLS = {
    'GC': 'hf_GC',
    'AAPL': 'gb_aapl', 'MSFT': 'gb_msft', 'NVDA': 'gb_nvda',
    'AMZN': 'gb_amzn', 'GOOGL': 'gb_googl', 'META': 'gb_meta', 'TSLA': 'gb_tsla',
    'IXIC': 'gb_$ixic', 'SPX': 'gb_$inx',
    '000001': 'sh000001', '399001': 'sz399001', '399006': 'sz399006', '000300': 'sh000300',
}
SYMBOLS = ('BTC', *SINA_SYMBOLS)
PERIODS = {'1D': (1, '5m'), '7D': (7, '1d'), '30D': (30, '1d')}
BINANCE = ('https://data-api.binance.vision', 'https://api.binance.me')
SINA_US = 'https://stock.finance.sina.com.cn/usstock/api/jsonp.php/var%20data=/US_MinKService.'
SINA_GOLD = 'https://stock2.finance.sina.com.cn/futures/api/jsonp.php/var%20data=/GlobalFuturesService.'
SINA_CN = 'https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData'
DATA_ERRORS = (OSError, ValueError, KeyError, TypeError, IndexError)
LONG_WINDOWS = {'7d': 7, '30d': 30}


def fetch_text(url, params=None, encoding='utf-8'):
    if params:
        url += '?' + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={
        'User-Agent': 'Mozilla/5.0', 'Referer': 'https://finance.sina.com.cn/',
        'Accept-Encoding': 'gzip',
    })
    with urllib.request.urlopen(req, timeout=6) as response:
        body = response.read()
        if response.headers.get('Content-Encoding') == 'gzip':
            body = gzip.decompress(body)
    return body.decode(encoding)


def binance_json(path, params):
    for base in BINANCE:
        try:
            return json.loads(fetch_text(base + path, params))
        except (OSError, ValueError):
            continue
    raise OSError('Binance unavailable')


def positive(value):
    number = float(value)
    if not math.isfinite(number) or number <= 0:
        raise ValueError('Invalid market value')
    return number


def timestamp(value, zone):
    return datetime.fromisoformat(value).replace(tzinfo=zone).timestamp()


def quote(symbol, price, reference, updated):
    return {'symbol': symbol, 'price': positive(price), 'reference': positive(reference),
            'updated': positive(updated), 'fetched_at': time.time()}


def bitcoin_quote():
    row = binance_json('/api/v3/ticker/24hr', {'symbol': 'BTCUSDT'})
    return [quote('BTC', row['lastPrice'], row['openPrice'], float(row['closeTime']) / 1000)]


def sina_quotes():
    text = fetch_text('https://hq.sinajs.cn/list=' + ','.join(SINA_SYMBOLS.values()), encoding='gb18030')
    rows = dict(re.findall(r'var hq_str_([^=]+)="([^"]*)";', text))
    assets = []
    for symbol, code in SINA_SYMBOLS.items():
        try:
            fields = rows[code].split(',')
            if code.startswith(('sh', 'sz')):
                price, reference = fields[3], fields[2]
                updated = timestamp(fields[30] + ' ' + fields[31], CHINA)
            elif code.startswith('gb_'):
                price = fields[1]
                reference = float(price) - float(fields[4])
                updated = timestamp(fields[3], CHINA)
            else:
                price, reference = fields[0], fields[7]
                updated = timestamp(fields[12] + ' ' + fields[6], CHINA)
            assets.append(quote(symbol, price, reference, updated))
        except DATA_ERRORS:
            continue
    return assets


def sina_json(url, params):
    text = fetch_text(url, params)
    if 'var data=(' in text:
        return json.loads(text.split('var data=(', 1)[1].rsplit(');', 1)[0])
    return json.loads(text)


def sina_history(symbol, period):
    if period != '1D':
        closes = sorted(daily_closes(symbol), key=lambda row: row[0])
        if not closes:
            return []
        days, _ = PERIODS[period]
        cutoff = closes[-1][0] - timedelta(days=days - 1)
        return [{'time': int(timestamp(date.isoformat(), timezone.utc) * 1000), 'price': positive(price)}
                for date, price in closes if date >= cutoff and price and float(price) > 0]

    code = SINA_SYMBOLS[symbol]
    zone = CHINA
    if code.startswith(('sh', 'sz')):
        data = sina_json(SINA_CN, {'symbol': code, 'scale': 5, 'ma': 'no', 'datalen': 48})
        rows = [(row['day'], row['close']) for row in data]
    elif code.startswith('gb_'):
        ticker = {'IXIC': '.IXIC', 'SPX': '.INX'}.get(symbol, symbol)
        data = sina_json(SINA_US + 'getMinK', {'symbol': ticker, 'type': 5})
        rows = [(row['d'], row['c']) for row in data]
        zone = ZoneInfo('America/New_York')
    else:
        data = sina_json(SINA_GOLD + 'getGlobalFuturesMinLine', {'symbol': 'GC'})
        rows = [(row[-1], row[-5]) for row in data['minLine_1d']]

    rows.sort()
    if code != 'hf_GC' and rows:
        rows = [(date, price) for date, price in rows if date[:10] == rows[-1][0][:10]]

    return [{'time': int(timestamp(date, zone) * 1000), 'price': positive(price)}
            for date, price in rows if price and float(price) > 0]


def daily_closes(symbol):
    if symbol == 'BTC':
        rows = binance_json('/api/v3/klines', {'symbol': 'BTCUSDT', 'interval': '1d', 'limit': 45})
        return [(datetime.fromtimestamp(row[0] / 1000, timezone.utc).date(), row[4]) for row in rows]
    code = SINA_SYMBOLS[symbol]
    if code.startswith(('sh', 'sz')):
        rows = sina_json(SINA_CN, {'symbol': code, 'scale': 240, 'ma': 'no', 'datalen': 45})
        dates_and_prices = [(row['day'], row['close']) for row in rows]
    elif code.startswith('gb_'):
        ticker = {'IXIC': '.IXIC', 'SPX': '.INX'}.get(symbol, symbol)
        rows = sina_json(SINA_US + 'getDailyK', {'symbol': ticker})
        dates_and_prices = [(row['d'], row['c']) for row in rows[-45:]]
    else:
        rows = sina_json(SINA_GOLD + 'getGlobalFuturesDailyKLine', {'symbol': 'GC'})
        dates_and_prices = [(row['date'], row['close']) for row in rows[-45:]]
    return [(datetime.fromisoformat(date).date(), price) for date, price in dates_and_prices]


def session_day(asset):
    symbol = asset['symbol']
    if symbol == 'BTC':
        zone = timezone.utc
    elif SINA_SYMBOLS[symbol].startswith('gb_'):
        zone = ZoneInfo('America/New_York')
    else:
        zone = CHINA
    return datetime.fromtimestamp(asset['updated'], zone).date()


def comparison_prices(closes, day):
    references = {}
    newest_first = sorted(closes, key=lambda row: row[0], reverse=True)
    for period, days in LONG_WINDOWS.items():
        target = day - timedelta(days=days)
        for date, price in newest_first:
            if date < target - timedelta(days=10):
                break
            if date <= target:
                try:
                    references[period] = positive(price)
                    break
                except (ValueError, TypeError):
                    continue
    return references


def bitcoin_history(period):
    days, interval = PERIODS[period]
    end = int(time.time() * 1000)
    rows = binance_json('/api/v3/klines', {
        'symbol': 'BTCUSDT', 'interval': interval,
        'startTime': end - days * 86400000, 'endTime': end, 'limit': 300,
    })
    return [{'time': int(row[0]), 'price': positive(row[4])} for row in rows]


class MarketMonitor:
    def __init__(self):
        self.lock = threading.Lock()
        self.history_locks = {(s, p): threading.Lock() for s in SYMBOLS for p in PERIODS}
        self.assets = {}
        self.histories = {}
        self.daily_references = {}

    def refresh(self):
        with ThreadPoolExecutor(max_workers=2) as executor:
            requests = [executor.submit(source) for source in (bitcoin_quote, sina_quotes)]
            for request in as_completed(requests):
                try:
                    assets = request.result()
                except DATA_ERRORS:
                    continue
                with self.lock:
                    for asset in assets:
                        previous = self.assets.get(asset['symbol'])
                        if previous is None or asset['updated'] >= previous['updated']:
                            self.assets[asset['symbol']] = asset

    def refresh_references(self):
        with self.lock:
            assets = list(self.assets.values())
        pending = {}
        for asset in assets:
            try:
                day = session_day(asset)
            except KeyError:
                continue
            symbol = asset['symbol']
            with self.lock:
                cached = self.daily_references.get(symbol)
            if not cached or cached[0] != day or (
                len(cached[1]) != len(LONG_WINDOWS) and time.monotonic() - cached[2] >= 300
            ):
                pending[symbol] = day
        if not pending:
            return

        with ThreadPoolExecutor(max_workers=4) as executor:
            requests = {executor.submit(daily_closes, symbol): symbol for symbol in pending}
            for request in as_completed(requests):
                symbol = requests[request]
                day = pending[symbol]
                try:
                    references = comparison_prices(request.result(), day)
                except DATA_ERRORS:
                    continue
                with self.lock:
                    self.daily_references[symbol] = (day, references, time.monotonic())

    def snapshot(self):
        with self.lock:
            assets = []
            for asset in self.assets.values():
                prices = {'1d': asset['reference']}
                cached = self.daily_references.get(asset['symbol'])
                if cached and cached[0] == session_day(asset):
                    prices.update(cached[1])
                changes = {period: (asset['price'] / reference - 1) * 100
                           for period, reference in prices.items()}
                assets.append(dict(asset, changes=changes))
            return {'assets': assets}

    def history(self, symbol, period):
        key = (symbol, period)
        if key not in self.history_locks:
            raise ValueError('Unsupported market or period')
        with self.history_locks[key]:
            cached = self.histories.get(key)
            if cached and time.time() - cached['fetched_at'] < 120:
                return dict(cached, stale=False)
            try:
                points = bitcoin_history(period) if symbol == 'BTC' else sina_history(symbol, period)
                if len(points) < 2:
                    raise ValueError('Insufficient history')
                result = {'points': sorted(points, key=lambda p: p['time']),
                          'fetched_at': time.time(), 'source': 'Binance' if symbol == 'BTC' else 'Sina'}
                self.histories[key] = result
                return dict(result, stale=False)
            except DATA_ERRORS:
                if cached:
                    return dict(cached, stale=True)
                raise OSError('Price history unavailable')
