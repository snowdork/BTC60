#!/usr/bin/env bash
# Back up the selected database without stopping its server.
# Docker is the default. Use --service, --local, or --container to choose another.
set -euo pipefail

script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
exec python3 "$script_dir/backup_database.py" "$@"
