#!/bin/sh
set -eu

repo="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
service=flighttracker.service

git -C "$repo" fetch --quiet origin main
current=$(git -C "$repo" rev-parse HEAD)
latest=$(git -C "$repo" rev-parse origin/main)
[ "$current" = "$latest" ] && exit 0

restart_service() {
    systemctl --user start "$service" >/dev/null 2>&1 || true
}
trap restart_service EXIT
systemctl --user stop "$service" || true
git -C "$repo" reset --hard origin/main
systemctl --user restart "$service"
trap - EXIT
runtime="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
browser_file="$runtime/flighttracker-kiosk.browser"
if [ -r "$browser_file" ]; then
    browser=$(cat "$browser_file")
    case "$browser" in
        ''|*[!0-9]*) ;;
        *)
            if [ -r "/proc/$browser/cmdline" ] &&
               tr '\000' ' ' < "/proc/$browser/cmdline" | grep -Fq "$HOME/.config/flighttracker-browser"; then
                kill "$browser" 2>/dev/null || true
            fi
            ;;
    esac
fi
