export function aircraftType(plane) {
  return (plane.model || plane.t || '').trim().toUpperCase();
}

export function isA380(plane) {
  return aircraftType(plane) === 'A388' || aircraftType(plane) === 'A380' ||
    /\bAirbus\s+A380\b/i.test(`${plane.description || ''} ${plane.name || ''}`);
}

const tandemRotorTypes = new Set(['H21', 'H46', 'H47', 'CH46', 'CH47', 'HUP', 'V107', 'BV107', 'B234']);

export function isTandemRotor(plane) {
  const type = aircraftType(plane);
  const description = `${plane.description || ''} ${plane.name || ''}`;
  return tandemRotorTypes.has(type.replace(/[^A-Z0-9]/g, '')) ||
    /\b(tandem[- ]rotor|double[- ]rotor|twin[- ]rotor)\b/i.test(description) ||
    /\b(vertol\s*107|piasecki\s*h[- ]?21|sea knight|chinook)\b/i.test(description);
}

const tandemRotorPath = 'M16 3Q21 3 21 8V24Q21 29 16 29Q11 29 11 24V8Q11 3 16 3Z M3 5H29V8H3Z M3 24H29V27H3Z M6 1H9L24 12H21Z M6 20H9L24 31H21Z';

export function aircraftShape(plane) {
  const type = aircraftType(plane);
  const description = `${plane.description || ''} ${plane.name || ''}`;
  const category = String(plane.category || '').toUpperCase();
  if (isTandemRotor(plane)) return 'helicopter';
  if (/^(A337|A3ST|BLCF|A124|A225|C5M)$/.test(type) || /\b(beluga|dreamlifter)\b/i.test(description)) return 'oversize';
  if (/^(B1|B2|B21|B52|TU95|T160)$/.test(type) || /\bbomber\b/i.test(description)) return 'bomber';
  if (category === 'B7' || /\b(satellite|spacecraft|space vehicle|orbiter)\b/i.test(description)) return 'satellite';
  if (category === 'C1' || category === 'C2' || /\b(ground vehicle|airport tug|airport vehicle|pushback|fire truck|snow plow)\b/i.test(description)) return 'ground';
  if (category === 'B6' || /\b(unmanned|uncrewed|drone|uav|uas|remotely piloted)\b/i.test(description) ||
      /^(MQ1|MQ9|MQ4|RQ4|RQ7|RQ170|RQ180|TB2|ANKA|BAYR|HERO|ORBI)$/.test(type)) return 'drone';
  if (/\b(blimp|airship|dirigible|zeppelin)\b/i.test(description)) return 'airship';
  if (category === 'B2' || /^(BALL|BALO|HBAL|LTA)$/.test(type) || /\b(balloon|lighter-than-air)\b/i.test(description)) return 'balloon';
  if (category === 'B3' || /\b(parachute|skydiver|paraglider)\b/i.test(description)) return 'parachute';
  if (category === 'B4' || /\b(ultralight|microlight|hang glider|paramotor|powered hang glider)\b/i.test(description)) return 'ultralight';
  if (category === 'B1' || /^(GLID|GLIM)$/.test(type) || /\b(glider|sailplane|motorglider)\b/i.test(description)) return 'glider';
  if (category === 'A7' || /^(AS3[25]|AS50|AS55|A109|A119|A139|A169|A189|B06|B06T|B407|B412|B429|B505|EC[12345][035]|BK17|H21|H46|H47|CH46|CH47|HUP|V107|BV107|B234|H60|H64|H135|H145|H500|S61|S76|S92|R22|R44|R66|UHEL)$/.test(type) ||
      /\b(helicopter|rotorcraft|tandem[- ]rotor|double[- ]rotor)\b/i.test(description)) return 'helicopter';
  if (/^(EUFI|RFAL|JAS39|SB39|TOR|F4|F5|F14|F15|F16|F18|F22|F35|FA18|MIG(21|23|25|29|31)|SU(27|30|33|35|57))$/.test(type)) return 'fighter';
  if (/^(C25[AC]|C510|C525|C550|C560|C56X|C68A|C700|CL30|E50P|E55P|FA[57]X|GALX|GLF[34567]|GLEX|G280|LJ[356]|PC24|PRM1|SF50|WW24)$/.test(type) ||
      /\b(business jet|corporate jet|citation|learjet|gulfstream|falcon 7x|challenger 6|global express|phenom 300|praetor)\b/i.test(description)) return 'business';
  if (/^(E(135|145|170|175|190|195)|E75[LS]|CRJ[1279X]|ARJ21|BAE146|F70|F100)$/.test(type)) return 'regional';
  if (/^(A30[36]|A3[345][0-9X]|A388|B74[0-9DRS]|B76[0-9]|B77[0-9LW]|B78[0-9X]|MD11|DC10|L101)$/.test(type)) return 'widebody';
  if (/^(A(21N|20N|19N|31[89]|32[01])|BCS[13]|B7(3[0-9]|5[0-9])|B3[789X]M|E[179][057]|E290|E295|CRJ[1279X]|MD8[0-9])$/.test(type)) return 'narrowbody';
  if (/^(AT[47][0-9]|DH8[ABCD]|SF34|E120|C130|C30J|A400|A4M)$/.test(type)) return 'turboprop';
  if (/^(C1[0-9][0-9]|C2[0-9][0-9]|C172|C182|C152|PA28|PA32|PA34|PA46|SR20|SR22|DA40|DA42|BE23|BE36|P28A|P28R|P28T)$/.test(type) ||
      /\b(light aircraft|single.engine piston|cessna 1[0-9][0-9]|piper (?:pa|cherokee)|cirrus sr|diamond da4[02])\b/i.test(description)) return 'light';
  if (category === 'A1' || category === 'A2') return 'light';
  if (category === 'A3') return 'narrowbody';
  if (category === 'A4' || category === 'A5') return 'widebody';
  return 'generic';
}

export function isMilitary(plane, shape = aircraftShape(plane)) {
  return shape === 'fighter' || shape === 'bomber' || Boolean(plane.dbFlags & 1) || (plane.categories ?? []).includes('Military');
}

export const aircraftFamilies = {
  light: { label: 'Light aircraft', example: 'C172', path: 'M16 4Q18 5 18 10V13L29 18L31 16L33 17L31 22L18 18L18 24L23 27V30L16 28L9 30V27L14 24V18L1 22L-1 17L1 16L14 13V10Q14 5 16 4Z M4 14L10 15V17L4 16Z M22 15L28 14V16L22 17Z' },
  business: { label: 'Business jet', example: 'C56X', path: 'M16 1Q18 3 18 8V12L23 15L32 20V23L19 19L18 25L22 28V30L16 28L10 30V28L14 25L13 19L0 23V20L9 15L14 12V8Q14 3 16 1Z M3 18L11 17V19L3 21Z M21 17L29 18L29 21L21 19Z' },
  regional: { label: 'Regional jet', example: 'E190', path: 'M16 2Q19 3 19 9V13L30 19V22L19 19L18 25L23 28V30L16 28L9 30V28L14 25L13 19L2 22V19L13 13V9Q13 3 16 2Z M6 15H10V19H6Z M22 15H26V19H22Z' },
  narrowbody: { label: 'Single-aisle jet', example: 'A320', path: 'M16 1Q19 3 19 8V13L30 20V23L19 19L18 26L24 29V31L16 29L8 31V29L14 26L13 19L2 23V20L13 13V8Q13 3 16 1Z M8 16H11V21H8Z M21 16H24V21H21Z' },
  widebody: { label: 'Wide-body jet', example: 'B789', path: 'M16 1Q20 2 20 9V12L31 18V23L20 19L19 25L26 29V31L16 29L6 31V29L13 25L12 19L1 23V18L12 12V9Q12 2 16 1Z M6 14H10V21H6Z M22 14H26V21H22Z' },
  turboprop: { label: 'Turboprop', example: 'AT76', path: 'M16 2Q19 4 19 10V13H29V17H19L18 26L23 28V30L16 29L9 30V28L14 26L13 17H3V13H13V10Q13 4 16 2Z M5 10H12V12H10V18H7V12H5Z M20 10H27V12H25V18H22V12H20Z' },
  fighter: { label: 'Fighter jet', example: 'EUFI', path: 'M16 1L19 8L20 13L30 23V26L20 24L21 29L16 28L11 29L12 24L2 26V23L12 13L13 8Z M10 9L14 10V13L8 12Z M22 9L24 12L18 13V10Z' },
  helicopter: { label: 'Helicopter', example: 'EC45', path: 'M16 2Q21 2 21 10V17L18 22V26H22V29H10V26H14V22L11 17V10Q11 2 16 2Z M3 5L5 3L29 20L27 22Z M27 3L29 5L5 22L3 20Z' },
  glider: { label: 'Glider', example: 'GLID', path: 'M16 3Q18 4 18 9V12L30 13L32 15L18 16L17 25L22 26V28L16 27L10 28V26L15 25L14 16L0 15L2 13L14 12V9Q14 4 16 3Z' },
  oversize: { label: 'Oversize transport', example: 'A337', path: 'M16 1Q22 1 22 8L21 14L31 20V23L21 20Q20 25 18 27L25 28V31L16 29L7 31V28L14 27Q12 25 11 20L1 23V20L11 14L10 8Q10 1 16 1Z M5 15H9V21H5Z M23 15H27V21H23Z' },
  bomber: { label: 'Bomber', example: 'B2', path: 'M16 1L31 24L24 22L21 27L18 25L16 30L14 25L11 27L8 22L1 24Z' },
  airship: { label: 'Airship / blimp', example: 'LTA', path: 'M2 16C2 8 8 3 16 3S30 8 30 16 24 29 16 29 2 24 2 16ZM9 27L11 31H21L23 27ZM4 13L1 10L4 8ZM28 13L31 10L28 8Z' },
  balloon: { label: 'Balloon', example: 'BALL', path: 'M16 2C8 2 5 8 6 15C7 22 12 25 16 27C20 25 25 22 26 15C27 8 24 2 16 2ZM13 26L14 30H18L19 26Z M10 12Q16 8 22 12' },
  drone: { label: 'Drone / UAV', example: 'MQ9', path: 'M16 13L7 5L9 3L18 11L26 3L29 5L20 14L29 24L26 27L17 17L8 27L5 24L14 14ZM3 1H9V4H3ZM25 1H31V4H25ZM3 27H9V30H3ZM25 27H31V30H25ZM13 12H19V18H13Z' },
  satellite: { label: 'Satellite', example: 'SAT', path: 'M11 11L14 8L22 16L19 19ZM3 2H10V11H3ZM22 21H29V30H22ZM14 12L17 9L20 12L17 15ZM11 18L14 15L17 18L14 21ZM12 12L8 16L5 13L9 9ZM22 22L26 18L29 21L25 25Z' },
  ground: { label: 'Ground vehicle', example: 'GND', path: 'M9 2H23L26 8V28Q26 30 24 30H8Q6 30 6 28V8ZM10 5V13H22V5ZM8 17H24V25H8ZM3 8H6V13H3ZM26 8H29V13H26ZM3 22H6V27H3ZM26 22H29V27H26Z' },
  ultralight: { label: 'Ultralight / hang glider', example: 'ULAC', path: 'M16 2L32 20L18 17L17 27L22 29V31L16 30L10 31V29L15 27L14 17L0 20ZM16 7L8 17L14 16ZM16 7L24 17L18 16Z' },
  parachute: { label: 'Parachute', example: 'PARA', path: 'M2 14C3 6 8 2 16 2S29 6 30 14L25 17L21 14L16 17L11 14L7 17ZM16 17V24M16 24L12 30M16 24L20 30M16 24L16 31' },
  generic: { label: 'Other or unknown', example: '', path: 'M16 2Q18 3 18 7V12L29 19V22L18 19V25L22 28V30L16 28L10 30V28L14 25V19L3 22V19L14 12V7Q14 3 16 2Z' },
};

const modelSilhouettes = {
  B738: 'M16 1Q18 2 18 7L19 13L28 20L29 17H31L30 24L19 20L18 26L24 28V30L16 29L8 30V28L14 26L13 20L2 24L1 17H3L4 20L13 13L14 7Q14 2 16 1Z M7 15H11V20H7Z M21 15H25V20H21Z',
  B789: 'M16 1Q19 3 19 8V13Q26 16 31 20L32 23Q25 22 19 19L18 26L25 29V31L16 29L7 31V29L14 26L13 19Q7 22 0 23L1 20Q6 16 13 13V8Q13 3 16 1Z M6 15H10V21H6Z M22 15H26V21H22Z',
  A388: 'M16 0Q21 2 21 8V12L32 18V23L21 19L19 26L26 29V31L16 30L6 31V29L13 26L11 19L0 23V18L11 12V8Q11 2 16 0Z M3 14H6V20H3Z M7 12H10V19H7Z M22 12H25V19H22Z M26 14H29V20H26Z',
  F16: 'M16 1L19 10V14L28 20V24L19 22L18 26L24 28V31L16 29L8 31V28L14 26L13 22L4 24V20L13 14V10Z',
  F35: 'M16 1L19 7L22 13L30 21L28 24L21 21L23 27L19 30L16 27L13 30L9 27L11 21L4 24L2 21L10 13L13 7Z',
  A3ST: 'M16 2Q23 2 23 9Q23 15 20 19L31 22V25L20 23L18 27L25 28V30L16 29L7 30V28L14 27L12 23L1 25V22L12 19Q9 15 9 9Q9 2 16 2Z M5 17H9V23H5Z M23 17H27V23H23Z',
  BLCF: 'M16 0Q19 1 19 5Q23 8 22 13L32 19V23L22 20L19 26L25 29V31L16 29L7 31V29L13 26L10 20L0 23V19L10 13Q9 8 13 5Q13 1 16 0Z M3 15H6V21H3Z M7 13H10V19H7Z M22 13H25V19H22Z M26 15H29V21H26Z',
  B1: 'M16 1L18 5L20 13L30 25L30 27L20 23L18 26L25 29V31L16 29L7 31V29L14 26L12 23L2 27V25L12 13L14 5Z',
  B52: 'M16 0Q18 1 18 5V11L32 20V23L18 17V25L24 28V31L16 29L8 31V28L14 25V17L0 23V20L14 11V5Q14 1 16 0Z M3 16H7V21H3Z M8 13H12V19H8Z M20 13H24V19H20Z M25 16H29V21H25Z',
};

export const aircraftLegendModels = [
  { type: 'B738', label: 'Boeing 737-800' },
  { type: 'B789', label: 'Boeing 787-9' },
  { type: 'A388', label: 'Airbus A380' },
  { type: 'F16', label: 'F-16 Fighting Falcon' },
  { type: 'F35', label: 'F-35 Lightning II' },
  { type: 'H47', label: 'Tandem-rotor helicopter' },
  { type: 'A3ST', label: 'Airbus BelugaXL' },
  { type: 'BLCF', label: 'Boeing Dreamlifter' },
  { type: 'B1', label: 'B-1 Lancer' },
  { type: 'B52', label: 'B-52 Stratofortress' },
  { type: 'ZZZZ', label: 'Other aircraft' },
];

// Width and length relative to the family icon for closely related variants.
const modelProportions = {
  A319: [1, .84], A320: [1, .94], A321: [1, 1.02],
  A19N: [1.02, .86], A20N: [1.02, .96], A21N: [1.02, 1.04],
  B737: [.94, .85], B738: [1, 1], B739: [.98, 1.04],
  B788: [1.01, .9], B789: [1, 1], B78X: [1.01, 1.045],
  B77L: [1.02, .93], B77W: [1.02, 1.04], B2: [1, .63], B21: [.94, .66],
};

export function aircraftSymbol(plane, family = aircraftShape(plane)) {
  const type = aircraftType(plane);
  const tandemRotor = family === 'helicopter' && isTandemRotor(plane);
  const path = tandemRotor ? tandemRotorPath : modelSilhouettes[type] ?? aircraftFamilies[family].path;
  // Types without a hand-drawn profile get a stable, subtle family variant.
  const designator = /^(?!ZZZZ$)[A-Z0-9]{2,4}$/.test(type) ? type : '';
  const seed = [...designator].reduce((value, letter) => value * 37 + letter.charCodeAt(0), 0);
  const [width, length] = modelProportions[type] ??
    (tandemRotor || modelSilhouettes[type] || !seed ? [1, 1] : [.9 + seed % 79 / 1000, .9 + Math.floor(seed / 79) % 89 / 1000]);
  return { path, width, length };
}

export function focusOrder(previous, aircraft, radius) {
  const inside = new Set(aircraft.filter(plane => plane.metres <= radius).map(plane => plane.hex));
  const order = previous.filter(hex => inside.delete(hex));
  return [...order, ...inside];
}

export function routeProgress(route, plane, distance) {
  return routeMetrics(route, plane, distance)?.progress ?? null;
}

export function routeMetrics(route, plane, distance) {
  const origin = [route.origin?.latitude, route.origin?.longitude];
  const destination = [route.destination?.latitude, route.destination?.longitude];
  const position = [plane?.lat, plane?.lon];
  if (![...origin, ...destination, ...position].every(Number.isFinite)) return null;
  if (origin[0] === destination[0] && origin[1] === destination[1]) return null;

  const fromOrigin = distance(origin, position);
  const toDestination = distance(position, destination);
  // shortcut: direct distances approximate progress, use route waypoints when available.
  const total = fromOrigin + toDestination;
  return total > 0 ? { progress: fromOrigin / total, fromOrigin, toDestination } : null;
}

export function estimateFlightTimes(metrics, plane, now) {
  if (!metrics || plane.alt_baro === 'ground' || !Number.isFinite(plane.gs) || plane.gs < 40) return null;
  const metresPerSecond = plane.gs * 1852 / 3600;
  const elapsed = metrics.fromOrigin / metresPerSecond;
  const remaining = metrics.toDestination / metresPerSecond;
  if (elapsed + remaining > 86400) return null;
  return { departure: now - elapsed * 1000, arrival: now + remaining * 1000 };
}

export function nearbyAircraft(aircraft, home, distance) {
  return aircraft
    .filter(plane => Number.isFinite(plane.lat) && Number.isFinite(plane.lon) &&
      Number.isFinite(plane.seen_pos) && plane.seen_pos <= 15)
    .map(plane => ({
      ...plane,
      metres: home ? distance(home, [plane.lat, plane.lon]) : Infinity,
    }))
    .sort((a, b) => a.metres - b.metres);
}

const emergencies = { '7500': 'Unlawful interference', '7600': 'Radio failure', '7700': 'General emergency' };

export function alertEvents(aircraft, previous) {
  const state = new Map();
  const events = [];
  for (const plane of aircraft) {
    const before = previous?.get(plane.hex);
    const current = { squawk: plane.squawk };
    const name = plane.flight?.trim() || plane.registration || plane.hex;
    state.set(plane.hex, current);
    if (Object.hasOwn(emergencies, current.squawk) && before?.squawk !== current.squawk) {
      events.push({ emergency: true, message: `Squawk ${current.squawk} · ${emergencies[current.squawk]} · ${name}` });
    }
  }
  return { state, events };
}
