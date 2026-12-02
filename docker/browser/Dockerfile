ARG CHROMIUM_IMAGE=lscr.io/linuxserver/chromium@sha256:03e51eb010a4c3ff93ae0440c5b5d22ff5ae0a3c2898e292cf4d0bcd1ef9088e
FROM ${CHROMIUM_IMAGE}
COPY docker/browser/autostart.sh /defaults/autostart
COPY docker/browser/autostart.sh /defaults/autostart_wayland
COPY docker/browser/autostart.sh /usr/bin/wrapped-chromium
COPY docker/browser/controller.py /opt/wcpd/controller.py
COPY docker/browser/run.sh /etc/s6-overlay/s6-rc.d/svc-wcpd-browser/run
COPY docker/browser/watchdog.sh /etc/s6-overlay/s6-rc.d/svc-watchdog/run
RUN chmod 755 /defaults/autostart /defaults/autostart_wayland /usr/bin/wrapped-chromium /etc/s6-overlay/s6-rc.d/svc-wcpd-browser/run /etc/s6-overlay/s6-rc.d/svc-watchdog/run \
  && echo longrun > /etc/s6-overlay/s6-rc.d/svc-wcpd-browser/type \
  && mkdir -p /etc/s6-overlay/s6-rc.d/svc-wcpd-browser/dependencies.d \
  && touch /etc/s6-overlay/s6-rc.d/svc-wcpd-browser/dependencies.d/init-selkies-end \
  && touch /etc/s6-overlay/s6-rc.d/user/contents.d/svc-wcpd-browser
COPY docker/browser/policies.json /etc/chromium/policies/managed/wcpd.json
COPY docker/browser/wcpd-client.js docker/browser/wcpd-client.css /usr/share/selkies/selkies-dashboard/
COPY web/public/wcpd-logo.png /usr/share/selkies/selkies-dashboard/wcpd-logo.png
COPY docker/browser/customize.py /opt/wcpd/customize.py
RUN python3 /opt/wcpd/customize.py
