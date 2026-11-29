import { analyzeHistoricalData, recommendBestCrop, getPolygonCentroid } from '../cropAdvisor.js';

export { analyzeHistoricalData, recommendBestCrop, getPolygonCentroid };

export async function recommendCropForPolygon(pool, coordinates, currentConditions = {}) {
  const { rows: records } = await pool.query('SELECT * FROM field_historical_records');
  return recommendBestCrop(records, coordinates, currentConditions);
}

export async function recommendCropForFarm(pool, farmId) {
  const { rows: farmRows } = await pool.query('SELECT * FROM farms WHERE id = $1', [farmId]);
  if (!farmRows.length) return null;
  const farm = farmRows[0];
  const { rows: records } = await pool.query('SELECT * FROM field_historical_records');
  const rec = recommendBestCrop(records, farm.coordinates, {});
  return {
    farm_id: farm.id,
    farm_name: farm.farm_name,
    current_crop: farm.crop_type,
    ...rec,
  };
}
