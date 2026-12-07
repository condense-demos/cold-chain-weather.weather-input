// Thin client for the Open-Meteo forecast API (free, no API key).
const BASE = process.env.OPEN_METEO_URL || 'https://api.open-meteo.com/v1/forecast';

/** One request for all locations. Returns Map(locationId -> hourly rows). */
export async function fetchForecast(locations, hours) {
  const qs = new URLSearchParams({
    latitude: locations.map((l) => l.lat).join(','),
    longitude: locations.map((l) => l.lon).join(','),
    hourly: 'temperature_2m,precipitation,wind_gusts_10m,weather_code',
    forecast_hours: String(hours + 1),
    timezone: 'UTC',
  });
  const res = await fetch(`${BASE}?${qs}`, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`open-meteo HTTP ${res.status}`);
  const body = await res.json();
  const arr = Array.isArray(body) ? body : [body];
  const out = new Map();
  arr.forEach((b, i) => {
    const h = b.hourly;
    out.set(
      locations[i].id,
      h.time.map((time, j) => ({
        time,
        tempC: h.temperature_2m[j],
        precipMm: h.precipitation[j],
        gustKmh: h.wind_gusts_10m[j],
        weatherCode: h.weather_code[j],
      })),
    );
  });
  return out;
}
