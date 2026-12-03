/**
 * Free & Highest-Resolution Satellite Imagery Service
 * - Tile Basemaps: Esri World Imagery (0.3m-0.5m), Esri Clarity (0.3m-0.5m),
 *   EOX Sentinel-2 Cloudless (10m), OpenStreetMap Reference.
 * - Live Multispectral STAC Scenes: Element84 Earth Search (Copernicus Sentinel-2 L2A, 10m, free & no API key).
 */

const STAC_SEARCH_URL = 'https://earth-search.aws.element84.com/v1/search';
const SCENE_CACHE_TTL_MS = 10 * 60 * 1000;
const sceneCache = new Map();

export const SATELLITE_BASEMAPS = [
  {
    id: 'esri-world-imagery',
    name: 'Esri World Imagery (HD)',
    resolution: '0.3m – 0.5m',
    provider: 'Esri / Maxar Vivid',
    maxZoom: 19,
    free: true,
    apiKeyRequired: false,
    tileUrl: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community',
  },
  {
    id: 'esri-clarity',
    name: 'Esri World Imagery (Clarity)',
    resolution: '0.3m – 0.5m',
    provider: 'Esri Clarity Archive',
    maxZoom: 19,
    free: true,
    apiKeyRequired: false,
    tileUrl: 'https://clarity.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri Clarity',
  },
  {
    id: 'sentinel2-cloudless',
    name: 'Copernicus Sentinel-2 Cloudless',
    resolution: '10m',
    provider: 'EOX / ESA Copernicus',
    maxZoom: 15,
    free: true,
    apiKeyRequired: false,
    tileUrl: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2021_3857/default/g/{z}/{y}/{x}.jpg',
    attribution: 'Sentinel-2 cloudless &copy; EOX IT Services GmbH (Copernicus Sentinel data)',
  },
  {
    id: 'osm-reference',
    name: 'OpenStreetMap Reference',
    resolution: 'Vector / Street',
    provider: 'OpenStreetMap',
    maxZoom: 19,
    free: true,
    apiKeyRequired: false,
    tileUrl: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap contributors',
  },
];

export function getSatelliteBasemapCatalog() {
  return SATELLITE_BASEMAPS;
}

export function buildStacSearchPayload({ lat, lng, cloudMax = 35, limit = 6, deltaDeg = 0.03 } = {}) {
  const numLat = Number(lat);
  const numLng = Number(lng);
  if (!Number.isFinite(numLat) || !Number.isFinite(numLng)) {
    throw new Error('Valid numeric lat and lng are required');
  }
  const pad = Math.max(0.005, Math.min(0.25, Number(deltaDeg) || 0.03));
  const bbox = [
    Number((numLng - pad).toFixed(5)),
    Number((numLat - pad).toFixed(5)),
    Number((numLng + pad).toFixed(5)),
    Number((numLat + pad).toFixed(5)),
  ];

  return {
    collections: ['sentinel-2-l2a'],
    bbox,
    limit: Math.max(1, Math.min(12, Number(limit) || 6)),
    query: {
      'eo:cloud_cover': { lte: Math.max(0, Math.min(100, Number(cloudMax) ?? 35)) },
    },
    sortby: [{ field: 'properties.datetime', direction: 'desc' }],
  };
}

export function normalizeStacFeature(feature) {
  if (!feature || typeof feature !== 'object') return null;
  const props = feature.properties || {};
  const assets = feature.assets || {};
  const mgrs = [
    props['mgrs:utm_zone'],
    props['mgrs:latitude_band'],
    props['mgrs:grid_square'],
  ]
    .filter(Boolean)
    .join('');

  return {
    id: feature.id || 'unknown-scene',
    datetime: props.datetime || null,
    date: props.datetime ? String(props.datetime).slice(0, 10) : 'Unknown',
    cloud_cover: props['eo:cloud_cover'] != null ? Number(Number(props['eo:cloud_cover']).toFixed(1)) : null,
    platform: props.platform || 'sentinel-2',
    resolution_m: 10,
    mgrs_tile: mgrs || props['grid:code'] || 'N/A',
    sun_elevation: props['view:sun_elevation'] != null ? Number(Number(props['view:sun_elevation']).toFixed(1)) : null,
    thumbnail_url: assets.thumbnail?.href || null,
    visual_url: assets.visual?.href || null,
    bands: {
      red_b04: assets.red?.href || null,
      green_b03: assets.green?.href || null,
      blue_b02: assets.blue?.href || null,
      nir_b08: assets.nir?.href || null,
      rededge_b05: assets.rededge1?.href || null,
      swir_b11: assets.swir16?.href || null,
    },
  };
}

export async function fetchSentinel2Scenes({ lat, lng, cloudMax = 35, limit = 6, fetchImpl = fetch } = {}) {
  const payload = buildStacSearchPayload({ lat, lng, cloudMax, limit });
  const cacheKey = `${Number(lat).toFixed(2)},${Number(lng).toFixed(2)},${cloudMax},${limit}`;
  const cached = sceneCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < SCENE_CACHE_TTL_MS) {
    return { ...cached.data, cached: true };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetchImpl(STAC_SEARCH_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/geo+json, application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`STAC API returned ${res.status}`);
    }
    const json = await res.json();
    const scenes = Array.isArray(json.features)
      ? json.features.map(normalizeStacFeature).filter(Boolean)
      : [];

    const result = {
      source: 'Element84 Earth Search (Copernicus Sentinel-2 L2A)',
      resolution: '10m multispectral',
      bbox: payload.bbox,
      scenes,
      cached: false,
    };
    sceneCache.set(cacheKey, { ts: Date.now(), data: result });
    return result;
  } catch (err) {
    return {
      source: 'offline-fallback',
      resolution: '10m multispectral',
      bbox: payload.bbox,
      scenes: [],
      error: err.message,
      cached: false,
    };
  } finally {
    clearTimeout(timeout);
  }
}
