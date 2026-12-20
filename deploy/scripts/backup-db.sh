#!/usr/bin/env bash
set -euo pipefail

# One-command PostgreSQL backup for LEDAR | ليدار Staging
# Default backup directory: /var/backups/ledar (override with LEDAR_BACKUP_DIR)

BACKUP_DIR="${LEDAR_BACKUP_DIR:-/var/backups/ledar}"
TIMESTAMP="$(date -u +%Y%m%d_%H%M%S)"
FILENAME="ledar_staging_${TIMESTAMP}.sql.gz"
TARGET_PATH="${BACKUP_DIR}/${FILENAME}"

if [ ! -f ".env" ]; then
  echo "Error: .env file not found in current directory." >&2
  exit 1
fi

set -a
# shellcheck disable=SC1091
source .env
set +a

mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"

docker compose exec -T db pg_dump -U "${DB_USER}" -d "${DB_NAME}" --clean --if-exists \
  | gzip -9 > "${TARGET_PATH}"

chmod 600 "${TARGET_PATH}"

if [ ! -s "${TARGET_PATH}" ]; then
  echo "Error: Backup file is empty." >&2
  rm -f "${TARGET_PATH}"
  exit 1
fi

echo "Backup completed: ${TARGET_PATH}"
ls -lh "${TARGET_PATH}"
