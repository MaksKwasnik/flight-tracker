#!/bin/sh

exec 9>"${XDG_RUNTIME_DIR:-/tmp}/flighttracker-kiosk-$(id -u).lock"
flock -n 9 || exit 0

stop="${XDG_RUNTIME_DIR:-/tmp}/flighttracker-kiosk.stop"
browser_file="${XDG_RUNTIME_DIR:-/tmp}/flighttracker-kiosk.browser"
rm -f -- "$stop"
wifi_connected() {
    nmcli -t -f TYPE,STATE device 2>/dev/null | grep -Fqx 'wifi:connected'
}

while [ ! -e "$stop" ]; do
    if ! curl -fsS --max-time 3 http://localhost:8765/flighttracker/ >/dev/null; then
        sleep 3
        continue
    fi
    if wifi_connected; then
        url='http://localhost:8765/flighttracker/'
        mode=radar
    else
        url='http://localhost:8765/flighttracker/wifi'
        mode=wifi
    fi
    chromium --kiosk --ozone-platform=wayland --no-first-run --noerrdialogs --password-store=basic \
        --disable-background-mode --disable-session-crashed-bubble \
        --autoplay-policy=no-user-gesture-required \
        --user-data-dir="$HOME/.config/flighttracker-browser" "$url" &
    browser=$!
    printf '%s\n' "$browser" > "$browser_file"
    while kill -0 "$browser" 2>/dev/null; do
        if [ -e "$stop" ] || { [ "$mode" = radar ] && ! wifi_connected; } ||
           { [ "$mode" = wifi ] && wifi_connected; }; then
            kill "$browser" 2>/dev/null || true
            break
        fi
        sleep 3
    done
    wait "$browser" 2>/dev/null || true
    rm -f -- "$browser_file"
    [ -e "$stop" ] || sleep 2
done
