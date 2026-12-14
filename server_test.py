import json
import sqlite3
import unittest
import threading
from urllib.request import Request, urlopen
from urllib.error import HTTPError
from contextlib import closing

from server import enrich, init, record_feed, stats
import server
import preview
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch


class SightingsTest(unittest.TestCase):
    def test_settings_are_applied_without_a_save_button(self):
        html = (server.APP / "index.html").read_text(encoding="utf-8")
        script = (server.APP / "tracker.js").read_text(encoding="utf-8")
        styles = (server.APP / "tracker.css").read_text(encoding="utf-8")
        self.assertNotIn("Save settings", html)
        self.assertIn('<option value="auto">Automatic</option>', html)
        self.assertNotIn("Automatic (sunlight)", html)
        self.assertIn("filter(([family]) => family !== 'generic')", script)
        self.assertNotIn("unknown-aircraft-badge", script)
        self.assertNotIn("★", html + styles)
        self.assertIn("Tandem-rotor helicopter", (server.APP / "aircraft.js").read_text(encoding="utf-8"))
        for control in ("units", "radius-input", "theme", "appearance", "show-trails"):
            self.assertIn(f"byId('{control}').on", script)

    def test_preview_includes_one_non_military_ufo_easter_egg(self):
        aircraft, routes = preview.sample(0)
        saucers = [plane for plane in aircraft if plane["description"] == "Unidentified flying object"]
        self.assertEqual(len(saucers), 1)
        self.assertFalse(saucers[0]["model"])
        self.assertIsNone(saucers[0]["departure"])
        self.assertIsNone(saucers[0]["arrival"])
        self.assertIsNone(routes.get(saucers[0]["flight"]))
        self.assertNotIn("Military", saucers[0]["categories"])
        ordinary = next(plane for plane in aircraft if plane["model"])
        self.assertTrue(any(plane["model"] == "A388" for plane in aircraft))
        self.assertTrue(ordinary["departure"])
        self.assertTrue(ordinary["arrival"])
        self.assertIsNotNone(routes.get(ordinary["flight"]))

    def test_ufo_image_and_trail_colour_work_without_legend_entry(self):
        script = (server.APP / "tracker.js").read_text(encoding="utf-8")
        self.assertIn("getComputedStyle(icon).fill", script)
        self.assertNotIn("aircraftLegend.querySelector(`.aircraft-${family}`)", script)
        self.assertIn('class="aircraft-icon aircraft-generic ufo-icon"', script)
        self.assertIn("airport?.iata_code || airport?.icao_code || 'N/A'", script)
        self.assertNotIn("L.control.attribution(", script)
        self.assertNotIn("leaflet-control-attribution", (server.APP / "tracker.css").read_text(encoding="utf-8"))
        with server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler) as http:
            thread = threading.Thread(target=http.serve_forever, daemon=True)
            thread.start()
            try:
                with urlopen(f"http://127.0.0.1:{http.server_port}/flighttracker/ufo-easter-egg.jpeg") as response:
                    self.assertEqual(response.status, 200)
                    self.assertEqual(response.headers.get_content_type(), "image/jpeg")
                    self.assertGreater(len(response.read()), 1000)
            finally:
                http.shutdown()
                thread.join()

    def test_pi_startup_wifi_exit_update_and_map_boundaries_are_configured(self):
        script = (server.APP / "tracker.js").read_text(encoding="utf-8")
        self.assertIn("minZoom: 2, maxBounds: worldBounds, maxBoundsViscosity: 1", script)
        self.assertIn("noWrap: true, bounds: worldBounds", script)
        self.assertIn("event.key !== 'Escape'", script)
        self.assertIn("Math.random() < 1 / 16", script)
        self.assertIn("a380EasterEggs.get(plane.hex)", script)
        kiosk = (server.APP / "flighttracker-kiosk.sh").read_text(encoding="utf-8")
        self.assertIn("http://localhost:8765/flighttracker/wifi", kiosk)
        self.assertIn("wifi_connected", kiosk)
        timer = (server.APP / "flighttracker-update.timer").read_text(encoding="utf-8")
        self.assertIn("OnCalendar=Sun *-*-* 00:00:00", timer)
        self.assertIn("Persistent=true", timer)
        updater = (server.APP / "flighttracker-update.sh").read_text(encoding="utf-8")
        self.assertIn("git -C \"$repo\" fetch --quiet origin main", updater)
        self.assertIn("systemctl --user restart \"$service\"", updater)
        self.assertIn("flighttracker-kiosk.browser", updater)

    def test_wifi_helpers_parse_networkmanager_terse_output(self):
        self.assertEqual(server.split_nmcli_row(r"Home\:Up:87:WPA2"), ["Home:Up", "87", "WPA2"])
        with patch("server.subprocess.run", return_value=type("Result", (), {
                "stdout": "Guest:22:WPA2\nHome\\:Up:87:WPA2\n:75:WPA2\n"})()):
            self.assertEqual(server.wifi_networks(), [
                {"ssid": "Home:Up", "signal": 87, "security": "WPA2"},
                {"ssid": "Guest", "signal": 22, "security": "WPA2"},
            ])
        with patch("server.subprocess.run") as run:
            server.connect_wifi("Home", "correct-horse")
            run.assert_called_once_with(["nmcli", "--wait", "35", "device", "wifi", "connect",
                                         "Home", "password", "correct-horse"],
                                        capture_output=True, timeout=40, check=True)
            with self.assertRaises(ValueError):
                server.connect_wifi("Home", "short")
            run.assert_called_once()

    def test_frontend_routes_serve_all_javascript_modules(self):
        with server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler) as http:
            thread = threading.Thread(target=http.serve_forever, daemon=True)
            thread.start()
            try:
                for path, marker in (("tracker.js", "isSunUp"), ("aircraft.js", "aircraftFamilies"),
                                     ("solar.js", "export function isSunUp"),
                                     ("wifi", "Connect to Wi-Fi")):
                    with urlopen(f"http://127.0.0.1:{http.server_port}/flighttracker/{path}") as response:
                        self.assertEqual(response.status, 200)
                        expected_type = "text/html" if path == "wifi" else "javascript"
                        self.assertIn(expected_type, response.headers.get_content_type())
                        self.assertIn(marker, response.read().decode())
            finally:
                http.shutdown()
                thread.join()

    def test_detected_location_uses_valid_ip_location_and_timezone(self):
        response = {"latitude": 55.86, "longitude": -4.25, "city": "Glasgow",
                    "region": "Scotland", "country_name": "United Kingdom", "timezone": "Europe/London"}
        with patch("server.provider", side_effect=[None, response]):
            self.assertEqual(server.detected_location(), {
                "lat": 55.86, "lon": -4.25, "name": "Glasgow, Scotland, United Kingdom", "timezone": "Europe/London"})
        with patch("server.provider", side_effect=[{"latitude": 95, "longitude": 200}, None]):
            self.assertIsNone(server.detected_location())

    def test_detected_location_reads_ipwho_timezone_object(self):
        response = {"success": True, "latitude": 52.52, "longitude": 13.41, "city": "Berlin",
                    "region": "Berlin", "country": "Germany", "timezone": {"id": "Europe/Berlin"}}
        with patch("server.provider", return_value=response):
            self.assertEqual(server.detected_location(), {
                "lat": 52.52, "lon": 13.41, "name": "Berlin, Berlin, Germany", "timezone": "Europe/Berlin"})

    def test_flight_log_only_returns_aircraft_with_recent_positions_inside_roi(self):
        with TemporaryDirectory() as temp, patch.object(server, "STATE", Path(temp)):
            init()
            with closing(server.connect()) as db, db:
                planes = [
                    {"hex": "inside1", "flight": "TEST01", "registration": "N-INSIDE", "model": "A320",
                     "operator": "Example", "lat": 55.87, "lon": -4.25, "seen_pos": 0},
                    {"hex": "outside", "flight": "TEST02", "registration": "N-OUTSIDE", "model": "B738",
                     "operator": "Example", "lat": 56.1, "lon": -4.25, "seen_pos": 0},
                ]
                old = {"hex": "stale01", "flight": "TEST03", "registration": "N-STALE", "model": "A319",
                       "operator": "Example", "lat": 55.87, "lon": -4.25, "seen_pos": 0}
                server.record_feed(db, [old], 600)
                server.record_feed(db, planes, 1200)
                result = server.flight_log(db, 1000, 55.865, -4.257, 5, 0)
                self.assertEqual(result, [{"last": 1200, "registration": "N-INSIDE", "callsign": "TEST01"}])

    def test_receiver_range_uses_only_positions_received_in_the_last_day(self):
        with TemporaryDirectory() as temp, patch.object(server, "STATE", Path(temp)):
            init()
            with closing(server.connect()) as db, db:
                server.record_feed(db, [{"hex": "near01", "flight": "NEAR", "registration": "N-NEAR",
                    "model": "A320", "operator": "Example", "lat": 0, "lon": 0.5, "seen_pos": 0}], 950)
                server.record_feed(db, [{"hex": "old001", "flight": "OLD", "registration": "N-OLD",
                    "model": "A320", "operator": "Example", "lat": 0, "lon": 1, "seen_pos": 0}], 100)
                self.assertAlmostEqual(server.receiver_range(db, 900, 0, 0), 55.66, delta=.2)


    def test_preview_location_api_passes_through_detected_location(self):
        location = {"lat": 55.86, "lon": -4.25, "name": "Glasgow", "timezone": "Europe/London"}
        with patch("server.detected_location", return_value=location):
            self.assertEqual(preview.PreviewHandler.api(None, "location", {}), location)

    def test_photo_without_angle_metadata_is_not_discarded(self):
        photo = {"thumbnail": {"src": "https://t.plnspttrs.net/example.jpg"},
                 "link": "https://www.planespotters.net/photo/123/example", "photographer": "Example"}
        with TemporaryDirectory() as temp, patch.object(server, "STATE", Path(temp)):
            init()
            with patch("server.provider", return_value={"photos": [photo]}), patch("server.commons_photo") as commons:
                result = server.photo_lookup("abcdef", "G-TEST", portrait=True)
                self.assertEqual(result["thumbnail"], photo["thumbnail"]["src"])
                commons.assert_not_called()
            with patch("server.provider", return_value=None), patch("server.commons_photo", return_value=None):
                self.assertEqual(server.photo_lookup("abcdef", "G-TEST", portrait=True), result)

    def test_photo_lookup_rejects_wing_only_and_interior_photos(self):
        photos = [{"thumbnail": {"src": f"https://t.plnspttrs.net/{name}.jpg"},
                   "link": "https://www.planespotters.net/photo/123/example",
                   "photographer": "Example", "caption": caption} for name, caption in [
                       ("wing", "View from the cabin: wing and winglet"),
                       ("exterior", "G-TEST in flight, side-on")]]
        with TemporaryDirectory() as temp, patch.object(server, "STATE", Path(temp)):
            init()
            with patch("server.provider", return_value={"photos": photos}):
                self.assertTrue(server.photo_lookup("abcdef", "G-TEST")["thumbnail"].endswith("/exterior.jpg"))
        self.assertTrue(server.aircraft_interior("Photo taken from inside the aircraft showing winglet"))
        self.assertTrue(server.aircraft_interior("Sharklet of an Airbus A320"))

    def test_curated_beluga_thumbnail_uses_supported_wikimedia_size(self):
        with patch("server.provider", return_value=None):
            photo = server.type_photo("A337", "Airbus BelugaXL", "oversize")
        self.assertIn("960px-Airbus_A330-743L_Beluga_XL.jpg", photo["thumbnail"])

    def test_photo_still_prefers_explicit_portrait_and_rejects_untrusted_hosts(self):
        photos = [{"thumbnail": {"src": url}, "link": "https://www.planespotters.net/photo/123/example",
                   "photographer": "Example", "caption": caption} for url, caption in [
                       ("https://t.plnspttrs.net/general.jpg", ""),
                       ("https://untrusted.example/side.jpg", "Side-on"),
                       ("https://t.plnspttrs.net/side.jpg", "Side-on")]]
        with TemporaryDirectory() as temp, patch.object(server, "STATE", Path(temp)):
            init()
            with patch("server.provider", return_value={"photos": photos}):
                self.assertTrue(server.photo_lookup("abcdef", "G-TEST", portrait=True)["thumbnail"].endswith("/side.jpg"))

    def test_portrait_selection_uses_explicit_view_metadata(self):
        self.assertTrue(server.aircraft_portrait("G-EUUA, side-on during approach"))
        self.assertTrue(server.aircraft_portrait("Head-on view of the aircraft"))
        self.assertFalse(server.aircraft_portrait("G-EUUA at Heathrow Terminal 5"))
        self.assertFalse(server.aircraft_portrait("Parked in front of Terminal 5"))

    def test_type_photo_skips_drawings_and_other_models(self):
        def image(title):
            return {"title": title, "imageinfo": [{
                "width": 1600, "height": 900,
                "mime": "image/jpeg", "thumburl": "https://thumb.wikimedia.org/photo.jpg",
                "descriptionurl": "https://commons.wikimedia.org/wiki/File:Aircraft.jpg",
                "extmetadata": {"Artist": {"value": "Photographer"},
                                "LicenseShortName": {"value": "CC BY 4.0"},
                                "Categories": {"value": "Right side views of aircraft"}},
            }]}
        with patch("server.provider", return_value={"query": {"pages": {
            "1": image("File:Cessna 182.jpg"),
            "2": image("File:Cessna 172 at an airport.jpg"),
            "3": image("File:Cessna 172 line drawing.jpg"),
            "4": image("File:Cessna 172 wing view from cabin.jpg"),
            "5": image("File:Cessna 172 sharklet detail.jpg"),
            "6": image("File:Cessna 172 in-flight meal tray.jpg"),
            "7": image("File:Cessna 172 in flight.jpg"),
        }}}):
            self.assertEqual(server.type_photo("C172", "Cessna 172")["caption"], "Cessna 172 in flight")

    def test_type_photo_rejects_meal_images_tagged_with_aircraft_model(self):
        meal = {"title": "File:Airbus A380 in-flight meal tray.jpg", "imageinfo": [{
            "width": 1600, "height": 900, "mime": "image/jpeg",
            "thumburl": "https://thumb.wikimedia.org/meal.jpg",
            "descriptionurl": "https://commons.wikimedia.org/wiki/File:Airbus_A380_meal.jpg",
            "extmetadata": {"Artist": {"value": "Photographer"},
                            "LicenseShortName": {"value": "CC BY 4.0"},
                            "Categories": {"value": "Airbus A380 in-flight service"}},
        }]}
        self.assertTrue(server.aircraft_irrelevant_photo("Airbus A380 in-flight meal tray"))
        with patch("server.provider", return_value={"query": {"pages": {"1": meal}}}):
            self.assertIsNone(server.type_photo("A388", "Airbus A380-800", "widebody"))

    def test_preview_does_not_use_cabin_wing_photo_as_exact_registration_photo(self):
        self.assertIsNone(preview.PreviewHandler.api(None, "photo", {"registration": "G-EUUA"}))

    def test_history_deduplication_and_local_counts(self):
        with TemporaryDirectory() as temp:
            original = server.STATE
            server.STATE = Path(temp)
            try:
                init()
                plane = {"hex": "abcdef", "flight": "FDX01 ", "t": "B763", "r": "N101FD",
                         "lat": 55.85, "lon": -4.26, "seen_pos": 0}
                enrich(plane, None)
                self.assertIn("Cargo", plane["categories"])
                with closing(sqlite3.connect(server.STATE / "sightings.sqlite")) as db, db:
                    db.row_factory = sqlite3.Row
                    record_feed(db, [plane], 300)
                    record_feed(db, [plane], 320)
                    self.assertEqual(db.execute("SELECT count(*) FROM traffic").fetchone()[0], 1)
                    record_feed(db, [plane], 2300)
                    self.assertEqual(db.execute("SELECT count(*) FROM sightings").fetchone()[0], 2)
                    counts = stats(db, 2200)
                    self.assertEqual(counts["today"]["aircraft"], 1)
                    self.assertEqual(counts["today"]["types"], 1)
                    self.assertEqual(counts["newToday"], 0)
                    self.assertEqual(json.loads(json.dumps(counts))["lifetime"]["registrations"], 1)
            finally:
                server.STATE = original


class DeviceControlsTest(unittest.TestCase):
    def test_source_links_use_separate_browser_with_window_controls(self):
        with TemporaryDirectory() as temp, patch.object(server, "STATE", Path(temp)), \
                patch("server.device_controls_available", return_value=True), patch("server.subprocess.Popen") as launch:
            server.open_source_link("https://commons.wikimedia.org/wiki/File:Aircraft.jpg")
            args = launch.call_args.args[0]
            self.assertIn("--new-window", args)
            self.assertNotIn("--kiosk", args)
            self.assertTrue(any("flighttracker-links" in arg for arg in args))
            self.assertFalse(any("flighttracker-browser" in arg for arg in args))
            launch.reset_mock()
            for url in ["file:///etc/passwd", "https://localhost/", "https://untrusted.example/",
                        "https://unsupported.example:9999/", "https://name:password@unsupported.example/"]:
                with self.assertRaises(ValueError):
                    server.open_source_link(url)
            launch.assert_not_called()

    def test_exit_recognises_chromium_process_titles_and_excludes_other_profiles(self):
        profile = "--user-data-dir=/home/user/.config/flighttracker-browser"
        for args in [["/usr/lib/chromium/chromium", "--kiosk", profile],
                     [f"/usr/lib/chromium/chromium --kiosk {profile}", ""]]:
            self.assertTrue(server.kiosk_browser(args, profile))
        self.assertFalse(server.kiosk_browser([f"chromium --type=renderer {profile}"], profile))
        self.assertFalse(server.kiosk_browser(["chromium", profile + "-other"], profile))

    def test_device_actions_require_local_host_and_matching_origin(self):
        with server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler) as http:
            thread = threading.Thread(target=http.serve_forever, daemon=True)
            thread.start()
            origin = f"http://127.0.0.1:{http.server_port}"
            try:
                with patch("server.device_action") as action:
                    for headers in [{}, {"Origin": "https://another.example"},
                                    {"Origin": "http://another.example", "Host": "another.example"}]:
                        request = Request(origin + "/flighttracker/api/device/shutdown", method="POST", headers=headers)
                        with self.assertRaises(HTTPError) as error:
                            urlopen(request)
                        self.assertEqual(error.exception.code, 403)
                    with patch.object(server.Handler, "local_device_request", return_value=False):
                        request = Request(origin + "/flighttracker/api/device/shutdown", method="POST", headers={"Origin": origin})
                        with self.assertRaises(HTTPError) as error:
                            urlopen(request)
                        self.assertEqual(error.exception.code, 403)
                    action.assert_not_called()
                    for name in ("shutdown", "exit"):
                        request = Request(origin + f"/flighttracker/api/device/{name}", method="POST", headers={"Origin": origin})
                        with urlopen(request) as response:
                            self.assertEqual(json.load(response), {"ok": True})
                        action.assert_called_with(name)
            finally:
                http.shutdown()
                thread.join()


if __name__ == "__main__":
    unittest.main()
