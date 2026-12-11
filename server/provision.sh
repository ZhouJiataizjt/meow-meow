#!/bin/bash
set -euo pipefail
# Run as root on the target host after copying this directory.
cd /srv/projects/meow-map/server
available=$(awk '/MemAvailable:/ {print $2}' /proc/meminfo)
if (( available < 409600 )); then echo 'STOP: less than 400 MiB available'; exit 1; fi
systemctl is-active --quiet mysql
systemctl is-active --quiet nginx
if ! command -v node >/dev/null; then
    systemd-run --quiet --wait --pipe --unit=meow-node-install \
      -p MemoryMax=256M -p CPUQuota=50% \
      /usr/bin/apt-get install -y --no-install-recommends nodejs
fi
id meow-api >/dev/null 2>&1 || useradd --system --home /var/lib/meow-map --shell /usr/sbin/nologin meow-api
install -d -o root -g meow-api -m 750 /etc/meow-map
install -d -o meow-api -g meow-api -m 700 /var/lib/meow-map/uploads
mysql < schema.sql
mysql < profile-migration.sql
python3 - <<'PY'
import json, secrets, subprocess, os
from pathlib import Path
p = Path('/etc/meow-map/config.json')
if not p.exists():
    password = secrets.token_hex(32)
    sql = "CREATE USER IF NOT EXISTS 'meow_app'@'localhost' IDENTIFIED BY '%s' WITH MAX_USER_CONNECTIONS 2; GRANT SELECT,INSERT,UPDATE,DELETE ON meow_map.* TO 'meow_app'@'localhost';" % password
    subprocess.run(['mysql'], input=sql, text=True, check=True, stdout=subprocess.DEVNULL)
    p.write_text(json.dumps({'port':8091,'uploadDir':'/var/lib/meow-map/uploads','database':{'host':'localhost','socketPath':'/var/run/mysqld/mysqld.sock','user':'meow_app','password':password,'database':'meow_map'}}))
    os.chmod(p, 0o640)
PY
chown root:meow-api /etc/meow-map/config.json
install -m 644 meow-api.service /etc/systemd/system/meow-api.service
systemctl daemon-reload
systemctl enable --now meow-api
install -m 644 meow-memory-guard.service meow-memory-guard.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now meow-memory-guard.timer
for attempt in {1..15}; do
    if curl -fsS http://127.0.0.1:8091/health >/dev/null; then break; fi
    sleep 1
done
curl -fsS http://127.0.0.1:8091/health
python3 enable-public.py
systemctl is-active meow-api mysql nginx
systemctl show meow-api -p MemoryCurrent -p MemoryMax -p MemoryHigh -p CPUQuotaPerSecUSec -p NRestarts
free -m
