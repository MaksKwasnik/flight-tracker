import { nearbyAircraft, alertEvents, focusOrder, routeMetrics, estimateFlightTimes, aircraftFamilies, aircraftLegendModels, aircraftShape, aircraftSymbol, aircraftType, isMilitary } from './aircraft.js';

const byId = id => document.getElementById(id);
const defaults = {
  radius: 8.04672, units: 'imperial', focusDefaultVersion: 1, locationVersion: 2, theme: 'standard', appearance: 'auto',
  trails: true, rare: true, chime: false, colourBlind: true,
};
const switches = {
  'show-trails': 'trails',
};
let saved;
try { saved = JSON.parse(localStorage.getItem('flighttracker.settings')); } catch { /* Use defaults. */ }
let settings = { ...defaults, ...saved };
settings.colourBlind = true;
if (saved && !saved.focusDefaultVersion) {
  settings.radius = defaults.radius;
  settings.units = defaults.units;
}
if (!saved?.appearance && settings.theme === 'day') settings.appearance = 'light';
if (!saved?.appearance && settings.theme === 'night') settings.appearance = 'dark';
if (!Array.from(byId('theme').options).some(option => option.value === settings.theme)) settings.theme = defaults.theme;
let lastLocation;
try {
  const cached = JSON.parse(localStorage.getItem('flighttracker.location'));
  if (cached && Number.isFinite(cached.lat) && Number.isFinite(cached.lon) &&
      Math.abs(cached.lat) <= 90 && Math.abs(cached.lon) <= 180) {
    lastLocation = { name: cached.name || 'Last known location', point: [cached.lat, cached.lon], zone: cached.timezone || 'UTC' };
  }
} catch { /* Look up the location from the server. */ }
let location = lastLocation ?? { name: 'Finding location…', point: [0, 0], zone: 'UTC' };
let live = [];
let preview = false;
let selected = null;
let focusAircraft = [];
let previousAlerts;
let alertUntil = 0;
let detailsKey = '';
let detailsVersion = 0;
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
let audio;
const trails = new Map();
const aircraftMarkers = new Map();
const trailSegments = new Map();
const map = L.map('map', { preferCanvas: true, attributionControl: false, scrollWheelZoom: false, zoomControl: false }).setView(location.point, 10);
L.control.attribution({ position: 'bottomright', prefix: false }).addTo(map);
L.control.zoom({ position: 'bottomleft' }).addTo(map);
map.createPane('rain').style.zIndex = '250';
const sweepPane = map.createPane('sweep');
sweepPane.style.zIndex = '390';
sweepPane.style.pointerEvents = 'none';
const sweep = L.DomUtil.create('div', 'radar-sweep', sweepPane);
sweep.setAttribute('aria-hidden', 'true');
sweep.hidden = true;
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(map);
const radiusLayer = L.layerGroup().addTo(map);
const paths = L.layerGroup().addTo(map);
const markers = L.layerGroup().addTo(map);
const headingLayer = L.layerGroup().addTo(map);
new ResizeObserver(() => map.invalidateSize({ pan: false })).observe(byId('map'));
function aircraftSvg(plane, family) {
  const { path, width, length } = aircraftSymbol(plane, family);
  return `<svg class="aircraft-icon aircraft-${family}" viewBox="-2 -2 36 36" aria-hidden="true"><path d="${path}" transform="translate(16 16) scale(${width} ${length}) translate(-16 -16)"/></svg>`;
}

const aircraftLegend = byId('aircraft-legend');
const optionsMenu = byId('options');
byId('options-button').onclick = () => optionsMenu.showModal();
byId('aircraft-legend-button').onclick = () => aircraftLegend.showModal();
for (const [family, { label, example }] of Object.entries(aircraftFamilies)) {
  const item = document.createElement('li');
  item.insertAdjacentHTML('afterbegin', aircraftSvg({ model: example }, family));
  item.append(label);
  byId('aircraft-legend-list').append(item);
}
for (const { type, label } of aircraftLegendModels) {
  const item = document.createElement('li');
  const plane = { model: type };
  item.insertAdjacentHTML('afterbegin', aircraftSvg(plane, aircraftShape(plane)));
  item.append(label);
  byId('aircraft-legend-list').append(item);
}

async function useAutomaticLocation() {
  try {
    const found = await api('location');
    if (!found || !Number.isFinite(found.lat) || !Number.isFinite(found.lon)) throw new Error('Location lookup unavailable');
    const next = { name: found.name || 'Detected location', point: [found.lat, found.lon], zone: found.timezone || 'UTC' };
    const changed = location.point.some((value, index) => Math.abs(value - next.point[index]) > 0.01);
    location = next;
    localStorage.setItem('flighttracker.location', JSON.stringify({ lat: found.lat, lon: found.lon, name: next.name, timezone: next.zone }));
    byId('location').textContent = location.name;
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
  L.circleMarker(location.point, { radius: 4, color: settings.colourBlind ? '#fff' : '#afffee',
    fillColor: settings.colourBlind ? '#2265cb' : '#28a990', fillOpacity: 1 }).addTo(radiusLayer);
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
  const hour = Number(new Intl.DateTimeFormat('en-GB', { ...options, hour: 'numeric' }).format(now));
  const editing = byId('settings').open;
  const appearance = editing ? byId('appearance').value : settings.appearance;
  const root = document.documentElement;
  root.dataset.theme = editing ? byId('theme').value : settings.theme;
  root.dataset.appearance = appearance === 'auto' ? (hour >= 7 && hour < 19 ? 'light' : 'dark') : appearance;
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

function applySettings(fit = true) {
  document.documentElement.toggleAttribute('data-colour-blind', settings.colourBlind);
  byId('location').textContent = location.name;
  localStorage.setItem('flighttracker.settings', JSON.stringify(settings));
  previousAlerts = undefined;
  showClock();
  showRadius(fit);
  showWeather();
  render();
}

const dialog = byId('settings');
let deviceControls = false;
api('device').then(data => {
  deviceControls = data.available;
  byId('device-controls').hidden = !deviceControls;
  byId('desktop-button').hidden = !deviceControls;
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
  const buttons = [byId('exit-app'), byId('shutdown-unit')];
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
byId('exit-app').onclick = () => controlDevice('exit');
byId('desktop-button').onclick = () => controlDevice('exit');
byId('shutdown-unit').onclick = () => controlDevice('shutdown');
byId('theme').onchange = showClock;
byId('appearance').onchange = showClock;
const piRadiusMin = 5 * unitSets.imperial.kmPerUnit;
const piRadiusStep = 2.5 * unitSets.imperial.kmPerUnit;
let piRadiusMax = piRadiusMin;
function piReceiverMode() { return deviceControls && !preview; }
function radiusFields() {
  return [['radius', piReceiverMode() ? piRadiusMin : 1,
    piReceiverMode() ? piRadiusMax : 150, piReceiverMode() ? piRadiusStep : null]];
}
function fillDistanceFields(values, system) {
  const { kmPerUnit, distance } = unitSets[system];
  const convert = km => Number((km / kmPerUnit).toFixed(2));
  for (const [name, min, max, step] of radiusFields()) {
    const input = byId(`${name}-input`);
    input.min = convert(min);
    input.max = convert(max);
    input.step = step ? convert(step) : 'any';
    input.value = convert(Math.min(max, Math.max(min, values[name])));
    byId(`${name}-unit`).textContent = distance;
  }
}
let draftUnits;
let draftAlerts;
const alertOptions = { 'rare-alerts': ['rare', 'Rare aircraft alerts'], chime: ['chime', 'Alert chime'] };
function showAlertOption(id, enabled) {
  const [key, label] = alertOptions[id];
  const button = byId(id);
  button.setAttribute('aria-pressed', String(enabled));
  button.textContent = `${label}: ${enabled ? 'On' : 'Off'}`;
}
for (const [id, [key]] of Object.entries(alertOptions)) {
  byId(id).onclick = () => {
    draftAlerts[key] = !draftAlerts[key];
    showAlertOption(id, draftAlerts[key]);
  };
}
function readDistanceFields() {
  const factor = unitSets[draftUnits].kmPerUnit;
  return Object.fromEntries(radiusFields().map(([name, min, max, step]) => {
    const value = byId(`${name}-input`).valueAsNumber;
    const original = settings[name];
    const entered = value === Number((original / factor).toFixed(2)) ? original : value * factor;
    const snapped = step ? min + Math.round((entered - min) / step) * step : entered;
    return [name, Number.isFinite(snapped) ? Math.min(max, Math.max(min, snapped)) : original];
  }));
}
byId('units').onchange = () => {
  const distances = readDistanceFields();
  draftUnits = byId('units').value;
  fillDistanceFields(distances, draftUnits);
};
byId('settings-button').onclick = async () => {
  optionsMenu.close();
  dialog.returnValue = '';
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
  draftUnits = Object.hasOwn(unitSets, settings.units) ? settings.units : 'metric';
  byId('units').value = draftUnits;
  fillDistanceFields(settings, draftUnits);
  byId('theme').value = settings.theme;
  byId('appearance').value = settings.appearance;
  for (const [id, key] of Object.entries(switches)) byId(id).checked = settings[key];
  draftAlerts = { rare: settings.rare, chime: settings.chime };
  for (const [id, [key]] of Object.entries(alertOptions)) showAlertOption(id, draftAlerts[key]);
  dialog.showModal();
};
dialog.onclose = () => {
  if (dialog.returnValue !== 'save') {
    showClock();
    return;
  }
  const next = { ...settings, ...readDistanceFields(), units: draftUnits,
    theme: byId('theme').value, appearance: byId('appearance').value };
  for (const [id, key] of Object.entries(switches)) next[key] = byId(id).checked;
  Object.assign(next, draftAlerts, { colourBlind: true });
  if (next.chime) primeAudio();
  const fit = next.radius !== settings.radius;
  settings = next;
  applySettings(fit);
};

function primeAudio() {
  try {
    audio ??= new AudioContext();
    audio.resume().catch(() => {});
  } catch { /* The banner remains available without audio. */ }
}

function alertUser(events) {
  if (!events.length) return;
  const emergency = events.find(event => event.emergency);
  const visible = events.filter(event => !event.chimeOnly);
  const event = emergency ?? visible[0];
  const banner = byId('alert');
  if (!emergency && !banner.hidden && banner.dataset.emergency === 'true') return;
  if (event) {
    banner.dataset.emergency = String(Boolean(emergency));
    banner.textContent = event.message + (visible.length > 1 ? ` · +${visible.length - 1} more` : '');
    banner.hidden = false;
    alertUntil = Date.now() + (emergency ? 30_000 : 10_000);
  }
  if (!settings.chime) return;
  primeAudio();
  if (audio?.state !== 'running') return;
  const tone = audio.createOscillator();
  const gain = audio.createGain();
  tone.frequency.value = emergency ? 740 : 540;
  gain.gain.setValueAtTime(.12, audio.currentTime);
  gain.gain.exponentialRampToValueAtTime(.001, audio.currentTime + .4);
  tone.connect(gain).connect(audio.destination);
  tone.start();
  tone.stop(audio.currentTime + .4);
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
    paths.clearLayers();
    trailSegments.clear();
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
    if (!colours.has(family)) colours.set(family, getComputedStyle(aircraftKey.querySelector(`.aircraft-${family}`)).fill);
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
        dashArray: settings.colourBlind && inFocus ? '5 4' : undefined, interactive: false,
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
    const { state, events } = alertEvents(live.map(plane => withDistance.get(plane.hex) ?? plane), radius, previousAlerts, settings.rare);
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
    const className = ['aircraft-marker', plane.metres <= radius ? 'in-focus' : '', military ? 'military' : ''].filter(Boolean).join(' ');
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
    element.classList.toggle('military', military);
    if (entry.svg !== svg) {
      element.innerHTML = svg;
      entry.svg = svg;
    }
    element.title = label;
    element.setAttribute('aria-label', label);
    element.dataset.hex = plane.hex;
    element.firstElementChild.style.transform = `rotate(${heading(plane) ?? 0}deg)`;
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
  row.hidden = !route.origin || !route.destination;
  byId('route-status').textContent = row.hidden ? 'Route unavailable' : '';
  if (row.hidden) return;
  for (const side of ['origin', 'destination']) {
    const airport = route[side];
    byId(`${side}-code`).textContent = airport.iata_code || airport.icao_code || '—';
    byId(`${side}-city`).textContent = airport.municipality || airport.name || '';
    byId(`${side}-city`).title = airport.name || '';
  }
  row.title = preview ? 'Simulated route' : 'Origin → destination · ADSBdb · David Taylor and Jim Mason';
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
  if (callsign) api('route', { callsign }).then(route => {
    if (detailsVersion !== version) return;
    if (!route) {
      byId('route-status').textContent = 'Route unavailable';
      return;
    }
    airline = route.airline?.name || airline;
    setIdentity(airline);
    showRoute(route);
    detailRoute = route;
    updateRouteProgress();
    if (route.airline?.icao) setLogo(route.airline.icao);
  }).catch(() => { if (detailsVersion === version) byId('route-status').textContent = 'Route unavailable'; });
  showAircraftPhoto(plane, version, caption => {
    byId('identity').title = caption;
    setIdentity(airline);
  });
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

applySettings();
useAutomaticLocation();
refresh();
setInterval(showClock, 1000);
setInterval(showWeather, 5 * 60_000);
