#!/bin/bash
set -eu
chmod 700 /config
mkdir -p /config/wcpd-profile /config/transfers
chmod 700 /config/wcpd-profile /config/transfers
# Only stale process lock files are removed, never cookies or site storage.
if ! pgrep -u "$(id -u)" -x chromium >/dev/null; then
  rm -f /config/wcpd-profile/SingletonLock /config/wcpd-profile/SingletonCookie /config/wcpd-profile/SingletonSocket
fi
# Deliberately bypass upstream wrapped-chromium: it adds --no-sandbox.
exec /usr/bin/chromium \
  --ozone-platform=wayland \
  --user-data-dir=/config/wcpd-profile \
  --remote-debugging-address=127.0.0.1 --remote-debugging-port=9222 \
  --proxy-server="${WCPD_BROWSER_PROXY:-http://browser-poc-egress:3128}" \
  --proxy-bypass-list='<-loopback>' \
  --no-first-run --start-maximized about:blank
