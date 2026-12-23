# Flight Tracker

A Raspberry Pi display that plots aircraft received by a USB ADS-B receiver. The Pi reads the local `readsb` feed; the desktop preview uses simulated flights and is not used on the Pi.

## What you need

- Raspberry Pi 3 or newer with Raspberry Pi OS Desktop 64-bit (at least 1 GB RAM for Chromium kiosk).
- Display connected to the Pi, NESDR Mini receiver, and antenna.
- Wi-Fi access for initial setup. The kiosk includes a local Wi-Fi setup screen for reconnecting later.

## 1. Install Raspberry Pi OS and set up Wi-Fi

Use Raspberry Pi Imager on your computer. Choose **Raspberry Pi OS (64-bit) with desktop**, set a hostname, create a username and password, and enter your Wi-Fi name and password. Raspberry Pi's [official kiosk guide](https://www.raspberrypi.com/tutorials/how-to-use-a-raspberry-pi-in-kiosk-mode/) recommends Raspberry Pi OS 64-bit Desktop for this kind of Chromium kiosk.

Insert the card, connect the display and receiver, power on, and finish the first-run setup. Ensure **Desktop Auto Login** is enabled, set the Pi's timezone to your region, and turn **Screen Blanking** off in Control Centre → Display (or `sudo raspi-config` → Display Options → Screen Blanking).

Sign in to Raspberry Pi Connect on the Pi using its taskbar Connect icon, and allow Remote Shell access. From your computer, open [connect.raspberrypi.com](https://connect.raspberrypi.com/), select the Pi under **Devices**, then choose **Connect via → Remote shell**. You can also use **Screen sharing** and open Terminal on the Pi. See the [Raspberry Pi Connect guide](https://www.raspberrypi.com/documentation/services/connect.html) if the device is not listed.

Run the commands below in the Pi Connect remote shell or in Terminal from screen sharing.

## 2. Install the ADS-B receiver decoder

The app reads `/run/readsb/aircraft.json`, produced locally by `readsb`. It does not get live aircraft from a website. If you do not already have a decoder installed, install readsb on the Pi connected to the SDR using its [automatic installation guide](https://github.com/wiedehopf/adsb-scripts/wiki/Automatic-installation-for-readsb). The guide's current command is:

```sh
sudo bash -c "$(wget -O - https://github.com/wiedehopf/adsb-scripts/raw/master/readsb-install.sh)"
sudo reboot
```

This installer replaces/removes other local ADS-B decoders. Do not run it if another service is already using the receiver.

Check that readsb is running and its feed exists:

```sh
sudo systemctl status readsb --no-pager
ls -l /run/readsb/aircraft.json
head -c 200 /run/readsb/aircraft.json
```

The file should contain JSON with a current `now` field and an `aircraft` list. If the list is empty, check the antenna, receiver service, and feed before continuing.

The receiver dongle and antenna receive aircraft signals; they do not determine the Pi's location. The map estimates location from the internet connection. In the app's **Settings → Receiver location**, choose **Paisley**, **Automatic**, or **Custom coordinates**. Custom coordinates are saved in that browser. The **Vibrant** map theme is also available in Settings.

## 3. Install the app and its packages

Run on the Pi:

```sh
sudo apt update
sudo apt install -y git python3 libjs-leaflet chromium curl util-linux wtype network-manager wget
mkdir -p "$HOME/.local/share/flighttracker"
git clone https://github.com/cristi-calistru/flight_tracker.git "$HOME/.local/share/flighttracker/repo"
cd "$HOME/.local/share/flighttracker/repo"
python3 -B server.py --import-aircraft
```

The server uses Python's standard library; no `pip` packages or Node.js are needed on the Pi. Importing the offline aircraft registry requires internet access. Raspberry Pi OS desktop uses Labwc autostart, and `wtype` supports the existing on-device browser and shutdown controls. See the [Raspberry Pi kiosk guide](https://www.raspberrypi.com/tutorials/how-to-use-a-raspberry-pi-in-kiosk-mode/).

Check that NetworkManager's `nmcli` is installed for the Wi-Fi setup screen:

```sh
command -v nmcli
```

Current Raspberry Pi OS desktop images use NetworkManager. If `nmcli` is missing, connect through the desktop wireless menu or `sudo raspi-config` before proceeding. See [Raspberry Pi Wi-Fi configuration](https://www.raspberrypi.com/documentation/computers/configuration.html).

## 4. Enable the app server and weekly GitHub updates

```sh
cd "$HOME/.local/share/flighttracker/repo"
mkdir -p "$HOME/.config/systemd/user" "$HOME/.local/bin" "$HOME/.config/labwc"
install -m 644 flighttracker.service flighttracker-update.service flighttracker-update.timer "$HOME/.config/systemd/user/"
install -m 755 flighttracker-kiosk.sh "$HOME/.local/bin/flighttracker-kiosk"
sudo loginctl enable-linger "$USER"
systemctl --user daemon-reload
systemctl --user enable --now flighttracker.service flighttracker-update.timer
```

The timer checks GitHub every Sunday at midnight in the Pi's local time. It catches up if the Pi was off at midnight and retries if internet is temporarily unavailable. A successful update restarts the app server and kiosk browser so the new interface loads immediately.

Check the services:

```sh
systemctl --user status flighttracker.service --no-pager
systemctl --user list-timers flighttracker-update.timer
curl -I http://localhost:8765/flighttracker/
```

## 5. Start fullscreen at boot

Add the launcher to Labwc's autostart (this command will not add a duplicate):

```sh
autostart="$HOME/.config/labwc/autostart"
touch "$autostart"
grep -Fq 'flighttracker-kiosk' "$autostart" || printf '\n"$HOME/.local/bin/flighttracker-kiosk" &\n' >> "$autostart"
chmod +x "$HOME/.local/bin/flighttracker-kiosk"
sudo reboot
```

After the desktop starts, Chromium opens the app fullscreen and reopens it if its window closes. If Wi-Fi disconnects, Chromium shows only a fullscreen **Connect to Wi-Fi** screen with network scan and password fields. The radar opens again after Wi-Fi connects. Press **Escape** on a keyboard to exit the kiosk for debugging; it stays closed until the next reboot.

The receiver server reads live aircraft from readsb and records detections independently of the browser. Flight Tracker can be opened from another device on the same network at `http://flighttracker.local:8765/flighttracker/`.

The aircraft legend includes size/type symbols, helicopters, gliders, airships, balloons, drones, satellites, ground vehicles, and a standard fallback for other aircraft. ADS-B category codes help classify models absent from the local model list. FlightRadar24 also groups aircraft types by approximate size rather than assigning a unique icon to every model or registration; its published legend includes ground vehicles, hot-air balloons, drones, and satellites.

## Troubleshooting

- **Waiting for receiver:** run `sudo systemctl status readsb --no-pager` and check `/run/readsb/aircraft.json`. App logs: `journalctl --user -u flighttracker.service -f`.
- **Chromium does not open:** check `systemctl --user status flighttracker.service --no-pager`, `command -v chromium`, and the Labwc autostart file.
- **Wi-Fi scan is empty:** press **Scan again** or type the SSID. A keyboard can also access Raspberry Pi OS wireless settings or `sudo raspi-config`.
- **Update timer:** `systemctl --user status flighttracker-update.timer`; update logs: `journalctl --user -u flighttracker-update.service`.
- **Run an update now:** `systemctl --user start flighttracker-update.service`.

The log, registry, and other local data stay under `~/.local/share/flighttracker/`, outside the Git checkout. The app groups repeat detections into a flight log entry until 30 minutes pass without a detection and keeps seven days of position cells for its heatmap.

## Desktop preview and tests

On a computer with Python 3, run `python -B preview.py` and open [http://127.0.0.1:8766/flighttracker/](http://127.0.0.1:8766/flighttracker/). The preview uses simulated traffic; only the Pi server reads the receiver.

Run the tests with `node --test aircraft.test.mjs` and `python3 -B server_test.py`.

## Data sources

- [tar1090-db](https://github.com/wiedehopf/tar1090-db) for the offline aircraft registry and [OpenFlights](https://openflights.org/data) (ODbL) for callsign-prefix operator names.
- [ADSBdb](https://www.adsbdb.com/) for callsign route lookups by David Taylor and Jim Mason. Coverage varies. [Operator logos](https://github.com/Jxck-S/airline-logos) are the marks of their owners.
- [Planespotters.net](https://www.planespotters.net/) and [Wikimedia Commons](https://commons.wikimedia.org/) for photo lookups.
- Esri World Topographic Map for the Standard basemap and RainViewer for precipitation radar.
