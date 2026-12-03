import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getSatelliteBasemapCatalog,
  buildStacSearchPayload,
  normalizeStacFeature,
  fetchSentinel2Scenes,
} from './satelliteImagery.js';

test('getSatelliteBasemapCatalog returns free, keyless high-resolution basemaps', () => {
  const catalog = getSatelliteBasemapCatalog();
  assert.ok(catalog.length >= 3);
  const esri = catalog.find((b) => b.id === 'esri-world-imagery');
  assert.ok(esri);
  assert.equal(esri.free, true);
  assert.equal(esri.apiKeyRequired, false);
  assert.ok(esri.maxZoom >= 19);
  assert.ok(esri.tileUrl.includes('{z}/{y}/{x}'));
});

test('buildStacSearchPayload constructs valid Sentinel-2 L2A STAC query', () => {
  const payload = buildStacSearchPayload({ lat: 11.98, lng: 8.52, cloudMax: 20, limit: 4 });
  assert.deepEqual(payload.collections, ['sentinel-2-l2a']);
  assert.equal(payload.limit, 4);
  assert.equal(payload.query['eo:cloud_cover'].lte, 20);
  assert.equal(payload.bbox.length, 4);
  assert.ok(payload.bbox[0] < 8.52 && payload.bbox[2] > 8.52);
  assert.ok(payload.bbox[1] < 11.98 && payload.bbox[3] > 11.98);
});

test('normalizeStacFeature extracts scene metadata, thumbnail, and spectral bands', () => {
  const scene = normalizeStacFeature({
    id: 'S2A_32PMV_20261128_0_L2A',
    properties: {
      datetime: '2026-11-28T10:12:31Z',
      'eo:cloud_cover': 4.37,
      platform: 'sentinel-2a',
      'mgrs:utm_zone': 32,
      'mgrs:latitude_band': 'P',
      'mgrs:grid_square': 'MV',
      'view:sun_elevation': 56.42,
    },
    assets: {
      thumbnail: { href: 'https://example.com/thumb.jpg' },
      visual: { href: 'https://example.com/visual.tif' },
      red: { href: 'https://example.com/B04.tif' },
      nir: { href: 'https://example.com/B08.tif' },
      rededge1: { href: 'https://example.com/B05.tif' },
      swir16: { href: 'https://example.com/B11.tif' },
    },
  });

  assert.equal(scene.id, 'S2A_32PMV_20261128_0_L2A');
  assert.equal(scene.date, '2026-11-28');
  assert.equal(scene.cloud_cover, 4.4);
  assert.equal(scene.mgrs_tile, '32PMV');
  assert.equal(scene.resolution_m, 10);
  assert.equal(scene.thumbnail_url, 'https://example.com/thumb.jpg');
  assert.equal(scene.bands.red_b04, 'https://example.com/B04.tif');
  assert.equal(scene.bands.nir_b08, 'https://example.com/B08.tif');
});

test('fetchSentinel2Scenes returns normalized scenes on success and safe fallback on error', async () => {
  const mockFetchOk = async () => ({
    ok: true,
    json: async () => ({
      features: [
        {
          id: 'S2B_32PMV_20261201_0_L2A',
          properties: { datetime: '2026-12-01T10:00:00Z', 'eo:cloud_cover': 8.1, platform: 'sentinel-2b' },
          assets: { thumbnail: { href: 'https://example.com/t.jpg' } },
        },
      ],
    }),
  });

  const okRes = await fetchSentinel2Scenes({ lat: 12.01, lng: 8.55, fetchImpl: mockFetchOk });
  assert.equal(okRes.scenes.length, 1);
  assert.equal(okRes.scenes[0].id, 'S2B_32PMV_20261201_0_L2A');

  const mockFetchFail = async () => {
    throw new Error('Network unreachable');
  };
  const failRes = await fetchSentinel2Scenes({ lat: 9.07, lng: 7.49, fetchImpl: mockFetchFail });
  assert.equal(failRes.source, 'offline-fallback');
  assert.deepEqual(failRes.scenes, []);
  assert.match(failRes.error, /Network unreachable/);
});
