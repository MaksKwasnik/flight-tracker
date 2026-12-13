# Flight Tracker

A Raspberry Pi display for aircraft received by a USB ADS-B radio. The app detects its approximate location from its internet connection. The desktop preview and Pi share the same interface files.

## Preview on a desktop

Run `python -B preview.py` and open [Flighttracker preview](http://127.0.0.1:8766/flighttracker/). The preview uses simulated traffic around the approximate location detected from your internet connection. Click a plane to see its instruments and route progress. It uses the internet for location lookup, Leaflet, map tiles, and precipitation radar, and runs without an ADS-B receiver or a sightings database.

## Run on the Pi

1. Install `python3`, `libjs-leaflet`, and [readsb with tar1090](https://github.com/wiedehopf/adsb-scripts/wiki/Automatic-installation-for-readsb).
2. From the project directory on the Pi, install and start the app as the desktop user:

```sh
app="$HOME/.local/share/flighttracker/app"
mkdir -p "$app" "$HOME/.config/systemd/user"
install -m 644 server.py index.html tracker.css tracker.js aircraft.js solar.js ufo-easter-egg.jpeg "$app/"
install -m 644 flighttracker.service "$HOME/.config/systemd/user/"
python3 "$app/server.py" --import-aircraft
systemctl --user daemon-reload
systemctl --user enable --now flighttracker.service
```

3. Open `http://flighttracker.local:8765/flighttracker/` on the local network or `http://localhost:8765/flighttracker/` on the Pi. Settings are saved in each browser. Port 8765 is intended for access on the home network.
   If upgrading the Lighttpd-hosted version, install `legacy-redirect.html` as its `/var/www/html/flighttracker/index.html` to keep the previous address working.

The service samples readsb every three seconds. It records heard aircraft independently of the browser, groups repeat detections into a sighting until 30 minutes pass without a detection, and keeps a rolling seven days of position cells for the heatmap. The log and offline registry live under `~/.local/share/flighttracker/` next to the `app` folder. Re-run `--import-aircraft` to refresh the offline registry.

The Standard basemap uses muted topographic colors and terrain shading; Monochrome remains available. Automatic appearance follows sunrise and sunset at the detected location. The precipitation radar follows that location. Use **Options** next to the map clock to open the Flight Log or Settings. The Flight Log lists aircraft recorded inside the current focus radius during the last 24 hours.

The aircraft card floats over the right side of the map and disappears when there is no aircraft to show. It shows ground speed, altitude, and climb or descent rate. In **Settings**, Metric displays km/h, metres and kilometres, and Imperial displays knots, feet and miles. The airport diagram estimates progress from the aircraft's position and the origin and destination returned by the callsign lookup. The short arrow on the map shows the aircraft's current direction.

The focus radius defaults to 5 miles with Imperial units. On the Pi it can be set within the receiver observed range in 2.5-mile increments. In the preview, scroll up or down to adjust the focus radius. Use the map zoom buttons to zoom. A decorative radar sweep turns inside the focus circle, with a stationary sweep when reduced motion is enabled.

Settings apply immediately. Automatic appearance switches between light and dark when the sun rises or sets at the detected location. Appearance changes fade over three seconds unless reduced motion is enabled. The Flight Log refreshes every 24 hours and lists aircraft detected inside the focus radius during the previous 24 hours.

The interface uses a red-green colour-vision-friendly palette by default. Nearby aircraft have a thicker outline and dashed trails, and emergency squawks have a warning symbol.

Map markers use colour-coded silhouettes for single-aisle jets, wide-body jets, turboprops, fighters, helicopters, gliders, oversize transports and bombers. Specific models such as the Beluga, Dreamlifter, B-2 and B-52 have recognisable profiles. Tandem-rotor helicopters, including Chinooks and other tandem designs, share one symbol. Other known designators use subtle variations of their family silhouette. The aircraft card names the category, and **Aircraft legend** in Settings lists the aircraft types alphabetically. The flying-saucer easter egg is omitted from the legend and appears in the demo preview.

## Start fullscreen at boot

On Raspberry Pi OS with the Labwc desktop, enable Desktop Auto Login, disable Screen Blanking, and install `chromium`. Install `flighttracker-kiosk.sh` as an executable at `~/.local/bin/flighttracker-kiosk`. Create `~/.config/labwc/autostart` if needed and add this line once. When Labwc runs with `-m` (configuration merging), the system autostart also runs: do not copy its desktop panel and file-manager commands into the user file, as this starts duplicate restart loops.

```sh
"$HOME/.local/bin/flighttracker-kiosk" &
```

Chromium opens the tracker in kiosk mode and uses a dedicated profile to preserve the display's selected location across boots. The launcher reopens Chromium if it exits and uses a lock to prevent duplicate kiosk instances.


## Touchscreen desktop and shutdown controls

Install `wtype` on the Pi (`sudo apt install wtype`, or install its binary at `~/.local/bin/wtype`). The local kiosk uses `~/.local/bin/wtype` to open Labwc's native shutdown menu with Ctrl+Alt+Delete; the desktop session handles shutdown permissions and confirmation. The web server is not given elevated privileges. Device controls accept only local requests with a matching browser origin and are hidden on other computers and in the preview.

In **Settings**, use **Shut down…**, then tap **Shutdown** in the native power menu. **Back to desktop** closes the kiosk without its launcher reopening it. The tracking service continues recording aircraft while the app is closed.

Install the desktop launcher and icon as the desktop user:

```sh
mkdir -p "$HOME/Desktop" "$HOME/.local/share/applications" "$HOME/.local/share/icons/hicolor/scalable/apps"
install -m 755 flighttracker.desktop "$HOME/Desktop/flighttracker.desktop"
install -m 644 flighttracker.desktop "$HOME/.local/share/applications/flighttracker.desktop"
install -m 644 flighttracker.svg "$HOME/.local/share/icons/hicolor/scalable/apps/flighttracker.svg"
```

Tap the **Flight Tracker** desktop icon to reopen the app. It still starts automatically at boot. Photo lookups prefer explicit side or front views, and fall back to a verified photo of the aircraft when the provider omits angle metadata.

The **×** beside the map's options button also returns to the desktop. Tapping a source or photo link asks before opening it. On the unit, confirmed links open in a separate browser with normal tabs and window controls; tap that browser's **×** to return to the tracker. External pages do not replace the kiosk page.

Run the aircraft and alert checks with `node --test aircraft.test.mjs` and sighting checks with `python3 -B server_test.py`.

## Data sources

- [tar1090-db](https://github.com/wiedehopf/tar1090-db) for the offline aircraft registry and [OpenFlights](https://openflights.org/data) (ODbL) for callsign-prefix operator names.
- [ADSBdb](https://www.adsbdb.com/) for callsign routes by David Taylor and Jim Mason. Routes are lookups, and coverage varies. [Operator logos](https://github.com/Jxck-S/airline-logos) are the marks of their respective owners.
- [Planespotters.net](https://www.planespotters.net/) and [Wikimedia Commons](https://commons.wikimedia.org/) for photo lookups. The service checks sightings in the background at a limited rate and stores attributed photo links. It does not download original photos. A special livery is labelled when the photo description identifies one.
- [Esri World Topographic Map](https://www.arcgis.com/home/item.html?id=30e5fe3149c34df1ba922e6f5bbf808f) for the Standard basemap, with OpenStreetMap and other data contributors credited on the map, and [RainViewer](https://www.rainviewer.com/) for precipitation radar.
