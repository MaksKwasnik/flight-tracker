"""Run the Flighttracker UI with simulated traffic on the desktop."""

import tempfile
import time
from pathlib import Path
from urllib.request import urlretrieve

import server


CENTRES = [(55.86515, -4.25763, "DEMO", "Demo area")]
TRAFFIC = [
    ("EUFI", "Eurofighter Typhoon", 400, 9400, 1200),
    ("B789", "Boeing 787-9", 380, 15400, 1600),
    ("AT76", "ATR 72", 195, 4100, 0),
    ("A320", "Airbus A320", 265, 6200, -1200),
    ("EC45", "Airbus H145", 110, 1650, 0),
    ("A321", "Airbus A321", 295, 10400, 700),
    ("GLID", "Schleicher ASK 21", 65, 2800, -150),
    ("A337", "Airbus BelugaXL", 310, 12500, 600),
    ("B2", "Northrop Grumman B-2 Spirit", 355, 15600, 800),
    ("B52", "Boeing B-52 Stratofortress", 320, 17800, 0),
    ("H47", "Boeing CH-47 Chinook", 120, 2300, 0),
]
START = time.monotonic()
PREVIEW_PHOTO = "G-EUUA_Airbus_A320-232_%28cn_1661%29_British_Airways._%2811490402103%29.jpg"


def sample(elapsed):
    aircraft, routes = [], {}
    for latitude, longitude, code, city in CENTRES:
        for index, (model, description, speed, altitude, rate) in enumerate(TRAFFIC):
            number = len(aircraft) + 1
            callsign = f"DEMO{number}"
            row, column = divmod(index, 3)
            direction = 1 if row % 2 == 0 else -1
            progress = (.19 + column * .30 + row * .021 + elapsed * speed / 100000) % 1
            lat = latitude + (row - 1.5) * .038 + (column - 1) * .008
            start, end = longitude - .14 * direction, longitude + .14 * direction
            aircraft.append({
                "hex": f"{number:06x}", "flight": callsign,
                "registration": "G-EUUA" if model == "A320" else f"DEMO-{number}",
                "model": model, "description": description, "operator": "Preview flight", "lat": lat,
                "lon": start + (end - start) * progress, "seen_pos": 0,
                "track": 90 if direction > 0 else 270, "gs": speed,
                "alt_baro": altitude, "baro_rate": rate,
                "categories": ["Military"] if model in {"EUFI", "B2", "B52", "H47"} else [],
            })
            routes[callsign] = {
                "origin": {"iata_code": "SIM", "municipality": "Demo origin", "latitude": lat, "longitude": start},
                "destination": {"iata_code": code, "municipality": city, "latitude": lat, "longitude": end},
            }
    return aircraft, routes


class PreviewHandler(server.Handler):
    def api(self, action, args):
        if action == "device":
            return {"available": False}
        if action == "location":
            return server.detected_location()
        now = time.time()
        aircraft, routes = sample(time.monotonic() - START)
        if action == "live":
            return {"now": now, "aircraft": aircraft, "preview": True}
        if action == "route":
            return routes.get(args.get("callsign"))
        if action == "log":
            lat, lon = server.coordinates(args)
            radius = float(args.get("radius", 8.04672))
            since = int(args.get("since", now - 86400))
            records = [dict(plane, callsign=plane["flight"], first=now - 60 * index, last=now - 60 * index)
                       for index, plane in enumerate(aircraft)
                       if now - 60 * index >= since and server.distance_km(lat, lon, plane["lat"], plane["lon"]) <= radius]
            offset = max(0, int(args.get("offset", 0)))
            return records[offset:offset + 100]
        if action == "stats":
            counts = {"aircraft": len(aircraft), "registrations": len(aircraft), "types": len(TRAFFIC), "operators": 1}
            return {"today": counts, "lifetime": counts, "newToday": len(aircraft)}
        if action == "heat":
            return [[latitude + offset * .006, longitude + offset * .012, 16 - abs(offset)]
                    for latitude, longitude, _, _ in CENTRES for offset in range(-10, 11)]
        if action == "radar":
            return super().api(action, args)
        if action == "type-photo":
            return super().api(action, args)
        if action == "wind":
            return {"simulated": True, "samples": [
                [lat, lon, 9 + index % 5 * 4, 210 + index // 5 * 13 + index % 5 * 9]
                for index, (lat, lon) in enumerate(server.wind_positions(args))
            ]}
        if action == "photo":
            if args.get("registration") == "G-EUUA":
                return {
                    "thumbnail": f"https://thumb.wikimedia.org/wikipedia/commons/thumb/9/90/{PREVIEW_PHOTO}/330px-{PREVIEW_PHOTO}",
                    "link": f"https://commons.wikimedia.org/wiki/File:{PREVIEW_PHOTO}",
                    "photographer": "Andrew Thomas", "license": "CC BY-SA 2.0", "caption": "G-EUUA in flight",
                }
            return None
        raise KeyError(action)


if __name__ == "__main__":
    detected = server.detected_location()
    if detected:
        CENTRES[:] = [(detected["lat"], detected["lon"], "HOME", detected["name"])]
    with tempfile.TemporaryDirectory(prefix="flighttracker-preview-") as folder:
        server.LEAFLET = Path(folder)
        for filename in ("leaflet.js", "leaflet.css"):
            urlretrieve(f"https://unpkg.com/leaflet@1.9.4/dist/{filename}", server.LEAFLET / filename)
        with server.ThreadingHTTPServer(("127.0.0.1", 8766), PreviewHandler) as http:
            print("Flighttracker preview at http://127.0.0.1:8766/flighttracker/", flush=True)
            http.serve_forever()
