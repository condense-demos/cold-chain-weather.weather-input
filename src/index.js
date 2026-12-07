// INPUT CONNECTOR #2 — Public weather API (Open-Meteo)
// Polls the forecast for each monitored location, classifies hazards against
// config/thresholds.json and produces normalised alert events (and CLEARED events).
import fs from 'node:fs';
import { env, envNum, log, enforceRetention, logProduced, LOG_EVENTS, kafka, ensureTopics, startHealth, onShutdown } from './common.js';
import { fetchForecast } from './open-meteo.js';
import { eventsForLocation, diffCleared, demoEvents } from './rules.js';
import pkg from '../package.json' with { type: 'json' };

const TOPIC = env('TOPIC_WEATHER', 'cw.weather.alerts');
const POLL_SEC = envNum('POLL_SEC', 120);
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const cfg = readJson(env('THRESHOLDS_FILE', new URL('../config/thresholds.json', import.meta.url).pathname));
const locations = process.env.WEATHER_LOCATIONS
  ? JSON.parse(process.env.WEATHER_LOCATIONS)
  : readJson(env('LOCATIONS_FILE', new URL('../config/locations.json', import.meta.url).pathname));
const DEMO = env('DEMO_EVENTS', '');

const k = kafka('cw-weather-input');
const producer = k.producer();
let active = new Map();
let polls = 0, produced = 0, lastError = null, lastPollAt = null;

async function poll() {
  polls++;
  try {
    const now = new Date();
    let events = [];
    let fetchError = null;
    try {
      const forecast = await fetchForecast(locations, cfg.lookaheadHours);
      for (const loc of locations) events.push(...eventsForLocation(loc, forecast.get(loc.id) || [], cfg, now));
    } catch (e) {
      // Keep the pipeline alive on API outage: still emit demo events, skip clears so we don't falsely "all clear".
      fetchError = String(e);
      lastError = fetchError;
      log('error', 'forecast fetch failed', { err: fetchError });
      if (!DEMO) return;
    }
    // Demo events override real events of the same id.
    const demo = demoEvents(DEMO, locations, cfg, now);
    const demoIds = new Set(demo.map((d) => d.eventId));
    events = events.filter((e) => !demoIds.has(e.eventId)).concat(demo);

    const cleared = fetchError ? [] : diffCleared(active, events, now);
    const all = [...events, ...cleared];
    const observedAt = now.toISOString();
    const messages = all.map((e) => ({
      key: e.location.id,
      value: JSON.stringify({ ...e, observedAt, _meta: { producer: pkg.name, version: pkg.version, thresholds: cfg.version, ingestedAt: observedAt } }),
    }));
    if (messages.length) {
      const acks = await producer.send({ topic: TOPIC, messages });
      produced += messages.length;
      for (const e of all) log('info', `WEATHER EVENT ${e.status}`, { eventId: e.eventId, type: e.type, severity: e.severity, location: e.location.name, simulated: !!e.simulated, headline: e.headline });
      logProduced(TOPIC, acks, messages.length);
    }
    active = new Map(events.map((e) => [e.eventId, e]));
    lastPollAt = observedAt;
    lastError = fetchError;
    log('info', 'polled public weather API (Open-Meteo, HTTPS)', { locations: locations.length });
    log('info', 'poll complete', { active: events.length, cleared: cleared.length, demo: demo.length });
  } catch (e) {
    lastError = String(e);
    log('error', 'poll failed', { err: lastError });
  }
}

await ensureTopics(k, [TOPIC]);
enforceRetention(k, [TOPIC]);
await producer.connect();
startHealth(() => ({ version: pkg.version, thresholds: cfg.version, locations: locations.length, polls, produced, lastPollAt, lastError }));
await poll();
const timer = setInterval(poll, POLL_SEC * 1000);
log('info', 'weather input started', { version: pkg.version, thresholds: cfg.version, locations: locations.length, POLL_SEC, demo: DEMO || null });
onShutdown(async () => { clearInterval(timer); await producer.disconnect(); });
