# Mimi system dashboard

Device dashboard: **http://10.42.8.203/** on the device's network.

System metrics refresh every two seconds: CPU, memory, root disk usage, network throughput, uptime, battery status, and battery temperature. The chart retains the last 31 readings in the current browser session. PostgreSQL metrics refresh independently every five seconds: availability, version, connections, active queries, database size, transactions per second, cache hit rate, uptime, and cumulative deadlocks. The monitoring connection is excluded from session counts; transaction counters include monitoring activity. Failures clear database values without interrupting system metrics.

## Project layout

| Folder | Contents |
| --- | --- |
| `backend/` | Python metrics server and PostgreSQL collector |
| `public/` | Deployable pages, styles, and scripts |
| `deploy/` | Device deployment, startup, nginx, and PostgreSQL setup |
| `config/` | Device connection details and public SSH host fingerprint |
| `tools/` | SSH and deployment helpers, artwork downloader, and verification |
| `tests/` | JavaScript checks and Python backend tests |
| `docs/` | Feature documentation and archive notes |
| `archive/` | Compressed inactive Claude artwork and rig, with source notes |

## Verify

From the project root:

```powershell
npm test
npm run test:crypto
npm run test:news
# Requires a working Python 3 installation:
python -B -m unittest discover -s tests -p "test_*.py"
```

The frontend uses static files. The backend uses Python's standard library and the device's `psql` client.

## Connect and deploy

The device runs native Debian 12 ARM64, hostname `mi3-debian`. SSH uses `diy@10.42.8.203:22`, the existing private key at `C:\Users\C\.ssh\mi3_debian`, strict host checking, and `config/mi3-known-hosts`. The private key is not stored here. Machine-readable settings are in `config/connection.json`.

```powershell
.\tools\connect.ps1
.\tools\connect.ps1 -Command 'uptime; df -h /'
# USB fallback (ADB device 47814836, local SSH port 2222):
.\tools\connect.ps1 -Usb
# Upload backend/public/deploy and apply the update:
.\tools\deploy.ps1
Invoke-RestMethod http://10.42.8.203/api/metrics
```

The deployment helper creates a fresh staging directory under `/home/diy/` and runs `deploy/deploy.sh`. Each deployment replaces the public assets with the repo’s `public/` directory. The previous public directory and configuration backups go to `/var/backups/mi3-monitor`. nginx serves `/opt/mi3-monitor/public/` and proxies API requests to `127.0.0.1:9080`. The backend runs as `diy` through the SysV `/etc/inittab` entry `mm:2345:respawn:/usr/local/sbin/mi3-monitor-start`. Logs go to `/var/log/mi3-monitor.log`.

PostgreSQL 15 uses a local `mi3_monitor` role with `pg_monitor`, peer authentication mapped from the `diy` OS account, read-only transactions, and bounded query timeouts. Setup is already applied on this device. On a fresh device, upload the project layout, then run `sudo sh /home/diy/mi3-monitor-upload/deploy/setup-postgres-monitor.sh` once before deployment.

To verify an installed device, copy `tools/verify.py` there and run `python3 verify.py`. The dashboard is available over local HTTP without a login. Network rates cover interfaces other than loopback; memory usage excludes available memory, and temperature is the battery sensor. Automatic startup is configured; a complete device reboot has not been verified.

## Market watch

Select **行情** or open `/#markets` to monitor Bitcoin, gold futures, the Nasdaq Composite, the S&P 500, the Shanghai Composite, and the CSI 300. Run `npm run preview:crypto` for a local preview. See the [market dashboard documentation](docs/crypto.md) for setup and data sources.

To preview the full dashboard on port 4173 across the local network using the device's API feeds, run `npm run preview:crypto -- --host 0.0.0.0 --remote-data`.

## Rolling news

Select **News** beside System and 行情, or open `/#news`. Headlines from NPR, Hacker News and Cointelegraph roll automatically, with category filters, Pause/Resume and a two-minute refresh. Hover or keyboard focus pauses the feed. See [news documentation](docs/news.md). Run `npm run test:news` for UI checks.

## File links

Open **Files** or `/#files`. Use the **Create folder** or **Upload file** icon on `/` or any folder row to work in that location. Click a folder name to expand it. The upload icon opens a picker for one or more files. Uploading `summary.pdf` inside `reports/2026` gives you `/files/reports/2026/summary.pdf`. Spaces and other special URL characters are encoded automatically. Uploads at an existing path are rejected to protect the linked file.

The tree shows files stored on the server, including uploads from another browser. Use the **Copy link** icon beside a file to get its direct URL. Reopen the Files tab to check for new uploads from another device.

Use the **Delete** icon beside a file or folder to remove it. A folder’s warning shows the total number of files and subfolders that will be deleted. For ten or more items, type `DELETE` to confirm. Changes to the folder after review require a new confirmation. The root folder cannot be deleted.

**Download all (ZIP)** downloads the whole tree with nested folders. **Backup** copies it to the configured SMB folder, replacing matching filenames after each copy succeeds. Files that exist only in the backup folder are kept. Install `smbprotocol` into the backend Python environment and configure `/etc/mi3-monitor/backup.json` with `path` (UNC folder), `username`, `password`, and an optional `port` (default 445). Give the service account read access to that file and keep it outside the repository. Set `MI3_BACKUP_CONFIG` to use another configuration file.

The Files tab shows the destination and last successful backup. Set an optional `display_path` in the configuration when the SMB connection uses a tunnel address.

**Restore from backup** first stages and validates the backup, then shows which files and folders will be added, replaced, removed, or left unchanged. The check expires after ten minutes and must be repeated if uploaded files change. An empty backup cannot be restored. The live tree is replaced only after you type `RESTORE` and confirm. The backup share itself is unchanged by a restore.

Uploads allow 100 MiB per file. The server keeps up to 1,000 files with no aggregate byte quota (subject to available disk space) in `/var/lib/mi3-monitor/uploads` across deploys. Common image, audio, video and PDF formats can open inline. Other formats, including HTML and SVG, download as attachments.

The copied link uses the dashboard’s current address. The default address works on the device’s network. Embeds on HTTPS sites need a reachable HTTPS address for the file server. On this LAN dashboard, anyone who can reach the file API can browse, upload, download all files, and start backups. If publishing the file server, restrict access to both `/api/files` and `/api/files/` at the reverse proxy and expose `/files/` for direct links.

The local preview stores files in `.preview-uploads/`. With `--remote-data`, file requests use the device, and links copied from the preview use the preview’s address.
