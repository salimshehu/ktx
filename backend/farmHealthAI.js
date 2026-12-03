import {
  analyzeSatelliteTimeSeries,
  predictAndInterpretFarmHealth,
  generateAIRecommendations,
  estimateFieldYieldFromIndices,
} from '../farmHealthAI.js';

export { analyzeSatelliteTimeSeries, predictAndInterpretFarmHealth, generateAIRecommendations, estimateFieldYieldFromIndices };

export async function predictHealthForPolygon(pool, coordinates, weather = {}, currentCrop = 'Maize', options = {}) {
  const { rows: satRecords } = await pool.query('SELECT * FROM satellite_imagery_history ORDER BY captured_at ASC');
  return predictAndInterpretFarmHealth(satRecords, weather, coordinates, currentCrop, options);
}

export async function predictHealthForFarm(pool, farmId, weatherOverride = null) {
  const { rows: farmRows } = await pool.query('SELECT * FROM farms WHERE id = $1', [farmId]);
  if (!farmRows.length) return null;
  const farm = farmRows[0];

  const centroid = farm.coordinates.reduce(
    (acc, p) => ({ lat: acc.lat + p.lat / farm.coordinates.length, lng: acc.lng + p.lng / farm.coordinates.length }),
    { lat: 0, lng: 0 }
  );
  const seed = Math.abs(Math.sin(centroid.lat * 12.9898 + centroid.lng * 78.233));
  const weather = weatherOverride || {
    temperature_c: Math.round(24 + seed * 9),
    humidity_pct: Math.round(48 + (1 - seed) * 30),
    rain_probability_pct: Math.round(15 + (1 - seed) * 65),
    soil_moisture_pct: Math.round(32 + seed * 24),
  };

  const [{ rows: satRecords }, { rows: obsRows }] = await Promise.all([
    pool.query('SELECT * FROM satellite_imagery_history ORDER BY captured_at ASC'),
    pool.query('SELECT * FROM farm_observations WHERE farm_id = $1 ORDER BY status ASC, id DESC', [farmId]),
  ]);
  const prediction = predictAndInterpretFarmHealth(satRecords, weather, farm.coordinates, farm.crop_type, {
    observations: obsRows,
    area_hectares: Number(farm.area_hectares) || 1,
  });

  return {
    farm_id: farm.id,
    farm_name: farm.farm_name,
    crop_type: farm.crop_type,
    ...prediction,
  };
}

export async function recommendFromAIForPolygon(pool, coordinates, weather = {}, currentCrop = 'Maize') {
  const prediction = await predictHealthForPolygon(pool, coordinates, weather, currentCrop);
  return {
    crop_type: currentCrop,
    predicted_health_score: prediction.predicted_health_score,
    predicted_status: prediction.predicted_status,
    projected_ndvi_14d: prediction.projected_ndvi_14d,
    human_interpretation: prediction.human_interpretation,
    ai_recommendations: prediction.ai_recommendations,
  };
}

export async function recommendFromAIForFarm(pool, farmId, weatherOverride = null) {
  const prediction = await predictHealthForFarm(pool, farmId, weatherOverride);
  if (!prediction) return null;
  return {
    farm_id: prediction.farm_id,
    farm_name: prediction.farm_name,
    crop_type: prediction.crop_type,
    predicted_health_score: prediction.predicted_health_score,
    predicted_status: prediction.predicted_status,
    projected_ndvi_14d: prediction.projected_ndvi_14d,
    human_interpretation: prediction.human_interpretation,
    ai_recommendations: prediction.ai_recommendations,
  };
}
