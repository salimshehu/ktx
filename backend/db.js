import crypto from 'node:crypto';
import pg from 'pg';

const { Pool } = pg;

export const DATABASE_URL =
  process.env.DATABASE_URL || 'postgresql://tx_user:tx_pass@localhost:5432/tx_limited';

const isLocalDbHost = /@(localhost|127\.0\.0\.1|db)(:|\/)/.test(DATABASE_URL);
const USE_DB_SSL =
  process.env.DATABASE_SSL === 'true' ||
  (process.env.NODE_ENV === 'production' && process.env.DATABASE_SSL !== 'false' && !isLocalDbHost);

export const pool = new Pool({
  connectionString: DATABASE_URL,
  ...(USE_DB_SSL ? { ssl: { rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false' } } : {}),
  connectionTimeoutMillis: 5000,
});

function getPiiKey() {
  const raw = process.env.PII_ENCRYPTION_KEY || process.env.SESSION_SECRET || 'tx-dev-session-secret-change-me';
  return crypto.createHash('sha256').update(String(raw)).digest();
}

export function encryptSensitiveField(plaintext) {
  const str = String(plaintext || '').trim();
  if (!str) return '';
  if (str.startsWith('enc:v1:')) return str;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getPiiKey(), iv);
  const encrypted = Buffer.concat([cipher.update(str, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

export function decryptSensitiveField(value) {
  const str = String(value || '');
  if (!str.startsWith('enc:v1:')) return str;
  try {
    const [, , ivB64, tagB64, dataB64] = str.split(':');
    const decipher = crypto.createDecipheriv('aes-256-gcm', getPiiKey(), Buffer.from(ivB64, 'base64url'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return '***';
  }
}

export function maskIdNumber(value) {
  const plain = decryptSensitiveField(value);
  if (!plain) return '—';
  if (plain.length <= 4) return '****';
  return `${'*'.repeat(Math.max(4, plain.length - 4))}${plain.slice(-4)}`;
}

export const ALL_ADMIN_PRIVILEGES = [
  'view_overview',
  'view_farms',
  'view_mining',
  'view_biotech',
  'view_aiml',
  'manage_inquiries',
  'push_telemetry',
  'manage_admins',
];

export function hashAdminPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyAdminPassword(password, storedHash) {
  const [salt, hashHex] = String(storedHash || '').split(':');
  if (!salt || !hashHex) return false;
  const derived = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(hashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export async function initDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS divisions (
      slug TEXT PRIMARY KEY,
      eyebrow TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      bullets JSONB NOT NULL,
      sys_name TEXT NOT NULL,
      sys_status TEXT NOT NULL,
      kpis JSONB NOT NULL,
      stack JSONB NOT NULL,
      lead_role TEXT NOT NULL DEFAULT 'Field Engineering Team'
    );

    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      full_name TEXT NOT NULL,
      phone_number TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL,
      id_type TEXT NOT NULL DEFAULT 'NIN',
      id_number TEXT NOT NULL,
      id_verification_status TEXT NOT NULL DEFAULT 'pending',
      selected_services JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS farms (
      id SERIAL PRIMARY KEY,
      farmer_name TEXT NOT NULL,
      contact TEXT NOT NULL DEFAULT '',
      phone_number TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '',
      id_type TEXT NOT NULL DEFAULT 'NIN',
      id_number TEXT NOT NULL DEFAULT '',
      id_verification_status TEXT NOT NULL DEFAULT 'pending',
      farm_name TEXT NOT NULL,
      crop_type TEXT NOT NULL,
      plan_tier TEXT NOT NULL DEFAULT 'free',
      coordinates JSONB NOT NULL,
      area_hectares NUMERIC(10, 2) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS deployments (
      id SERIAL PRIMARY KEY,
      sector TEXT NOT NULL,
      division_slug TEXT NOT NULL,
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      outcome TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS inquiries (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      organization TEXT NOT NULL,
      division TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS telemetry_logs (
      id SERIAL PRIMARY KEY,
      node_id TEXT NOT NULL,
      division TEXT NOT NULL,
      metric_name TEXT NOT NULL,
      metric_value TEXT NOT NULL,
      recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS field_historical_records (
      id SERIAL PRIMARY KEY,
      region_name TEXT NOT NULL,
      lat DOUBLE PRECISION NOT NULL,
      lng DOUBLE PRECISION NOT NULL,
      season TEXT NOT NULL,
      soil_moisture_pct DOUBLE PRECISION NOT NULL,
      temperature_c DOUBLE PRECISION NOT NULL,
      rainfall_mm DOUBLE PRECISION NOT NULL,
      humidity_pct DOUBLE PRECISION NOT NULL,
      soil_ph DOUBLE PRECISION NOT NULL,
      nitrogen_ppm DOUBLE PRECISION NOT NULL,
      phosphorus_ppm DOUBLE PRECISION NOT NULL,
      potassium_ppm DOUBLE PRECISION NOT NULL,
      ndvi_mean DOUBLE PRECISION NOT NULL,
      crop_grown TEXT NOT NULL,
      yield_tons_per_ha DOUBLE PRECISION NOT NULL
    );

    CREATE TABLE IF NOT EXISTS farm_observations (
      id SERIAL PRIMARY KEY,
      farm_id INTEGER NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      observation_type TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'medium',
      notes TEXT NOT NULL DEFAULT '',
      lat DOUBLE PRECISION NOT NULL,
      lng DOUBLE PRECISION NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS satellite_imagery_history (
      id SERIAL PRIMARY KEY,
      region_name TEXT NOT NULL,
      lat DOUBLE PRECISION NOT NULL,
      lng DOUBLE PRECISION NOT NULL,
      captured_at DATE NOT NULL,
      season TEXT NOT NULL,
      crop_cultivated TEXT NOT NULL,
      ndvi DOUBLE PRECISION NOT NULL,
      ndre DOUBLE PRECISION NOT NULL,
      ndwi DOUBLE PRECISION NOT NULL,
      cloud_cover_pct DOUBLE PRECISION NOT NULL DEFAULT 5,
      land_surface_temp_c DOUBLE PRECISION NOT NULL DEFAULT 29,
      health_label TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_accounts (
      id SERIAL PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      full_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'admin',
      assigned_function TEXT NOT NULL DEFAULT 'Operations Admin',
      privileges JSONB NOT NULL DEFAULT '[]'::jsonb,
      is_active BOOLEAN NOT NULL DEFAULT true,
      created_by TEXT NOT NULL DEFAULT 'system',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS admin_audit_logs (
      id SERIAL PRIMARY KEY,
      actor_username TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL DEFAULT '',
      target_id TEXT NOT NULL DEFAULT '',
      details JSONB NOT NULL DEFAULT '{}'::jsonb,
      ip_address TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    ALTER TABLE divisions
    ADD COLUMN IF NOT EXISTS lead_role TEXT NOT NULL DEFAULT 'Field Engineering Team';
    ALTER TABLE users
    ADD COLUMN IF NOT EXISTS hausa_dialect TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS preferred_language TEXT NOT NULL DEFAULT 'en';
    ALTER TABLE farms
    ADD COLUMN IF NOT EXISTS phone_number TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS location TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS id_type TEXT NOT NULL DEFAULT 'NIN',
    ADD COLUMN IF NOT EXISTS id_number TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS id_verification_status TEXT NOT NULL DEFAULT 'pending',
    ADD COLUMN IF NOT EXISTS hausa_dialect TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS preferred_language TEXT NOT NULL DEFAULT 'en';
    ALTER TABLE satellite_imagery_history
    ADD COLUMN IF NOT EXISTS scene_id TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS cloud_url TEXT NOT NULL DEFAULT '';
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS farm_coengine_snapshots (
      farm_id INTEGER PRIMARY KEY REFERENCES farms(id) ON DELETE CASCADE,
      scene_id TEXT NOT NULL DEFAULT '',
      recommended_crop TEXT NOT NULL DEFAULT '',
      health_score DOUBLE PRECISION NOT NULL DEFAULT 0,
      predicted_ndvi_14d DOUBLE PRECISION NOT NULL DEFAULT 0,
      estimated_yield_t_ha DOUBLE PRECISION NOT NULL DEFAULT 0,
      snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tlog_dispatches (
      id SERIAL PRIMARY KEY,
      ride_type TEXT NOT NULL DEFAULT 'tlog-passenger',
      rider_name TEXT NOT NULL,
      phone_number TEXT NOT NULL DEFAULT '',
      pickup_location TEXT NOT NULL,
      dropoff_location TEXT NOT NULL,
      pickup_lat DOUBLE PRECISION NOT NULL,
      pickup_lng DOUBLE PRECISION NOT NULL,
      dropoff_lat DOUBLE PRECISION NOT NULL,
      dropoff_lng DOUBLE PRECISION NOT NULL,
      distance_km DOUBLE PRECISION NOT NULL DEFAULT 0,
      eta_minutes INTEGER NOT NULL DEFAULT 15,
      estimated_fare_ngn INTEGER NOT NULL DEFAULT 1500,
      driver_name TEXT NOT NULL DEFAULT 'Musa Abdullahi',
      vehicle_plate TEXT NOT NULL DEFAULT 'TRD-402-KN',
      status TEXT NOT NULL DEFAULT 'dispatched',
      email TEXT NOT NULL DEFAULT '',
      otp_verified BOOLEAN NOT NULL DEFAULT false,
      payment_status TEXT NOT NULL DEFAULT 'unpaid',
      escrow_ref TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    ALTER TABLE farms ADD COLUMN IF NOT EXISTS email TEXT NOT NULL DEFAULT '';
    ALTER TABLE tlog_dispatches
      ADD COLUMN IF NOT EXISTS email TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS otp_verified BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'unpaid',
      ADD COLUMN IF NOT EXISTS escrow_ref TEXT NOT NULL DEFAULT '';

    CREATE TABLE IF NOT EXISTS notification_logs (
      id SERIAL PRIMARY KEY,
      sector TEXT NOT NULL DEFAULT 'farmS',
      channel TEXT NOT NULL,
      recipient TEXT NOT NULL,
      event_type TEXT NOT NULL,
      subject TEXT NOT NULL DEFAULT '',
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'sent',
      metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS tlog_otps (
      id SERIAL PRIMARY KEY,
      phone_number TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      otp_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      verified BOOLEAN NOT NULL DEFAULT false,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS tlog_escrow_transactions (
      id SERIAL PRIMARY KEY,
      dispatch_id INTEGER NOT NULL REFERENCES tlog_dispatches(id) ON DELETE CASCADE,
      reference TEXT UNIQUE NOT NULL,
      email TEXT NOT NULL,
      phone_number TEXT NOT NULL DEFAULT '',
      amount_ngn INTEGER NOT NULL,
      amount_kobo INTEGER NOT NULL,
      provider TEXT NOT NULL DEFAULT 'paystack',
      escrow_status TEXT NOT NULL DEFAULT 'pending',
      verified_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const { rows: tlogCount } = await pool.query('SELECT COUNT(*)::int AS count FROM tlog_dispatches');
  if (tlogCount[0].count === 0) {
    await pool.query(
      `INSERT INTO tlog_dispatches
        (ride_type, rider_name, phone_number, pickup_location, dropoff_location, pickup_lat, pickup_lng, dropoff_lat, dropoff_lng, distance_km, eta_minutes, estimated_fare_ngn, driver_name, vehicle_plate, status)
       VALUES
        ('tlog-cargo', 'Amina Bello', '+234 803 451 9021', 'Dawakin Tofa Agro Hub', 'Kano Dawanau Grain Market', 11.9812, 8.5201, 12.045, 8.481, 8.27, 20, 5273, 'Musa Abdullahi', 'TRD-402-KN', 'en_route'),
        ('tlog-passenger', 'Yusuf Suleiman', '+234 809 220 1184', 'Abuja Wuse II Terminal', 'Garki Area 11 Hub', 9.0765, 7.4799, 9.0358, 7.4951, 4.82, 11, 1760, 'Chinedu Okafor', 'TRD-819-ABJ', 'dispatched')`
    );
  }

  const { rows: farmCount } = await pool.query('SELECT COUNT(*)::int AS count FROM farms');
  if (farmCount[0].count === 0) {
    const sampleCoords = [
      { lat: 11.9812, lng: 8.5201 },
      { lat: 11.9845, lng: 8.5204 },
      { lat: 11.9843, lng: 8.5242 },
      { lat: 11.981, lng: 8.5238 },
    ];
    await pool.query(
      `INSERT INTO farms (farmer_name, contact, phone_number, location, id_type, id_number, id_verification_status, farm_name, crop_type, plan_tier, coordinates, area_hectares)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12)`,
      [
        'Ibrahim Musa',
        '+234 803 451 9021',
        '+234 803 451 9021',
        'Kano, Dawakin Tofa',
        'NIN',
        '48291038471',
        'pending',
        'Kano North Maize Block',
        'Maize',
        'pro',
        JSON.stringify(sampleCoords),
        14.8,
      ]
    );
  }

  const { rows: histCount } = await pool.query('SELECT COUNT(*)::int AS count FROM field_historical_records');
  if (histCount[0].count === 0) {
    const seedHist = [
      ['Kano Savanna', 11.982, 8.522, '2024 Wet', 46, 28, 860, 62, 6.4, 42, 22, 128, 0.82, 'Maize', 5.2],
      ['Kano Savanna', 11.991, 8.531, '2025 Wet', 44, 29, 820, 60, 6.5, 39, 24, 132, 0.80, 'Soybean', 2.9],
      ['Dryland Sahel', 12.65, 7.95, '2024 Wet', 28, 33, 520, 44, 6.9, 28, 16, 102, 0.64, 'Sorghum', 3.4],
      ['Hadejia Floodplain', 12.45, 10.04, '2024 Wet', 74, 27, 1380, 78, 5.9, 46, 20, 118, 0.85, 'Rice', 6.1],
      ['Guinea Savanna', 10.52, 7.43, '2024 Wet', 48, 27, 1120, 68, 6.1, 34, 18, 145, 0.79, 'Cassava', 18.5],
      ['Guinea Savanna', 10.55, 7.45, '2025 Wet', 50, 26, 1090, 66, 6.3, 44, 23, 130, 0.81, 'Maize', 5.6],
    ];
    for (const h of seedHist) {
      await pool.query(
        `INSERT INTO field_historical_records
         (region_name, lat, lng, season, soil_moisture_pct, temperature_c, rainfall_mm, humidity_pct, soil_ph, nitrogen_ppm, phosphorus_ppm, potassium_ppm, ndvi_mean, crop_grown, yield_tons_per_ha)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        h
      );
    }
  }

  const { rows: obsCount } = await pool.query('SELECT COUNT(*)::int AS count FROM farm_observations');
  if (obsCount[0].count === 0) {
    const { rows: firstFarm } = await pool.query('SELECT id FROM farms ORDER BY id ASC LIMIT 1');
    if (firstFarm.length) {
      const fid = firstFarm[0].id;
      const seedObs = [
        [fid, 'Low Moisture Pocket (NW)', 'moisture', 'high', 'Sub-surface probe dropped to 24%; inspect drip manifold.', 11.9838, 8.5209, 'open'],
        [fid, 'Stem Borer Sighting', 'pest', 'medium', 'Early leaf-whorl feeding spotted on row 14.', 11.9825, 8.5226, 'open'],
        [fid, 'Nitrogen Chlorosis Patch', 'nutrient', 'low', 'Mild yellowing along east border; verify bio-inoculant.', 11.9818, 8.5234, 'open'],
      ];
      for (const o of seedObs) {
        await pool.query(
          `INSERT INTO farm_observations (farm_id, title, observation_type, severity, notes, lat, lng, status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          o
        );
      }
    }
  }

  const { rows: satCount } = await pool.query('SELECT COUNT(*)::int AS count FROM satellite_imagery_history');
  if (satCount[0].count === 0) {
    const seedSat = [
      ['Kano Savanna', 11.982, 8.522, '2023-08-18', '2023 Wet', 'Sorghum', 0.72, 0.48, 0.24, 6, 30, 'Healthy'],
      ['Kano Savanna', 11.983, 8.521, '2024-08-22', '2024 Wet', 'Maize', 0.79, 0.54, 0.30, 4, 28, 'Healthy'],
      ['Kano Savanna', 11.984, 8.523, '2025-08-20', '2025 Wet', 'Soybean', 0.81, 0.57, 0.32, 3, 27, 'Healthy'],
      ['Kano Savanna', 11.982, 8.522, '2026-07-12', '2026 Early', 'Maize', 0.76, 0.49, 0.27, 8, 29, 'Healthy'],
      ['Dryland Sahel', 12.65, 7.95, '2024-08-14', '2024 Wet', 'Sorghum', 0.58, 0.36, 0.11, 2, 34, 'Water Deficit'],
      ['Dryland Sahel', 13.03, 8.32, '2025-08-10', '2025 Wet', 'Sorghum', 0.62, 0.39, 0.15, 3, 33, 'Moderate Stress'],
      ['Hadejia Floodplain', 12.45, 10.04, '2025-09-02', '2025 Wet', 'Rice', 0.86, 0.61, 0.41, 9, 27, 'Healthy'],
      ['Guinea Savanna', 10.52, 7.43, '2025-08-25', '2025 Wet', 'Cassava', 0.80, 0.52, 0.31, 7, 27, 'Healthy'],
    ];
    for (const s of seedSat) {
      await pool.query(
        `INSERT INTO satellite_imagery_history
         (region_name, lat, lng, captured_at, season, crop_cultivated, ndvi, ndre, ndwi, cloud_cover_pct, land_surface_temp_c, health_label)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        s
      );
    }
  }

  const seedDivisions = [
    {
      slug: 'agriculture',
      eyebrow: 'farmS · Precision Agriculture',
      title: 'farmS: Walk-Around Farm Mapping, Weather & Crop Health',
      description:
        'Register on web or download the farmS app (Google Play & App Store / iCloud), walk your perimeter to capture GPS boundaries, and receive crop health and weather advisories on Free or Pro Subscription plans.',
      bullets: [
        'Walk-around GPS polygon mapping via smartphone or web boundary tool',
        'Hyperlocal weather forecasts, rainfall alerts, and irrigation guidance',
        'Daily NDVI crop health monitoring and agronomist support',
      ],
      sys_name: 'farmS',
      sys_status: 'LIVE FIELD SYNC',
      kpis: [
        { num: '+24.6%', desc: 'Net marketable yield uplift' },
        { num: '32%', desc: 'Freshwater & input savings' },
        { num: '1.2 cm', desc: 'Multispectral resolution' },
        { num: 'Free / $12', desc: 'Monthly farmer plans' },
      ],
      stack: ['Mobile GPS Walk', 'Google Play & iCloud', 'Weather & NDVI', 'Agronomist Review'],
      lead_role: 'Agronomists & Hydrologists',
    },
    {
      slug: 'logistics',
      eyebrow: 'Tlog · Logistics & Mobility',
      title: 'Tlog: Fleet Dispatch, Cargo Routing & Last-Mile Logistics',
      description:
        'Tlog unifies on-demand passenger rides, commercial & bulk cargo vans, express parcel dispatch, and live GPS fleet routing.',
      bullets: [
        'Tlog Passenger, Cargo Freight, and Express Parcel dispatch in one unified fleet',
        'Real-time Haversine route distance, ETA, and transparent NGN fare calculation',
        'Automated captain matching and live dispatch status tracking across regional hubs',
      ],
      sys_name: 'Tlog',
      sys_status: 'TLOG LIVE',
      kpis: [
        { num: '4.2 min', desc: 'Average Tlog pickup dispatch' },
        { num: '99.4%', desc: 'On-time cargo & parcel delivery' },
        { num: '3 Modes', desc: 'Passenger · Cargo · Express' },
        { num: '24/7', desc: 'Live GPS fleet telemetry' },
      ],
      stack: ['Tlog Dispatch', 'GPS Routing', 'Dynamic Fare Engine', 'Last-Mile Hub'],
      lead_role: 'Fleet Captains & Logistics Ops',
    },
    {
      slug: 'aiml',
      eyebrow: 'techx · AI & Machine Learning',
      title: 'techx: Human-Interpretable Edge AI for Field Operations',
      description:
        'techx builds transparent computer vision, geospatial transformers, and predictive maintenance models that run locally on rugged hardware with human-in-the-loop oversight.',
      bullets: [
        'Air-gapped edge deployment on industrial ARM and GPU modules',
        'Explainable anomaly flags showing operators exact sensor evidence',
        'Continuous active-learning loops curated by domain specialists',
      ],
      sys_name: 'techx',
      sys_status: 'HUMAN-IN-LOOP',
      kpis: [
        { num: '8 ms', desc: 'On-device vision latency' },
        { num: '99.1%', desc: 'Anomaly recall rate' },
        { num: '0 kbps', desc: 'Required uplink for inference' },
        { num: '4.8 TB', desc: 'Daily field telemetry' },
      ],
      stack: ['Geospatial ViT', 'Quantized TensorRT', 'Explainable Alerts', 'Federated Sync'],
      lead_role: 'Applied ML Researchers',
    },
    {
      slug: 'biotech',
      eyebrow: 'Biotx · Biotech Technology',
      title: 'Biotx: Wet-Lab Bio-Foundries & Microbial Fermentation',
      description:
        'Biotx advances high-throughput microbial strain engineering, enzyme optimization, and closed-loop clean-room bioreactor fermentation.',
      bullets: [
        'Droplet microfluidics screening 45,000+ natural microbial variants weekly',
        'Clean-room bioreactor telemetry tracking pH, DO, and optical density',
        'ISO-verified biological formulations and cellular assay pipelines',
      ],
      sys_name: 'Biotx',
      sys_status: 'CULTURE OPTIMAL',
      kpis: [
        { num: '45,000', desc: 'Automated assays / week' },
        { num: '4.2x', desc: 'Faster strain optimization' },
        { num: '99.4%', desc: 'Bioreactor batch purity' },
        { num: '-41%', desc: 'Synthetic urea dependency' },
      ],
      stack: ['Microfluidic Screening', 'Genomic Modeling', 'Bioreactor Telemetry', 'Wet-Lab Validation'],
      lead_role: 'Microbiologists & Bioprocess Leads',
    },
  ];

  await pool.query("DELETE FROM divisions WHERE slug = 'mining'");
  await pool.query("UPDATE deployments SET division_slug = 'logistics' WHERE division_slug = 'mining'");

  for (const d of seedDivisions) {
    await pool.query(
      `INSERT INTO divisions (slug, eyebrow, title, description, bullets, sys_name, sys_status, kpis, stack, lead_role)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8::jsonb, $9::jsonb, $10)
       ON CONFLICT (slug) DO UPDATE SET
         eyebrow = EXCLUDED.eyebrow,
         title = EXCLUDED.title,
         description = EXCLUDED.description,
         bullets = EXCLUDED.bullets,
         sys_name = EXCLUDED.sys_name,
         sys_status = EXCLUDED.sys_status,
         kpis = EXCLUDED.kpis,
         stack = EXCLUDED.stack,
         lead_role = EXCLUDED.lead_role`,
      [
        d.slug,
        d.eyebrow,
        d.title,
        d.description,
        JSON.stringify(d.bullets),
        d.sys_name,
        d.sys_status,
        JSON.stringify(d.kpis),
        JSON.stringify(d.stack),
        d.lead_role,
      ]
    );
  }

  const { rows: depCount } = await pool.query('SELECT COUNT(*)::int AS count FROM deployments');
  if (depCount[0].count === 0) {
    const seedDeployments = [
      {
        sector: 'Precision Ag × Biotech',
        division_slug: 'agriculture',
        title: 'Nitrogen-fixing bio-inoculants paired with drone variable dosing',
        summary:
          'Deployed across 42,000 hectares of commercial maize and sorghum estates with local agronomists reviewing weekly prescription maps.',
        outcome: '-41% synthetic urea · +19% harvest',
      },
      {
        sector: 'Mining Tech × AI&ML',
        division_slug: 'mining',
        title: 'Real-time ore sorting & operator-assisted haulage dispatch',
        summary:
          'Integrated conveyor-mounted XRF sensors and explainable computer vision to separate waste rock before primary crushing.',
        outcome: '-29% mill energy · +14% recovery',
      },
      {
        sector: 'Biotech × Mining Tech',
        division_slug: 'biotech',
        title: 'Tailings bio-remediation & secondary metal recovery',
        summary:
          'Bioprocess teams deployed acidophilic microbial consortia with pH/redox telemetry to extract residual cobalt and neutralize runoff.',
        outcome: '88% leachate detox · New metal yield',
      },
      {
        sector: 'AI&ML × Precision Ag',
        division_slug: 'aiml',
        title: 'Offline edge vision for smallholder cooperative grain grading',
        summary:
          'Trained lightweight optical models with cooperative inspectors to grade moisture and kernel quality at rural collection hubs.',
        outcome: '8 ms grading · 3.4x faster payout',
      },
    ];

    for (const dep of seedDeployments) {
      await pool.query(
        `INSERT INTO deployments (sector, division_slug, title, summary, outcome)
         VALUES ($1, $2, $3, $4, $5)`,
        [dep.sector, dep.division_slug, dep.title, dep.summary, dep.outcome]
      );
    }
  }

  const { rows: telCount } = await pool.query('SELECT COUNT(*)::int AS count FROM telemetry_logs');
  if (telCount[0].count === 0) {
    await pool.query(
      `INSERT INTO telemetry_logs (node_id, division, metric_name, metric_value)
       VALUES
         ('AG-01', 'agriculture', 'NDVI_MEAN', '0.84'),
         ('MN-04', 'mining', 'ORE_PURITY', '94.2%'),
         ('AI-07', 'aiml', 'EDGE_LATENCY', '8ms'),
         ('BIO-02', 'biotech', 'BIOREACTOR_PH', '6.82')`
    );
  }

  const superUsername = process.env.ADMIN_USERNAME || 'admin';
  const superPassword = process.env.ADMIN_PASSWORD || 'tx_admin_pass';
  const { rows: existingSuper } = await pool.query(
    'SELECT id FROM admin_accounts WHERE username = $1',
    [superUsername]
  );
  if (!existingSuper.length) {
    await pool.query(
      `INSERT INTO admin_accounts (username, full_name, password_hash, role, assigned_function, privileges, is_active, created_by)
       VALUES ($1, 'TX Super Administrator', $2, 'super_admin', 'Super Administrator (All Privileges)', $3::jsonb, true, 'system')`,
      [superUsername, hashAdminPassword(superPassword), JSON.stringify(['*', ...ALL_ADMIN_PRIVILEGES])]
    );
  }
}
