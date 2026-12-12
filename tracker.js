import { nearbyAircraft, alertEvents, focusOrder, routeMetrics, estimateFlightTimes, aircraftFamilies, aircraftShape, aircraftSymbol, aircraftType, isMilitary } from './aircraft.js';

const byId = id => document.getElementById(id);
const presets = {
  glasgow: { name: 'Glasgow', point: [55.86515, -4.25763], zone: 'Europe/London' },
  sveta: { name: 'Sveta Nedelja', point: [45.79833, 15.78056], zone: 'Europe/Zagreb' },
};
const defaults = {
  place: 'glasgow', radius: 8.04672, units: 'imperial', focusDefaultVersion: 1, theme: 'standard', appearance: 'auto',
  weather: true, windFlow: false, trails: true, rare: true, chime: false, colourBlind: false,
};
const switches = {
  'show-trails': 'trails',
  'colour-blind': 'colourBlind',
  'rare-alerts': 'rare', chime: 'chime',
};
let saved;
try { saved = JSON.parse(localStorage.getItem('flighttracker.settings')); } catch { /* Use defaults. */ }
let settings = { ...defaults, ...saved };
if (saved && !saved.focusDefaultVersion) {
  settings.radius = defaults.radius;
  settings.units = defaults.units;
}
// Keep the closest preset when upgrading from coordinate-based settings.
if (Array.isArray(saved?.point) && saved.point.length === 2 && saved.point.every(Number.isFinite)) {
  settings.place = Object.keys(presets).reduce((best, key) => {
    const distance = name => presets[name].point.reduce((sum, value, i) => sum + (value - saved.point[i]) ** 2, 0);
    return distance(key) < distance(best) ? key : best;
  }, 'glasgow');
}
if (!Object.hasOwn(presets, settings.place)) settings.place = defaults.place;
delete settings.point;
if (!saved?.appearance && settings.theme === 'day') settings.appearance = 'light';
if (!saved?.appearance && settings.theme === 'night') settings.appearance = 'dark';
if (!Array.from(byId('theme').options).some(option => option.value === settings.theme)) settings.theme = defaults.theme;
let location = locationFor(settings);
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
let windVersion = 0;
let windTimer;
let windCredited = false;
let windFrame;
let offset = 0;
let audio;
const trails = new Map();
const aircraftMarkers = new Map();
const trailSegments = new Map();
const photoCredits = new WeakMap();
const map = L.map('map', { preferCanvas: true, attributionControl: false, scrollWheelZoom: false }).setView(location.point, 10);
L.control.attribution({ position: 'topright', prefix: false }).addTo(map);
byId('map-credits').append(map.attributionControl.getContainer());
map.createPane('rain').style.zIndex = '250';
const sweepPane = map.createPane('sweep');
sweepPane.style.zIndex = '390';
sweepPane.style.pointerEvents = 'none';
const sweep = L.DomUtil.create('div', 'radar-sweep', sweepPane);
sweep.setAttribute('aria-hidden', 'true');
sweep.hidden = true;
const windPane = map.createPane('wind');
windPane.style.zIndex = '420';
windPane.style.pointerEvents = 'none';
const windCanvas = L.DomUtil.create('canvas', 'wind-canvas', windPane);
windCanvas.setAttribute('aria-hidden', 'true');
windCanvas.hidden = true;
const windContext = windCanvas.getContext('2d');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(map);
const radiusLayer = L.layerGroup().addTo(map);
const paths = L.layerGroup().addTo(map);
const markers = L.layerGroup().addTo(map);
const headingLayer = L.layerGroup().addTo(map);
new ResizeObserver(() => map.invalidateSize({ pan: false })).observe(byId('map'));
const compass = L.control({ position: 'bottomleft' });
compass.onAdd = () => {
  const label = L.DomUtil.create('div', 'compass');
  label.setAttribute('role', 'img');
  label.setAttribute('aria-label', 'Compass rose, north is up');
  label.innerHTML = '<span aria-hidden="true">N</span><span aria-hidden="true">E</span><span aria-hidden="true">S</span><span aria-hidden="true">W</span><i aria-hidden="true"></i>';
  return label;
};
compass.addTo(map);
function aircraftSvg(plane, family) {
  const { path, width, length } = aircraftSymbol(plane, family);
  return `<svg class="aircraft-icon aircraft-${family}" viewBox="-2 -2 36 36" aria-hidden="true"><path d="${path}" transform="translate(16 16) scale(${width} ${length}) translate(-16 -16)"/></svg>`;
}

const aircraftKey = byId('aircraft-key');
const optionsMenu = byId('options');
byId('options-button').onclick = () => optionsMenu.showModal();
byId('credits-button').onclick = () => {
  optionsMenu.close();
  const list = byId('photo-credits');
  list.replaceChildren();
  const seen = new Set();
  for (const container of document.querySelectorAll('a')) {
    const photo = photoCredits.get(container);
    if (!photo || container.hidden || seen.has(photo.link)) continue;
    seen.add(photo.link);
    const item = document.createElement('li');
    const link = document.createElement('a');
    link.href = photo.link;
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = `${photo.caption || 'Aircraft photo'} · © ${photo.photographer}${photo.license ? ` · ${photo.license}` : ''}`;
    item.append(link);
    list.append(item);
  }
  if (!list.children.length) {
    const item = document.createElement('li');
    item.textContent = 'Photo credits appear here when photos are loaded.';
    list.append(item);
  }
  byId('credits').showModal();
};
byId('aircraft-key-button').onclick = () => aircraftKey.showModal();
for (const [family, { label, example }] of Object.entries(aircraftFamilies)) {
  const item = document.createElement('li');
  item.insertAdjacentHTML('afterbegin', aircraftSvg({ model: example }, family));
  item.append(label);
  byId('aircraft-key-list').append(item);
}

function locationFor(config) {
  return presets[config.place] ?? presets.glasgow;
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
  const step = -Math.sign(wheelDelta);
  wheelDelta = 0;
  const { kmPerUnit } = units();
  const min = 1, max = 150;
  const radius = Math.max(min, Math.min(max, (Math.round(settings.radius / kmPerUnit) + step) * kmPerUnit));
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

function stopWindDrawing() {
  cancelAnimationFrame(windFrame);
  windCanvas.hidden = true;
}

function drawWind(samples, centreLon) {
  stopWindDrawing();
  if (!samples.length || !windContext) return;
  const { x: width, y: height } = map.getSize();
  if (!width || !height) return;
  const anchors = samples.map(([lat, lon, speed, from]) => {
    const point = map.latLngToContainerPoint([lat, lon + 360 * Math.round((centreLon - lon) / 360)]);
    const angle = from * Math.PI / 180;
    return { x: point.x, y: point.y, u: -Math.sin(angle) * speed, v: Math.cos(angle) * speed };
  });
  // Cache the wind field once per map/weather update, rather than weighting
  // every weather sample for every particle on every animation frame.
  const spacing = 32, columns = Math.ceil(width / spacing) + 1;
  const rows = Math.ceil(height / spacing) + 1;
  const field = Array.from({ length: rows * columns }, (_, index) => {
    const x = index % columns * spacing, y = Math.floor(index / columns) * spacing;
    let total = 0, u = 0, v = 0;
    for (const sample of anchors) {
      const weight = 1 / (300 + (x - sample.x) ** 2 + (y - sample.y) ** 2);
      total += weight;
      u += weight * sample.u;
      v += weight * sample.v;
    }
    return { u: u / total, v: v / total };
  });
  const randomParticle = () => ({ x: Math.random() * width, y: Math.random() * height, life: (28 + Math.random() * 45) / 30 });
  const count = Math.min(145, Math.max(30, Math.round(width * height / 5200)));
  const particles = Array.from({ length: count }, randomParticle);
  const resolution = .5;
  windCanvas.style.width = `${width}px`;
  windCanvas.style.height = `${height}px`;
  windCanvas.width = Math.ceil(width * resolution);
  windCanvas.height = Math.ceil(height * resolution);
  L.DomUtil.setPosition(windCanvas, map.containerPointToLayerPoint([0, 0]));
  windCanvas.hidden = false;
  const ctx = windContext;
  ctx.setTransform(resolution, 0, 0, resolution, 0, 0);
  const windColours = settings.colourBlind ? ['#c6dcff', '#71acff', '#ffdb91'] : ['#d0edff', '#b7eadc', '#ffdfae'];
  ctx.lineWidth = 1.65;
  ctx.lineCap = 'round';
  let last = 0;
  function frame(now) {
    const still = reducedMotion.matches;
    if (document.hidden) {
      last = 0;
      windFrame = requestAnimationFrame(frame);
      return;
    }
    const step = still ? .95 : Math.min(.1, last ? (now - last) / 1000 : 1 / 60);
    last = now;
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = `rgba(0, 0, 0, ${1 - .88 ** (step * 30)})`;
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'source-over';
    const strokes = windColours.map(() => new Path2D());
    for (const particle of particles) {
      particle.life -= step;
      if (particle.life <= 0 || particle.x < 0 || particle.y < 0 || particle.x >= width || particle.y >= height) {
        Object.assign(particle, randomParticle());
      }
      const { x, y } = particle;
      const column = Math.floor(x / spacing), row = Math.floor(y / spacing);
      const dx = x / spacing - column, dy = y / spacing - row;
      const a = field[row * columns + column], b = field[row * columns + column + 1];
      const c = field[(row + 1) * columns + column], d = field[(row + 1) * columns + column + 1];
      const blend = key => (a[key] * (1 - dx) + b[key] * dx) * (1 - dy) + (c[key] * (1 - dx) + d[key] * dx) * dy;
      const u = blend('u'), v = blend('v');
      const speed = Math.hypot(u, v);
      if (speed < .5) continue;
      const scale = Math.min(4, 85 / speed) * step;
      particle.x += u * scale;
      particle.y += v * scale;
      const stroke = strokes[speed >= 22 ? 2 : speed >= 12 ? 1 : 0];
      stroke.moveTo(x, y);
      stroke.lineTo(particle.x, particle.y);
    }
    strokes.forEach((stroke, index) => {
      ctx.strokeStyle = windColours[index];
      ctx.stroke(stroke);
    });
    if (!still) windFrame = requestAnimationFrame(frame);
  }
  windFrame = requestAnimationFrame(frame);
}

async function showWeather() {
  const version = ++weatherVersion;
  const legend = byId('weather-legend');
  const radar = settings.weather;
  legend.hidden = !radar && !settings.windFlow;
  if (!radar) {
    rainLayer?.remove();
    rainLayer = radarFrame = undefined;
  }
  if (legend.hidden) {
    showWind();
    legend.textContent = '';
    return;
  }
  if (!legend.textContent) legend.textContent = 'Loading weather layers…';
  const labels = await Promise.all([radar ? showRadar(version) : '', showWind()]);
  if (version === weatherVersion) legend.textContent = labels.filter(Boolean).join(' · ');
}

async function showWind() {
  const version = ++windVersion;
  if (!settings.windFlow) {
    stopWindDrawing();
    creditWind(false);
    return '';
  }
  try {
    const centre = map.getCenter().wrap();
    const bounds = map.getBounds();
    const data = await api('wind', { lat: centre.lat, lon: centre.lng,
      dy: (bounds.getNorth() - bounds.getSouth()) / 5,
      dx: Math.min(72, (bounds.getEast() - bounds.getWest()) / 5) });
    if (version !== windVersion) return '';
    const samples = data.samples ?? data;
    creditWind(samples.length > 0 && !data.simulated);
    drawWind(samples, map.getCenter().lng);
    if (!samples.length) return 'Wind unavailable';
    const nearest = samples.reduce((a, b) => map.distance(centre, b.slice(0, 2)) < map.distance(centre, a.slice(0, 2)) ? b : a);
    return `${data.simulated ? 'Simulated wind' : 'Surface wind'} ${rounded(nearest[2] * units().speedFactor, ` ${units().speed}`)}`;
  } catch {
    if (version !== windVersion) return '';
    stopWindDrawing();
    creditWind(false);
    return 'Wind unavailable';
  }
}

function creditWind(show) {
  if (windCredited === show) return;
  const credit = '<a href="https://open-meteo.com/">Open-Meteo</a>';
  if (show) map.attributionControl.addAttribution(credit);
  else map.attributionControl.removeAttribution(credit);
  windCredited = show;
}

map.on('movestart', () => {
  ++windVersion;
  stopWindDrawing();
});
map.on('moveend resize', () => {
  if (!settings.windFlow) return;
  clearTimeout(windTimer);
  windTimer = setTimeout(showWeather, 300);
});
reducedMotion.addEventListener('change', showWeather);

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

byId('weather-button').onclick = () => {
  optionsMenu.close();
  byId('show-radar').checked = settings.weather;
  byId('show-wind-flow').checked = settings.windFlow;
  byId('weather-options').showModal();
};
byId('weather-options').onchange = () => {
  settings.weather = byId('show-radar').checked;
  settings.windFlow = byId('show-wind-flow').checked;
  localStorage.setItem('flighttracker.settings', JSON.stringify(settings));
  showWeather();
};

function applySettings(fit = true) {
  const nextLocation = locationFor(settings);
  if (location.point.some((value, index) => value !== nextLocation.point[index])) {
    focusAircraft = [];
    selected = null;
  }
  location = nextLocation;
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
const distanceFields = [['radius', 1, 150]];
function fillDistanceFields(values, system) {
  const { kmPerUnit, distance } = unitSets[system];
  const convert = km => Number((km / kmPerUnit).toFixed(2));
  for (const [name, min, max] of distanceFields) {
    const input = byId(`${name}-input`);
    input.min = convert(min);
    input.max = convert(max);
    input.value = convert(values[name]);
    byId(`${name}-unit`).textContent = distance;
  }
}
let draftUnits;
function readDistanceFields() {
  const factor = unitSets[draftUnits].kmPerUnit;
  return Object.fromEntries(distanceFields.map(([name, min, max]) => {
    const value = byId(`${name}-input`).valueAsNumber;
    const original = settings[name];
    const km = value === Number((original / factor).toFixed(2)) ? original : value * factor;
    return [name, Number.isFinite(km) ? Math.min(max, Math.max(min, km)) : original];
  }));
}
byId('units').onchange = () => {
  const distances = readDistanceFields();
  draftUnits = byId('units').value;
  fillDistanceFields(distances, draftUnits);
};
byId('settings-button').onclick = () => {
  optionsMenu.close();
  dialog.returnValue = '';
  byId('place').value = settings.place;
  draftUnits = Object.hasOwn(unitSets, settings.units) ? settings.units : 'metric';
  byId('units').value = draftUnits;
  fillDistanceFields(settings, draftUnits);
  byId('theme').value = settings.theme;
  byId('appearance').value = settings.appearance;
  for (const [id, key] of Object.entries(switches)) byId(id).checked = settings[key];
  dialog.showModal();
};
dialog.onclose = () => {
  if (dialog.returnValue !== 'save') {
    showClock();
    return;
  }
  const place = byId('place').value;
  const next = { ...settings, ...readDistanceFields(), place, units: draftUnits,
    theme: byId('theme').value, appearance: byId('appearance').value };
  for (const [id, key] of Object.entries(switches)) next[key] = byId(id).checked;
  if (next.chime) primeAudio();
  const fit = place !== settings.place || next.radius !== settings.radius;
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
  photoCredits.set(container, photo);
  const source = photo.license ? `Open original photo and licence details (${photo.license})` : 'Open original photo';
  container.title = [photo.caption, source].filter(Boolean).join(' · ');
  container.setAttribute('aria-label', `${source} · © ${photo.photographer}`);
  const image = container.querySelector('img');
  image.referrerPolicy = 'no-referrer';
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
    const photo = type && await read('type-photo', { type, name: plane.description || '' });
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
  byId('sightings').textContent = 'Loading sightings…';
  byId('log-prev').disabled = byId('log-next').disabled = true;
  try {
    const since = Math.floor(Date.now() / 1000) - 86400;
    const [counts, records] = await Promise.all([api('stats', { since }), api('log', { offset: page, since })]);
    if (offset !== page) return;
    const summary = counts => `${counts.aircraft} aircraft · ${counts.registrations} registrations · ${counts.types} types · ${counts.operators} operators`;
    byId('counts').replaceChildren(...[
      `Last 24 hours · ${summary(counts.today)}`,
    ].map(text => Object.assign(document.createElement('div'), { textContent: text })));
    byId('sightings').replaceChildren();
    if (!records.length) byId('sightings').textContent = 'No sightings on this page.';
    for (const record of records) {
      const row = document.createElement('details');
      const summary = document.createElement('summary');
      summary.className = 'log-row';
      const when = new Intl.DateTimeFormat('en-GB', { timeZone: location.zone, dateStyle: 'short', timeStyle: 'short' })
        .format(new Date(record.last * 1000));
      summary.textContent = [when, record.callsign || record.hex.toUpperCase(), record.registration, record.model, record.operator].filter(Boolean).join(' · ');
      row.append(summary);
      row.addEventListener('toggle', async () => {
        if (!row.open || row.childElementCount > 1) return;
        const link = document.createElement('a');
        link.target = '_blank';
        link.rel = 'noopener';
        const image = document.createElement('img');
        image.width = 144;
        image.alt = 'Aircraft photo';
        link.append(image);
        const note = document.createElement('p');
        note.textContent = 'Looking up photo…';
        row.append(note, link);
        link.hidden = true;
        const photo = await api('photo', { hex: record.hex, registration: record.registration || '' }).catch(() => null);
        note.textContent = photo ? '' : 'Photo unavailable';
        showPhoto(link, photo);
      });
      byId('sightings').append(row);
    }
    byId('log-prev').disabled = page === 0;
    byId('log-next').disabled = records.length < 100;
  } catch { byId('sightings').textContent = 'Log unavailable'; }
}
byId('log-button').onclick = () => {
  optionsMenu.close();
  offset = 0;
  log.showModal();
  showLog();
};
byId('log-prev').onclick = () => { offset = Math.max(0, offset - 100); showLog(); };
byId('log-next').onclick = () => { offset += 100; showLog(); };

applySettings();
refresh();
setInterval(showClock, 1000);
setInterval(showWeather, 5 * 60_000);
