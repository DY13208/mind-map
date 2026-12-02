#!/command/with-contenv bash
exec /command/s6-setuidgid abc /lsiopy/bin/python3 /opt/wcpd/controller.py
