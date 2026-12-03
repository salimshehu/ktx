import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getAIConfig,
  updateAIConfig,
  fetchLiveWeatherForCentroid,
  runUnifiedAIEngineForFarm,
} from './aiEngine.js';

test('getAIConfig and updateAIConfig clamp and persist configuration', () => {
  const updated = updateAIConfig({
    sync_interval_hours: 4,
    cloud_cover_max_pct: 25,
    auto_sync_observations: true,
    thresholds: { ndvi_stress: 0.6 },
  });
  assert.equal(updated.sync_interval_hours, 4);
  assert.equal(updated.cloud_cover_max_pct, 25);
  assert.equal(updated.thresholds.ndvi_stress, 0.6);

  const restored = updateAIConfig({ sync_interval_hours: 6, cloud_cover_max_pct: 35, thresholds: { ndvi_stress: 0.58 } });
  assert.equal(restored.sync_interval_hours, 6);
  assert.equal(getAIConfig().model_version, 'tx-agronomy-ai-v2.4');
});

test('fetchLiveWeatherForCentroid parses Open-Meteo response and falls back offline', async () => {
  const mockOk = async () => ({
    ok: true,
    json: async () => ({
      current: { temperature_2m: 31.4, relative_humidity_2m: 44 },
      hourly: { precipitation_probability: [15], soil_moisture_0_to_1cm: [0.36] },
    }),
  });
  const live = await fetchLiveWeatherForCentroid(11.98, 8.52, { fetchImpl: mockOk });
  assert.equal(live.source, 'Open-Meteo Live Cloud Weather');
  assert.equal(live.temperature_c, 31);
  assert.equal(live.humidity_pct, 44);
  assert.equal(live.rain_probability_pct, 15);
  assert.equal(live.soil_moisture_pct, 36);

  const mockFail = async () => {
    throw new Error('Offline');
  };
  const fb = await fetchLiveWeatherForCentroid(11.98, 8.52, { fetchImpl: mockFail });
  assert.equal(fb.source, 'deterministic-fallback');
  assert.ok(Number.isFinite(fb.temperature_c));
});

test('runUnifiedAIEngineForFarm runs all co-engines, syncs observations, and saves snapshot', async () => {
  const queries = [];
  const mockPool = {
    query: async (sql, params = []) => {
      queries.push({ sql, params });
      if (sql.includes('FROM farms WHERE id = $1')) {
        return {
          rows: [
            {
              id: 7,
              farm_name: 'Kano Unified Plot',
              crop_type: 'Maize',
              area_hectares: 3.5,
              coordinates: [
                { lat: 11.981, lng: 8.52 },
                { lat: 11.984, lng: 8.524 },
                { lat: 11.98, lng: 8.524 },
              ],
            },
          ],
        };
      }
      if (sql.includes('FROM field_historical_records')) {
        return {
          rows: [
            {
              lat: 11.98,
              lng: 8.52,
              crop_type: 'Maize',
              soil_moisture_pct: 42,
              nitrogen_ppm: 58,
              phosphorus_ppm: 30,
              potassium_ppm: 45,
              ph: 6.3,
              rainfall_mm: 760,
              temperature_c: 29,
              yield_tons_per_ha: 5.0,
            },
          ],
        };
      }
      if (sql.includes('FROM satellite_imagery_history')) {
        return {
          rows: [
            {
              lat: 11.98,
              lng: 8.52,
              captured_at: '2026-12-01',
              season: 'Dry',
              crop_cultivated: 'Maize',
              ndvi: 0.48,
              ndre: 0.34,
              ndwi: 0.05,
              cloud_cover_pct: 5,
              land_surface_temp_c: 33,
              health_label: 'Stressed',
            },
          ],
        };
      }
      if (sql.includes('FROM farm_observations')) {
        return { rows: [] };
      }
      return { rows: [] };
    },
  };

  const mockWeatherFetch = async () => ({
    ok: true,
    json: async () => ({
      current: { temperature_2m: 34, relative_humidity_2m: 38 },
      hourly: { precipitation_probability: [10], soil_moisture_0_to_1cm: [0.22] },
    }),
  });

  const res = await runUnifiedAIEngineForFarm(mockPool, 7, { fetchImpl: mockWeatherFetch });
  assert.equal(res.farm_id, 7);
  assert.equal(res.weather.source, 'Open-Meteo Live Cloud Weather');
  assert.ok(res.crop_recommendation);
  assert.ok(res.ai_health_prediction);
  assert.ok(res.ai_recommendations);
  assert.ok(res.synced_observations_added >= 1);

  const obsInsert = queries.find((q) => q.sql.includes('INSERT INTO farm_observations'));
  assert.ok(obsInsert);
  const snapUpsert = queries.find((q) => q.sql.includes('INSERT INTO farm_coengine_snapshots'));
  assert.ok(snapUpsert);
});
