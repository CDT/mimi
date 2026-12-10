"""Run on the device after deployment: python3 verify.py."""
import json
from pathlib import Path
import time
import urllib.request

compile(Path('/opt/mi3-monitor/server.py').read_text(), 'server.py', 'exec')
base = 'http://127.0.0.1'
with urllib.request.urlopen(base + '/') as response:
    assert response.status == 200
    page = response.read()
    assert b'id="mimi-system-tab"' in page
    assert b'id="postgres-heading"' in page
for asset in ('app.js', 'style.css'):
    with urllib.request.urlopen(base + '/' + asset) as response:
        assert response.status == 200
        assert len(response.read()) > 1000
def metrics():
    with urllib.request.urlopen(base + '/api/metrics') as response:
        assert response.headers['Cache-Control'] == 'no-store'
        return json.load(response)
first = metrics()
time.sleep(3)
data = metrics()
assert data['timestamp'] > first['timestamp'], 'Sampler is not updating'
assert data['sample_age_seconds'] < 5
for key in ('cpu', 'ram', 'disk'):
    assert 0 <= data[key]['percent'] <= 100
assert 0 < data['ram']['used'] < data['ram']['total']
assert 0 < data['disk']['used'] < data['disk']['total']
assert data['network']['rx'] >= 0 and data['network']['tx'] >= 0
assert abs(data['uptime'] - float(Path('/proc/uptime').read_text().split()[0])) < 5
assert 'mm:2345:respawn:/usr/local/sbin/mi3-monitor-start' in Path('/etc/inittab').read_text()
print('PASS: static page/assets, live sample progression, freshness, metric ranges, uptime, boot configuration')
