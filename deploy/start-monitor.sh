#!/bin/sh
exec /bin/su -s /bin/sh diy -c 'exec /usr/bin/python3 /opt/mi3-monitor/server.py' >>/var/log/mi3-monitor.log 2>&1
