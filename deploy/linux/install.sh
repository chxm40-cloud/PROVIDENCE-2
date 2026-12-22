#!/bin/sh
# Install or update providence-server as a systemd service (Raspberry Pi OS, Debian, Ubuntu).
# Run from the folder that holds the providence-server binary and this script:
#   sudo ./install.sh
set -eu

here=$(cd "$(dirname "$0")" && pwd)
[ "$(id -u)" -eq 0 ] || { echo "Run with sudo: sudo ./install.sh"; exit 1; }
[ -x "$here/providence-server" ] || chmod +x "$here/providence-server" 2>/dev/null || { echo "providence-server binary not found next to this script"; exit 1; }

id providence >/dev/null 2>&1 || useradd --system --home /var/lib/providence --shell /usr/sbin/nologin providence
# Serial devices polled by the gateway (USB–RS485, Arduino) need the dialout group.
getent group dialout >/dev/null && usermod -aG dialout providence
install -d -o providence -g providence -m 750 /var/lib/providence

systemctl stop providence-server 2>/dev/null || true
install -m 755 "$here/providence-server" /usr/local/bin/providence-server
install -m 644 "$here/providence-server.service" /etc/systemd/system/providence-server.service
systemctl daemon-reload
systemctl enable --now providence-server

sleep 1
token=$(sudo -u providence /usr/local/bin/providence-server token --data /var/lib/providence)
ip=$(hostname -I 2>/dev/null | awk '{print $1}')
echo
echo "PROVIDENCE server is running: http://${ip:-<this-machine>}:7741/api/health"
echo "Access token: $token"
echo "Logs: journalctl -u providence-server -f"
