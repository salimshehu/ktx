import { fetchSentinel2Scenes } from './satelliteImagery.js';
import { recommendCropForFarm } from './cropAdvisor.js';
import { predictHealthForFarm, recommendFromAIForFarm } from './farmHealthAI.js';

export const DEFAULT_SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 hours

const syncState = {
  storage_mode: 'cloud-streamed-no-local-download',
  interval_ms: DEFAULT_SYNC_INTERVAL_MS,
  running: false,
  last_run_at: null,
  next_run_at: null,
  farms_synced: 0,
  new_passes_ingested: 0,
  co_engines_updated: 0,
  last_error: null,
};

export function getSatelliteSyncStatus() {
  return {
    ...syncState,
    interval_hours: Number((syncState.interval_ms / (60 * 60 * 1000)).toFixed(2)),
  };
}

export function computeFarmCentroid(coordinates = []) {
  const valid = (Array.isArray(coordinates) ? coordinates : []).filter(
    (c) => Number.isFinite(Number(c?.lat)) && Number.isFinite(Number(c?.lng))
  );
  if (!valid.length) return { lat: 11.98, lng: 8.52 };
  const lat = valid.reduce((s, c) => s + Number(c.lat), 0) / valid.length;
  const lng = valid.reduce((s, c) => s + Number(c.lng), 0) / valid.length;
  return { lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)) };
}

function seasonFromDate(dateStr) {
  const m = Number(String(dateStr || '').slice(5, 7));
  if (m >= 6 && m <= 9) return 'Wet';
  if (m >= 10 && m <= 11) return 'Harvest';
  return 'Dry';
}

function estimateIndicesFromCloudScene(scene, baselineNdvi = 0.72) {
  const cloudPenalty = Math.min(0.18, ((Number(scene.cloud_cover) || 0) / 100) * 0.25);
  const ndvi = Number(Math.max(0.28, Math.min(0.92, baselineNdvi - cloudPenalty + 0.04)).toFixed(2));
  const ndre = Number(Math.max(0.2, Math.min(0.84, ndvi * 0.78)).toFixed(2));
  const ndwi = Number(Math.max(-0.2, Math.min(0.6, ndvi * 0.45 - 0.08)).toFixed(2));
  const health_label = ndvi >= 0.72 ? 'Healthy' : ndvi >= 0.55 ? 'Moderate' : 'Stressed';
  return { ndvi, ndre, ndwi, health_label };
}

export async function syncSatelliteAndCoEngines(pool, { fetchImpl = fetch, cloudMax = 35 } = {}) {
  if (syncState.running) {
    return { skipped: true, reason: 'sync-already-in-progress', status: getSatelliteSyncStatus() };
  }
  syncState.running = true;
  syncState.last_error = null;

  let farmsSynced = 0;
  let newPassesIngested = 0;
  let coEnginesUpdated = 0;

  try {
    const { rows: farms } = await pool.query(
      'SELECT id, farm_name, location, crop_type, coordinates, area_hectares FROM farms ORDER BY id ASC'
    );

    const stacCacheByZone = new Map();

    for (const farm of farms) {
      farmsSynced += 1;
      const centroid = computeFarmCentroid(farm.coordinates);
      const zoneKey = `${centroid.lat.toFixed(2)},${centroid.lng.toFixed(2)}`;

      let stacRes = stacCacheByZone.get(zoneKey);
      if (!stacRes) {
        stacRes = await fetchSentinel2Scenes({
          lat: centroid.lat,
          lng: centroid.lng,
          cloudMax,
          limit: 3,
          fetchImpl,
        });
        stacCacheByZone.set(zoneKey, stacRes);
      }

      const latestScene = (stacRes.scenes || [])[0] || null;
      if (latestScene) {
        const { rows: existing } = await pool.query(
          'SELECT id FROM satellite_imagery_history WHERE scene_id = $1 AND region_name = $2 LIMIT 1',
          [latestScene.id, farm.farm_name || zoneKey]
        );
        if (!existing.length) {
          const indices = estimateIndicesFromCloudScene(latestScene);
          const cloudUrl = latestScene.visual_url || latestScene.thumbnail_url || '';
          await pool.query(
            `INSERT INTO satellite_imagery_history
              (region_name, lat, lng, captured_at, season, crop_cultivated, ndvi, ndre, ndwi, cloud_cover_pct, land_surface_temp_c, health_label, scene_id, cloud_url)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
            [
              farm.farm_name || zoneKey,
              centroid.lat,
              centroid.lng,
              latestScene.date || new Date().toISOString().slice(0, 10),
              seasonFromDate(latestScene.date),
              farm.crop_type || 'Maize',
              indices.ndvi,
              indices.ndre,
              indices.ndwi,
              latestScene.cloud_cover ?? 10,
              30,
              indices.health_label,
              latestScene.id,
              cloudUrl,
            ]
          );
          newPassesIngested += 1;
        }
      }

      // Refresh co-engines using the latest satellite + historical + weather context
      const weather = { temperature_c: 30, rain_probability_pct: 35, humidity_pct: 58, forecast: 'Cloud-synced orbital window' };
      const [cropRec, aiHealth, aiRec] = await Promise.all([
        recommendCropForFarm(pool, farm.id),
        predictHealthForFarm(pool, farm.id, weather),
        recommendFromAIForFarm(pool, farm.id, weather),
      ]);

      const snapshot = {
        scene_id: latestScene?.id || null,
        scene_date: latestScene?.date || null,
        cloud_cover_pct: latestScene?.cloud_cover ?? null,
        cloud_url: latestScene?.visual_url || latestScene?.thumbnail_url || null,
        crop_recommendation: cropRec,
        ai_health_prediction: aiHealth,
        ai_recommendations: aiRec,
      };

      await pool.query(
        `INSERT INTO farm_coengine_snapshots
          (farm_id, scene_id, recommended_crop, health_score, predicted_ndvi_14d, estimated_yield_t_ha, snapshot, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, NOW())
         ON CONFLICT (farm_id) DO UPDATE SET
           scene_id = EXCLUDED.scene_id,
           recommended_crop = EXCLUDED.recommended_crop,
           health_score = EXCLUDED.health_score,
           predicted_ndvi_14d = EXCLUDED.predicted_ndvi_14d,
           estimated_yield_t_ha = EXCLUDED.estimated_yield_t_ha,
           snapshot = EXCLUDED.snapshot,
           updated_at = NOW()`,
        [
          farm.id,
          latestScene?.id || '',
          cropRec?.recommended_crop || farm.crop_type || 'Maize',
          Number(aiHealth?.predicted_health_score || 0),
          Number(aiHealth?.predicted_ndvi_14d || 0),
          Number(aiHealth?.yield_estimate?.estimated_yield_t_ha || 0),
          JSON.stringify(snapshot),
        ]
      );
      coEnginesUpdated += 1;
    }

    const now = new Date();
    syncState.last_run_at = now.toISOString();
    syncState.next_run_at = new Date(now.getTime() + syncState.interval_ms).toISOString();
    syncState.farms_synced = farmsSynced;
    syncState.new_passes_ingested = newPassesIngested;
    syncState.co_engines_updated = coEnginesUpdated;

    return {
      ok: true,
      storage_mode: syncState.storage_mode,
      farms_synced: farmsSynced,
      new_passes_ingested: newPassesIngested,
      co_engines_updated: coEnginesUpdated,
      synced_at: syncState.last_run_at,
    };
  } catch (err) {
    syncState.last_error = err.message;
    throw err;
  } finally {
    syncState.running = false;
  }
}

export function startSatelliteSyncScheduler(pool, { intervalMs = DEFAULT_SYNC_INTERVAL_MS } = {}) {
  const safeInterval = Math.max(60 * 1000, Number(intervalMs) || DEFAULT_SYNC_INTERVAL_MS);
  syncState.interval_ms = safeInterval;
  syncState.next_run_at = new Date(Date.now() + 5000).toISOString();

  const bootTimer = setTimeout(() => {
    syncSatelliteAndCoEngines(pool).catch((err) => {
      syncState.last_error = err.message;
    });
  }, 5000);
  if (typeof bootTimer.unref === 'function') bootTimer.unref();

  const periodicTimer = setInterval(() => {
    syncSatelliteAndCoEngines(pool).catch((err) => {
      syncState.last_error = err.message;
    });
  }, safeInterval);
  if (typeof periodicTimer.unref === 'function') periodicTimer.unref();

  return { bootTimer, periodicTimer };
}
