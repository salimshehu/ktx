import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeSatelliteTimeSeries,
  predictAndInterpretFarmHealth,
  predictHealthForPolygon,
  predictHealthForFarm,
} from './farmHealthAI.js';

const SAMPLE_SATELLITE_RECORDS = [
  {
    lat: 11.98,
    lng: 8.52,
    season: '2024 Wet',
    crop_cultivated: 'Maize',
    ndvi: 0.78,
    ndre: 0.56,
    ndwi: 0.34,
    health_label: 'Healthy Canopy',
    captured_at: '2024-08-15T10:00:00Z',
  },
  {
    lat: 11.981,
    lng: 8.521,
    season: '2025 Dry',
    crop_cultivated: 'Cowpea',
    ndvi: 0.82,
    ndre: 0.59,
    ndwi: 0.36,
    health_label: 'Vigorous Canopy',
    captured_at: '2025-02-10T10:00:00Z',
  },
  {
    lat: 12.65,
    lng: 7.45,
    season: '2024 Dry',
    crop_cultivated: 'Millet',
    ndvi: 0.44,
    ndre: 0.31,
    ndwi: 0.12,
    health_label: 'Moisture Stress',
    captured_at: '2024-03-20T10:00:00Z',
  },
];

const KANO_POLYGON = [
  { lat: 11.98, lng: 8.52 },
  { lat: 11.982, lng: 8.52 },
  { lat: 11.982, lng: 8.522 },
  { lat: 11.98, lng: 8.522 },
];

test('analyzeSatelliteTimeSeries returns defaults when empty', () => {
  const res = analyzeSatelliteTimeSeries([], { lat: 11.98, lng: 8.52 });
  assert.equal(res.pass_count, 0);
  assert.equal(res.avg_ndvi, 0.74);
  assert.deepEqual(res.previously_cultivated, []);
});

test('analyzeSatelliteTimeSeries weights nearby passes and extracts previously cultivated crops', () => {
  const res = analyzeSatelliteTimeSeries(SAMPLE_SATELLITE_RECORDS, { lat: 11.98, lng: 8.52 });
  assert.equal(res.pass_count, 3);
  assert.ok(res.avg_ndvi > 0.75, `expected avg_ndvi > 0.75 near Kano, got ${res.avg_ndvi}`);
  assert.ok(res.previously_cultivated.some((c) => c.crop === 'Maize'));
  assert.ok(res.previously_cultivated.some((c) => c.crop === 'Cowpea'));
  assert.ok(Array.isArray(res.timeline) && res.timeline.length > 0);
});

test('predictAndInterpretFarmHealth scores healthy field higher than drought-stressed field', () => {
  const healthy = predictAndInterpretFarmHealth(
    SAMPLE_SATELLITE_RECORDS,
    { temperature_c: 26, humidity_pct: 65, rain_probability_pct: 60, soil_moisture_pct: 48 },
    KANO_POLYGON,
    'Maize'
  );

  const stressed = predictAndInterpretFarmHealth(
    [
      {
        lat: 11.98,
        lng: 8.52,
        season: '2025 Dry',
        crop_cultivated: 'Millet',
        ndvi: 0.38,
        ndre: 0.25,
        ndwi: 0.08,
        health_label: 'Severe Drought Stress',
        captured_at: '2025-03-01T10:00:00Z',
      },
    ],
    { temperature_c: 38, humidity_pct: 22, rain_probability_pct: 5, soil_moisture_pct: 15 },
    KANO_POLYGON,
    'Millet'
  );

  assert.ok(healthy.predicted_health_score > stressed.predicted_health_score);
  assert.ok(healthy.predicted_health_score >= 70);
  assert.ok(stressed.risk_probabilities.drought_stress_pct > healthy.risk_probabilities.drought_stress_pct);
  assert.ok(typeof healthy.human_interpretation === 'string' && healthy.human_interpretation.length > 20);
  assert.ok(Array.isArray(stressed.actionable_prescriptions) && stressed.actionable_prescriptions.length > 0);
});

test('predictHealthForPolygon and predictHealthForFarm query DB pool and handle missing farm', async () => {
  const mockPool = {
    async query(sql, params) {
      if (sql.includes('FROM farms WHERE id = $1')) {
        if (params[0] === 999) return { rows: [] };
        return {
          rows: [
            {
              id: 1,
              farm_name: 'Kano Test Farm',
              crop_type: 'Maize',
              coordinates: KANO_POLYGON,
            },
          ],
        };
      }
      if (sql.includes('FROM satellite_imagery_history')) {
        return { rows: SAMPLE_SATELLITE_RECORDS };
      }
      return { rows: [] };
    },
  };

  const polyPred = await predictHealthForPolygon(mockPool, KANO_POLYGON, { temperature_c: 28 }, 'Maize');
  assert.ok(polyPred.predicted_health_score >= 0 && polyPred.predicted_health_score <= 100);
  assert.ok(polyPred.projected_ndvi_14d > 0);

  const farmPred = await predictHealthForFarm(mockPool, 1);
  assert.equal(farmPred.farm_id, 1);
  assert.equal(farmPred.farm_name, 'Kano Test Farm');
  assert.ok(farmPred.human_interpretation.length > 0);

  const missing = await predictHealthForFarm(mockPool, 999);
  assert.equal(missing, null);
});
