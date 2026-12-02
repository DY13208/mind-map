#!/bin/bash
set -eu
# Run in a disposable image/container, never against a user's Chromium process.
mkdir -p /config/.XDG
python3 -c 'import socket; s=socket.socket(socket.AF_UNIX); s.bind("/config/.XDG/wayland-0")'
cat > /defaults/autostart_wayland <<'LAUNCH'
#!/bin/bash
echo start >> /tmp/watchdog-test-starts
echo $$ > /tmp/watchdog-test-pid
exec -a '/usr/lib/chromium/chromium --user-data-dir=/config/wcpd-profile' sleep 300
LAUNCH
chmod 755 /defaults/autostart_wayland
bash /tmp/wcpd-watchdog.sh &
guard=$!
trap 'kill "$guard" 2>/dev/null || true' EXIT
wait_count() {
  for i in $(seq 1 60); do
    if [ -f /tmp/watchdog-test-starts ] && [ "$(wc -l < /tmp/watchdog-test-starts)" -ge "$1" ]; then return; fi
    sleep 0.2
  done
  echo 'Watchdog recovery timed out' >&2; exit 1
}
wait_count 1
kill "$(cat /tmp/watchdog-test-pid)"
wait_count 2
# A deliberate close must not trigger a third launch.
touch /tmp/wcpd-browser-stopping
kill "$(cat /tmp/watchdog-test-pid)"
sleep 3
test "$(wc -l < /tmp/watchdog-test-starts)" -eq 2
echo 'PASS watchdog: launches missing browser, recovers exited parent, respects graceful-stop marker'
