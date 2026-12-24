#!/bin/bash
# Refuse to open an older cluster with changed libc/ICU sorting rules.
set -eu
marker="$PGDATA/.kivri-platform"
if [ -s "$PGDATA/PG_VERSION" ]; then
  if [[ ! -f "$marker" || -L "$marker" || "$(< "$marker")" != "$(< /etc/kivri-platform)" ]]; then
    echo 'Incompatible or unmarked PostgreSQL volume. Use the previous image to back up, then restore into a fresh volume. See /docs/operations/.' >&2
    exit 1
  fi
fi
exec /usr/local/bin/docker-entrypoint.sh "$@"
