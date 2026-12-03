import { analyzeSatelliteTimeSeries, predictAndInterpretFarmHealth } from '../farmHealthAI.js';

export { analyzeSatelliteTimeSeries, predictAndInterpretFarmHealth };

export async function predictHealthForPolygon(pool, coordinates, weather = {}, currentCrop = 'Maize') {
  const { rows: satRecords } = await pool.query('SELECT * FROM satellite_imagery_history ORDER BY captured_at ASC');
  return predictAndInterpretFarmHealth(satRecords, weather, coordinates, currentCrop);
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

  const { rows: satRecords } = await pool.query('SELECT * FROM satellite_imagery_history ORDER BY captured_at ASC');
  const prediction = predictAndInterpretFarmHealth(satRecords, weather, farm.coordinates, farm.crop_type);

  return {
    farm_id: farm.id,
    farm_name: farm.farm_name,
    crop_type: farm.crop_type,
    ...prediction,
  };
}
