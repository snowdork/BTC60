#!/usr/bin/env bash
# Back up and empty the VPS Docker database, then start it again.
# This is the VPS reset. It does not restore an older backup.
# Usage: sudo bash scripts/recover_db.sh --confirm-reset
set -euo pipefail

script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
exec bash "$script_dir/reset-vps-database.sh" "$@"
