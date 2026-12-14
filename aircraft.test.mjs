import { strict as assert } from 'node:assert';
import { nearbyAircraft, alertEvents, routeProgress, routeMetrics, estimateFlightTimes, focusOrder, aircraftFamilies, aircraftLegendModels, aircraftShape, aircraftSymbol, isA380, isMilitary, isTandemRotor } from './aircraft.js';
import { isSunUp } from './solar.js';

const planes = [
  { hex: 'far', lat: 3, lon: 0, seen_pos: 1 },
  { hex: 'stale', lat: 0, lon: 0, seen_pos: 20 },
  { hex: 'missing', lat: null, lon: 0, seen_pos: 0 },
  { hex: 'near', lat: 0, lon: 0, seen_pos: 0 },
];
const distance = (home, point) => Math.abs(home[0] - point[0]) * 1000;
assert.deepEqual(nearbyAircraft(planes, [0, 0], distance).map(({ hex, metres }) => [hex, metres]),
  [['near', 0], ['far', 3000]]);
assert.equal(nearbyAircraft(planes, null, distance)[0].metres, Infinity);

assert.equal(isSunUp(new Date('2026-03-20T12:00:00Z'), 0, 0), true);
assert.equal(isSunUp(new Date('2026-03-20T00:00:00Z'), 0, 0), false);
assert.equal(isSunUp(new Date('2026-06-21T23:00:00Z'), 69.65, 18.96), true);
assert.equal(isSunUp(new Date('2026-12-21T12:00:00Z'), 89, 0), false);

const initial = alertEvents([{ hex: 'abc123' }]);
assert.deepEqual(initial.events, []);
const approaching = { hex: 'abc123', metres: 15000, squawk: '7700', categories: ['Cargo'] };
const changed = alertEvents([approaching], initial.state);
assert.equal(changed.events.length, 1);
assert.equal(changed.events[0].emergency, true);
assert.deepEqual(alertEvents([approaching], changed.state).events, []);

const origin = { latitude: 0, longitude: 0 };
const destination = { latitude: 4, longitude: 0 };
const route = { origin, destination };
assert.deepEqual([0, 1, 2, 3, 4].map(lat => routeProgress(route, { lat, lon: 0 }, distance)),
  [0, .25, .5, .75, 1]);
assert.equal(routeProgress({ origin }, { lat: 2, lon: 0 }, distance), null);
assert.equal(routeProgress({ origin, destination: origin }, { lat: 2, lon: 0 }, distance), null);
assert.equal(routeProgress(route, { lat: null, lon: 0 }, distance), null);
const metrics = routeMetrics(route, { lat: 1, lon: 0 }, distance);
assert.deepEqual(metrics, { progress: .25, fromOrigin: 1000, toDestination: 3000 });
assert.deepEqual(estimateFlightTimes(metrics, { gs: 360 }, 100000), {
  departure: 100000 - 1000000 / 185.2, arrival: 100000 + 3000000 / 185.2,
});
assert.equal(estimateFlightTimes(metrics, { gs: 360, alt_baro: 'ground' }, 100000), null);
assert.deepEqual(focusOrder(['first', 'gone'], [
  { hex: 'second', metres: 200 }, { hex: 'first', metres: 400 }, { hex: 'gone', metres: 800 },
], 500), ['first', 'second']);

for (const [model, shape] of Object.entries({
  EUFI: 'fighter', F35: 'fighter', EC45: 'helicopter', B77W: 'widebody',
  A388: 'widebody', B741: 'widebody', B744: 'widebody', B748: 'widebody', B74S: 'widebody',
  A21N: 'narrowbody', B38M: 'narrowbody', C130: 'turboprop', C172: 'light',
  C56X: 'business', E190: 'regional', MQ9: 'drone', RQ4: 'drone',
  GLID: 'glider', GLIM: 'glider', A337: 'oversize', A3ST: 'oversize', BLCF: 'oversize',
  B2: 'bomber', B52: 'bomber', H47: 'helicopter',
})) {
  assert.equal(aircraftShape({ model }), shape);
}
assert.equal(aircraftShape({ category: 'A7' }), 'helicopter');
assert.equal(aircraftShape({ category: 'A1' }), 'light');
assert.equal(aircraftShape({ category: 'A3' }), 'narrowbody');
assert.equal(aircraftShape({ category: 'A5' }), 'widebody');
assert.equal(aircraftShape({ category: 'B1' }), 'glider');
assert.equal(aircraftShape({ category: 'B2' }), 'balloon');
assert.equal(aircraftShape({ category: 'B6' }), 'drone');
assert.equal(aircraftShape({ category: 'B7' }), 'satellite');
assert.equal(aircraftShape({ category: 'C1' }), 'ground');
assert.equal(aircraftShape({ description: 'Zeppelin airship' }), 'airship');
assert.equal(aircraftShape({ description: 'Uncrewed aerial vehicle' }), 'drone');
assert.equal(aircraftShape({ t: 'AT76' }), 'turboprop');
assert.equal(aircraftShape({ model: 'CH46' }), 'helicopter');
assert.equal(isA380({ model: 'A388' }), true);
assert.equal(isA380({ description: 'Airbus A380-800' }), true);
assert.equal(isA380({ model: 'A320' }), false);
assert.equal(isTandemRotor({ model: 'H47' }), true);
assert.equal(isTandemRotor({ model: 'CH46' }), true);
assert.equal(isTandemRotor({ description: 'Double-rotor helicopter' }), true);
assert.equal(aircraftShape({ description: 'Boeing Vertol 107' }), 'helicopter');
const tandemSymbol = aircraftSymbol({ model: 'H47' });
for (const plane of [{ model: 'H46' }, { model: 'CH47' }, { description: 'Tandem-rotor helicopter' },
  { description: 'Boeing Vertol 107' }]) {
  assert.deepEqual(aircraftSymbol(plane), tandemSymbol);
}
assert.equal(isMilitary({ model: 'F35' }), true);
assert.equal(isMilitary({ model: 'H60', categories: ['Military'] }), true);
assert.equal(isMilitary({ model: 'A330', dbFlags: 1 }), true);
assert.equal(isMilitary({ model: 'A320', dbFlags: 2 }), false);
assert.equal(isMilitary({ model: 'B52' }), true);
assert.equal(isMilitary({ model: 'A337' }), false);

const symbol = model => aircraftSymbol({ model });
for (const [first, second] of [
  ['A320', 'A321'], ['A320', 'B738'], ['A388', 'B789'], ['EUFI', 'F35'],
  ['B2', 'B52'], ['A3ST', 'A337'], ['EC45', 'H47'], ['C172', 'C182'],
]) {
  assert.notDeepEqual(symbol(first), symbol(second));
}
assert.deepEqual(symbol(' a320 '), symbol('A320'));
assert.deepEqual(symbol(''), symbol('ZZZZ'));
assert.equal(symbol('ZZZZ').path, aircraftFamilies.generic.path);
assert.ok(aircraftFamilies.generic.path.startsWith('M16 2Q18 3 18 7'));
assert.ok(aircraftLegendModels.some(({ type, label }) => type === 'H47' && label === 'Tandem-rotor helicopter'));
assert.ok(aircraftLegendModels.some(({ type, label }) => type === 'ZZZZ' && label === 'Other aircraft'));
assert.notEqual(symbol('H47').path, aircraftFamilies.helicopter.path);
for (const { type } of aircraftLegendModels) assert.ok(aircraftSymbol({ model: type }).path);
