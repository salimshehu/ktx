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

  const basePrediction = {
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

  return {
    ...basePrediction,
    ai_recommendations: generateAIRecommendations(basePrediction, {
      weather: { temperature_c: tempC, humidity_pct: humidity, rain_probability_pct: rainProb, soil_moisture_pct: soilMoisture },
      currentCrop,
    }),
  };
}

export function generateAIRecommendations(prediction, context = {}) {
  const score = Number(prediction?.predicted_health_score ?? 75);
  const projectedNdvi = Number(prediction?.projected_ndvi_14d ?? 0.72);
  const spectral = prediction?.spectral_indices || { ndvi: 0.72, ndre: 0.5, ndwi: 0.25, trend_slope: 0 };
  const risks = prediction?.risk_probabilities || { drought_stress_pct: 25, nutrient_stress_pct: 25, pest_disease_pct: 20 };
  const prevCrops = Array.isArray(prediction?.previously_cultivated) ? prediction.previously_cultivated : [];
  const weather = context.weather || {};
  const currentCrop = context.currentCrop || 'Maize';

  const tempC = Number(weather.temperature_c ?? 28);
  const humidity = Number(weather.humidity_pct ?? 58);
  const rainProb = Number(weather.rain_probability_pct ?? 40);
  const soilMoisture = Number(weather.soil_moisture_pct ?? 42);

  let overall_strategy = 'Sustain Optimal Vigor & Protect Yield';
  let priority_level = 'low';
  if (score < 50) {
    overall_strategy = 'Emergency Stress Mitigation & Canopy Recovery';
    priority_level = 'high';
  } else if (score < 68) {
    overall_strategy = 'Targeted Moisture & Nutrient Stabilization';
    priority_level = 'high';
  } else if (score < 82) {
    overall_strategy = 'Preventive Stress Watch & Input Optimization';
    priority_level = 'medium';
  }

  const recommended_actions = [];

  // 1. Water & Irrigation recommendation from drought risk + NDWI + rain forecast
  if (risks.drought_stress_pct >= 45 || spectral.ndwi < 0.2) {
    const mm = Math.max(12, Math.round(32 - soilMoisture * 0.4));
    recommended_actions.push({
      category: 'Irrigation',
      priority: risks.drought_stress_pct >= 65 ? 'high' : 'medium',
      title: 'Supplemental Moisture Recovery',
      action: `Apply ${mm} mm drip or furrow irrigation during early morning/evening and add organic mulch.`,
      rationale: `AI predicts ${risks.drought_stress_pct}% drought stress risk (NDWI ${spectral.ndwi}, rain probability ${rainProb}%, temp ${tempC}°C).`,
      timing_window: 'Within 24–48 hours',
    });
  } else if (rainProb >= 65 && soilMoisture >= 55) {
    recommended_actions.push({
      category: 'Water Management',
      priority: 'medium',
      title: 'Pause Irrigation & Check Drainage',
      action: 'Hold supplemental irrigation and clear field drainage furrows before heavy rainfall.',
      rationale: `High rain probability (${rainProb}%) combined with ${soilMoisture}% soil moisture prevents waterlogging risk.`,
      timing_window: 'Next 24 hours',
    });
  } else {
    recommended_actions.push({
      category: 'Irrigation',
      priority: 'low',
      title: 'Maintain Baseline Irrigation Cadence',
      action: 'Keep standard irrigation intervals while monitoring NDWI moisture trend.',
      rationale: `Drought risk is contained (${risks.drought_stress_pct}%) with balanced soil moisture (${soilMoisture}%).`,
      timing_window: 'Routine 5–7 day cycle',
    });
  }

  // 2. Nutrient & Biotx bio-inoculant recommendation from NDRE + nutrient risk
  if (risks.nutrient_stress_pct >= 40 || spectral.ndre < 0.45) {
    recommended_actions.push({
      category: 'Soil Fertility & Biotx',
      priority: risks.nutrient_stress_pct >= 60 ? 'high' : 'medium',
      title: 'Split Nitrogen & Biotx Bio-Inoculant Boost',
      action: `Apply split-dose nitrogen top-dressing or Biotx rhizosphere bio-inoculant to restore chlorophyll density in ${currentCrop}.`,
      rationale: `Chlorophyll index NDRE (${spectral.ndre}) and ${risks.nutrient_stress_pct}% nutrient stress probability indicate nitrogen limitation.`,
      timing_window: rainProb >= 40 ? 'Apply just ahead of light rain (next 3 days)' : 'Next 3–5 days with light watering',
    });
  }

  // 3. Pest & Disease scouting recommendation from pest risk + humidity + NDVI trend
  if (risks.pest_disease_pct >= 40 || spectral.trend_slope < -0.02) {
    recommended_actions.push({
      category: 'Pest & Disease Scouting',
      priority: risks.pest_disease_pct >= 60 || spectral.trend_slope < -0.05 ? 'high' : 'medium',
      title: 'Targeted Row Inspection & Bio-Control',
      action: 'Use the Field Observation Navigator to inspect low-NDVI rows for stem borer, aphids, or fungal lesions.',
      rationale: `Pest/disease probability is ${risks.pest_disease_pct}% (humidity ${humidity}%, NDVI trend ${spectral.trend_slope}).`,
      timing_window: 'Within 48 hours',
    });
  }

  // 4. Crop rotation recommendation from historical satellite interpretation
  const repeatedCrop = prevCrops.find((p) => p.crop.toLowerCase() === currentCrop.toLowerCase());
  const hadLegume = prevCrops.some((p) => ['Soybean', 'Cowpea', 'Groundnut'].includes(p.crop));
  if (repeatedCrop) {
    recommended_actions.push({
      category: 'Crop Rotation',
      priority: 'medium',
      title: 'Break Monoculture Cycle Next Season',
      action: `Rotate out of ${currentCrop} into Soybean or Cowpea next season to rebuild soil nitrogen and disrupt pest carryover.`,
      rationale: `Historical satellite passes show ${repeatedCrop.crop} was previously cultivated here (${repeatedCrop.season}, NDVI ${repeatedCrop.ndvi}).`,
      timing_window: 'Next planting cycle',
    });
  } else if (hadLegume) {
    recommended_actions.push({
      category: 'Crop Rotation',
      priority: 'low',
      title: 'Leverage Legume Nitrogen Carryover',
      action: `Capitalize on residual biological nitrogen from previous legume cultivation while maintaining phosphorus balance for ${currentCrop}.`,
      rationale: 'Previous satellite crop history includes nitrogen-fixing legumes on this demarcated zone.',
      timing_window: 'Current season',
    });
  }

  // 5. Spray / Field Operation window from weather
  if (rainProb <= 35 && tempC <= 34) {
    recommended_actions.push({
      category: 'Field Operations',
      priority: 'low',
      title: 'Optimal Foliar Spray & Drone Window',
      action: 'Schedule foliar micronutrients or bio-inputs during morning hours with low wash-off risk.',
      rationale: `Low rain probability (${rainProb}%) and moderate temperature (${tempC}°C) support high foliar uptake.`,
      timing_window: 'Next 48–72 hours',
    });
  }

  const priorityRank = { high: 0, medium: 1, low: 2 };
  recommended_actions.sort((a, b) => (priorityRank[a.priority] ?? 2) - (priorityRank[b.priority] ?? 2));

  // 6. Next-cycle crop recommendations driven by AI risks, spectral indices, and rotation history
  const prevCropNames = new Set(prevCrops.map((p) => p.crop.toLowerCase()));
  const candidates = [
    {
      crop: 'Soybean',
      base: 76,
      droughtAdj: risks.drought_stress_pct > 55 ? -14 : 6,
      nutrientAdj: risks.nutrient_stress_pct >= 40 ? 14 : 6,
      wetAdj: rainProb >= 40 ? 6 : 0,
      reason: 'Fixes atmospheric nitrogen to counter nutrient stress and breaks cereal monoculture.',
    },
    {
      crop: 'Sorghum',
      base: 74,
      droughtAdj: risks.drought_stress_pct >= 45 ? 18 : 4,
      nutrientAdj: risks.nutrient_stress_pct >= 40 ? 6 : 2,
      wetAdj: rainProb < 40 ? 8 : -4,
      reason: 'High heat and drought resilience suited for low-NDWI or arid weather forecasts.',
    },
    {
      crop: 'Maize',
      base: 75,
      droughtAdj: risks.drought_stress_pct >= 50 ? -15 : 8,
      nutrientAdj: risks.nutrient_stress_pct >= 45 ? -10 : 8,
      wetAdj: rainProb >= 45 ? 8 : 0,
      reason: 'High yield potential when canopy vigor (NDVI) and soil moisture remain favorable.',
    },
    {
      crop: 'Cowpea',
      base: 73,
      droughtAdj: risks.drought_stress_pct >= 40 ? 12 : 5,
      nutrientAdj: risks.nutrient_stress_pct >= 35 ? 12 : 4,
      wetAdj: 0,
      reason: 'Fast-maturing drought-tolerant legume that restores soil fertility after cereals.',
    },
    {
      crop: 'Rice',
      base: 64,
      droughtAdj: risks.drought_stress_pct >= 40 ? -22 : 6,
      nutrientAdj: 0,
      wetAdj: soilMoisture >= 55 && rainProb >= 55 ? 24 : -12,
      reason: 'Optimal only when high soil moisture, NDWI, and rainfall probability coincide.',
    },
  ];

  const next_cycle_crop_recommendations = candidates
    .map((c) => {
      const rotationBonus = prevCropNames.has(c.crop.toLowerCase()) ? -10 : 6;
      const vigorBonus = projectedNdvi >= 0.72 ? 4 : 0;
      const suitability_score = Math.round(clamp(c.base + c.droughtAdj + c.nutrientAdj + c.wetAdj + rotationBonus + vigorBonus, 30, 98));
      const rotationNote = prevCropNames.has(c.crop.toLowerCase())
        ? ' (Penalized for recent cultivation on this plot).'
        : ' (Rotation-friendly choice).';
      return {
        crop: c.crop,
        suitability_score,
        reason: `${c.reason}${rotationNote}`,
      };
    })
    .sort((a, b) => b.suitability_score - a.suitability_score)
    .slice(0, 3);

  return {
    overall_strategy,
    priority_level,
    recommended_actions,
    next_cycle_crop_recommendations,
  };
}
