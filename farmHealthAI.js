/* ==========================================================================
   farmS — AI Satellite, Weather & Historical Crop Health Predictor
   Shared ES module for Node.js backend and offline browser execution.
   ========================================================================== */

import { getPolygonCentroid, CROP_PROFILES } from './cropAdvisor.js';

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

const EXTRA_YIELD_BASELINES = {
  Millet: 2.4,
  Cowpea: 1.9,
  Groundnut: 2.2,
  Tomato: 22.0,
};

export function estimateFieldYieldFromIndices(
  spectralIndices = {},
  currentCrop = 'Maize',
  areaHectares = 1,
  projectedNdvi14d = null
) {
  const ndvi = Number(spectralIndices.ndvi ?? 0.72);
  const ndre = Number(spectralIndices.ndre ?? 0.5);
  const ndwi = Number(spectralIndices.ndwi ?? 0.25);
  const trendSlope = Number(spectralIndices.trend_slope ?? 0);
  const area = Math.max(0.1, Number(areaHectares) || 1);

  const baseline =
    CROP_PROFILES[currentCrop]?.typicalYield ?? EXTRA_YIELD_BASELINES[currentCrop] ?? 4.0;

  // Normalize each crop health index into a physiological yield factor (0.25 - 1.08)
  const effectiveNdvi = projectedNdvi14d != null ? ndvi * 0.65 + Number(projectedNdvi14d) * 0.35 : ndvi;
  const ndvi_factor = Number(clamp((effectiveNdvi - 0.22) / 0.6, 0.25, 1.08).toFixed(3));
  const ndre_factor = Number(clamp((ndre - 0.15) / 0.45, 0.25, 1.06).toFixed(3));
  const ndwi_factor = Number(clamp((ndwi + 0.04) / 0.38, 0.3, 1.05).toFixed(3));

  // Weighted physiological yield index (canopy biomass 48%, chlorophyll 32%, water balance 20%)
  const trendBonus = clamp(trendSlope * 0.4, -0.08, 0.08);
  const compositeFactor = clamp(ndvi_factor * 0.48 + ndre_factor * 0.32 + ndwi_factor * 0.2 + trendBonus, 0.22, 1.08);

  const estimated_yield_tons_per_ha = Number((baseline * compositeFactor).toFixed(2));
  const estimated_total_tons = Number((estimated_yield_tons_per_ha * area).toFixed(2));
  const yield_efficiency_pct = Math.round((estimated_yield_tons_per_ha / baseline) * 100);

  let yield_grade = 'High Yield Outlook';
  if (yield_efficiency_pct < 65) yield_grade = 'Below-Potential / At-Risk Yield';
  else if (yield_efficiency_pct < 85) yield_grade = 'Moderate Yield Outlook';

  const factors = [
    { key: 'NDVI (Canopy Density)', val: ndvi_factor },
    { key: 'NDRE (Chlorophyll / Nitrogen)', val: ndre_factor },
    { key: 'NDWI (Water Balance)', val: ndwi_factor },
  ].sort((a, b) => a.val - b.val);
  const limiting_index = factors[0].val < 0.85 ? factors[0].key : 'None (Balanced Indices)';

  return {
    crop_type: currentCrop,
    area_hectares: Number(area.toFixed(2)),
    baseline_potential_tons_per_ha: baseline,
    estimated_yield_tons_per_ha,
    estimated_total_tons,
    yield_efficiency_pct,
    yield_grade,
    limiting_index,
    index_contributions: {
      ndvi_factor,
      ndre_factor,
      ndwi_factor,
    },
  };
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
  currentCrop = 'Maize',
  options = {}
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

  const spectral_indices = {
    ndvi: sat.avg_ndvi,
    ndre: sat.avg_ndre,
    ndwi: sat.avg_ndwi,
    trend_slope: sat.ndvi_trend_slope,
  };
  const yield_detection = estimateFieldYieldFromIndices(
    spectral_indices,
    currentCrop,
    options.area_hectares ?? 1,
    projected_ndvi_14d
  );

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
    `Combining this with ${tempC}°C temperature, ${rainProb}% rain probability, and ${soilMoisture}% soil moisture projects 14-day NDVI at ${projected_ndvi_14d} and detects an estimated ${currentCrop} yield of ${yield_detection.estimated_yield_tons_per_ha} t/ha (${yield_detection.yield_efficiency_pct}% of potential · ${yield_detection.yield_grade}).`,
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
    actionable_prescriptions.push(`NDRE chlorophyll index (${sat.avg_ndre}) indicates moderate nitrogen demand—apply split NPK or Organic bio-inoculant.`);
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
    spectral_indices,
    yield_detection,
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
      coordinates,
      observations: options.observations || [],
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
  const coords = Array.isArray(context.coordinates) ? context.coordinates : [];
  const observations = Array.isArray(context.observations) ? context.observations : [];
  const openObs = observations.filter((o) => o.status !== 'resolved');

  const waterloggingObs = openObs.some((o) =>
    /waterlog|flood|standing water|drainage|swamp|soggy|saturated/i.test(`${o.title} ${o.observation_type} ${o.notes}`)
  );
  const waterStressObs = openObs.some((o) =>
    /moisture|drought|dry|water stress|wilt|irrigat/i.test(`${o.title} ${o.observation_type} ${o.notes}`)
  );

  const isWaterlogged =
    waterloggingObs ||
    soilMoisture >= 70 ||
    (soilMoisture >= 62 && rainProb >= 60) ||
    (spectral.ndwi >= 0.42 && rainProb >= 60);
  const isWaterStressed =
    !isWaterlogged && (waterStressObs || risks.drought_stress_pct >= 45 || spectral.ndwi < 0.2 || soilMoisture < 28);

  let water_management_plan;
  if (isWaterlogged) {
    water_management_plan = {
      condition: 'waterlogging',
      severity: soilMoisture >= 75 || waterloggingObs ? 'high' : 'medium',
      summary: `WATERLOGGING DETECTED — Excess soil moisture (${soilMoisture}%), NDWI ${spectral.ndwi}, rain probability ${rainProb}% threatens root oxygen.`,
      economic_correction_methods: [
        'Hand-dig shallow 15–20 cm surface drainage furrows/cut-off trenches with a hoe toward the lowest field edge (zero machinery cost).',
        'Pull soil into raised ridges around standing-water pockets so roots sit above the water line.',
        'Halt all irrigation and hold granular fertilizer until water drains (prevents costly nutrient leaching).',
        'Once drained, apply a low-cost foliar urea/Organic spray rather than soil-applied granules while roots recover.',
      ],
      global_best_practices: [
        'Establish graded open-ditch / subsurface drainage channels (0.5–1% slope) to evacuate gravitational water within 24–48 hours.',
        'Enforce zero-traffic on saturated soil to prevent subsoil compaction and pore-space collapse.',
        'Scout for root-rot (Pythium/Phytophthora) and apply targeted bio-fungicide/Trichoderma after drainage.',
        'Plan laser-leveling or cambered raised beds (and Rice/tolerant crop rotation) for low-lying zones next season.',
      ],
    };
  } else if (isWaterStressed) {
    const mm = Math.max(12, Math.round(32 - soilMoisture * 0.4));
    water_management_plan = {
      condition: 'water_stress',
      severity: risks.drought_stress_pct >= 65 || soilMoisture < 22 ? 'high' : 'medium',
      summary: `WATER STRESS DETECTED — Drought risk ${risks.drought_stress_pct}%, soil moisture ${soilMoisture}%, NDWI ${spectral.ndwi}, temp ${tempC}°C.`,
      economic_correction_methods: [
        'Spread dry grass, maize stover, or crop-residue mulch (5 cm thick) around plant bases to cut evaporation by 40–60% at near-zero cost.',
        'Water only at dawn or dusk (~12–15 mm equivalent) and dig small Zai micro-basins / tied-ridges to trap every drop near roots.',
        'Use low-cost bottle-drip or buried clay-pot (olla) irrigation on high-value or severely wilted rows.',
        'Weed immediately so weeds do not steal scarce soil moisture.',
      ],
      global_best_practices: [
        `Apply Regulated Deficit Irrigation (RDI): prioritize ${mm} mm targeted moisture during critical flowering/grain-fill stages.`,
        'Use alternate-furrow irrigation or low-pressure drip lines to double water-use efficiency compared to flood irrigation.',
        'Verify moisture at 10 cm root depth before each cycle and schedule around forecasted rainfall.',
        'Apply potassium/seaweed or Organic osmoprotectant foliar spray to improve stomatal water retention.',
      ],
    };
  } else {
    water_management_plan = {
      condition: 'balanced',
      severity: 'low',
      summary: `BALANCED MOISTURE — Soil moisture (${soilMoisture}%), NDWI (${spectral.ndwi}), and drought risk (${risks.drought_stress_pct}%) are within healthy bounds.`,
      economic_correction_methods: [
        'Maintain light crop-residue mulch between rows to preserve moisture and suppress weeds.',
        'Keep perimeter trenches clear ahead of heavy rainstorms.',
      ],
      global_best_practices: [
        'Continue scheduled soil-moisture monitoring at 10 cm depth and adjust irrigation only when NDWI drops below 0.22.',
      ],
    };
  }

  let overall_strategy = 'Sustain Optimal Vigor & Protect Yield';
  let priority_level = 'low';
  if (score < 50 || (isWaterlogged && water_management_plan.severity === 'high')) {
    overall_strategy = 'Emergency Stress Mitigation & Canopy Recovery';
    priority_level = 'high';
  } else if (score < 68 || isWaterlogged || isWaterStressed) {
    overall_strategy = 'Targeted Moisture & Nutrient Stabilization';
    priority_level = 'high';
  } else if (score < 82) {
    overall_strategy = 'Preventive Stress Watch & Input Optimization';
    priority_level = 'medium';
  }

  const recommended_actions = [];

  // 1. Waterlogging / Water Stress / Baseline Water Management
  if (isWaterlogged) {
    recommended_actions.push({
      category: 'Waterlogging Correction',
      priority: water_management_plan.severity,
      title: 'Drain Standing Water & Prevent Root Hypoxia',
      action:
        'Economic: Hand-dig shallow 15–20 cm drainage furrows to the lowest outlet & pause granular fertilizer. Global Best Practice: Grade 0.5–1% slope channels, avoid heavy traffic on wet soil, and scout for root-rot.',
      rationale: water_management_plan.summary,
      timing_window: 'Immediate (within 12–24 hours)',
    });
  } else if (isWaterStressed) {
    const mm = Math.max(12, Math.round(32 - soilMoisture * 0.4));
    recommended_actions.push({
      category: 'Water Stress Correction',
      priority: water_management_plan.severity,
      title: 'Conserve Soil Moisture & Targeted Irrigation',
      action: `Economic: Apply 5 cm dry straw mulch, tie ridges, and water at dusk. Global Best Practice: Deliver ${mm} mm Regulated Deficit / alternate-furrow irrigation targeting the active root zone.`,
      rationale: water_management_plan.summary,
      timing_window: 'Within 24–48 hours',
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

  // 2. Nutrient & Organic bio-inoculant recommendation from NDRE + nutrient risk
  if (risks.nutrient_stress_pct >= 40 || spectral.ndre < 0.45) {
    recommended_actions.push({
      category: 'Soil Fertility & Bio-Inoculants',
      priority: risks.nutrient_stress_pct >= 60 ? 'high' : 'medium',
      title: 'Split Nitrogen & Organic Bio-Inoculant Boost',
      action: `Apply split-dose nitrogen top-dressing or organic rhizosphere bio-inoculant to restore chlorophyll density in ${currentCrop}.`,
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

  // 7. Explicit AI Fertilizer Application Decision
  const nutrientObs = openObs.some((o) =>
    /nitrogen|nutrient|yellow|chlorosis|fertilizer/i.test(`${o.title} ${o.observation_type} ${o.notes}`)
  );
  const apply_fertilizer = risks.nutrient_stress_pct >= 35 || spectral.ndre < 0.48 || nutrientObs;
  const fertBlockedByDrought = risks.drought_stress_pct >= 65 && soilMoisture < 25;

  let fertilizer_decision;
  if (isWaterlogged) {
    fertilizer_decision = {
      apply_fertilizer: false,
      urgency: 'hold',
      decision_summary: `DRAIN FIRST, HOLD GRANULAR FERTILIZER — Waterlogging (${soilMoisture}% moisture) will leach soil-applied NPK`,
      easiest_method:
        'Economic & Best Practice: Cut shallow drainage furrows first. Do NOT broadcast granular NPK into standing water; once drained, spray low-cost foliar urea/organic bio-booster for rapid root-free uptake.',
      recommended_inputs: [
        'Hold granular NPK/Urea until standing water clears (prevents leaching loss)',
        'Post-drainage: Organic Foliar Bio-Booster (1.5 L/ha) or 1% foliar urea micro-spray',
      ],
    };
  } else if (apply_fertilizer && fertBlockedByDrought) {
    fertilizer_decision = {
      apply_fertilizer: true,
      urgency: 'scheduled',
      decision_summary: `WATER FIRST, THEN APPLY FERTILIZER for ${currentCrop} (Nutrient risk ${risks.nutrient_stress_pct}%, Soil moisture ${soilMoisture}%)`,
      easiest_method:
        'Irrigate lightly (12–15 mm) first so roots can absorb nutrients, then side-dress fertilizer 5 cm from the plant base and cover with soil.',
      recommended_inputs: [
        'NPK 15-15-15 (35–50 kg/ha split band)',
        'Organic Rhizosphere Bio-Inoculant (2 L/ha root drench)',
        'Organic compost / poultry manure mulch to retain moisture',
      ],
    };
  } else if (apply_fertilizer) {
    fertilizer_decision = {
      apply_fertilizer: true,
      urgency: risks.nutrient_stress_pct >= 55 || nutrientObs ? 'immediate' : 'scheduled',
      decision_summary: `APPLY FERTILIZER NOW — Chlorophyll/Nutrient Deficit Detected (NDRE ${spectral.ndre}, Risk ${risks.nutrient_stress_pct}%)`,
      easiest_method:
        rainProb >= 40
          ? 'Broadcast or side-dress 5 cm beside crop rows right before light rain; lightly rake into topsoil.'
          : 'Dissolve or band-place 5 cm beside root zone during cool morning hours and water lightly so nutrients reach roots.',
      recommended_inputs: [
        currentCrop === 'Soybean' || currentCrop === 'Cowpea'
          ? 'SSP (Single Super Phosphate, 30 kg/ha) + Organic Legume Inoculant'
          : 'NPK 15-15-15 or Urea 46% N (25–50 kg/ha split top-dress)',
        'Organic Foliar Bio-Booster (1.5 L/ha knapsack spray for fast green-up)',
        'Well-cured compost / ash blend for potassium & pH buffering',
      ],
    };
  } else {
    fertilizer_decision = {
      apply_fertilizer: false,
      urgency: 'hold',
      decision_summary: `HOLD FERTILIZER — Canopy Chlorophyll Healthy (NDRE ${spectral.ndre}, Nutrient risk ${risks.nutrient_stress_pct}%)`,
      easiest_method:
        'Skip synthetic top-dressing this week to save input cost; re-check NDRE after 14 days or at next growth stage.',
      recommended_inputs: [
        'No synthetic NPK needed right now',
        'Optional: Organic foliar micronutrient maintenance spray only if yellowing appears',
      ],
    };
  }

  // 8. Farm Regions Needing Attention (for Field Observation Navigator)
  const attention_zones = [];

  for (const obs of openObs) {
    const text = `${obs.title || ''} ${obs.observation_type || ''} ${obs.notes || ''}`.toLowerCase();
    let issue_type = 'general';
    let easiest_effective_method = 'Walk to the marked GPS pin, inspect 10 surrounding plants, and log follow-up status.';
    let input_recommendations = ['Hand-roguing / spot-check', 'Organic general plant tonic'];

    if (/waterlog|flood|standing water|drainage|swamp|soggy|saturated/i.test(text)) {
      issue_type = 'waterlogging';
      easiest_effective_method =
        'Economic: Dig a 15–20 cm shallow drainage trench with a hoe to the lowest edge & build raised soil ridges around plants. Best Practice: Grade 0.5–1% slope, avoid walking/machinery on saturated soil, and scout for root-rot.';
      input_recommendations = [
        'Hand hoe / spade for 15–20 cm surface drainage furrow (lowest cost)',
        'Post-drainage Trichoderma / Organic root-rot bio-protectant',
        'Foliar bio-booster once standing water clears (no granular NPK while flooded)',
      ];
    } else if (/pest|borer|aphid|worm|insect|leaf|blight|fung/i.test(text)) {
      issue_type = 'pest';
      easiest_effective_method =
        'Spot-spray affected rows early morning using a knapsack sprayer, aiming under leaves and inside leaf whorls; remove heavily infested stems.';
      input_recommendations = [
        'Neem oil extract (Azadirachtin 30 ml per 15 L knapsack)',
        'Biological Bio-Control microbial spray',
        'Wood-ash whorl dusting (easiest low-cost stem borer barrier)',
      ];
    } else if (/moisture|drought|dry|water|wilt|irrigat/i.test(text)) {
      issue_type = 'moisture';
      easiest_effective_method =
        'Economic: Dig small Zai micro-basins, water 12–15 mm at dusk, and cover with 5 cm dry straw mulch. Best Practice: Use alternate-furrow / Regulated Deficit Irrigation targeting 10 cm root depth.';
      input_recommendations = [
        'Dry straw / maize-stover mulch (5 cm layer — cuts evaporation 40–60%)',
        '12–15 mm targeted dusk irrigation (drip, bottle-drip, or watering can)',
        'Organic potassium/osmoprotectant foliar spray',
      ];
    } else if (/nitrogen|nutrient|yellow|chlorosis|fertiliz/i.test(text)) {
      issue_type = 'fertilizer';
      easiest_effective_method =
        'Side-dress a bottle-cap measure (~10 g) per plant 5 cm from the stem and cover lightly with soil.';
      input_recommendations = fertilizer_decision.recommended_inputs;
    }

    attention_zones.push({
      zone_id: `obs-${obs.id}`,
      obs_id: obs.id,
      zone_name: obs.title || `Observation #${obs.id}`,
      issue_type,
      severity: obs.severity || 'medium',
      lat: Number(obs.lat),
      lng: Number(obs.lng),
      data_evidence: obs.notes || `Field observation (${obs.observation_type || 'general'})`,
      easiest_effective_method,
      input_recommendations,
    });
  }

  // Synthesize AI-detected problem sub-zones inside demarcated polygon when telemetry flags stress
  if (coords.length >= 3) {
    const centroid = getPolygonCentroid(coords);
    const v0 = coords[0];
    const v1 = coords[Math.min(1, coords.length - 1)];
    const v2 = coords[Math.min(2, coords.length - 1)];

    if (isWaterlogged && !attention_zones.some((z) => z.issue_type === 'waterlogging')) {
      attention_zones.push({
        zone_id: 'ai-zone-waterlogging',
        zone_name: 'AI Zone: Waterlogging & Drainage Risk',
        issue_type: 'waterlogging',
        severity: water_management_plan.severity,
        lat: Number(((centroid.lat + Number(v1.lat)) / 2).toFixed(6)),
        lng: Number(((centroid.lng + Number(v1.lng)) / 2).toFixed(6)),
        data_evidence: `Soil Moisture ${soilMoisture}% · NDWI ${spectral.ndwi} · Rain ${rainProb}%`,
        easiest_effective_method:
          'Economic: Cut 15–20 cm surface drainage furrows toward field edge & ridge soil around roots. Best Practice: Grade 0.5–1% drainage slope and pause granular fertilizer until drained.',
        input_recommendations: [
          'Shallow hand-dug drainage channel (zero machinery cost)',
          'Post-drainage Organic foliar recovery + Trichoderma root-rot guard',
        ],
      });
    }

    if (apply_fertilizer && !isWaterlogged && !attention_zones.some((z) => z.issue_type === 'fertilizer')) {
      attention_zones.push({
        zone_id: 'ai-zone-fertilizer',
        zone_name: 'AI Zone: Chlorophyll & Nutrient Deficit',
        issue_type: 'fertilizer',
        severity: risks.nutrient_stress_pct >= 55 ? 'high' : 'medium',
        lat: Number(((centroid.lat + Number(v0.lat)) / 2).toFixed(6)),
        lng: Number(((centroid.lng + Number(v0.lng)) / 2).toFixed(6)),
        data_evidence: `NDRE ${spectral.ndre} · Nutrient Stress ${risks.nutrient_stress_pct}% · Projected 14d NDVI ${projectedNdvi}`,
        easiest_effective_method: fertilizer_decision.easiest_method,
        input_recommendations: fertilizer_decision.recommended_inputs,
      });
    }

    if (isWaterStressed && !attention_zones.some((z) => z.issue_type === 'moisture')) {
      attention_zones.push({
        zone_id: 'ai-zone-moisture',
        zone_name: 'AI Zone: Water Stress / Moisture Deficit Pocket',
        issue_type: 'moisture',
        severity: risks.drought_stress_pct >= 65 ? 'high' : 'medium',
        lat: Number(((centroid.lat + Number(v1.lat)) / 2).toFixed(6)),
        lng: Number(((centroid.lng + Number(v1.lng)) / 2).toFixed(6)),
        data_evidence: `NDWI ${spectral.ndwi} · Drought Stress ${risks.drought_stress_pct}% · Temp ${tempC}°C · Rain ${rainProb}%`,
        easiest_effective_method:
          'Economic: Spread 5 cm dry straw mulch & water 15 mm at dusk in micro-basins. Best Practice: Alternate-furrow / Regulated Deficit Irrigation at 10 cm root depth.',
        input_recommendations: [
          'Dry grass / maize-stover mulch (cuts evaporation 40–60%)',
          '15 mm targeted spot irrigation (bottle-drip or watering can)',
        ],
      });
    }

    if ((risks.pest_disease_pct >= 40 || spectral.trend_slope < -0.02) && !attention_zones.some((z) => z.issue_type === 'pest')) {
      attention_zones.push({
        zone_id: 'ai-zone-pest',
        zone_name: 'AI Zone: Canopy Decline / Pest Watch',
        issue_type: 'pest',
        severity: risks.pest_disease_pct >= 60 ? 'high' : 'medium',
        lat: Number(((centroid.lat + Number(v2.lat)) / 2).toFixed(6)),
        lng: Number(((centroid.lng + Number(v2.lng)) / 2).toFixed(6)),
        data_evidence: `Pest Risk ${risks.pest_disease_pct}% · Humidity ${humidity}% · NDVI Trend ${spectral.trend_slope}`,
        easiest_effective_method:
          'Inspect 10 consecutive plants along the row for leaf holes or discoloration; spot-spray neem + soap solution early morning.',
        input_recommendations: [
          'Neem oil (30 ml) + mild soap (5 ml) per 15 L sprayer',
          'Biological Bio-Control foliar treatment',
        ],
      });
    }
  }

  return {
    overall_strategy,
    priority_level,
    water_management_plan,
    fertilizer_decision,
    attention_zones,
    recommended_actions,
    next_cycle_crop_recommendations,
  };
}
