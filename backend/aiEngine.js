import { recommendCropForFarm, getPolygonCentroid } from './cropAdvisor.js';
import { predictHealthForFarm, recommendFromAIForFarm } from './farmHealthAI.js';

const OPEN_METEO_URL = 'https://api.open-meteo.com/v1/forecast';

const aiConfig = {
  model_version: 'tx-agronomy-ai-v2.4',
  satellite_provider: 'Element84 Earth Search (Sentinel-2 L2A 10m) + Esri World Imagery (0.3m-0.5m)',
  weather_provider: 'Open-Meteo Live Weather + Soil Moisture',
  sync_interval_hours: 6,
  cloud_cover_max_pct: 35,
  auto_sync_observations: true,
  thresholds: {
    ndvi_stress: 0.58,
    ndre_nitrogen_demand: 0.45,
    ndwi_waterlog: 0.35,
    ndwi_drought: 0.08,
  },
  last_synced_at: null,
};

export function getAIConfig() {
  return {
    ...aiConfig,
    thresholds: { ...aiConfig.thresholds },
  };
}

export function updateAIConfig(patch = {}) {
  if (!patch || typeof patch !== 'object') return getAIConfig();
  if (Number.isFinite(Number(patch.sync_interval_hours))) {
    aiConfig.sync_interval_hours = Math.max(1, Math.min(24, Number(patch.sync_interval_hours)));
  }
  if (Number.isFinite(Number(patch.cloud_cover_max_pct))) {
    aiConfig.cloud_cover_max_pct = Math.max(5, Math.min(90, Number(patch.cloud_cover_max_pct)));
  }
  if (typeof patch.auto_sync_observations === 'boolean') {
    aiConfig.auto_sync_observations = patch.auto_sync_observations;
  }
  if (patch.thresholds && typeof patch.thresholds === 'object') {
    for (const key of Object.keys(aiConfig.thresholds)) {
      if (Number.isFinite(Number(patch.thresholds[key]))) {
        aiConfig.thresholds[key] = Number(patch.thresholds[key]);
      }
    }
  }
  return getAIConfig();
}

export function fallbackWeatherForCentroid(lat, lng) {
  const seed = Math.abs(Math.sin(Number(lat) * 12.9898 + Number(lng) * 78.233));
  const rainProb = Math.round(15 + (1 - seed) * 65);
  return {
    source: 'deterministic-fallback',
    temperature_c: Math.round(24 + seed * 9),
    humidity_pct: Math.round(48 + (1 - seed) * 30),
    rain_probability_pct: rainProb,
    soil_moisture_pct: Math.round(32 + seed * 24),
    forecast: rainProb > 50 ? 'Scattered afternoon showers expected' : 'Clear daylight · optimal spray window',
  };
}

export async function fetchLiveWeatherForCentroid(lat, lng, { fetchImpl = fetch } = {}) {
  const numLat = Number(lat);
  const numLng = Number(lng);
  if (!Number.isFinite(numLat) || !Number.isFinite(numLng)) {
    return fallbackWeatherForCentroid(11.98, 8.52);
  }

  const url = `${OPEN_METEO_URL}?latitude=${numLat.toFixed(4)}&longitude=${numLng.toFixed(4)}&current=temperature_2m,relative_humidity_2m&hourly=precipitation_probability,soil_moisture_0_to_1cm&forecast_days=1`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetchImpl(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`Open-Meteo HTTP ${res.status}`);
    const data = await res.json();
    const temp = data.current?.temperature_2m;
    const hum = data.current?.relative_humidity_2m;
    const rainProb = data.hourly?.precipitation_probability?.[0];
    const soilRaw = data.hourly?.soil_moisture_0_to_1cm?.[0];

    if (!Number.isFinite(Number(temp))) {
      throw new Error('Incomplete Open-Meteo payload');
    }

    const rainPct = Number.isFinite(Number(rainProb)) ? Math.round(Number(rainProb)) : 25;
    const soilPct = Number.isFinite(Number(soilRaw)) ? Math.round(Number(soilRaw) * 100) : 42;

    return {
      source: 'Open-Meteo Live Cloud Weather',
      temperature_c: Math.round(Number(temp)),
      humidity_pct: Number.isFinite(Number(hum)) ? Math.round(Number(hum)) : 55,
      rain_probability_pct: rainPct,
      soil_moisture_pct: Math.max(10, Math.min(90, soilPct)),
      forecast: rainPct > 50 ? 'Live Open-Meteo: Rain window ahead' : 'Live Open-Meteo: Clear daylight · optimal field window',
    };
  } catch {
    return fallbackWeatherForCentroid(numLat, numLng);
  } finally {
    clearTimeout(timer);
  }
}

export async function runUnifiedAIEngineForFarm(
  pool,
  farmId,
  { weatherOverride = null, latestScene = null, fetchImpl = fetch } = {}
) {
  const { rows: farmRows } = await pool.query('SELECT * FROM farms WHERE id = $1', [farmId]);
  if (!farmRows.length) return null;
  const farm = farmRows[0];
  const centroid = getPolygonCentroid(farm.coordinates || []);

  const weather = weatherOverride || (await fetchLiveWeatherForCentroid(centroid.lat, centroid.lng, { fetchImpl }));

  const [cropRec, aiHealth, aiRec] = await Promise.all([
    recommendCropForFarm(pool, farm.id),
    predictHealthForFarm(pool, farm.id, weather),
    recommendFromAIForFarm(pool, farm.id, weather),
  ]);

  let syncedObservationsAdded = 0;
  if (aiConfig.auto_sync_observations && Array.isArray(aiRec?.ai_recommendations?.attention_zones)) {
    const { rows: openObs } = await pool.query(
      "SELECT title FROM farm_observations WHERE farm_id = $1 AND status = 'open'",
      [farm.id]
    );
    const existingTitles = new Set(openObs.map((o) => String(o.title || '').toLowerCase()));

    for (const zone of aiRec.ai_recommendations.attention_zones) {
      if (zone.obs_id) continue; // already backed by a real DB observation
      const title = String(zone.zone_name || '').trim();
      if (!title || existingTitles.has(title.toLowerCase())) continue;

      await pool.query(
        `INSERT INTO farm_observations (farm_id, title, observation_type, severity, notes, lat, lng, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'open')`,
        [
          farm.id,
          title,
          zone.issue_type || 'ai_detected',
          zone.severity || 'medium',
          `${zone.easiest_effective_method || ''} | Inputs: ${(zone.input_recommendations || []).join(', ')}`.trim(),
          Number(zone.lat ?? centroid.lat),
          Number(zone.lng ?? centroid.lng),
          ]
      );
      existingTitles.add(title.toLowerCase());
      syncedObservationsAdded += 1;
    }
  }

  const projectedNdvi = Number(aiHealth?.projected_ndvi_14d || 0);
  const estimatedYield = Number(aiHealth?.yield_detection?.estimated_yield_tons_per_ha || 0);
  const healthScore = Number(aiHealth?.predicted_health_score || 0);

  const snapshot = {
    model_version: aiConfig.model_version,
    synced_at: new Date().toISOString(),
    scene_id: latestScene?.id || null,
    scene_date: latestScene?.date || null,
    cloud_cover_pct: latestScene?.cloud_cover ?? null,
    cloud_url: latestScene?.visual_url || latestScene?.thumbnail_url || null,
    weather,
    crop_recommendation: cropRec,
    ai_health_prediction: aiHealth,
    ai_recommendations: aiRec,
    synced_observations_added: syncedObservationsAdded,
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
      healthScore,
      projectedNdvi,
      estimatedYield,
      JSON.stringify(snapshot),
    ]
  );

  aiConfig.last_synced_at = snapshot.synced_at;

  return {
    farm_id: farm.id,
    farm_name: farm.farm_name,
    centroid,
    weather,
    crop_recommendation: cropRec,
    ai_health_prediction: aiHealth,
    ai_recommendations: aiRec,
    synced_observations_added: syncedObservationsAdded,
    ai_config: getAIConfig(),
  };
}
