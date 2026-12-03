/* ==========================================================================
   farmS — AI Satellite, Weather & Historical Crop Health Predictor
   Shared ES module for Node.js backend and offline browser execution.
   ========================================================================== */

import { getPolygonCentroid } from './cropAdvisor.js';

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

export function analyzeSatelliteTimeSeries(records = [], centroid = { lat: 0, lng: 0 }) {
  if (!records.length) {
    return {
      pass_count: 0,
      avg_ndvi: 0.74,
      avg_ndre: 0.52,
      avg_ndwi: 0.28,
      ndvi_trend_slope: 0,
      previously_cultivated: [],
      timeline: [],
    };
  }

  const weighted = records.map((r) => {
    const dLat = Number(r.lat) - Number(centroid.lat);
    const dLng = Number(r.lng) - Number(centroid.lng);
    const distSq = dLat * dLat + dLng * dLng;
    const weight = 1 / (distSq + 0.01);
    return { ...r, weight };
  });

  let wSum = 0;
  let ndviSum = 0;
  let ndreSum = 0;
  let ndwiSum = 0;

  for (const r of weighted) {
    wSum += r.weight;
    ndviSum += Number(r.ndvi || 0) * r.weight;
    ndreSum += Number(r.ndre || 0) * r.weight;
    ndwiSum += Number(r.ndwi || 0) * r.weight;
  }

  // Sort chronological passes for trend & previously cultivated summary
  const sorted = [...weighted].sort((a, b) => new Date(a.captured_at) - new Date(b.captured_at));
  const nearest = [...weighted].sort((a, b) => b.weight - a.weight).slice(0, 6);
  const nearestChrono = nearest.sort((a, b) => new Date(a.captured_at) - new Date(b.captured_at));

  let trendSlope = 0;
  if (nearestChrono.length >= 2) {
    const first = Number(nearestChrono[0].ndvi);
    const last = Number(nearestChrono[nearestChrono.length - 1].ndvi);
    trendSlope = Number((last - first).toFixed(3));
  }

  const prevCropsMap = new Map();
  for (const r of nearestChrono) {
    if (r.crop_cultivated) {
      prevCropsMap.set(r.crop_cultivated, {
        crop: r.crop_cultivated,
        season: r.season,
        ndvi: Number(r.ndvi),
        health_label: r.health_label,
      });
    }
  }

  return {
    pass_count: records.length,
    avg_ndvi: Number((ndviSum / wSum).toFixed(3)),
    avg_ndre: Number((ndreSum / wSum).toFixed(3)),
    avg_ndwi: Number((ndwiSum / wSum).toFixed(3)),
    ndvi_trend_slope: trendSlope,
    previously_cultivated: Array.from(prevCropsMap.values()),
    timeline: sorted.slice(-4).map((r) => ({
      season: r.season,
      crop: r.crop_cultivated,
      ndvi: Number(r.ndvi),
      health_label: r.health_label,
    })),
  };
}

export function predictAndInterpretFarmHealth(
  satelliteRecords = [],
  weather = {},
  coordinates = [],
  currentCrop = 'Maize'
) {
  const centroid = getPolygonCentroid(coordinates);
  const sat = analyzeSatelliteTimeSeries(satelliteRecords, centroid);

  const tempC = Number(weather.temperature_c ?? 28);
  const humidity = Number(weather.humidity_pct ?? 58);
  const rainProb = Number(weather.rain_probability_pct ?? 40);
  const soilMoisture = Number(weather.soil_moisture_pct ?? 42);

  // Spectral vigor component (0-100)
  const ndviNorm = clamp((sat.avg_ndvi - 0.3) / 0.55, 0, 1);
  const ndreNorm = clamp((sat.avg_ndre - 0.2) / 0.45, 0, 1);
  const ndwiNorm = clamp((sat.avg_ndwi + 0.05) / 0.45, 0, 1);
  const spectralScore = ndviNorm * 0.5 + ndreNorm * 0.3 + ndwiNorm * 0.2;

  // Weather stress adjustment
  const heatPenalty = tempC > 33 ? (tempC - 33) * 0.06 : 0;
  const moistureFit = soilMoisture >= 35 && soilMoisture <= 65 ? 1 : clamp(1 - Math.abs(soilMoisture - 50) / 45, 0.2, 1);
  const rainSupport = rainProb >= 30 ? 0.05 : -0.05;

  const rawScore = (spectralScore * 0.65 + moistureFit * 0.35 - heatPenalty + rainSupport) * 100;
  const predicted_health_score = Math.round(clamp(rawScore, 18, 98));

  // 14-day NDVI projection combining historical trend + weather outlook
  const weatherDelta = (rainProb >= 45 ? 0.025 : -0.02) - (tempC > 33 ? 0.025 : 0);
  const projected_ndvi_14d = Number(clamp(sat.avg_ndvi + sat.ndvi_trend_slope * 0.35 + weatherDelta, 0.25, 0.92).toFixed(2));

  // Risk probabilities
  const drought_stress_pct = Math.round(clamp((1 - ndwiNorm) * 45 + (tempC > 31 ? (tempC - 31) * 7 : 5) + (100 - rainProb) * 0.22, 5, 92));
  const nutrient_stress_pct = Math.round(clamp((1 - ndreNorm) * 65 + (sat.avg_ndvi < 0.7 ? 15 : 4), 6, 88));
  const pest_disease_pct = Math.round(clamp((humidity > 72 ? (humidity - 65) * 1.4 : 12) + (sat.ndvi_trend_slope < -0.05 ? 18 : 5), 5, 85));

  let predicted_status = 'Optimal Vigor';
  if (predicted_health_score < 50) predicted_status = 'Critical Intervention Needed';
  else if (predicted_health_score < 68) predicted_status = 'Water / Heat Stress Risk';
  else if (predicted_health_score < 82) predicted_status = 'Mild Stress Watch';

  const prevNames = sat.previously_cultivated.map((p) => `${p.crop} (${p.season}, NDVI ${p.ndvi})`).join('; ');
  const trendWord =
    sat.ndvi_trend_slope > 0.02
      ? `improving (+${sat.ndvi_trend_slope})`
      : sat.ndvi_trend_slope < -0.02
        ? `declining (${sat.ndvi_trend_slope})`
        : 'stable';

  const human_interpretation = [
    `Satellite time-series (${sat.pass_count} historical passes) shows ${trendWord} canopy vigor around (${centroid.lat.toFixed(3)}°, ${centroid.lng.toFixed(3)}°) with mean NDVI ${sat.avg_ndvi} and chlorophyll NDRE ${sat.avg_ndre}.`,
    prevNames ? `Previously cultivated crops on this demarcated zone: ${prevNames}.` : '',
    `Combining this with ${tempC}°C temperature, ${rainProb}% rain probability, and ${soilMoisture}% soil moisture projects 14-day NDVI at ${projected_ndvi_14d} for ${currentCrop}.`,
  ]
    .filter(Boolean)
    .join(' ');

  const actionable_prescriptions = [];
  if (drought_stress_pct >= 45) {
    actionable_prescriptions.push(`Schedule supplemental irrigation within 48 hours (drought stress risk ${drought_stress_pct}%).`);
  } else {
    actionable_prescriptions.push(`Moisture balance is favorable (${soilMoisture}%); maintain standard irrigation interval.`);
  }
  if (nutrient_stress_pct >= 40) {
    actionable_prescriptions.push(`NDRE chlorophyll index (${sat.avg_ndre}) indicates moderate nitrogen demand—apply split NPK or Biotx bio-inoculant.`);
  }
  if (pest_disease_pct >= 45) {
    actionable_prescriptions.push(`Elevated humidity (${humidity}%) raises foliar/pest risk (${pest_disease_pct}%)—inspect field rows via Observation Navigator.`);
  }
  if (sat.previously_cultivated.some((p) => p.crop === currentCrop)) {
    actionable_prescriptions.push(`Note: ${currentCrop} was previously cultivated nearby; consider rotating with Soybean or legume cover next cycle.`);
  }

  return {
    predicted_health_score,
    predicted_status,
    projected_ndvi_14d,
    spectral_indices: {
      ndvi: sat.avg_ndvi,
      ndre: sat.avg_ndre,
      ndwi: sat.avg_ndwi,
      trend_slope: sat.ndvi_trend_slope,
    },
    risk_probabilities: {
      drought_stress_pct,
      nutrient_stress_pct,
      pest_disease_pct,
    },
    previously_cultivated: sat.previously_cultivated,
    historical_timeline: sat.timeline,
    human_interpretation,
    actionable_prescriptions,
  };
}
