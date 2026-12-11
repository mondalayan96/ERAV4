#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
SERVER_ENTRY="${PROJECT_DIR}/signaling-server/dist/server.js"
NODE_BIN="$(command -v node || echo /opt/homebrew/bin/node)"
RUNTIME_DIR="${HOME}/.local/share/inkbridge"
PLIST_DIR="${HOME}/Library/LaunchAgents"
LOG_DIR="${HOME}/Library/Logs"
LABEL="com.inkbridge.signaling"
PLIST_PATH="${PLIST_DIR}/${LABEL}.plist"
UID_NUM="$(id -u)"

if [ ! -f "${SERVER_ENTRY}" ]; then
  echo "Built server not found at ${SERVER_ENTRY}. Run 'npm run build' first."
  exit 1
fi

# Copy runtime outside ~/Documents so macOS TCC does not block launchd background access
mkdir -p "${RUNTIME_DIR}/shared" "${RUNTIME_DIR}/signaling-server" "${RUNTIME_DIR}/ipad-app" "${PLIST_DIR}" "${LOG_DIR}"
cp "${PROJECT_DIR}/package.json" "${RUNTIME_DIR}/package.json"
cp "${PROJECT_DIR}/shared/package.json" "${RUNTIME_DIR}/shared/package.json"
cp "${PROJECT_DIR}/signaling-server/package.json" "${RUNTIME_DIR}/signaling-server/package.json"
rsync -a --delete "${PROJECT_DIR}/shared/dist/" "${RUNTIME_DIR}/shared/dist/"
rsync -a --delete "${PROJECT_DIR}/signaling-server/dist/" "${RUNTIME_DIR}/signaling-server/dist/"
if [ -d "${PROJECT_DIR}/ipad-app/dist" ]; then
  rsync -a --delete "${PROJECT_DIR}/ipad-app/dist/" "${RUNTIME_DIR}/ipad-app/dist/"
fi
rsync -a --delete "${PROJECT_DIR}/node_modules/" "${RUNTIME_DIR}/node_modules/"

cat > "${PLIST_PATH}" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${NODE_BIN}</string>
    <string>${RUNTIME_DIR}/signaling-server/dist/server.js</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${RUNTIME_DIR}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PORT</key>
    <string>8787</string>
    <key>PATH</key>
    <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${LOG_DIR}/inkbridge-signaling.log</string>
  <key>StandardErrorPath</key>
  <string>${LOG_DIR}/inkbridge-signaling.error.log</string>
</dict>
</plist>
PLIST

launchctl bootout "gui/${UID_NUM}/${LABEL}" 2>/dev/null || true
for _ in $(seq 1 25); do
  if ! launchctl print "gui/${UID_NUM}/${LABEL}" >/dev/null 2>&1; then
    break
  fi
  sleep 0.2
done
launchctl bootstrap "gui/${UID_NUM}" "${PLIST_PATH}"
launchctl kickstart -k "gui/${UID_NUM}/${LABEL}"

echo "Installed and started LaunchAgent: ${PLIST_PATH}"
