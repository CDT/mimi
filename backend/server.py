#!/usr/bin/env python3
"""Read-only system metrics, sampled once per two seconds; no dependencies."""
import json
import os
import sys
from pathlib import Path
import shutil
import socket
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pg_metrics import PostgresMetrics
from crypto_market import MarketMonitor
from news_feed import NewsFeed
from urllib.parse import urlsplit, parse_qs

snapshot = {}
sampled_at = 0
lock = threading.Lock()
pg_snapshot = {'status': 'checking'}
crypto_market = MarketMonitor()
news_feed = NewsFeed()


def sample_news():
    while True:
        news_feed.refresh()
        time.sleep(120)


def sample_crypto():
    while True:
        crypto_market.refresh()
        crypto_market.refresh_references()
        time.sleep(60)


def sample_postgres():
    collector = PostgresMetrics()
    while True:
        data = collector.collect()
        with lock:
            pg_snapshot.clear()
            pg_snapshot.update(data)
        time.sleep(5)


def read(path, default=''):
    try:
        return Path(path).read_text().strip()
    except OSError:
        return default


def network():
    rx = tx = 0
    for line in read('/proc/net/dev').splitlines()[2:]:
        name, data = line.split(':')
        if name.strip() == 'lo':
            continue
        values = data.split()
        rx += int(values[0])
        tx += int(values[8])
    return rx, tx


def cpu():
    values = [int(v) for v in read('/proc/stat').splitlines()[0].split()[1:9]]
    return sum(values), values[3] + values[4]


def collect(previous_cpu, previous_net, elapsed):
    current_cpu, current_net = cpu(), network()
    total = current_cpu[0] - previous_cpu[0]
    usage = max(0, min(100, 100 * (1 - (current_cpu[1] - previous_cpu[1]) / total))) if total else 0
    memory = {}
    for line in read('/proc/meminfo').splitlines():
        key, value = line.split(':', 1)
        memory[key] = int(value.split()[0]) * 1024
    ram_total = memory['MemTotal']
    available = memory.get('MemAvailable', memory['MemFree'] + memory.get('Buffers', 0) + memory.get('Cached', 0))
    disk = shutil.disk_usage('/')
    battery_base = '/sys/class/power_supply/battery/'
    capacity = read(battery_base + 'capacity')
    temp = read(battery_base + 'temp')
    data = {
        'timestamp': time.time(), 'hostname': socket.gethostname(),
        'cpu': {'percent': round(usage, 1), 'cores': os.cpu_count(), 'load': list(os.getloadavg())},
        'ram': {'total': ram_total, 'used': ram_total - available, 'available': available,
                'percent': round((ram_total - available) / ram_total * 100, 1)},
        'disk': {'total': disk.total, 'used': disk.used, 'free': disk.free,
                 'percent': round(disk.used / disk.total * 100, 1), 'mount': '/'},
        'network': {'rx': max(0, (current_net[0] - previous_net[0]) / elapsed),
                    'tx': max(0, (current_net[1] - previous_net[1]) / elapsed)},
        'uptime': float(read('/proc/uptime').split()[0]),
        'battery': {'percent': int(capacity) if capacity.lstrip('-').isdigit() else None,
                    'temperature': int(temp) / 10 if temp.lstrip('-').isdigit() else None,
                    'status': read(battery_base + 'status', 'Unavailable')},
        'kernel': os.uname().release,
    }
    return data, current_cpu, current_net


def sample():
    global sampled_at
    previous_cpu, previous_net, previous_time = cpu(), network(), time.monotonic()
    while True:
        time.sleep(2)
        try:
            now = time.monotonic()
            data, previous_cpu, previous_net = collect(previous_cpu, previous_net, now - previous_time)
            previous_time = now
            with lock:
                snapshot.clear()
                snapshot.update(data)
                sampled_at = time.monotonic()
        except Exception as error:
            print('Sampling error:', error, flush=True)


class Handler(BaseHTTPRequestHandler):
    def send_json(self, payload, status=200):
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        url = urlsplit(self.path)
        if url.path == '/api/news':
            self.send_json(news_feed.snapshot())
            return
        if url.path == '/api/crypto':
            self.send_json(crypto_market.snapshot())
            return
        if url.path == '/api/crypto/history':
            query = parse_qs(url.query)
            try:
                payload = crypto_market.history(query.get('symbol', [''])[0], query.get('period', [''])[0])
                self.send_json(payload)
            except ValueError:
                self.send_json({'error': 'Unsupported market or period'}, 400)
            except OSError:
                self.send_json({'error': 'Price history unavailable'}, 503)
            return
        if self.path not in ('/api/metrics', '/health'):
            self.send_error(404)
            return
        with lock:
            payload = dict(snapshot)
            if payload:
                payload['sample_age_seconds'] = round(time.monotonic() - sampled_at, 2)
                payload['postgres'] = dict(pg_snapshot)
                if 'sampled_at' in pg_snapshot:
                    payload['postgres']['sample_age_seconds'] = round(time.time() - pg_snapshot['sampled_at'], 2)
        body = json.dumps(payload).encode()
        self.send_response(200 if payload else 503)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


class MonitorServer(ThreadingHTTPServer):
    request_queue_size = 32


if __name__ == '__main__':
    market_preview = sys.argv[1:] == ['--market-preview']
    if not market_preview:
        threading.Thread(target=sample_news, daemon=True).start()
        threading.Thread(target=sample_postgres, daemon=True).start()
        threading.Thread(target=sample, daemon=True).start()
    threading.Thread(target=sample_crypto, daemon=True).start()
    MonitorServer(('127.0.0.1', 4174 if market_preview else 9080), Handler).serve_forever()
