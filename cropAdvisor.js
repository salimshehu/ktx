/* ==========================================================================
   farmSense — Historical Field Analysis & Crop Suitability Engine
   Shared ES module used by both Node.js backend and offline browser mode.
   ========================================================================== */

export const CROP_PROFILES = {
  Maize: {
    moisture: [35, 65],
    temp: [20, 32],
    rainfall: [500, 1200],
    humidity: [50, 80],
    ph: [5.5, 7.2],
    nMin: 35,
    pMin: 18,
    kMin: 110,
    typicalYield: 5.0,
  },
  Rice: {
    moisture: [60, 90],
    temp: [22, 34],
    rainfall: [1000, 2200],
    humidity: [65, 92],
    ph: [5.0, 6.8],
    nMin: 40,
    pMin: 16,
    kMin: 100,
    typicalYield: 5.5,
  },
  Sorghum: {
    moisture: [20, 50],
    temp: [24, 36],
    rainfall: [350, 850],
    humidity: [30, 68],
    ph: [5.5, 7.8],
    nMin: 25,
    pMin: 14,
    kMin: 90,
    typicalYield: 3.2,
  },
  Soybean: {
    moisture: [35, 62],
    temp: [20, 30],
    rainfall: [500, 1000],
    humidity: [50, 78],
    ph: [6.0, 7.2],
    nMin: 20,
    pMin: 22,
    kMin: 120,
    typicalYield: 2.8,
  },
  Cassava: {
    moisture: [25, 58],
    temp: [24, 35],
    rainfall: [600, 1500],
    humidity: [45, 85],
    ph: [5.0, 7.0],
    nMin: 22,
    pMin: 12,
    kMin: 130,
    typicalYield: 18.0,
  },
};

export function getPolygonCentroid(coordinates = []) {
  if (!Array.isArray(coordinates) || coordinates.length === 0) {
    return { lat: 0, lng: 0 };
  }
  const sum = coordinates.reduce(
    (acc, p) => ({ lat: acc.lat + Number(p.lat || 0), lng: acc.lng + Number(p.lng || 0) }),
    { lat: 0, lng: 0 }
  );
  return {
    lat: sum.lat / coordinates.length,
    lng: sum.lng / coordinates.length,
  };
}

function rangeScore(val, [min, max]) {
  if (val >= min && val <= max) return 1;
  const span = Math.max(1, max - min);
  const dist = val < min ? min - val : val - max;
  return Math.max(0, 1 - dist / (span * 0.9));
}

export function analyzeHistoricalData(records = [], centroid = { lat: 0, lng: 0 }) {
  if (!records.length) {
    return {
      sample_count: 0,
      soil_moisture_pct: 42,
      temperature_c: 28,
      rainfall_mm: 780,
      humidity_pct: 60,
      soil_ph: 6.4,
      nitrogen_ppm: 38,
      phosphorus_ppm: 20,
      potassium_ppm: 120,
      ndvi_mean: 0.74,
      yield_by_crop: {},
    };
  }

  let totalWeight = 0;
  const sums = {
    soil_moisture_pct: 0,
    temperature_c: 0,
    rainfall_mm: 0,
    humidity_pct: 0,
    soil_ph: 0,
    nitrogen_ppm: 0,
    phosphorus_ppm: 0,
    potassium_ppm: 0,
    ndvi_mean: 0,
  };
  const cropYields = {};

  for (const r of records) {
    const dLat = Number(r.lat) - Number(centroid.lat);
    const dLng = Number(r.lng) - Number(centroid.lng);
    const distSq = dLat * dLat + dLng * dLng;
    const w = 1 / (distSq + 0.01);
    totalWeight += w;

    for (const key of Object.keys(sums)) {
      sums[key] += Number(r[key] || 0) * w;
    }

    if (r.crop_grown && r.yield_tons_per_ha != null) {
      if (!cropYields[r.crop_grown]) cropYields[r.crop_grown] = { weightedSum: 0, weight: 0 };
      cropYields[r.crop_grown].weightedSum += Number(r.yield_tons_per_ha) * w;
      cropYields[r.crop_grown].weight += w;
    }
  }

  const summary = { sample_count: records.length, yield_by_crop: {} };
  for (const key of Object.keys(sums)) {
    summary[key] = Number((sums[key] / totalWeight).toFixed(2));
  }
  for (const [crop, agg] of Object.entries(cropYields)) {
    summary.yield_by_crop[crop] = Number((agg.weightedSum / agg.weight).toFixed(2));
  }

  return summary;
}

export function recommendBestCrop(records = [], coordinates = [], currentConditions = {}) {
  const centroid = getPolygonCentroid(coordinates);
  const hist = analyzeHistoricalData(records, centroid);

  const env = {
    ...hist,
    ...Object.fromEntries(
      Object.entries(currentConditions || {}).filter(([, v]) => v !== undefined && v !== null)
    ),
  };

  const rankings = Object.entries(CROP_PROFILES).map(([crop, prof]) => {
    const moistureScore = rangeScore(env.soil_moisture_pct, prof.moisture);
    const weatherScore =
      (rangeScore(env.temperature_c, prof.temp) +
        rangeScore(env.rainfall_mm, prof.rainfall) +
        rangeScore(env.humidity_pct, prof.humidity)) /
      3;

    const phScore = rangeScore(env.soil_ph, prof.ph);
    const npkScore =
      (Math.min(1, env.nitrogen_ppm / prof.nMin) +
        Math.min(1, env.phosphorus_ppm / prof.pMin) +
        Math.min(1, env.potassium_ppm / prof.kMin)) /
      3;
    const soilScore = phScore * 0.45 + npkScore * 0.55;

    const histYield = hist.yield_by_crop[crop];
    const yieldScore = histYield != null ? Math.min(1, histYield / prof.typicalYield) : 0.55;

    // Weights: moisture 28%, weather 28%, soil/NPK 24%, historical yield 20%
    const totalScore =
      moistureScore * 0.28 + weatherScore * 0.28 + soilScore * 0.24 + yieldScore * 0.2;

    const reasons = [];
    const warnings = [];

    if (moistureScore >= 0.85) reasons.push(`Optimal soil moisture (${env.soil_moisture_pct}%)`);
    else warnings.push(`Moisture (${env.soil_moisture_pct}%) outside ideal ${prof.moisture[0]}–${prof.moisture[1]}%`);

    if (weatherScore >= 0.8) reasons.push(`Favorable weather (${env.temperature_c}°C, ${env.rainfall_mm}mm)`);
    else warnings.push(`Weather margin on temp/rainfall`);

    if (soilScore >= 0.8) reasons.push(`Balanced pH (${env.soil_ph}) & NPK`);
    else warnings.push(`Consider NPK/pH amendment (pH ${env.soil_ph})`);

    if (histYield != null) reasons.push(`Historical yield ${histYield} t/ha nearby`);

    return {
      crop,
      score: Math.round(totalScore * 100),
      reasons,
      warnings,
    };
  });

  rankings.sort((a, b) => b.score - a.score);

  const top = rankings[0];
  const alt = rankings[1];

  return {
    recommended_crop: top.crop,
    confidence_score: top.score,
    alternative_crop: alt.crop,
    centroid: { lat: Number(centroid.lat.toFixed(5)), lng: Number(centroid.lng.toFixed(5)) },
    field_summary: {
      soil_moisture_pct: env.soil_moisture_pct,
      temperature_c: env.temperature_c,
      rainfall_mm: env.rainfall_mm,
      humidity_pct: env.humidity_pct,
      soil_ph: env.soil_ph,
      nitrogen_ppm: env.nitrogen_ppm,
      phosphorus_ppm: env.phosphorus_ppm,
      potassium_ppm: env.potassium_ppm,
      historical_samples: hist.sample_count,
    },
    rankings,
  };
}
