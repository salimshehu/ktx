import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeSatelliteTimeSeries,
  predictAndInterpretFarmHealth,
  generateAIRecommendations,
  predictHealthForPolygon,
  predictHealthForFarm,
  recommendFromAIForPolygon,
  recommendFromAIForFarm,
  estimateFieldYieldFromIndices,
} from './farmHealthAI.js';

const SAMPLE_SATELLITE_RECORDS = [
  {
    lat: 11.98,
    lng: 8.52,
    season: '2024 Wet',
    crop_cultivated: 'Maize',
    ndvi: 0.78,
    ndre: 0.56,
    ndwi: 0.34,
    health_label: 'Healthy Canopy',
    captured_at: '2024-08-15T10:00:00Z',
  },
  {
    lat: 11.981,
    lng: 8.521,
    season: '2025 Dry',
    crop_cultivated: 'Cowpea',
    ndvi: 0.82,
    ndre: 0.59,
    ndwi: 0.36,
    health_label: 'Vigorous Canopy',
    captured_at: '2025-02-10T10:00:00Z',
  },
  {
    lat: 12.65,
    lng: 7.45,
    season: '2024 Dry',
    crop_cultivated: 'Millet',
    ndvi: 0.44,
    ndre: 0.31,
    ndwi: 0.12,
    health_label: 'Moisture Stress',
    captured_at: '2024-03-20T10:00:00Z',
  },
];

const KANO_POLYGON = [
  { lat: 11.98, lng: 8.52 },
  { lat: 11.982, lng: 8.52 },
  { lat: 11.982, lng: 8.522 },
  { lat: 11.98, lng: 8.522 },
];

test('analyzeSatelliteTimeSeries returns defaults when empty', () => {
  const res = analyzeSatelliteTimeSeries([], { lat: 11.98, lng: 8.52 });
  assert.equal(res.pass_count, 0);
  assert.equal(res.avg_ndvi, 0.74);
  assert.deepEqual(res.previously_cultivated, []);
});

test('analyzeSatelliteTimeSeries weights nearby passes and extracts previously cultivated crops', () => {
  const res = analyzeSatelliteTimeSeries(SAMPLE_SATELLITE_RECORDS, { lat: 11.98, lng: 8.52 });
  assert.equal(res.pass_count, 3);
  assert.ok(res.avg_ndvi > 0.75, `expected avg_ndvi > 0.75 near Kano, got ${res.avg_ndvi}`);
  assert.ok(res.previously_cultivated.some((c) => c.crop === 'Maize'));
  assert.ok(res.previously_cultivated.some((c) => c.crop === 'Cowpea'));
  assert.ok(Array.isArray(res.timeline) && res.timeline.length > 0);
});

test('predictAndInterpretFarmHealth scores healthy field higher than drought-stressed field', () => {
  const healthy = predictAndInterpretFarmHealth(
    SAMPLE_SATELLITE_RECORDS,
    { temperature_c: 26, humidity_pct: 65, rain_probability_pct: 60, soil_moisture_pct: 48 },
    KANO_POLYGON,
    'Maize'
  );

  const stressed = predictAndInterpretFarmHealth(
    [
      {
        lat: 11.98,
        lng: 8.52,
        season: '2025 Dry',
        crop_cultivated: 'Millet',
        ndvi: 0.38,
        ndre: 0.25,
        ndwi: 0.08,
        health_label: 'Severe Drought Stress',
        captured_at: '2025-03-01T10:00:00Z',
      },
    ],
    { temperature_c: 38, humidity_pct: 22, rain_probability_pct: 5, soil_moisture_pct: 15 },
    KANO_POLYGON,
    'Millet'
  );

  assert.ok(healthy.predicted_health_score > stressed.predicted_health_score);
  assert.ok(healthy.predicted_health_score >= 70);
  assert.ok(stressed.risk_probabilities.drought_stress_pct > healthy.risk_probabilities.drought_stress_pct);
  assert.ok(typeof healthy.human_interpretation === 'string' && healthy.human_interpretation.length > 20);
  assert.ok(Array.isArray(stressed.actionable_prescriptions) && stressed.actionable_prescriptions.length > 0);
});

test('predictHealthForPolygon and predictHealthForFarm query DB pool and handle missing farm', async () => {
  const mockPool = {
    async query(sql, params) {
      if (sql.includes('FROM farms WHERE id = $1')) {
        if (params[0] === 999) return { rows: [] };
        return {
          rows: [
            {
              id: 1,
              farm_name: 'Kano Test Farm',
              crop_type: 'Maize',
              coordinates: KANO_POLYGON,
            },
          ],
        };
      }
      if (sql.includes('FROM satellite_imagery_history')) {
        return { rows: SAMPLE_SATELLITE_RECORDS };
      }
      return { rows: [] };
    },
  };

  const polyPred = await predictHealthForPolygon(mockPool, KANO_POLYGON, { temperature_c: 28 }, 'Maize');
  assert.ok(polyPred.predicted_health_score >= 0 && polyPred.predicted_health_score <= 100);
  assert.ok(polyPred.projected_ndvi_14d > 0);

  const farmPred = await predictHealthForFarm(mockPool, 1);
  assert.equal(farmPred.farm_id, 1);
  assert.equal(farmPred.farm_name, 'Kano Test Farm');
  assert.ok(farmPred.human_interpretation.length > 0);

  const missing = await predictHealthForFarm(mockPool, 999);
  assert.equal(missing, null);
});

test('generateAIRecommendations produces prioritized actions and next-cycle crop rankings from AI predictions', () => {
  const stressedPred = predictAndInterpretFarmHealth(
    [
      {
        lat: 11.98,
        lng: 8.52,
        season: '2025 Dry',
        crop_cultivated: 'Maize',
        ndvi: 0.42,
        ndre: 0.28,
        ndwi: 0.1,
        health_label: 'Moisture & Nitrogen Stress',
        captured_at: '2025-03-01T10:00:00Z',
      },
    ],
    { temperature_c: 36, humidity_pct: 76, rain_probability_pct: 12, soil_moisture_pct: 18 },
    KANO_POLYGON,
    'Maize'
  );

  const rec = stressedPred.ai_recommendations;
  assert.ok(rec);
  assert.equal(rec.priority_level, 'high');
  assert.ok(rec.recommended_actions.length >= 3);
  assert.equal(rec.recommended_actions[0].priority, 'high');
  assert.ok(rec.recommended_actions.some((a) => a.category === 'Water Stress Correction' || a.category === 'Irrigation'));
  assert.ok(rec.recommended_actions.some((a) => a.category === 'Soil Fertility & Bio-Inoculants'));
  assert.ok(rec.recommended_actions.some((a) => a.category === 'Crop Rotation'));
  assert.equal(rec.next_cycle_crop_recommendations.length, 3);
  assert.ok(
    rec.next_cycle_crop_recommendations[0].suitability_score >=
      rec.next_cycle_crop_recommendations[1].suitability_score
  );

  // Direct call with custom prediction object
  const directRec = generateAIRecommendations(
    {
      predicted_health_score: 88,
      projected_ndvi_14d: 0.8,
      spectral_indices: { ndvi: 0.79, ndre: 0.57, ndwi: 0.34, trend_slope: 0.03 },
      risk_probabilities: { drought_stress_pct: 15, nutrient_stress_pct: 12, pest_disease_pct: 10 },
      previously_cultivated: [{ crop: 'Cowpea', season: '2025 Dry', ndvi: 0.82 }],
    },
    { weather: { temperature_c: 27, humidity_pct: 55, rain_probability_pct: 25, soil_moisture_pct: 48 }, currentCrop: 'Maize' }
  );
  assert.equal(directRec.priority_level, 'low');
  assert.ok(directRec.recommended_actions.some((a) => a.title.includes('Legume Nitrogen Carryover')));
});

test('recommendFromAIForPolygon and recommendFromAIForFarm return AI-driven recommendations from DB pool', async () => {
  const mockPool = {
    async query(sql, params) {
      if (sql.includes('FROM farms WHERE id = $1')) {
        if (params[0] === 999) return { rows: [] };
        return {
          rows: [{ id: 1, farm_name: 'Kano Test Farm', crop_type: 'Maize', coordinates: KANO_POLYGON }],
        };
      }
      if (sql.includes('FROM satellite_imagery_history')) {
        return { rows: SAMPLE_SATELLITE_RECORDS };
      }
      return { rows: [] };
    },
  };

  const polyRec = await recommendFromAIForPolygon(mockPool, KANO_POLYGON, { temperature_c: 28 }, 'Maize');
  assert.ok(polyRec.ai_recommendations);
  assert.ok(polyRec.ai_recommendations.recommended_actions.length > 0);

  const farmRec = await recommendFromAIForFarm(mockPool, 1);
  assert.equal(farmRec.farm_id, 1);
  assert.ok(farmRec.human_interpretation.length > 10);
  assert.equal(farmRec.ai_recommendations.next_cycle_crop_recommendations.length, 3);

  const missing = await recommendFromAIForFarm(mockPool, 999);
  assert.equal(missing, null);
});

test('AI recommendation engine decides fertilizer application and maps attention zones with methods & inputs', () => {
  const obs = [
    {
      id: 7,
      title: 'Yellowing Leaves North Row',
      observation_type: 'nutrient',
      severity: 'high',
      notes: 'Lower leaves pale yellow',
      lat: 11.9815,
      lng: 8.521,
      status: 'open',
    },
  ];
  const pred = predictAndInterpretFarmHealth(
    [
      {
        lat: 11.98,
        lng: 8.52,
        season: '2025 Dry',
        crop_cultivated: 'Maize',
        ndvi: 0.45,
        ndre: 0.29,
        ndwi: 0.14,
        health_label: 'Chlorophyll Deficit',
        captured_at: '2025-03-01T10:00:00Z',
      },
    ],
    { temperature_c: 31, humidity_pct: 60, rain_probability_pct: 45, soil_moisture_pct: 38 },
    KANO_POLYGON,
    'Maize',
    { observations: obs }
  );

  const fert = pred.ai_recommendations.fertilizer_decision;
  assert.equal(fert.apply_fertilizer, true);
  assert.equal(fert.urgency, 'immediate');
  assert.ok(fert.easiest_method.length > 15);
  assert.ok(fert.recommended_inputs.length >= 2);

  const zones = pred.ai_recommendations.attention_zones;
  assert.ok(zones.length >= 1);
  assert.equal(zones[0].obs_id, 7);
  assert.equal(zones[0].issue_type, 'fertilizer');
  assert.ok(typeof zones[0].lat === 'number' && typeof zones[0].lng === 'number');
  assert.ok(zones[0].easiest_effective_method.length > 10);
  assert.ok(zones[0].input_recommendations.length >= 1);

  // Healthy field should hold fertilizer
  const healthyRec = generateAIRecommendations(
    {
      predicted_health_score: 90,
      projected_ndvi_14d: 0.81,
      spectral_indices: { ndvi: 0.8, ndre: 0.58, ndwi: 0.35, trend_slope: 0.02 },
      risk_probabilities: { drought_stress_pct: 15, nutrient_stress_pct: 18, pest_disease_pct: 12 },
      previously_cultivated: [],
    },
    { weather: { temperature_c: 27, humidity_pct: 55, rain_probability_pct: 40, soil_moisture_pct: 48 }, currentCrop: 'Maize' }
  );
  assert.equal(healthyRec.fertilizer_decision.apply_fertilizer, false);
  assert.equal(healthyRec.fertilizer_decision.urgency, 'hold');
});

test('AI recommendation engine corrects waterlogging and water stress using global best practices and economic methods', () => {
  const waterlogged = predictAndInterpretFarmHealth(
    [
      {
        lat: 11.98,
        lng: 8.52,
        season: '2025 Wet',
        crop_cultivated: 'Maize',
        ndvi: 0.55,
        ndre: 0.38,
        ndwi: 0.48,
        health_label: 'Saturated Root Zone',
        captured_at: '2025-08-15T10:00:00Z',
      },
    ],
    { temperature_c: 26, humidity_pct: 88, rain_probability_pct: 80, soil_moisture_pct: 78 },
    KANO_POLYGON,
    'Maize'
  );

  const wlPlan = waterlogged.ai_recommendations.water_management_plan;
  assert.equal(wlPlan.condition, 'waterlogging');
  assert.equal(wlPlan.severity, 'high');
  assert.ok(wlPlan.economic_correction_methods.some((m) => /furrow|trench|hoe/i.test(m)));
  assert.ok(wlPlan.global_best_practices.some((g) => /slope|drainage|compaction/i.test(g)));
  assert.equal(waterlogged.ai_recommendations.fertilizer_decision.apply_fertilizer, false);
  assert.ok(waterlogged.ai_recommendations.attention_zones.some((z) => z.issue_type === 'waterlogging'));

  const waterStressed = predictAndInterpretFarmHealth(
    [
      {
        lat: 11.98,
        lng: 8.52,
        season: '2025 Dry',
        crop_cultivated: 'Sorghum',
        ndvi: 0.42,
        ndre: 0.35,
        ndwi: 0.08,
        health_label: 'Moisture Deficit',
        captured_at: '2025-03-10T10:00:00Z',
      },
    ],
    { temperature_c: 37, humidity_pct: 24, rain_probability_pct: 10, soil_moisture_pct: 18 },
    KANO_POLYGON,
    'Sorghum'
  );

  const wsPlan = waterStressed.ai_recommendations.water_management_plan;
  assert.equal(wsPlan.condition, 'water_stress');
  assert.equal(wsPlan.severity, 'high');
  assert.ok(wsPlan.economic_correction_methods.some((m) => /mulch|Zai|dusk/i.test(m)));
  assert.ok(wsPlan.global_best_practices.some((g) => /Regulated Deficit|alternate-furrow/i.test(g)));
  assert.ok(waterStressed.ai_recommendations.attention_zones.some((z) => z.issue_type === 'moisture'));
});

test('estimateFieldYieldFromIndices detects yield per ha, total tonnage, and limiting index from crop health indices', () => {
  const highYield = estimateFieldYieldFromIndices(
    { ndvi: 0.82, ndre: 0.59, ndwi: 0.34, trend_slope: 0.04 },
    'Maize',
    2.5,
    0.84
  );
  const lowYield = estimateFieldYieldFromIndices(
    { ndvi: 0.44, ndre: 0.25, ndwi: 0.12, trend_slope: -0.05 },
    'Maize',
    2.5,
    0.42
  );

  assert.ok(highYield.estimated_yield_tons_per_ha > lowYield.estimated_yield_tons_per_ha);
  assert.equal(highYield.estimated_total_tons, Number((highYield.estimated_yield_tons_per_ha * 2.5).toFixed(2)));
  assert.equal(highYield.yield_grade, 'High Yield Outlook');
  assert.equal(lowYield.yield_grade, 'Below-Potential / At-Risk Yield');
  assert.ok(lowYield.limiting_index.includes('NDRE') || lowYield.limiting_index.includes('NDVI'));

  const pred = predictAndInterpretFarmHealth(
    SAMPLE_SATELLITE_RECORDS,
    { temperature_c: 27, humidity_pct: 60, rain_probability_pct: 50, soil_moisture_pct: 45 },
    KANO_POLYGON,
    'Maize',
    { area_hectares: 3.0 }
  );
  assert.ok(pred.yield_detection);
  assert.equal(pred.yield_detection.area_hectares, 3);
  assert.ok(pred.human_interpretation.includes('t/ha'));
});
