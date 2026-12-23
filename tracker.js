import { nearbyAircraft, alertEvents, focusOrder, routeMetrics, estimateFlightTimes, aircraftFamilies, aircraftLegendModels, aircraftShape, aircraftSymbol, aircraftType, isA380, isMilitary } from './aircraft.js';
import { isSunUp } from './solar.js';

const byId = id => document.getElementById(id);
const defaults = {
  radius: 8.04672, units: 'imperial', focusDefaultVersion: 1, theme: 'standard', appearance: 'auto', trails: true,
};
let saved;
try { saved = JSON.parse(localStorage.getItem('flighttracker.settings')); } catch { /* Use defaults. */ }
let settings = { ...defaults, ...Object.fromEntries(Object.entries(saved ?? {}).filter(([key]) => Object.hasOwn(defaults, key))) };
if (saved && !saved.focusDefaultVersion) {
  settings.radius = defaults.radius;
  settings.units = defaults.units;
}
if (!['metric', 'imperial'].includes(settings.units)) settings.units = defaults.units;
if (!Array.from(byId('theme').options).some(option => option.value === settings.theme)) settings.theme = defaults.theme;
if (!['auto', 'light', 'dark'].includes(settings.appearance)) settings.appearance = defaults.appearance;
let lastLocation;
try {
  const cached = JSON.parse(localStorage.getItem('flighttracker.location'));
  if (cached && Number.isFinite(cached.lat) && Number.isFinite(cached.lon) &&
      Math.abs(cached.lat) <= 90 && Math.abs(cached.lon) <= 180) {
    lastLocation = { name: cached.name || 'Last known location', point: [cached.lat, cached.lon], zone: cached.timezone || 'UTC' };
  }
} catch { /* Look up the location from the server. */ }
let location = lastLocation ?? { name: 'Finding location…', point: [0, 0], zone: 'UTC' };
let locationMode = localStorage.getItem('flighttracker.locationMode') || 'auto';
if (!['auto', 'paisley', 'custom'].includes(locationMode)) locationMode = 'auto';
const PAISLEY = { lat: 55.8467, lon: -4.4239, name: 'Paisley', timezone: 'Europe/London' };
function setLocation(value) {
  location = { name: value.name, point: [value.lat, value.lon], zone: value.timezone || 'Europe/London' };
  localStorage.setItem('flighttracker.location', JSON.stringify({ lat: value.lat, lon: value.lon, name: location.name, timezone: location.zone }));
  byId('location').textContent = location.name;
  map.setView(location.point, Math.max(map.getZoom(), 10));
  previousAlerts = undefined; showRadius(true); render(); showClock(); showWeather();
}
let live = [];
let preview = false;
let selected = null;
let focusAircraft = [];
let previousAlerts;
let alertUntil = 0;
let detailsKey = '';
let detailsVersion = 0;
const routeAvailability = new Map();
let detailPlane;
let detailRoute;
let weatherVersion = 0;
let rainLayer;
let radarFrame;
let focusBounds;
let wheelFit;
let wheelDelta = 0;
let offset = 0;
let logRefreshTimer;
const trails = new Map();
const a380EasterEggs = new Map();
const aircraftMarkers = new Map();
const trailSegments = new Map();
const worldBounds = L.latLngBounds(L.latLng(-85, -180), L.latLng(85, 180));
const map = L.map('map', {
  preferCanvas: true, attributionControl: false, scrollWheelZoom: false, zoomControl: false,
  minZoom: 2, maxBounds: worldBounds, maxBoundsViscosity: 1,
}).setView(location.point, 10);
L.control.zoom({ position: 'bottomleft' }).addTo(map);
map.createPane('rain').style.zIndex = '250';
const sweepPane = map.createPane('sweep');
sweepPane.style.zIndex = '390';
sweepPane.style.pointerEvents = 'none';
const sweep = L.DomUtil.create('div', 'radar-sweep', sweepPane);
sweep.setAttribute('aria-hidden', 'true');
sweep.hidden = true;
const tileUrls = {
  standard: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
  vibrant: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
  mono: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
};
let baseLayer = L.tileLayer(tileUrls[settings.theme], {
  noWrap: true, bounds: worldBounds,
}).addTo(map);
const radiusLayer = L.layerGroup().addTo(map);
const paths = L.layerGroup().addTo(map);
const markers = L.layerGroup().addTo(map);
const headingLayer = L.layerGroup().addTo(map);
function keepMapInsideWorld() {
  const size = map.getSize();
  const fillZoom = Math.log2(Math.max(size.x / 256, size.y / 128));
  map.setMinZoom(Math.max(2, fillZoom));
  map.invalidateSize({ pan: false });
}
new ResizeObserver(keepMapInsideWorld).observe(byId('map'));
function aircraftSvg(plane, family) {
  const { path, width, length } = aircraftSymbol(plane, family);
  const saucer = shouldUseUfo(plane, family);
  if (saucer) return '<svg class="aircraft-icon aircraft-generic ufo-icon" viewBox="0 0 32 32" aria-hidden="true"><path d="M3 19c0-3 5.8-6 13-6s13 3 13 6-5.8 7-13 7S3 22 3 19Z"/><path d="M9 16c.7-5 3.1-8 7-8s6.3 3 7 8c-2.2-1.2-4.5-1.8-7-1.8S11.2 14.8 9 16Z"/><path class="ufo-rim" d="M5 20c3 2 19 2 22 0"/><circle class="ufo-window" cx="10" cy="20" r="1.1"/><circle class="ufo-window" cx="16" cy="21" r="1.1"/><circle class="ufo-window" cx="22" cy="20" r="1.1"/></svg>';
  return `<svg class="aircraft-icon aircraft-${family}" viewBox="-2 -2 36 36" aria-hidden="true"><path d="${path}" transform="translate(16 16) scale(${width} ${length}) translate(-16 -16)"/></svg>`;
}

function hasNoAirportCodes(plane) {
  const noCode = value => !value || String(value).trim().toUpperCase() === 'N/A';
  if (plane.departure !== undefined || plane.arrival !== undefined) return noCode(plane.departure) && noCode(plane.arrival);
  return routeAvailability.get(plane.hex) === 'na';
}

function shouldUseUfo(plane, family) {
  const type = aircraftType(plane);
  const unknown = family === 'generic' || !type || type === 'ZZZZ';
  if (unknown && hasNoAirportCodes(plane)) return true;
  if (!isA380(plane) || !plane.hex) return false;
  if (!a380EasterEggs.has(plane.hex)) a380EasterEggs.set(plane.hex, Math.random() < 1 / 16);
  return a380EasterEggs.get(plane.hex);
}

const aircraftLegend = byId('aircraft-legend');
const optionsMenu = byId('options');
byId('options-button').onclick = () => optionsMenu.showModal();
byId('aircraft-legend-button').onclick = () => aircraftLegend.showModal();
const legendEntries = [
  ...Object.entries(aircraftFamilies).filter(([family]) => family !== 'generic')
    .map(([family, { label, example }]) => ({ family, label, plane: { model: example } })),
  ...aircraftLegendModels.map(({ type, label }) => {
    const plane = { model: type };
    return { family: aircraftShape(plane), label, plane };
  }),
].sort((a, b) => a.label.localeCompare(b.label, 'en', { sensitivity: 'base' }));
for (const { family, label, plane } of legendEntries) {
  const item = document.createElement('li');
  item.insertAdjacentHTML('afterbegin', aircraftSvg(plane, family));
  item.append(label);
  byId('aircraft-legend-list').append(item);
}

async function useAutomaticLocation() {
  if (locationMode === 'paisley') { setLocation(PAISLEY); return; }
  if (locationMode === 'custom') return;
  try {
    const found = await api('location');
    if (!found || !Number.isFinite(found.lat) || !Number.isFinite(found.lon)) throw new Error('Location lookup unavailable');
    const next = { name: found.name || 'Detected location', point: [found.lat, found.lon], zone: found.timezone || 'UTC' };
    const changed = location.point.some((value, index) => Math.abs(value - next.point[index]) > 0.01);
    setLocation({ lat: found.lat, lon: found.lon, name: next.name, timezone: next.zone });
    if (changed) { focusAircraft = []; selected = null; showRadius(true); render(); }
    showClock();
    showWeather();
  } catch {
    if (!lastLocation) {
      location.name = 'Location unavailable';
      byId('location').textContent = location.name;
    }
  }
}

async function api(endpoint, args = {}) {
  const response = await fetch(`./api/${endpoint}?${new URLSearchParams(args)}`, {
    cache: 'no-store', signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Request failed (${response.status})`);
  return response.json();
}

const unitSets = {
  metric: { speed: 'km/h', speedFactor: 1.852, altitude: 'm', altitudeFactor: .3048, distance: 'km', kmPerUnit: 1 },
  imperial: { speed: 'kt', speedFactor: 1, altitude: 'ft', altitudeFactor: 1, distance: 'mi', kmPerUnit: 1.609344 },
};
const units = () => unitSets[settings.units] ?? unitSets.metric;
const displayDistance = kilometres => `${Number((kilometres / units().kmPerUnit).toFixed(1))} ${units().distance}`;

function showRadius(fit) {
  radiusLayer.clearLayers();
  const radius = settings.radius * 1000;
  const fence = L.circle(location.point, { radius, stroke: false, fill: false, interactive: false }).addTo(radiusLayer);
  focusBounds = fence.getBounds();
  L.circleMarker(location.point, { radius: 4, color: '#fff', fillColor: '#2265cb', fillOpacity: 1 }).addTo(radiusLayer);
  if (fit) map.fitBounds(focusBounds.pad(.65),
    { paddingTopLeft: [25, 44], paddingBottomRight: [25, 32], maxZoom: 12 });
  positionSweep();
}

function positionSweep() {
  if (!focusBounds) return;
  const topLeft = map.latLngToLayerPoint(focusBounds.getNorthWest());
  const size = map.latLngToLayerPoint(focusBounds.getSouthEast()).subtract(topLeft);
  sweep.hidden = size.x < 14 || size.y < 14;
  sweep.style.width = `${size.x}px`;
  sweep.style.height = `${size.y}px`;
  L.DomUtil.setPosition(sweep, topLeft);
}

map.on('zoomstart', () => { sweep.hidden = true; });
map.on('zoomend viewreset resize', positionSweep);

window.addEventListener('wheel', event => {
  if (event.ctrlKey || event.metaKey || !event.deltaY ||
      document.querySelector('dialog[open]')) return;
  event.preventDefault();
  const delta = event.deltaMode ? Math.sign(event.deltaY) * 40 : event.deltaY;
  if (Math.sign(delta) !== Math.sign(wheelDelta)) wheelDelta = 0;
  wheelDelta += delta;
  if (Math.abs(wheelDelta) < 40) return;
  const direction = -Math.sign(wheelDelta);
  wheelDelta = 0;
  const { kmPerUnit } = units();
  const min = piReceiverMode() ? piRadiusMin : 1;
  const max = piReceiverMode() ? piRadiusMax : 150;
  const increment = piReceiverMode() ? piRadiusStep : kmPerUnit;
  const radius = Math.max(min, Math.min(max, min + (Math.round((settings.radius - min) / increment) + direction) * increment));
  if (radius === settings.radius) return;
  settings.radius = radius;
  localStorage.setItem('flighttracker.settings', JSON.stringify(settings));
  previousAlerts = undefined;
  showRadius(false);
  render();
  clearTimeout(wheelFit);
  wheelFit = setTimeout(() => showRadius(true), 200);
}, { passive: false });

function showClock() {
  const now = new Date();
  const options = { timeZone: location.zone, hourCycle: 'h23' };
  const editing = byId('settings').open;
  const appearance = editing ? byId('appearance').value : settings.appearance;
  const root = document.documentElement;
  root.dataset.theme = editing ? byId('theme').value : settings.theme;
  const hasCoordinates = !['Finding location…', 'Location unavailable'].includes(location.name);
  const daylight = hasCoordinates ? isSunUp(now, ...location.point) : now.getHours() >= 6 && now.getHours() < 18;
  root.dataset.appearance = appearance === 'auto' ? (daylight ? 'light' : 'dark') : appearance;
  byId('clock').textContent = new Intl.DateTimeFormat('en-GB', {
    ...options, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  }).format(now);
  if (Date.now() > alertUntil) byId('alert').hidden = true;
}

async function showWeather() {
  const version = ++weatherVersion;
  const legend = byId('weather-legend');
  legend.textContent = 'Loading precipitation radar';
  const label = await showRadar(version);
  if (version === weatherVersion) legend.textContent = label || 'Precipitation radar unavailable';
}

async function showRadar(version) {
  try {
    const frame = await api('radar');
    if (version !== weatherVersion) return;
    if (!frame || Math.abs(Date.now() / 1000 - frame.time) > 3600) throw new Error('No recent radar');
    if (radarFrame !== frame.path) {
      rainLayer?.remove();
      rainLayer = L.tileLayer(`https://tilecache.rainviewer.com${frame.path}/256/{z}/{x}/{y}/2/1_1.png`, {
        pane: 'rain', maxNativeZoom: 7, opacity: .52, noWrap: true,
        attribution: '<a href="https://www.rainviewer.com/">Weather data by RainViewer</a>',
      }).addTo(map);
      radarFrame = frame.path;
    }
    const time = new Intl.DateTimeFormat('en-GB', { timeZone: location.zone, hour: '2-digit', minute: '2-digit' })
      .format(new Date(frame.time * 1000));
    return `Radar ${time}`;
  } catch {
    if (version !== weatherVersion) return;
    rainLayer?.remove();
    rainLayer = radarFrame = undefined;
    return 'Radar unavailable';
  }
}

function applySettings({ fit = false, radius = false, redraw = false, weather = false } = {}) {
  byId('location').textContent = location.name;
  localStorage.setItem('flighttracker.settings', JSON.stringify(settings));
  showClock();
  if (radius) {
    previousAlerts = undefined;
    showRadius(fit);
  }
  if (redraw) render();
  if (weather) showWeather();
}

const dialog = byId('settings');
let deviceControls = false;
api('device').then(data => {
  deviceControls = data.available;
  byId('device-controls').hidden = !deviceControls;
}).catch(() => {});
const externalDialog = byId('external-link');
let externalUrl;
document.addEventListener('click', event => {
  const anchor = event.target.closest('a[href]');
  if (!anchor) return;
  const url = new URL(anchor.href, window.location.href);
  if (url.origin === window.location.origin || !['https:', 'http:'].includes(url.protocol)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  externalUrl = url.href;
  byId('external-link-address').textContent = url.hostname;
  byId('external-link-status').textContent = '';
  externalDialog.showModal();
}, true);
byId('external-link-open').onclick = async () => {
  const button = byId('external-link-open');
  button.disabled = true;
  try {
    if (deviceControls) {
      const response = await fetch('./api/device/browser', { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: externalUrl }),
        signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error('Could not open browser');
    } else {
      if (['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)) {
        throw new Error('Device controls unavailable');
      }
      window.open(externalUrl, '_blank', 'noopener');
    }
    externalDialog.close();
  } catch {
    byId('external-link-status').textContent = 'Could not open the browser. Close this panel to return to the tracker.';
  } finally {
    button.disabled = false;
  }
};
async function controlDevice(action) {
  const status = byId('device-status');
  const buttons = [byId('shutdown-unit')];
  buttons.forEach(button => { button.disabled = true; });
  status.textContent = action === 'shutdown' ? 'Opening the shutdown menu…' : 'Returning to desktop…';
  try {
    const response = await fetch(`./api/device/${action}`, { method: 'POST', signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error('Device control failed');
    status.textContent = action === 'shutdown' ? 'Choose Shutdown in the power menu.' : 'Returning to desktop…';
    if (action === 'shutdown') dialog.close('cancel');
  } catch {
    status.textContent = 'Could not open device controls. Please try again.';
  } finally {
    buttons.forEach(button => { button.disabled = false; });
  }
}
byId('shutdown-unit').onclick = () => controlDevice('shutdown');
window.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || preview || !['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)) return;
  event.preventDefault();
  fetch('./api/device/exit', { method: 'POST' }).catch(() => {});
}, true);
byId('settings-close').onclick = () => dialog.close();
const piRadiusMin = 5 * unitSets.imperial.kmPerUnit;
const piRadiusStep = 0.5 * unitSets.imperial.kmPerUnit;
let piRadiusMax = piRadiusMin;
function piReceiverMode() { return deviceControls && !preview; }
function radiusFields() {
  const { kmPerUnit } = units();
  return [['radius', piReceiverMode() ? piRadiusMin : kmPerUnit,
    piReceiverMode() ? piRadiusMax : 150 * kmPerUnit, 0.5 * kmPerUnit]];
}
function fillDistanceFields(values, system) {
  const { kmPerUnit, distance } = unitSets[system];
  const convert = km => Number((km / kmPerUnit).toFixed(1));
  for (const [name, min, max, step] of radiusFields()) {
    const input = byId(`${name}-input`);
    input.min = convert(min);
    input.max = convert(max);
    input.step = step ? convert(step) : 'any';
    input.value = convert(Math.min(max, Math.max(min, values[name])));
    if (name === 'radius') byId('radius-value').value = input.value;
    byId(`${name}-unit`).textContent = distance;
  }
}
function readRadiusInput() {
  const input = byId('radius-input');
  if (input.value === '' || !Number.isFinite(input.valueAsNumber)) return null;
  const [, min, max, step] = radiusFields()[0];
  const entered = input.valueAsNumber * units().kmPerUnit;
  const snapped = step ? min + Math.round((entered - min) / step) * step : entered;
  return Math.min(max, Math.max(min, snapped));
}
byId('units').onchange = () => {
  const radius = readRadiusInput();
  if (radius !== null) settings.radius = radius;
  settings.units = byId('units').value;
  fillDistanceFields(settings, settings.units);
  applySettings({ redraw: true });
};
byId('radius-input').oninput = () => {
  const radius = readRadiusInput();
  byId('radius-value').value = byId('radius-input').value;
  if (radius === null || radius === settings.radius) return;
  settings.radius = radius;
  applySettings({ radius: true, redraw: true });
};
byId('theme').onchange = () => {
  settings.theme = byId('theme').value;
  baseLayer.remove();
  baseLayer = L.tileLayer(tileUrls[settings.theme], { noWrap: true, bounds: worldBounds }).addTo(map);
  applySettings();
};
byId('location-choice').onchange = () => {
  locationMode = byId('location-choice').value;
  byId('custom-location-fields').hidden = locationMode !== 'custom';
  localStorage.setItem('flighttracker.locationMode', locationMode);
  if (locationMode === 'paisley') setLocation(PAISLEY);
  else if (locationMode === 'auto') useAutomaticLocation();
  else { byId('latitude').value = location.point[0]; byId('longitude').value = location.point[1]; }
};
byId('save-location').onclick = () => {
  const latInput = byId('latitude'), lonInput = byId('longitude');
  const lat = Number(latInput.value), lon = Number(lonInput.value);
  if (!latInput.value || !lonInput.value || !latInput.reportValidity() || !lonInput.reportValidity() || Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
  setLocation({ lat, lon, name: 'Custom location', timezone: 'Europe/London' });
};
byId('appearance').onchange = () => {
  settings.appearance = byId('appearance').value;
  applySettings();
};
byId('show-trails').onchange = () => {
  settings.trails = byId('show-trails').checked;
  if (!settings.trails) trails.clear();
  applySettings({ redraw: true });
};
byId('settings-button').onclick = async () => {
  optionsMenu.close();
  byId('receiver-range-note').hidden = !piReceiverMode();
  if (piReceiverMode()) {
    try {
      const range = await api('receiver-range');
      if (Number.isFinite(range?.maxKm)) {
        piRadiusMax = Math.max(piRadiusMin, Math.floor(range.maxKm / piRadiusStep) * piRadiusStep);
      }
    } catch { /* Keep the last range estimate if the receiver is temporarily offline. */ }
    byId('receiver-range-note').textContent = 'Maximum uses the furthest aircraft received by this Pi in the past 7 days. Radius changes in 2.5 mi steps.';
  }
  byId('units').value = settings.units;
  fillDistanceFields(settings, settings.units);
  byId('theme').value = settings.theme;
  byId('location-choice').value = locationMode;
  byId('custom-location-fields').hidden = locationMode !== 'custom';
  byId('appearance').value = settings.appearance;
  byId('show-trails').checked = settings.trails;
  dialog.showModal();
};
dialog.addEventListener('close', showClock);

function alertUser(events) {
  if (!events.length) return;
  const event = events.find(item => item.emergency);
  if (!event) return;
  const banner = byId('alert');
  banner.dataset.emergency = 'true';
  banner.textContent = event.message;
  banner.hidden = false;
  alertUntil = Date.now() + 30_000;
}

const heading = plane => plane.true_heading ?? plane.mag_heading ?? plane.track;
const title = plane => plane.flight?.trim() || plane.registration || plane.hex.toUpperCase();
const rounded = (number, unit) => Number.isFinite(number) ? `${Math.round(number).toLocaleString('en-GB')}${unit}` : '';

function drawHeading(plane) {
  const direction = heading(plane);
  if (!Number.isFinite(direction) || plane.alt_baro === 'ground') return;
  const start = L.latLng(plane.lat, plane.lon);
  const point = map.latLngToContainerPoint(start);
  const angle = direction * Math.PI / 180;
  const alongHeading = distance => map.containerPointToLatLng(point.add([Math.sin(angle) * distance, -Math.cos(angle) * distance]));
  const end = alongHeading(56);
  L.polyline([alongHeading(21), end], { color: '#b5c8dc', weight: 2, dashArray: '4 5', interactive: false }).addTo(headingLayer);
  L.marker(end, {
    interactive: false, keyboard: false,
    icon: L.divIcon({
      className: 'heading-arrow',
      html: `<span style="transform:rotate(${direction}deg)">▲</span>`,
      iconSize: [14, 14],
    }),
  }).addTo(headingLayer);
}

function drawTrails(planes) {
  const activeSegments = new Set();
  const colours = new Map();
  const now = Date.now();
  for (const [addr, track] of trails) {
    const recent = track.filter(point => now - point.time < 180_000);
    if (recent.length) trails.set(addr, recent);
    else trails.delete(addr);
  }
  if (!settings.trails) {
    if (trailSegments.size) {
      paths.clearLayers();
      trailSegments.clear();
    }
    return;
  }
  for (const plane of planes) {
    let track = trails.get(plane.hex) ?? [];
    const last = track.at(-1);
    if (last && now - last.time > 30_000) track = [];
    if (last?.lat !== plane.lat || last?.lon !== plane.lon || !track.length) {
      track.push({ time: now, lat: plane.lat, lon: plane.lon });
      trails.set(plane.hex, track);
    }
    const inFocus = plane.metres <= settings.radius * 1000;
    const centre = map.latLngToLayerPoint([plane.lat, plane.lon]);
    let end = track.length;
    while (end && map.latLngToLayerPoint([track[end - 1].lat, track[end - 1].lon]).distanceTo(centre) < 20) end--;
    if (end < 2) continue;
    const family = aircraftShape(plane);
    if (!colours.has(family)) {
      const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      icon.classList.add('aircraft-icon', `aircraft-${family}`);
      icon.hidden = true;
      document.body.append(icon);
      colours.set(family, getComputedStyle(icon).fill);
      icon.remove();
    }
    const colour = colours.get(family);
    const step = Math.max(1, Math.ceil((end - 1) / 8));
    for (let start = 0; start < end - 1; start += step) {
      const segment = track.slice(start, Math.min(start + step + 1, end));
      const age = (now - segment.at(-1).time) / 180_000;
      const strength = (1 - age) ** 1.7;
      const key = `${plane.hex}:${start}`;
      activeSegments.add(key);
      const points = segment.map(point => [point.lat, point.lon]);
      const style = {
        color: colour, opacity: .15 + strength * .68, weight: 1 + strength * (inFocus ? 3 : 2),
        dashArray: inFocus ? '5 4' : undefined, interactive: false,
      };
      const existing = trailSegments.get(key);
      if (existing) existing.setLatLngs(points).setStyle(style);
      else trailSegments.set(key, L.polyline(points, style).addTo(paths));
    }
  }
  for (const [key, segment] of trailSegments) {
    if (!activeSegments.has(key)) {
      paths.removeLayer(segment);
      trailSegments.delete(key);
    }
  }
}

function render(updateAlerts = false) {
  const radius = settings.radius * 1000;
  const positioned = nearbyAircraft(live, location.point, (a, b) => map.distance(a, b));
  const withDistance = new Map(positioned.map(plane => [plane.hex, plane]));
  for (const hex of a380EasterEggs.keys()) if (!withDistance.has(hex)) a380EasterEggs.delete(hex);
  const order = focusOrder(focusAircraft, positioned, radius);
  if (!withDistance.has(selected) || (focusAircraft.includes(selected) && !order.includes(selected))) selected = null;
  if (focusAircraft.join() !== order.join()) {
    focusAircraft = order;
    const dots = order.map(hex => {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.dataset.hex = hex;
      dot.setAttribute('aria-label', `Show ${title(withDistance.get(hex))}`);
      dot.onclick = () => { selected = hex; render(); };
      return dot;
    });
    byId('focus-dots').replaceChildren(...dots);
  }
  if (updateAlerts) {
    const { state, events } = alertEvents(live.map(plane => withDistance.get(plane.hex) ?? plane), previousAlerts);
    previousAlerts = state;
    alertUser(events);
  }
  for (const [hex, entry] of aircraftMarkers) {
    if (!withDistance.has(hex)) {
      markers.removeLayer(entry.marker);
      aircraftMarkers.delete(hex);
    }
  }
  drawTrails(positioned);
  for (const plane of positioned) {
    const point = [plane.lat, plane.lon];
    const family = aircraftShape(plane);
    const military = isMilitary(plane, family);
    const className = ['aircraft-marker', plane.metres <= radius ? 'in-focus' : ''].filter(Boolean).join(' ');
    const svg = aircraftSvg(plane, family);
    const label = [title(plane), aircraftType(plane), aircraftFamilies[family].label, military ? 'Military' : '']
      .filter(Boolean).join(' · ');
    let entry = aircraftMarkers.get(plane.hex);
    if (!entry) {
      const marker = L.marker(point, { icon: L.divIcon({ className, html: svg, iconSize: [32, 32] }), title: label }).addTo(markers);
      entry = { marker, svg };
      aircraftMarkers.set(plane.hex, entry);
      marker.on('click', () => {
        selected = selected === plane.hex ? null : plane.hex;
        render();
      });
    }
    const { marker } = entry;
    const previous = marker.getLatLng();
    if (previous.lat !== plane.lat || previous.lng !== plane.lon) marker.setLatLng(point);
    const element = marker.getElement();
    element.classList.toggle('in-focus', plane.metres <= radius);
    if (entry.svg !== svg) {
      element.innerHTML = svg;
      entry.svg = svg;
    }
    element.title = label;
    element.setAttribute('aria-label', label);
    element.dataset.hex = plane.hex;
    element.firstElementChild.style.transform = svg.includes('ufo-icon') ? '' : `rotate(${heading(plane) ?? 0}deg)`;
  }
  const focus = withDistance.get(selected ?? focusAircraft[0]);
  byId('focus-pages').hidden = focusAircraft.length < 2;
  const active = focusAircraft.indexOf(focus?.hex);
  byId('focus-prev').disabled = active === 0;
  byId('focus-next').disabled = active === focusAircraft.length - 1;
  for (const dot of byId('focus-dots').children) {
    if (dot.dataset.hex === focus?.hex) dot.setAttribute('aria-current', 'true');
    else dot.removeAttribute('aria-current');
  }
  for (const marker of byId('map').querySelectorAll('.aircraft-marker')) {
    marker.classList.toggle('is-selected', marker.dataset.hex === focus?.hex);
  }
  headingLayer.clearLayers();
  if (focus) drawHeading(focus);
  updateDetails(focus);
  byId('status').textContent = `${positioned.length} ${preview ? 'simulated' : 'live'} · ${positioned.filter(plane => plane.metres <= radius).length} nearby`;
}

function pageFocus(direction) {
  if (focusAircraft.length < 2) return;
  const active = focusAircraft.indexOf(detailPlane?.hex);
  const index = active < 0 ? 0 : Math.min(focusAircraft.length - 1, Math.max(0, active + direction));
  selected = focusAircraft[index];
  render();
}

byId('focus-prev').onclick = () => pageFocus(-1);
byId('focus-next').onclick = () => pageFocus(1);
// Some touchscreen Chromium builds deliver finger drags as mouse-like pointer
// movement and do not perform native overflow scrolling. Scroll these panels
// directly from touch deltas in that case.
for (const scroller of [byId('flight-deck'), dialog, byId('log'), byId('aircraft-legend')]) {
  let drag = null;
  scroller.addEventListener('pointerdown', event => {
    if (event.button !== 0 || event.target.closest('button, input, select, a')) return;
    drag = { id: event.pointerId, y: event.clientY, moved: false };
    try { scroller.setPointerCapture(event.pointerId); } catch {}
  });
  scroller.addEventListener('pointermove', event => {
    if (!drag || drag.id !== event.pointerId) return;
    const delta = drag.y - event.clientY;
    drag.y = event.clientY;
    if (Math.abs(delta) > 0 && scroller.scrollHeight > scroller.clientHeight) {
      drag.moved = true;
      scroller.scrollTop += delta;
      event.preventDefault();
    }
  });
  const finishDrag = event => {
    if (drag && (!event || drag.id === event.pointerId)) {
      if (drag.moved) scroller.dataset.dragScrolled = 'true';
      drag = null;
    }
  };
  scroller.addEventListener('pointerup', finishDrag);
  scroller.addEventListener('pointercancel', finishDrag);
  scroller.addEventListener('click', event => {
    if (scroller.dataset.dragScrolled !== 'true') return;
    delete scroller.dataset.dragScrolled;
    event.preventDefault();
    event.stopPropagation();
  }, true);
  let touchY = null;
  scroller.addEventListener('touchstart', event => {
    if (event.touches.length === 1) touchY = event.touches[0].clientY;
  }, { passive: true });
  scroller.addEventListener('touchmove', event => {
    if (touchY === null || event.touches.length !== 1) return;
    const nextY = event.touches[0].clientY;
    const delta = touchY - nextY;
    touchY = nextY;
    if (scroller.scrollHeight > scroller.clientHeight) {
      event.preventDefault();
      scroller.scrollTop += delta;
    }
  }, { passive: false });
  scroller.addEventListener('touchend', () => { touchY = null; }, { passive: true });
  scroller.addEventListener('touchcancel', () => { touchY = null; }, { passive: true });
}
let swipeStart;
byId('detail').addEventListener('pointerdown', event => {
  if (event.pointerType === 'touch' && !event.target.closest('button')) {
    swipeStart = { x: event.clientX, y: event.clientY, id: event.pointerId };
  }
});
byId('detail').addEventListener('pointercancel', () => { swipeStart = null; });
byId('detail').addEventListener('pointerup', event => {
  if (swipeStart?.id !== event.pointerId) return;
  const dx = event.clientX - swipeStart.x;
  const dy = event.clientY - swipeStart.y;
  swipeStart = null;
  if (Math.abs(dx) >= 42 && Math.abs(dx) > 1.4 * Math.abs(dy)) {
    pageFocus(dx < 0 ? 1 : -1);
  }
});

function showPhoto(container, photo, onReady, onError) {
  container.hidden = !photo || Boolean(onReady);
  if (!photo) return;
  container.classList.toggle('ufo-photo', photo.ufo === true);
  container.href = photo.link;
  const source = photo.license ? `Open original photo and licence details (${photo.license})` : 'Open original photo';
  container.title = [photo.caption, source].filter(Boolean).join(' · ');
  container.setAttribute('aria-label', `${source} · © ${photo.photographer}`);
  const image = container.querySelector('img');
  image.referrerPolicy = 'strict-origin-when-cross-origin';
  image.onload = onReady ? () => {
    container.hidden = false;
    onReady();
  } : null;
  image.onerror = () => {
    container.hidden = true;
    onError?.();
  };
  if (image.src !== photo.thumbnail) image.src = photo.thumbnail;
  else if (image.complete) {
    if (image.naturalWidth) image.onload?.();
    else image.onerror();
  }
}

async function showAircraftPhoto(plane, version, onLivery) {
  const container = byId('photo');
  const status = byId('photo-status');
  const read = (endpoint, args) => api(endpoint, args).catch(() => null);
  const done = () => {
    if (version !== detailsVersion) return;
    status.textContent = '';
    syncMedia();
  };
  const noPhoto = () => {
    if (version !== detailsVersion) return;
    status.textContent = 'Aircraft photo unavailable';
    syncMedia();
  };
  const showType = async () => {
    if (version !== detailsVersion) return;
    const type = aircraftType(plane);
    const photo = type && await read('type-photo', { type, name: plane.description || '', family: aircraftShape(plane) });
    if (version !== detailsVersion) return;
    if (photo) showPhoto(container, { ...photo, typePhoto: true }, done, noPhoto);
    else noPhoto();
  };
  const photo = plane.registration && await read('photo', { hex: plane.hex, registration: plane.registration, view: 'portrait' });
  if (version !== detailsVersion) return;
  if (photo) showPhoto(container, photo, () => {
    if (version !== detailsVersion) return;
    done();
    if (/\b(livery|retro|special scheme)\b/i.test(photo.caption || '')) onLivery(photo.caption);
  }, showType);
  else showType();
}

function showUfoPhoto(version) {
  if (version !== detailsVersion) return;
  const container = byId('photo');
  byId('photo-status').textContent = '';
  showPhoto(container, {
    thumbnail: './ufo-easter-egg.jpeg', link: './ufo-easter-egg.jpeg',
    caption: 'A little easter egg', photographer: 'Flighttracker', ufo: true,
  });
  syncMedia();
}

function setLogo(code) {
  const logo = byId('logo');
  logo.hidden = true;
  logo.onload = logo.onerror = null;
  if (!preview && /^[A-Z]{3}$/.test(code)) {
    const key = detailsKey;
    const source = `https://raw.githubusercontent.com/Jxck-S/airline-logos/main/flightaware_logos/${code}.png`;
    logo.onload = () => {
      if (detailsKey !== key || logo.currentSrc !== source) return;
      logo.hidden = false;
      syncMedia();
    };
    if (logo.src !== source) logo.src = source;
    else if (logo.complete && logo.naturalWidth) logo.onload();
  }
  syncMedia();
}

function syncMedia() {
  byId('aircraft-media').hidden = byId('photo').hidden && byId('logo').hidden && !byId('photo-status').textContent;
}

function showInstruments(plane) {
  const display = units();
  const speed = plane.gs;
  byId('speed').textContent = Number.isFinite(speed) ? rounded(speed * display.speedFactor, '') : '—';
  byId('speed-unit').textContent = display.speed;
  byId('speed-needle').hidden = !Number.isFinite(speed);
  const gaugeSpeed = Number.isFinite(speed) ? Math.min(600, Math.max(0, speed)) : 0;
  byId('speed-needle').style.transform = `rotate(${gaugeSpeed * .3 - 90}deg)`;
  const onGround = plane.alt_baro === 'ground';
  const altitude = plane.alt_baro ?? plane.alt_geom;
  byId('altitude').textContent = onGround ? 'Ground' : Number.isFinite(altitude) ? rounded(altitude * display.altitudeFactor, '') : '—';
  byId('altitude-unit').textContent = display.altitude;
  byId('altitude-unit').hidden = onGround || !Number.isFinite(altitude);
  const rate = plane.baro_rate ?? plane.geom_rate;
  byId('altitude-scale').value = !onGround && Number.isFinite(altitude) ? altitude : 0;
  byId('vertical-rate').textContent = Number.isFinite(rate) && !onGround
    ? `${rate > 0 ? '↑ +' : rate < 0 ? '↓ ' : ''}${rounded(rate * display.altitudeFactor, ` ${display.altitude}/min`)}`
    : '';
}

function showRoute(route) {
  const row = byId('route');
  row.hidden = false;
  byId('route-status').textContent = '';
  for (const side of ['origin', 'destination']) {
    const airport = route?.[side];
    byId(`${side}-code`).textContent = airport?.iata_code || airport?.icao_code || 'N/A';
    byId(`${side}-city`).textContent = airport?.municipality || airport?.name || '';
    byId(`${side}-city`).title = airport?.name || '';
  }
  row.title = preview ? 'Simulated route' : 'Origin → destination';
}

function routeMatchesAircraft(route, plane) {
  const airline = route?.airline?.icao?.toUpperCase();
  const callsign = plane?.flight?.trim().toUpperCase() || '';
  if (!route?.origin || !route?.destination || !callsign) return false;
  if (airline && !callsign.startsWith(airline)) return false;
  const destination = route.destination;
  const lat = Number(destination.latitude), lon = Number(destination.longitude);
  const track = Number(plane.track);
  if (![lat, lon, track, plane.lat, plane.lon].every(Number.isFinite)) return true;
  const radians = Math.PI / 180;
  const dLon = (lon - plane.lon) * radians;
  const y = Math.sin(dLon) * Math.cos(lat * radians);
  const x = Math.cos(plane.lat * radians) * Math.sin(lat * radians) -
    Math.sin(plane.lat * radians) * Math.cos(lat * radians) * Math.cos(dLon);
  const bearing = (Math.atan2(y, x) / radians + 360) % 360;
  const difference = Math.abs(((bearing - track + 540) % 360) - 180);
  const distance = map.distance([plane.lat, plane.lon], [lat, lon]) / 1000;
  return distance < 45 || difference < 100;
}

function updateRouteProgress() {
  const marker = byId('route-plane');
  const metrics = detailRoute && routeMetrics(detailRoute, detailPlane, (a, b) => map.distance(a, b));
  const progress = metrics?.progress;
  marker.hidden = progress == null;
  if (!marker.hidden) {
    marker.style.left = `${progress * 100}%`;
    marker.parentElement.style.setProperty('--route-travelled', marker.style.left);
  } else {
    marker.parentElement.style.removeProperty('--route-travelled');
  }
  const now = Date.now();
  const timing = estimateFlightTimes(metrics, detailPlane, now);
  const format = new Intl.DateTimeFormat('en-GB', {
    timeZone: location.zone, month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  byId('departure-time').textContent = timing ? format.format(timing.departure) : '—';
  byId('arrival-time').textContent = timing ? format.format(timing.arrival) : '—';
}

function updateDetails(plane) {
  detailPlane = plane;
  byId('flight-deck').hidden = !plane;
  byId('detail').hidden = !plane;
  if (plane) {
    byId('plane-name').textContent = plane.registration || title(plane);
    const family = aircraftShape(plane);
    byId('aircraft-kind').className = `aircraft-kind aircraft-${family}`;
    byId('aircraft-kind').textContent = aircraftFamilies[family].label;
    byId('distance').textContent = `${displayDistance(plane.metres / 1000)} away`;
    byId('distance').dataset.nearby = String(plane.metres <= settings.radius * 1000);
    showInstruments(plane);
  }
  const callsign = plane?.flight?.trim() || '';
  const key = plane ? `${plane.hex}/${callsign}/${plane.registration}/${plane.model}/${plane.description}/${plane.operator}` : '';
  if (key === detailsKey) {
    if (detailRoute) updateRouteProgress();
    return;
  }
  detailsKey = key;
  const version = ++detailsVersion;
  detailRoute = null;
  byId('identity').removeAttribute('title');
  byId('route').hidden = true;
  byId('route-status').textContent = callsign ? 'Looking up route…' : 'Route unavailable';
  byId('photo-status').textContent = plane ? 'Looking up aircraft photo…' : '';
  const photoImage = byId('photo').querySelector('img');
  photoImage.onload = photoImage.onerror = null;
  byId('photo').hidden = byId('logo').hidden = true;
  syncMedia();
  if (!plane) return;
  const family = aircraftShape(plane);
  const ufoEasterEgg = shouldUseUfo(plane, family);
  const setIdentity = airline => {
    byId('identity').textContent = [plane.description || plane.model, airline,
      byId('identity').title ? 'Special livery photo' : ''].filter(Boolean).join(' · ');
  };
  let airline = plane.operator;
  setIdentity(airline);
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    for (const animation of byId('detail').getAnimations()) animation.cancel();
    byId('detail').animate([
      { opacity: .45, transform: 'translateX(10px)' },
      { opacity: 1, transform: 'translateX(0)' },
    ], { duration: 260, easing: 'cubic-bezier(.2,.7,.2,1)' });
  }
  setLogo(callsign.slice(0, 3));
  let photoStarted = false;
  const loadPhoto = ufo => {
    if (photoStarted) return;
    photoStarted = true;
    if (ufo) showUfoPhoto(version);
    else showAircraftPhoto(plane, version, caption => {
      byId('identity').title = caption;
      setIdentity(airline);
    });
  };
  if (ufoEasterEgg) loadPhoto(true);
  else if (family === 'generic' && plane.departure !== undefined && plane.arrival !== undefined) loadPhoto(false);
  else if (family !== 'generic') loadPhoto(false);
  if (callsign) api('route', { callsign }).then(route => {
    if (detailsVersion !== version) return;
    if (!route || !routeMatchesAircraft(route, plane)) {
      if (family === 'generic') {
        routeAvailability.set(plane.hex, 'na');
        showRoute(null);
        render();
        loadPhoto(true);
      }
      byId('route-status').textContent = 'Route unavailable';
      return;
    }
    const airportCode = airport => airport?.iata_code || airport?.icao_code;
    const hasRoute = Boolean(airportCode(route.origin) && airportCode(route.destination));
    if (family === 'generic') {
      routeAvailability.set(plane.hex, hasRoute ? 'available' : 'na');
      showRoute(route);
      render();
      loadPhoto(!hasRoute);
    }
    airline = route.airline?.name || airline;
    setIdentity(airline);
    showRoute(route);
    detailRoute = route;
    updateRouteProgress();
    if (route.airline?.icao) setLogo(route.airline.icao);
  }).catch(() => {
    if (detailsVersion !== version) return;
    byId('route-status').textContent = 'Route unavailable';
    if (family === 'generic') loadPhoto(false);
  });
  if (!callsign) {
    if (family === 'generic') {
      routeAvailability.set(plane.hex, 'na');
      showRoute(null);
      render();
      loadPhoto(true);
    } else loadPhoto(false);
  }
}

async function refresh() {
  try {
    const data = await api('live');
    if (Math.abs(Date.now() / 1000 - data.now) > 30 || !Array.isArray(data.aircraft)) throw new Error('Stale feed');
    live = data.aircraft;
    preview = data.preview === true;
    render(true);
  } catch {
    live = [];
    render();
    previousAlerts = undefined;
    byId('status').textContent = 'Waiting for receiver';
  }
  setTimeout(refresh, 3000);
}

const log = byId('log');
async function showLog() {
  const page = offset;
  const sightings = byId('sightings');
  const messageRow = message => {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 5;
    cell.className = 'log-empty';
    cell.textContent = message;
    row.append(cell);
    return row;
  };
  sightings.replaceChildren(messageRow('Loading flights…'));
  byId('log-prev').disabled = byId('log-next').disabled = true;
  try {
    const since = Math.floor(Date.now() / 1000) - 86400;
    const [lat, lon] = location.point;
    const records = await api('log', { offset: page, since, lat, lon, radius: settings.radius });
    if (offset !== page) return;
    sightings.replaceChildren();
    if (!records.length) sightings.append(messageRow('No flights entered the focus area in the last 24 hours.'));
    const dateFormat = new Intl.DateTimeFormat('en-GB', { timeZone: location.zone, dateStyle: 'medium' });
    const timeFormat = new Intl.DateTimeFormat('en-GB', { timeZone: location.zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const rows = records.map(record => {
      const row = document.createElement('tr');
      const cells = [
        dateFormat.format(new Date(record.last * 1000)),
        timeFormat.format(new Date(record.last * 1000)),
        record.registration || '—', '—', '—',
      ].map(value => {
        const cell = document.createElement('td');
        cell.textContent = value;
        return cell;
      });
      row.append(...cells);
      sightings.append(row);
      return { record, row };
    });
    void fillLogAirportCodes(rows, page);
    byId('log-prev').disabled = page === 0;
    byId('log-next').disabled = records.length < 100;
  } catch {
    sightings.replaceChildren(messageRow('Log unavailable'));
  }
}

async function fillLogAirportCodes(rows, page) {
  const entries = rows.filter(({ record }) => record.callsign);
  for (let index = 0; index < entries.length; index += 4) {
    await Promise.all(entries.slice(index, index + 4).map(async ({ record, row }) => {
      const route = await api('route', { callsign: record.callsign }).catch(() => null);
      if (offset !== page || !row.isConnected) return;
      const airportCode = airport => airport?.iata_code || airport?.icao_code || '—';
      row.cells[3].textContent = airportCode(route?.origin);
      row.cells[4].textContent = airportCode(route?.destination);
    }));
  }
}
byId('log-button').onclick = () => {
  optionsMenu.close();
  offset = 0;
  clearInterval(logRefreshTimer);
  logRefreshTimer = setInterval(() => { offset = 0; showLog(); }, 86400_000);
  log.showModal();
  showLog();
};
log.addEventListener('close', () => clearInterval(logRefreshTimer));
byId('log-prev').onclick = () => { offset = Math.max(0, offset - 100); showLog(); };
byId('log-next').onclick = () => { offset += 100; showLog(); };

applySettings({ fit: true, radius: true, redraw: true, weather: true });
useAutomaticLocation();
refresh();
setInterval(showClock, 30_000);
setInterval(showWeather, 5 * 60_000);
