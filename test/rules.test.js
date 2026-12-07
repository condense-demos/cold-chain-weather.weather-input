import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { severityFor, eventsForLocation, diffCleared, demoEvents } from '../src/rules.js';

const cfg = JSON.parse(fs.readFileSync(new URL('../config/thresholds.json', import.meta.url)));
const loc = { id: 'grapevine', name: 'Grapevine', lat: 34.84, lon: -118.87 };
const hr = (h, o = {}) => ({ time: `2026-12-07T${String(h).padStart(2, '0')}:00`, tempC: 28, precipMm: 0, gustKmh: 10, weatherCode: 1, ...o });
const NOW = new Date('2026-12-07T12:30:00Z');

test('severity from metric levels', () => {
  assert.equal(severityFor(cfg.types.HIGH_WIND, { gustKmh: 39 }), 0);
  assert.equal(severityFor(cfg.types.HIGH_WIND, { gustKmh: 56 }), 2);
  assert.equal(severityFor(cfg.types.HIGH_WIND, { gustKmh: 120 }), 4);
});

test('severity from weather codes', () => {
  assert.equal(severityFor(cfg.types.THUNDERSTORM, { weatherCode: 95 }), 3);
  assert.equal(severityFor(cfg.types.THUNDERSTORM, { weatherCode: 99 }), 4);
  assert.equal(severityFor(cfg.types.THUNDERSTORM, { weatherCode: 3 }), 0);
});

test('calm weather produces no events', () => {
  assert.deepEqual(eventsForLocation(loc, [hr(12), hr(13), hr(14)], cfg, NOW), []);
});

test('storm window collapses to one event with peak severity and time bounds', () => {
  const rows = [hr(12), hr(13, { weatherCode: 95, gustKmh: 60, precipMm: 8 }), hr(14, { weatherCode: 99, gustKmh: 75, precipMm: 20 }), hr(15)];
  const ev = eventsForLocation(loc, rows, cfg, NOW).find((e) => e.type === 'THUNDERSTORM');
  assert.equal(ev.eventId, 'grapevine:THUNDERSTORM');
  assert.equal(ev.severity, 4);
  assert.equal(ev.startsAt, '2026-12-07T13:00:00.000Z');
  assert.equal(ev.endsAt, '2026-12-07T15:00:00.000Z');
  assert.equal(ev.metrics.gustKmh, 75);
});

test('ongoing hazard starts "now", not in the past', () => {
  const ev = eventsForLocation(loc, [hr(12, { gustKmh: 60 })], cfg, NOW).find((e) => e.type === 'HIGH_WIND');
  assert.equal(ev.startsAt, NOW.toISOString());
});

test('disappeared events are reported as CLEARED', () => {
  const prev = new Map([['grapevine:HEAT', { eventId: 'grapevine:HEAT', label: 'Extreme heat', location: loc }]]);
  const cleared = diffCleared(prev, [], NOW);
  assert.equal(cleared.length, 1);
  assert.equal(cleared[0].status, 'CLEARED');
});

test('demo injection builds simulated events and ignores unknown locations', () => {
  const evs = demoEvents('grapevine:THUNDERSTORM:4,nowhere:HEAT:3', [loc], cfg, NOW);
  assert.equal(evs.length, 1);
  assert.equal(evs[0].simulated, true);
  assert.equal(evs[0].severity, 4);
});

test('snow codes classify to a SNOW event', () => {
  const ev = eventsForLocation(loc, [hr(12), hr(13, { weatherCode: 75 })], cfg, NOW).find((e) => e.type === 'SNOW');
  assert.equal(ev.severity, 3);
  assert.match(ev.headline, /Snow/);
});
