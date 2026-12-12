#!/bin/sh

exec 9>"${XDG_RUNTIME_DIR:-/tmp}/flighttracker-kiosk-$(id -u).lock"
flock -n 9 || exit 0

stop="${XDG_RUNTIME_DIR:-/tmp}/flighttracker-kiosk.stop"
rm -f -- "$stop"
while [ ! -e "$stop" ]; do
    if curl -fsS --max-time 3 http://localhost:8765/flighttracker/ >/dev/null; then
        chromium --kiosk --ozone-platform=wayland --no-first-run --noerrdialogs --password-store=basic \
            --autoplay-policy=no-user-gesture-required \
            --user-data-dir="$HOME/.config/flighttracker-browser" \
            http://localhost:8765/flighttracker/
    fi
    [ -e "$stop" ] && break
    sleep 5
done
