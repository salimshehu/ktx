import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeHistoricalData,
  recommendBestCrop,
  recommendCropForPolygon,
  recommendCropForFarm,
} from './cropAdvisor.js';

const SAMPLE_RECORDS = [
  {
    region_name: 'Kano Savanna',
    lat: 11.982,
    lng: 8.522,
    soil_moisture_pct: 46,
    temperature_c: 28,
    rainfall_mm: 860,
    humidity_pct: 62,
    soil_ph: 6.4,
    nitrogen_ppm: 42,
    phosphorus_ppm: 22,
    potassium_ppm: 128,
    ndvi_mean: 0.82,
    crop_grown: 'Maize',
    yield_tons_per_ha: 5.4,
  },
  {
    region_name: 'Hadejia Floodplain',
    lat: 12.45,
    lng: 10.04,
    soil_moisture_pct: 76,
    temperature_c: 27,
    rainfall_mm: 1420,
    humidity_pct: 80,
    soil_ph: 5.9,
    nitrogen_ppm: 46,
    phosphorus_ppm: 20,
    potassium_ppm: 118,
    ndvi_mean: 0.85,
    crop_grown: 'Rice',
    yield_tons_per_ha: 6.2,
  },
  {
    region_name: 'Dryland Sahel',
    lat: 12.65,
    lng: 7.95,
    soil_moisture_pct: 28,
    temperature_c: 33,
    rainfall_mm: 500,
    humidity_pct: 42,
    soil_ph: 6.9,
    nitrogen_ppm: 28,
    phosphorus_ppm: 16,
    potassium_ppm: 102,
    ndvi_mean: 0.64,
    crop_grown: 'Sorghum',
    yield_tons_per_ha: 3.8,
  },
];

const KANO_POLYGON = [
  { lat: 11.981, lng: 8.520 },
  { lat: 11.984, lng: 8.520 },
  { lat: 11.984, lng: 8.524 },
  { lat: 11.981, lng: 8.524 },
];

test('analyzeHistoricalData weights nearby records higher', () => {
  const summary = analyzeHistoricalData(SAMPLE_RECORDS, { lat: 11.982, lng: 8.522 });
  assert.equal(summary.sample_count, 3);
  assert.ok(summary.soil_moisture_pct > 40 && summary.soil_moisture_pct < 55);
  assert.ok(summary.yield_by_crop.Maize >= 5.0);
});

test('recommendBestCrop recommends Maize for Kano Savanna conditions', () => {
  const rec = recommendBestCrop(SAMPLE_RECORDS, KANO_POLYGON);
  assert.equal(rec.recommended_crop, 'Maize');
  assert.ok(rec.confidence_score >= 70);
  assert.equal(rec.rankings.length, 5);
});

test('recommendBestCrop recommends Rice when moisture & rainfall are high', () => {
  const rec = recommendBestCrop(SAMPLE_RECORDS, [{ lat: 12.45, lng: 10.04 }, { lat: 12.46, lng: 10.04 }, { lat: 12.46, lng: 10.05 }], {
    soil_moisture_pct: 76,
    rainfall_mm: 1450,
    humidity_pct: 80,
  });
  assert.equal(rec.recommended_crop, 'Rice');
});

test('recommendBestCrop recommends Sorghum in dryland conditions', () => {
  const rec = recommendBestCrop(SAMPLE_RECORDS, [{ lat: 12.65, lng: 7.95 }, { lat: 12.66, lng: 7.95 }, { lat: 12.66, lng: 7.96 }], {
    soil_moisture_pct: 28,
    temperature_c: 33,
    rainfall_mm: 480,
    humidity_pct: 40,
  });
  assert.equal(rec.recommended_crop, 'Sorghum');
});

test('recommendCropForPolygon queries mocked pool and returns suitability', async () => {
  const mockPool = {
    async query(sql) {
      if (sql.includes('field_historical_records')) return { rows: SAMPLE_RECORDS };
      return { rows: [] };
    },
  };
  const rec = await recommendCropForPolygon(mockPool, KANO_POLYGON);
  assert.equal(rec.recommended_crop, 'Maize');
});

test('recommendCropForFarm returns null for missing farm and recommendation for valid farm', async () => {
  const mockPool = {
    async query(sql, params) {
      if (sql.includes('FROM farms')) {
        if (params[0] === 999) return { rows: [] };
        return { rows: [{ id: 1, farm_name: 'Test Plot', crop_type: 'Maize', coordinates: KANO_POLYGON }] };
      }
      if (sql.includes('field_historical_records')) return { rows: SAMPLE_RECORDS };
      return { rows: [] };
    },
  };
  assert.equal(await recommendCropForFarm(mockPool, 999), null);
  const rec = await recommendCropForFarm(mockPool, 1);
  assert.equal(rec.farm_id, 1);
  assert.equal(rec.recommended_crop, 'Maize');
});
