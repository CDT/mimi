# Mimi system companion

Live dashboard: **http://10.42.8.203/** on the device's network. The home page features ZipZipPipe's Gemini娘 illustration with pointer tracking, blinking, gestures, portrait mode, and a pause control. The local Three.js bundle animates the artwork in the browser; a static image remains visible without WebGL.

System metrics refresh every two seconds: CPU, memory, root disk usage, network throughput, uptime, battery status, and battery temperature. The chart retains the last 31 readings in the current browser session. PostgreSQL metrics refresh independently every five seconds: availability, version, connections, active queries, database size, transactions per second, cache hit rate, uptime, and cumulative deadlocks. The monitoring connection is excluded from session counts; transaction counters include monitoring activity. Failures clear database values without interrupting system metrics.

## Project layout

| Folder | Contents |
| --- | --- |
| `backend/` | Python metrics server and PostgreSQL collector |
| `src/` | Current Gemini animation, facial shader, and controller source |
| `public/` | Deployable page, styles, scripts, Gemini portrait, and notices |
| `deploy/` | Device deployment, startup, nginx, and PostgreSQL setup |
| `config/` | Device connection details and public SSH host fingerprint |
| `tools/` | SSH and deployment helpers, artwork downloader, and verification |
| `tests/` | JavaScript checks and Python backend tests |
| `docs/` | Artwork attribution and source details |
| `archive/` | Compressed inactive Claude artwork and rig, with source notes |

`node_modules/` is an ignored local dependency install. `public/character-art.js` is the required deployable bundle. The artwork downloader creates ignored temporary files in `references/` when run.

## Build and verify

From the project root:

```powershell
npm ci
npm run build
npm test
# Requires a working Python 3 installation:
python -B -m unittest discover -s tests -p "test_*.py"
```

The backend uses Python's standard library and the device's `psql` client. The device needs no Node.js installation. The active portrait is the archive's 279 × 500 Gemini preview; see [artwork sources](docs/artwork-sources.md) for provenance and checksum. To download the full-resolution original separately, run `node tools/download-artwork.mjs gemini`; this does not change the active portrait automatically.

## Connect and deploy

The device runs native Debian 12 ARM64, hostname `mi3-debian`. SSH uses `diy@10.42.8.203:22`, the existing private key at `C:\Users\C\.ssh\mi3_debian`, strict host checking, and `config/mi3-known-hosts`. The private key is not stored here. Machine-readable settings are in `config/connection.json`.

```powershell
.\tools\connect.ps1
.\tools\connect.ps1 -Command 'uptime; df -h /'
# USB fallback (ADB device 47814836, local SSH port 2222):
.\tools\connect.ps1 -Usb
# Build, upload backend/public/deploy, and apply the update:
.\tools\deploy.ps1
Invoke-RestMethod http://10.42.8.203/api/metrics
```

The deployment helper stages files in `/home/diy/mi3-monitor-upload/` and runs `deploy/deploy.sh`. The server is installed at `/opt/mi3-monitor/server.py` with `pg_metrics.py` alongside it. nginx serves `/opt/mi3-monitor/public/` and proxies `/api/metrics` to `127.0.0.1:9080`. The backend runs as `diy` through the SysV `/etc/inittab` entry `mm:2345:respawn:/usr/local/sbin/mi3-monitor-start`. Logs go to `/var/log/mi3-monitor.log`; configuration backups go to `/var/backups/mi3-monitor`.

PostgreSQL 15 uses a local `mi3_monitor` role with `pg_monitor`, peer authentication mapped from the `diy` OS account, read-only transactions, and bounded query timeouts. Setup is already applied on this device. On a fresh device, upload the project layout, then run `sudo sh /home/diy/mi3-monitor-upload/deploy/setup-postgres-monitor.sh` once before deployment.

To verify an installed device, copy `tools/verify.py` there and run `python3 verify.py`. The dashboard is available over local HTTP without a login. Network rates cover interfaces other than loopback; memory usage excludes available memory, and temperature is the battery sensor. Automatic startup is configured; a complete device reboot has not been verified.

## Market watch

Select **行情** or open `/#markets` to monitor Bitcoin, gold futures, the Magnificent Seven stocks, the Nasdaq Composite, the S&P 500, and four A-share indices. Run `npm run preview:crypto` for a local preview. See the [market dashboard documentation](docs/crypto.md) for setup and data sources.

## Rolling news

Select **News** beside System and 行情, or open `/#news`. Headlines from NPR, Hacker News and Cointelegraph roll automatically, with category filters, Pause/Resume and a two-minute refresh. Hover or keyboard focus pauses the feed. See [news documentation](docs/news.md). Run `npm run test:news` for UI checks.
