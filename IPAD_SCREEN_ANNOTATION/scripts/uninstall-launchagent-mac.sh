#!/usr/bin/env bash
set -euo pipefail

LABEL="com.inkbridge.signaling"
PLIST_PATH="${HOME}/Library/LaunchAgents/${LABEL}.plist"
RUNTIME_DIR="${HOME}/.local/share/inkbridge"
UID_NUM="$(id -u)"

launchctl bootout "gui/${UID_NUM}/${LABEL}" 2>/dev/null || true
rm -f "${PLIST_PATH}"
rm -rf "${RUNTIME_DIR}"

echo "Uninstalled LaunchAgent: ${LABEL}"
