#!/usr/bin/env python3
"""Serve Mimi dashboard APIs on loopback using the Python standard library."""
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
from file_links import FileLinks
from file_backup import FileBackup
from file_restore import FileRestore
from file_clipboard import SharedClipboard
from news_feed import NewsFeed
from urllib.parse import urlsplit, parse_qs

snapshot = {}
sampled_at = 0
lock = threading.Lock()
pg_snapshot = {'status': 'checking'}
crypto_market = MarketMonitor()
news_feed = NewsFeed()
file_links = FileLinks(os.environ.get('MI3_UPLOAD_DIR', '/var/lib/mi3-monitor/uploads'))
file_backup = FileBackup(file_links, os.environ.get('MI3_BACKUP_CONFIG', '/etc/mi3-monitor/backup.json'))
file_restore = FileRestore(file_backup)
file_clipboard = SharedClipboard(file_links.directory.parent / '.clipboard.json')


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
        if url.path == '/api/files':
            file_links.tree(self)
            return
        if url.path == '/api/files/download':
            file_links.download(self)
            return
        if url.path == '/api/files/delete':
            file_links.delete(self, review_only=True)
            return
        if url.path == '/api/files/backup':
            self.send_json(file_backup.snapshot())
            return
        if url.path == '/api/files/clipboard':
            file_clipboard.handle_get(self)
            return
        if url.path == '/api/files/restore':
            review = file_restore.snapshot(self.headers.get('X-Mimi-Restore-Check', ''))
            self.send_json(review or {'error': 'No matching restore check. Check the backup again.'},
                           200 if review else 404)
            return
        if url.path.startswith('/files/'):
            file_links.serve(self, url.path)
            return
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

    def do_HEAD(self):
        path = urlsplit(self.path).path
        if path.startswith('/files/'):
            file_links.serve(self, path, head=True)
        else:
            self.send_error(404)

    def do_POST(self):
        path = urlsplit(self.path).path
        if path == '/api/files/backup':
            if self.headers.get('X-Mimi-Backup') != '1':
                self.send_json({'error': 'Expected a backup request.'}, 400)
                return
            started = file_backup.start()
            result = file_backup.snapshot()
            if not started and result['restore_in_progress']:
                result = {**result, 'state': 'error', 'error': 'Finish or cancel the restore before backing up.'}
            self.send_json(result, 202 if started else 409)
        elif path == '/api/files':
            file_links.upload(self)
        elif path == '/api/files/clipboard':
            file_clipboard.handle_post(self)
        elif path == '/api/files/restore/check':
            if self.headers.get('X-Mimi-Restore') != 'CHECK':
                self.send_json({'error': 'Expected a restore check request.'}, 400)
                return
            token = file_restore.start()
            self.send_json({'token': token} if token else {'error': 'Another backup or restore is in progress.'},
                           202 if token else 409)
        elif path == '/api/files/restore':
            if self.headers.get('X-Mimi-Restore') != 'RESTORE':
                self.send_json({'error': 'Type RESTORE to confirm replacement.'}, 400)
                return
            confirmed = file_restore.confirm(self.headers.get('X-Mimi-Restore-Check', ''))
            self.send_json({'state': 'restoring'} if confirmed else {'error': 'Check the backup again before restoring.'},
                           202 if confirmed else 409)
        elif path == '/api/files/restore/cancel':
            cancelled = file_restore.cancel(self.headers.get('X-Mimi-Restore-Check', ''))
            self.send_json({'state': 'cancelled'} if cancelled else {'error': 'No matching restore check to cancel.'},
                           200 if cancelled else 409)
        else:
            self.send_error(404)

    def do_PUT(self):
        if urlsplit(self.path).path == '/api/files':
            file_links.create_folder(self)
        else:
            self.send_error(404)

    def do_DELETE(self):
        path = urlsplit(self.path).path
        if path == '/api/files/clipboard':
            file_clipboard.handle_delete(self)
            return
        if path != '/api/files/delete':
            self.send_error(404)
            return
        with file_backup.lock:
            if file_backup.status['state'] == 'running':
                self.send_json({'error': 'Wait for the backup to finish before deleting.'}, 409)
                return
            file_links.delete(self)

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
