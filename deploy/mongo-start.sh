#!/usr/bin/env bash
set -euo pipefail
umask 077
key=/data/configdb/footbo-key
marker=/data/db/.footbo
ready=/tmp/footbo-ready
[ ! -f "$ready" ] || unlink "$ready"
if [[ ! -e "$marker" ]]; then
  if [[ -n "$(ls -A /data/db)" || -n "$(ls -A /data/configdb)" ]]; then
    echo "Unrecognized MongoDB volume. Refusing initialization." >&2
    exit 1
  fi
  openssl rand -base64 512 > "$key"
  chown mongodb:mongodb "$key"
  chmod 400 "$key"
  sha256sum "$key" > "$marker"
  chown mongodb:mongodb /data/db /data/configdb
fi
sha256sum --check --status "$marker" || { echo "MongoDB volume/key mismatch" >&2; exit 1; }
if [[ -e /data/configdb/initialized && ( ! -e /data/db/WiredTiger || "$(cat /data/configdb/initialized)" != "$FOOTBO_DB_NAME" ) ]]; then
  echo "Missing initialized data" >&2
  exit 1
fi
gosu mongodb mongod --bind_ip_all --replSet footbo --auth --keyFile "$key" --dbpath /data/db &
server=$!
shutdown() {
  kill -TERM "$server" 2>/dev/null || true
  wait "$server" || true
}
trap 'shutdown; exit 0' TERM INT
trap 'shutdown' ERR
for attempt in {1..60}; do
  kill -0 "$server"
  if (echo >/dev/tcp/127.0.0.1/27017) 2>/dev/null; then break; fi
  sleep 1
done
mongosh --norc --quiet 'mongodb://127.0.0.1:27017/admin?directConnection=true' /opt/footbo/mongo-setup.js
printf '%s' "$FOOTBO_DB_NAME" > /data/configdb/initialized
touch "$ready"
wait "$server"
