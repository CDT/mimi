#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p /opt/mi3-monitor /var/backups/mi3-monitor
stamp=$(date +%Y%m%d-%H%M%S)
cp /etc/inittab /var/backups/mi3-monitor/inittab-$stamp
if [ -f /etc/nginx/sites-available/mi3-monitor ]; then
    cp /etc/nginx/sites-available/mi3-monitor /var/backups/mi3-monitor/nginx-$stamp
fi
install -m 644 backend/server.py /opt/mi3-monitor/server.py
install -m 644 backend/pg_metrics.py /opt/mi3-monitor/pg_metrics.py
install -m 644 backend/crypto_market.py /opt/mi3-monitor/crypto_market.py
install -m 644 backend/news_feed.py /opt/mi3-monitor/news_feed.py
install -m 644 backend/file_links.py /opt/mi3-monitor/file_links.py
install -m 644 backend/file_backup.py /opt/mi3-monitor/file_backup.py
install -m 644 backend/file_restore.py /opt/mi3-monitor/file_restore.py
install -m 644 backend/file_clipboard.py /opt/mi3-monitor/file_clipboard.py
install -d -m 700 -o diy -g "$(id -gn diy)" /var/lib/mi3-monitor
install -d -m 700 -o diy -g "$(id -gn diy)" /var/lib/mi3-monitor/uploads
install -m 755 deploy/start-monitor.sh /usr/local/sbin/mi3-monitor-start
install -m 644 deploy/nginx.conf /etc/nginx/sites-available/mi3-monitor
ln -sf /etc/nginx/sites-available/mi3-monitor /etc/nginx/sites-enabled/mi3-monitor
/usr/sbin/nginx -t

staging=$(mktemp -d /opt/mi3-monitor/.public-XXXXXX)
trap 'rm -rf -- "$staging"' EXIT
mkdir -m 755 "$staging/public"
cp -R public/. "$staging/public/"
previous=
if [ -d /opt/mi3-monitor/public ]; then
    previous=$(mktemp -d /var/backups/mi3-monitor/public-$stamp-XXXXXX)
    mv /opt/mi3-monitor/public "$previous/public"
fi
if ! mv "$staging/public" /opt/mi3-monitor/public; then
    if [ -n "$previous" ]; then
        mv "$previous/public" /opt/mi3-monitor/public
    fi
    exit 1
fi

if ! grep -q '^mm:' /etc/inittab; then
    printf '\nmm:2345:respawn:/usr/local/sbin/mi3-monitor-start\n' >> /etc/inittab
fi
telinit q
pkill -f '^/usr/bin/python3 /opt/mi3-monitor/server.py$' || true
if [ -s /run/nginx.pid ] && kill -0 "$(cat /run/nginx.pid)" 2>/dev/null; then
    /usr/sbin/nginx -s reload
else
    /usr/sbin/nginx
fi
