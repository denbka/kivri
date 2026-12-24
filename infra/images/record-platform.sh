#!/bin/bash
# The official entrypoint runs this only after initializing an empty cluster.
set -euC
cat /etc/kivri-platform > "$PGDATA/.kivri-platform"
