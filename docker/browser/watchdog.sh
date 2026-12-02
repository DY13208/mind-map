#!/command/with-contenv bash
set -eu
# The upstream watchdog waits for a persistent "sh .../autostart" process.
# Our launcher execs Chromium, so that shell disappears before it is observed.
# Monitor the actual browser parent instead, excluding renderers and zombies.
rm -f /tmp/wcpd-browser-stopping
export WAYLAND_DISPLAY=wayland-0 DISPLAY=:0
while [ ! -S /config/.XDG/wayland-0 ]; do sleep 0.2; done
# Give labwc's initial autostart a chance to launch the browser first.
sleep 2
while true; do
  if [ ! -e /tmp/wcpd-browser-stopping ] &&
      ! ps -u abc -o stat=,args= | awk '
        $1 !~ /^Z/ && $0 ~ /\/usr\/lib\/chromium\/chromium / &&
        $0 ~ /--user-data-dir=\/config\/wcpd-profile/ && $0 !~ /--type=/ { found=1 }
        END { exit !found }'; then
    echo '[wcpd-browser] Chromium is not running; restoring the existing profile'
    /command/s6-setuidgid abc bash /defaults/autostart_wayland &
    # Avoid duplicate launches while the new parent initializes.
    sleep 2
  fi
  sleep 1
done
