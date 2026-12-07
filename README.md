# cold-chain-weather.weather-input

**Condense custom input connector #2: public weather API → normalised hazard events.**

Polls the [Open-Meteo](https://open-meteo.com) forecast API (free, no key) for each monitored location,
classifies the next *N* hours against `config/thresholds.json`, and publishes one event per
location × hazard type (peak severity in the lookahead window). When a hazard disappears it publishes a
`CLEARED` event. This is the small, self-contained service intended to be generated with Vapr AI
(see [the prompt](../cold-chain-weather.docs/docs/VAPR_AI_PROMPT.md)); this repo is the reference implementation.

```
Open-Meteo (HTTPS)  ──►  [this connector]  ──►  cw.weather.alerts
```

## Hazard types and severity (0–4)

`THUNDERSTORM`, `HIGH_WIND`, `HEAVY_RAIN`, `HEAT`, `FOG`, `FREEZING`, `SNOW`, defined in [`config/thresholds.json`](config/thresholds.json)
either by WMO weather codes or by metric levels (e.g. gusts ≥ 40/55/70/90 km/h → severity 1/2/3/4). Edit the file to retune, no code change.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `POLL_SEC` | `120` | Poll interval |
| `LOCATIONS_FILE` / `WEATHER_LOCATIONS` | `config/locations.json` | Monitored points (file path, or inline JSON array of `{id,name,lat,lon,radiusKm?}`) |
| `THRESHOLDS_FILE` | `config/thresholds.json` | Hazard rules |
| `TOPIC_WEATHER` | `cw.weather.alerts` | Output topic |
| `DEMO_EVENTS` | – | Demo only: `grapevine:HEAVY_RAIN:4,grapevine:HIGH_WIND:3` injects synthetic events, flagged `simulated: true` |
| `OPEN_METEO_URL` | public endpoint | Override (e.g. a commercial plan or proxy) |
| `KAFKA_*`, `HEALTH_PORT` | – | Same as other connectors |

Behaviour on API outage: the connector keeps running, logs the error and does **not** emit false "all clear" events.

## Run & test

```bash
npm install
npm test            # 7 unit tests on the classification logic
KAFKA_BROKERS=localhost:19092 KAFKA_AUTO_CREATE_TOPICS=true DEMO_EVENTS=grapevine:HEAVY_RAIN:4 npm start
```

## Event shape

```json
{ "eventId": "grapevine:HEAVY_RAIN", "status": "ACTIVE", "type": "HEAVY_RAIN", "label": "Heavy rain", "severity": 4,
  "location": { "id": "grapevine", "name": "Grapevine (Tejon Pass)", "lat": 34.8419, "lon": -118.8651 }, "radiusKm": 30,
  "startsAt": "…", "endsAt": "…", "metrics": { "gustKmh": 78, "precipMm": 24, "tempC": 27, "weatherCode": 99 },
  "headline": "Heavy rain expected, up to 24.0 mm/h", "source": "open-meteo", "simulated": false,
  "observedAt": "…", "_meta": { "producer": "…", "version": "1.0.0", "thresholds": "1.0.0" } }
```
