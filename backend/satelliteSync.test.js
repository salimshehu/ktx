import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFarmCentroid,
  getSatelliteSyncStatus,
  syncSatelliteAndCoEngines,
} from './satelliteSync.js';

test('computeFarmCentroid averages polygon coordinates and falls back safely', () => {
  const c = computeFarmCentroid([
    { lat: 11.98, lng: 8.52 },
    { lat: 12.0, lng: 8.54 },
  ]);
  assert.equal(c.lat, 11.99);
  assert.equal(c.lng, 8.53);

  const fallback = computeFarmCentroid([]);
  assert.equal(fallback.lat, 11.98);
  assert.equal(fallback.lng, 8.52);
});

test('syncSatelliteAndCoEngines ingests cloud metadata without downloading rasters and updates co-engines', async () => {
  const queries = [];
  const mockPool = {
    query: async (sql, params = []) => {
      queries.push({ sql, params });
      if (sql.includes('FROM farms ORDER BY id ASC')) {
        return {
          rows: [
            {
              id: 1,
              farm_name: 'Kano North Maize Block',
              location: 'Kano',
              crop_type: 'Maize',
              area_hectares: 4.2,
              coordinates: [
                { lat: 11.981, lng: 8.52 },
                { lat: 11.984, lng: 8.524 },
                { lat: 11.98, lng: 8.524 },
              ],
            },
          ],
        };
      }
      if (sql.includes('FROM farms WHERE id = $1')) {
        return {
          rows: [
            {
              id: 1,
              farm_name: 'Kano North Maize Block',
              crop_type: 'Maize',
              area_hectares: 4.2,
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
              soil_moisture_pct: 45,
              nitrogen_ppm: 60,
              phosphorus_ppm: 32,
              potassium_ppm: 48,
              ph: 6.4,
              rainfall_mm: 780,
              temperature_c: 29,
              yield_tons_per_ha: 5.1,
            },
          ],
        };
      }
      if (sql.includes('FROM satellite_imagery_history WHERE scene_id')) {
        return { rows: [] };
      }
      if (sql.includes('FROM satellite_imagery_history')) {
        return {
          rows: [
            {
              lat: 11.98,
              lng: 8.52,
              captured_at: '2026-11-15',
              season: 'Dry',
              crop_cultivated: 'Maize',
              ndvi: 0.74,
              ndre: 0.56,
              ndwi: 0.25,
              cloud_cover_pct: 6,
              land_surface_temp_c: 30,
              health_label: 'Healthy',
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

  const mockFetch = async () => ({
    ok: true,
    json: async () => ({
      features: [
        {
          id: 'S2A_32PMU_20261202_0_L2A',
          properties: { datetime: '2026-12-02T10:07:28Z', 'eo:cloud_cover': 6.5, platform: 'sentinel-2a' },
          assets: {
            thumbnail: { href: 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/preview.jpg' },
            visual: { href: 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/TCI.tif' },
          },
        },
      ],
    }),
  });

  const result = await syncSatelliteAndCoEngines(mockPool, { fetchImpl: mockFetch });
  assert.equal(result.ok, true);
  assert.equal(result.storage_mode, 'cloud-streamed-no-local-download');
  assert.equal(result.farms_synced, 1);
  assert.equal(result.new_passes_ingested, 1);
  assert.equal(result.co_engines_updated, 1);

  const satInsert = queries.find((q) => q.sql.includes('INSERT INTO satellite_imagery_history'));
  assert.ok(satInsert);
  assert.equal(satInsert.params[12], 'S2A_32PMU_20261202_0_L2A');
  assert.equal(satInsert.params[13], 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/TCI.tif');

  const snapshotUpsert = queries.find((q) => q.sql.includes('INSERT INTO farm_coengine_snapshots'));
  assert.ok(snapshotUpsert);

  const status = getSatelliteSyncStatus();
  assert.equal(status.storage_mode, 'cloud-streamed-no-local-download');
  assert.equal(status.co_engines_updated, 1);
});
