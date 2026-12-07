// Pure functions: turn hourly forecast rows into normalised weather alert events.
// No I/O here so the logic is trivially unit-testable.

/** Severity (0-4) for one hourly row and one hazard type. */
export function severityFor(typeCfg, row) {
  if (typeCfg.codes) return typeCfg.codes[String(row.weatherCode)] ?? 0;
  const v = row[typeCfg.metric];
  if (!Number.isFinite(v)) return 0;
  return typeCfg.levels.filter((t) => v >= t).length;
}

const HEADLINES = {
  THUNDERSTORM: (m) => `Thunderstorm expected (gusts up to ${Math.round(m.gustKmh)} km/h, ${m.precipMm.toFixed(1)} mm/h rain)`,
  HIGH_WIND: (m) => `High winds expected, gusts up to ${Math.round(m.gustKmh)} km/h`,
  HEAVY_RAIN: (m) => `Heavy rain expected, up to ${m.precipMm.toFixed(1)} mm/h`,
  HEAT: (m) => `Extreme heat expected, up to ${Math.round(m.tempC)}°C`,
  FOG: () => 'Dense fog expected, reduced visibility',
  SNOW: () => 'Snow expected, road conditions deteriorating',
  FREEZING: () => 'Freezing rain / ice expected on road surface',
};

/**
 * @param {{id,name,lat,lon}} loc
 * @param {Array<{time,tempC,precipMm,gustKmh,weatherCode}>} rows hourly rows (UTC), first = current hour
 * @param {object} cfg thresholds.json
 * @returns normalised events, at most one per hazard type for this location (peak severity in the lookahead)
 */
export function eventsForLocation(loc, rows, cfg, now = new Date()) {
  const events = [];
  const horizon = rows.slice(0, cfg.lookaheadHours + 1);
  for (const [type, typeCfg] of Object.entries(cfg.types)) {
    const hits = horizon
      .map((r) => ({ r, sev: severityFor(typeCfg, r) }))
      .filter((h) => h.sev >= cfg.minSeverity && h.sev > 0);
    if (!hits.length) continue;
    const peak = hits.reduce((a, b) => (b.sev > a.sev ? b : a));
    const first = new Date(hits[0].r.time + 'Z');
    const last = new Date(hits[hits.length - 1].r.time + 'Z');
    const metrics = {
      gustKmh: Math.max(...hits.map((h) => h.r.gustKmh ?? 0)),
      precipMm: Math.max(...hits.map((h) => h.r.precipMm ?? 0)),
      tempC: Math.max(...hits.map((h) => h.r.tempC ?? -99)),
      weatherCode: peak.r.weatherCode,
    };
    events.push({
      eventId: `${loc.id}:${type}`,
      status: 'ACTIVE',
      type,
      label: typeCfg.label,
      severity: peak.sev,
      location: { id: loc.id, name: loc.name, lat: loc.lat, lon: loc.lon },
      radiusKm: loc.radiusKm ?? cfg.defaultRadiusKm,
      startsAt: (first < now ? now : first).toISOString(),
      endsAt: new Date(last.getTime() + 3600_000).toISOString(),
      metrics,
      headline: (HEADLINES[type] || (() => typeCfg.label))(metrics),
      source: 'open-meteo',
      simulated: false,
    });
  }
  return events;
}

/** Diff the previous active set against the new one and emit CLEARED events for what disappeared. */
export function diffCleared(prevActive, currentEvents, now = new Date()) {
  const curIds = new Set(currentEvents.map((e) => e.eventId));
  const cleared = [];
  for (const [id, ev] of prevActive) {
    if (!curIds.has(id)) cleared.push({ ...ev, status: 'CLEARED', endsAt: now.toISOString(), headline: `${ev.label} cleared` });
  }
  return cleared;
}

/** DEMO_EVENTS="grapevine:HEAVY_RAIN:4,grapevine:HIGH_WIND:3" -> synthetic events (clearly marked simulated). */
export function demoEvents(spec, locations, cfg, now = new Date()) {
  if (!spec) return [];
  const sample = {
    THUNDERSTORM: { gustKmh: 78, precipMm: 24, tempC: 27, weatherCode: 99 },
    HIGH_WIND: { gustKmh: 85, precipMm: 0, tempC: 30, weatherCode: 3 },
    HEAVY_RAIN: { gustKmh: 35, precipMm: 18, tempC: 25, weatherCode: 65 },
    HEAT: { gustKmh: 20, precipMm: 0, tempC: 44, weatherCode: 0 },
    FOG: { gustKmh: 5, precipMm: 0, tempC: 15, weatherCode: 45 },
    FREEZING: { gustKmh: 20, precipMm: 1, tempC: -2, weatherCode: 67 },
    SNOW: { gustKmh: 40, precipMm: 3, tempC: -1, weatherCode: 75 },
  };
  const out = [];
  for (const part of spec.split(',').map((s) => s.trim()).filter(Boolean)) {
    const [locId, type, sev] = part.split(':');
    const loc = locations.find((l) => l.id === locId);
    const typeCfg = cfg.types[type];
    if (!loc || !typeCfg) continue;
    const metrics = sample[type];
    out.push({
      eventId: `${loc.id}:${type}`,
      status: 'ACTIVE',
      type,
      label: typeCfg.label,
      severity: Number(sev || 3),
      location: { id: loc.id, name: loc.name, lat: loc.lat, lon: loc.lon },
      radiusKm: loc.radiusKm ?? cfg.defaultRadiusKm,
      startsAt: now.toISOString(),
      endsAt: new Date(now.getTime() + 3 * 3600_000).toISOString(),
      metrics,
      headline: (HEADLINES[type] || (() => typeCfg.label))(metrics),
      source: 'demo-injection',
      simulated: true,
    });
  }
  return out;
}
