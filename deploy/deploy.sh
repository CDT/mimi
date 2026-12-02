#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p /opt/mi3-monitor/public /var/backups/mi3-monitor
stamp=$(date +%Y%m%d-%H%M%S)
cp /etc/inittab /var/backups/mi3-monitor/inittab-$stamp
if [ -f /etc/nginx/sites-available/mi3-monitor ]; then
    cp /etc/nginx/sites-available/mi3-monitor /var/backups/mi3-monitor/nginx-$stamp
fi
install -m 644 backend/server.py /opt/mi3-monitor/server.py
install -m 644 backend/pg_metrics.py /opt/mi3-monitor/pg_metrics.py
install -m 644 backend/crypto_market.py /opt/mi3-monitor/crypto_market.py
install -m 644 backend/news_feed.py /opt/mi3-monitor/news_feed.py
cp -R public/. /opt/mi3-monitor/public/
install -m 755 deploy/start-monitor.sh /usr/local/sbin/mi3-monitor-start
install -m 644 deploy/nginx.conf /etc/nginx/sites-available/mi3-monitor
ln -sf /etc/nginx/sites-available/mi3-monitor /etc/nginx/sites-enabled/mi3-monitor
/usr/sbin/nginx -t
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
