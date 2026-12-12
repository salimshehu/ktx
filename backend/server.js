import http from 'node:http';
import crypto from 'node:crypto';
import { readFile, existsSync } from 'node:fs';
import { readFile as readFileAsync } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  pool,
  initDatabase,
  ALL_ADMIN_PRIVILEGES,
  hashAdminPassword,
  verifyAdminPassword,
  encryptSensitiveField,
  maskIdNumber,
} from './db.js';
import { recommendCropForPolygon, recommendCropForFarm } from './cropAdvisor.js';
import {
  predictHealthForPolygon,
  predictHealthForFarm,
  recommendFromAIForPolygon,
  recommendFromAIForFarm,
} from './farmHealthAI.js';
import { detectNorthernHausa, detectNigerianLanguage } from '../hausaLocalization.js';
import { getSatelliteBasemapCatalog, fetchSentinel2Scenes } from './satelliteImagery.js';
import {
  syncSatelliteAndCoEngines,
  getSatelliteSyncStatus,
  startSatelliteSyncScheduler,
  DEFAULT_SYNC_INTERVAL_MS,
} from './satelliteSync.js';
import { getAIConfig, updateAIConfig, runUnifiedAIEngineForFarm } from './aiEngine.js';
import { calculateTRideQuote, assignTRideDriver } from './tlogEngine.js';
import {
  sendFarmServiceAlerts,
  generateAndSendTlogOtp,
  verifyTlogOtp,
  initializePaystackEscrow,
  verifyPaystackEscrowAndSendReceipts,
  sendEmailAlert,
  sendSmsAlert,
} from './notifications.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(__dirname, '..');

// Load .env if present (zero-dependency)
const envPath = join(ROOT_DIR, '.env');
if (existsSync(envPath)) {
  const { readFileSync } = await import('node:fs');
  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq > 0) {
      const k = trimmed.slice(0, eq).trim();
      const v = trimmed.slice(eq + 1).trim();
      if (!(k in process.env)) process.env[k] = v;
    }
  }
}

const NODE_ENV = process.env.NODE_ENV || 'development';
const PORT = Number(process.env.PORT || 8080);
const PUBLIC_DOMAIN = (process.env.PUBLIC_DOMAIN || 'localhost').toLowerCase();
const ADMIN_DOMAIN = (process.env.ADMIN_DOMAIN || 'admin.localhost').toLowerCase();
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'tx_admin_pass';
const SESSION_SECRET = process.env.SESSION_SECRET || 'tx-dev-session-secret-change-me';
const PUBLIC_HOMEPAGE_ONLY = process.env.PUBLIC_HOMEPAGE_ONLY === 'true';

if (NODE_ENV === 'production') {
  if (SESSION_SECRET === 'tx-dev-session-secret-change-me' || ADMIN_PASSWORD === 'tx_admin_pass') {
    console.error('FATAL: Set strong SESSION_SECRET and ADMIN_PASSWORD in production.');
    process.exit(1);
  }
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.gif': 'image/gif',
};

function parseHostHeader(req) {
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '');
  return rawHost.split(',')[0].split(':')[0].trim().toLowerCase();
}

function isHttpsRequest(req) {
  return NODE_ENV === 'production' || req.headers['x-forwarded-proto'] === 'https';
}

function classifyHost(hostname) {
  if (hostname === ADMIN_DOMAIN || hostname.startsWith('admin.')) {
    return 'admin';
  }
  if (hostname === PUBLIC_DOMAIN || hostname === '127.0.0.1') {
    return 'public';
  }
  return 'unknown';
}

function isOriginAllowed(origin, expectedHostname) {
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    return parsed.hostname.toLowerCase() === expectedHostname;
  } catch {
    return false;
  }
}

function checkCsrfOrigin(req, expectedHostname) {
  const origin = req.headers.origin;
  const referer = req.headers.referer;
  if (origin) {
    return isOriginAllowed(origin, expectedHostname);
  }
  if (referer) {
    return isOriginAllowed(referer, expectedHostname);
  }
  return true;
}

function parseCookies(cookieHeader = '') {
  const out = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      out[k] = decodeURIComponent(v);
    }
  }
  return out;
}

function signSessionToken(username) {
  const payload = Buffer.from(
    JSON.stringify({ user: username, exp: Date.now() + 1000 * 60 * 60 * 8 })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(token) {
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data.exp || Date.now() > data.exp) return null;
    return data;
  } catch {
    return null;
  }
}

const rateBuckets = new Map();

function getClientIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.socket?.remoteAddress || 'unknown';
}

function checkRateLimit(bucketKey, maxHits, windowMs) {
  const now = Date.now();
  const entry = rateBuckets.get(bucketKey);
  if (!entry || now > entry.resetAt) {
    rateBuckets.set(bucketKey, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }
  entry.count += 1;
  if (entry.count > maxHits) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }
  return { allowed: true, retryAfterSec: 0 };
}

async function recordAuditLog(actor, action, targetType, targetId, details, req) {
  try {
    await pool.query(
      `INSERT INTO admin_audit_logs (actor_username, action, target_type, target_id, details, ip_address)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
      [
        String(actor || 'system'),
        String(action),
        String(targetType || ''),
        String(targetId || ''),
        JSON.stringify(details || {}),
        getClientIp(req),
      ]
    );
  } catch {
    // non-fatal audit write
  }
}

function buildSecurityHeaders(hostType, req) {
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Content-Security-Policy': [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' https://unpkg.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://unpkg.com",
      "font-src 'self' https://fonts.gstatic.com",
      "img-src 'self' data: blob: https://server.arcgisonline.com https://clarity.maptiles.arcgis.com https://tiles.maps.eox.at https://tile.openstreetmap.org https://*.amazonaws.com",
      "connect-src 'self' https://server.arcgisonline.com https://clarity.maptiles.arcgis.com https://tiles.maps.eox.at https://tile.openstreetmap.org",
      `frame-ancestors ${hostType === 'admin' ? "'none'" : "'self'"}`,
    ].join('; '),
  };
  if (isHttpsRequest(req)) {
    headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
  }
  const origin = req.headers.origin;

  if (hostType === 'admin') {
    headers['X-Robots-Tag'] = 'noindex, nofollow';
    headers['X-Frame-Options'] = 'DENY';
    if (origin && isOriginAllowed(origin, ADMIN_DOMAIN)) {
      headers['Access-Control-Allow-Origin'] = origin;
      headers['Access-Control-Allow-Credentials'] = 'true';
      headers['Vary'] = 'Origin';
    }
  } else if (hostType === 'public') {
    headers['X-Frame-Options'] = 'SAMEORIGIN';
    if (origin && (isOriginAllowed(origin, PUBLIC_DOMAIN) || isOriginAllowed(origin, '127.0.0.1'))) {
      headers['Access-Control-Allow-Origin'] = origin;
      headers['Vary'] = 'Origin';
    }
  }

  headers['Access-Control-Allow-Methods'] = 'GET, POST, PATCH, DELETE, OPTIONS';
  headers['Access-Control-Allow-Headers'] = 'Content-Type';
  return headers;
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

async function sendStaticFile(res, relativePath, statusCode = 200, extraHeaders = {}) {
  const fullPath = join(ROOT_DIR, relativePath);
  const ext = '.' + relativePath.split('.').pop();
  const content = await readFileAsync(fullPath);
  res.writeHead(statusCode, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    ...extraHeaders,
  });
  res.end(content);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    let settled = false;
    req.on('data', (chunk) => {
      if (settled) return;
      raw += chunk;
      if (raw.length > 1e6) {
        settled = true;
        req.destroy();
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

const server = http.createServer(async (req, res) => {
  const hostname = parseHostHeader(req);
  const hostType = classifyHost(hostname);
  const url = new URL(req.url || '/', `http://${req.headers.host || PUBLIC_DOMAIN}`);
  const secHeaders = buildSecurityHeaders(hostType, req);

  if (hostType === 'unknown') {
    sendJson(res, 404, { error: 'Not found' });
    return;
  }

  if (req.method === 'OPTIONS') {
    if (req.headers.origin) {
      const allowed =
        hostType === 'admin'
          ? isOriginAllowed(req.headers.origin, ADMIN_DOMAIN)
          : isOriginAllowed(req.headers.origin, PUBLIC_DOMAIN) || isOriginAllowed(req.headers.origin, '127.0.0.1');
      if (!allowed) {
        sendJson(res, 403, { error: 'Origin not allowed' }, secHeaders);
        return;
      }
    }
    res.writeHead(204, secHeaders);
    res.end();
    return;
  }

  try {
    /* ======================================================================
       ADMIN SUBDOMAIN ROUTING (admin.localhost / ADMIN_DOMAIN)
       ====================================================================== */
    if (hostType === 'admin') {
      // Block public landing pages on admin subdomain
      if (url.pathname === '/index.html' || url.pathname === '/main.js') {
        sendJson(res, 404, { error: 'Not found' }, secHeaders);
        return;
      }

      // Admin static pages/assets
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/admin' || url.pathname === '/admin.html')) {
        await sendStaticFile(res, 'admin.html', 200, secHeaders);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/index.css') {
        await sendStaticFile(res, 'index.css', 200, secHeaders);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/admin.js') {
        await sendStaticFile(res, 'admin.js', 200, secHeaders);
        return;
      }
      if (req.method === 'GET' && /^\/assets\/(ton618\.svg|ton618_sketch\.gif)$/.test(url.pathname)) {
        await sendStaticFile(res, url.pathname.slice(1), 200, secHeaders);
        return;
      }

      // CSRF origin check for state-changing admin API requests
      if (['POST', 'DELETE', 'PUT', 'PATCH'].includes(req.method) && !checkCsrfOrigin(req, ADMIN_DOMAIN)) {
        sendJson(res, 403, { error: 'CSRF origin check failed' }, secHeaders);
        return;
      }

      // Admin Auth Endpoints
      if (req.method === 'POST' && url.pathname === '/api/admin/login') {
        const ip = getClientIp(req);
        const rl = checkRateLimit(`admin-login:${ip}`, 10, 15 * 60 * 1000);
        if (!rl.allowed) {
          sendJson(
            res,
            429,
            { error: 'Too many login attempts. Try again later.' },
            { ...secHeaders, 'Retry-After': String(rl.retryAfterSec) }
          );
          return;
        }

        const body = await readJsonBody(req);
        const username = String(body.username || '').trim();
        const password = String(body.password || '');

        const { rows: acctRows } = await pool.query(
          'SELECT * FROM admin_accounts WHERE username = $1 AND is_active = true',
          [username]
        );
        const acct = acctRows[0];
        const valid = acct ? verifyAdminPassword(password, acct.password_hash) : false;

        if (!valid) {
          await recordAuditLog(username || 'anonymous', 'login_failed', 'admin_session', username, {}, req);
          sendJson(res, 401, { error: 'Invalid admin credentials' }, secHeaders);
          return;
        }

        const token = signSessionToken(acct.username);
        const secureAttr = isHttpsRequest(req) ? '; Secure' : '';
        // Host-only cookie: NO Domain= attribute, HttpOnly, SameSite=Strict
        const cookie = `tx_admin_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/${secureAttr}`;
        await recordAuditLog(acct.username, 'login_success', 'admin_session', String(acct.id), { role: acct.role }, req);
        sendJson(
          res,
          200,
          {
            authenticated: true,
            user: acct.username,
            full_name: acct.full_name,
            role: acct.role,
            assigned_function: acct.assigned_function,
            privileges: acct.privileges || [],
          },
          { ...secHeaders, 'Set-Cookie': cookie }
        );
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/admin/logout') {
        const secureAttr = isHttpsRequest(req) ? '; Secure' : '';
        const cookie = `tx_admin_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secureAttr}`;
        sendJson(res, 200, { authenticated: false }, { ...secHeaders, 'Set-Cookie': cookie });
        return;
      }

      const cookies = parseCookies(req.headers.cookie || '');
      const session = verifySessionToken(cookies.tx_admin_session);
      let adminAccount = null;
      if (session) {
        const { rows: acctRows } = await pool.query(
          'SELECT id, username, full_name, role, assigned_function, privileges, is_active FROM admin_accounts WHERE username = $1 AND is_active = true',
          [session.user]
        );
        adminAccount = acctRows[0] || null;
      }

      function hasPrivilege(priv) {
        if (!adminAccount) return false;
        if (adminAccount.role === 'super_admin') return true;
        const privs = Array.isArray(adminAccount.privileges) ? adminAccount.privileges : [];
        return privs.includes('*') || privs.includes(priv);
      }

      if (req.method === 'GET' && url.pathname === '/api/admin/session') {
        if (!adminAccount) {
          sendJson(res, 401, { authenticated: false }, secHeaders);
          return;
        }
        sendJson(
          res,
          200,
          {
            authenticated: true,
            user: adminAccount.username,
            full_name: adminAccount.full_name,
            role: adminAccount.role,
            assigned_function: adminAccount.assigned_function,
            privileges: adminAccount.privileges || [],
            available_privileges: ALL_ADMIN_PRIVILEGES,
          },
          secHeaders
        );
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/admin/config') {
        const portSuffix = PORT === 80 || PORT === 443 ? '' : `:${PORT}`;
        sendJson(res, 200, { publicUrl: `http://${PUBLIC_DOMAIN}${portSuffix}` }, secHeaders);
        return;
      }

      // Require authenticated admin session for all protected admin APIs
      if (url.pathname.startsWith('/api/admin/')) {
        if (!adminAccount) {
          sendJson(res, 401, { error: 'Admin authentication required' }, secHeaders);
          return;
        }

        // Super Admin Exclusive: Manage Assigned Admins & Privileges
        if (req.method === 'GET' && url.pathname === '/api/admin/admins') {
          if (adminAccount.role !== 'super_admin') {
            sendJson(res, 403, { error: 'Super Admin role required to manage admins and privileges.' }, secHeaders);
            return;
          }
          const { rows } = await pool.query(
            `SELECT id, username, full_name, role, assigned_function, privileges, is_active, created_by, created_at
             FROM admin_accounts
             ORDER BY CASE WHEN role = 'super_admin' THEN 0 ELSE 1 END, id ASC`
          );
          sendJson(res, 200, { admins: rows, available_privileges: ALL_ADMIN_PRIVILEGES }, secHeaders);
          return;
        }

        if (req.method === 'POST' && url.pathname === '/api/admin/admins') {
          if (adminAccount.role !== 'super_admin') {
            sendJson(res, 403, { error: 'Super Admin role required to create admins and allocate privileges.' }, secHeaders);
            return;
          }
          const body = await readJsonBody(req);
          const username = String(body.username || '').trim().toLowerCase();
          const fullName = String(body.full_name || '').trim();
          const password = String(body.password || '');
          const assignedFunction = String(body.assigned_function || '').trim() || 'Operations Admin';
          const role = body.role === 'super_admin' ? 'super_admin' : 'admin';
          const rawPrivs = Array.isArray(body.privileges) ? body.privileges : [];
          const privileges =
            role === 'super_admin'
              ? ['*', ...ALL_ADMIN_PRIVILEGES]
              : rawPrivs.filter((p) => ALL_ADMIN_PRIVILEGES.includes(p) && p !== 'manage_admins');

          if (!username || !fullName || password.length < 6) {
            sendJson(res, 400, { error: 'Username, full name, and password (min 6 chars) are required.' }, secHeaders);
            return;
          }

          try {
            const { rows } = await pool.query(
              `INSERT INTO admin_accounts (username, full_name, password_hash, role, assigned_function, privileges, is_active, created_by)
               VALUES ($1, $2, $3, $4, $5, $6::jsonb, true, $7)
               RETURNING id, username, full_name, role, assigned_function, privileges, is_active, created_by, created_at`,
              [username, fullName, hashAdminPassword(password), role, assignedFunction, JSON.stringify(privileges), adminAccount.username]
            );
            await recordAuditLog(adminAccount.username, 'create_admin', 'admin_account', String(rows[0].id), { username, assignedFunction, privileges }, req);
            sendJson(res, 201, { admin: rows[0] }, secHeaders);
          } catch (e) {
            if (e.code === '23505') {
              sendJson(res, 409, { error: `Admin username "${username}" already exists.` }, secHeaders);
              return;
            }
            throw e;
          }
          return;
        }

        if (req.method === 'PATCH' && /^\/api\/admin\/admins\/\d+$/.test(url.pathname)) {
          if (adminAccount.role !== 'super_admin') {
            sendJson(res, 403, { error: 'Super Admin role required to update admin privileges.' }, secHeaders);
            return;
          }
          const targetId = Number(url.pathname.split('/').pop());
          const { rows: existingRows } = await pool.query('SELECT * FROM admin_accounts WHERE id = $1', [targetId]);
          if (!existingRows.length) {
            sendJson(res, 404, { error: 'Admin account not found.' }, secHeaders);
            return;
          }
          const target = existingRows[0];
          const body = await readJsonBody(req);
          const assignedFunction = body.assigned_function !== undefined ? String(body.assigned_function).trim() : target.assigned_function;
          const isActive = body.is_active !== undefined ? Boolean(body.is_active) : target.is_active;
          const privileges = Array.isArray(body.privileges)
            ? (target.role === 'super_admin' ? ['*', ...ALL_ADMIN_PRIVILEGES] : body.privileges.filter((p) => ALL_ADMIN_PRIVILEGES.includes(p)))
            : target.privileges;
          const passwordHash = body.password && String(body.password).length >= 6 ? hashAdminPassword(body.password) : target.password_hash;

          if (target.role === 'super_admin' && !isActive) {
            sendJson(res, 400, { error: 'Cannot deactivate the Super Admin account.' }, secHeaders);
            return;
          }

          const { rows } = await pool.query(
            `UPDATE admin_accounts
             SET assigned_function = $1, privileges = $2::jsonb, is_active = $3, password_hash = $4
             WHERE id = $5
             RETURNING id, username, full_name, role, assigned_function, privileges, is_active, created_by, created_at`,
            [assignedFunction, JSON.stringify(privileges), isActive, passwordHash, targetId]
          );
          await recordAuditLog(adminAccount.username, 'update_admin', 'admin_account', String(targetId), { assignedFunction, isActive, privileges }, req);
          sendJson(res, 200, { admin: rows[0] }, secHeaders);
          return;
        }

        if (req.method === 'DELETE' && /^\/api\/admin\/admins\/\d+$/.test(url.pathname)) {
          if (adminAccount.role !== 'super_admin') {
            sendJson(res, 403, { error: 'Super Admin role required to delete admin accounts.' }, secHeaders);
            return;
          }
          const targetId = Number(url.pathname.split('/').pop());
          const { rows: existingRows } = await pool.query('SELECT id, role, username FROM admin_accounts WHERE id = $1', [targetId]);
          if (!existingRows.length) {
            sendJson(res, 404, { error: 'Admin account not found.' }, secHeaders);
            return;
          }
          if (existingRows[0].role === 'super_admin' || existingRows[0].username === adminAccount.username) {
            sendJson(res, 400, { error: 'Cannot delete a Super Admin or your own active account.' }, secHeaders);
            return;
          }
          await pool.query('DELETE FROM admin_accounts WHERE id = $1', [targetId]);
          await recordAuditLog(adminAccount.username, 'delete_admin', 'admin_account', String(targetId), { deletedUsername: existingRows[0].username }, req);
          sendJson(res, 200, { deleted: targetId }, secHeaders);
          return;
        }

        if (req.method === 'GET' && url.pathname === '/api/admin/audit-logs') {
          if (adminAccount.role !== 'super_admin') {
            sendJson(res, 403, { error: 'Super Admin role required to view audit logs.' }, secHeaders);
            return;
          }
          const { rows } = await pool.query(
            'SELECT * FROM admin_audit_logs ORDER BY id DESC LIMIT 50'
          );
          sendJson(res, 200, { logs: rows }, secHeaders);
          return;
        }

        if (req.method === 'GET' && url.pathname === '/api/admin/health') {
          const { rows } = await pool.query('SELECT current_database() AS db, version() AS pg_version');
          sendJson(
            res,
            200,
            {
              status: 'ok',
              service: 'tx-limited-admin',
              engine: 'postgresql',
              database: rows[0].db,
              pgVersion: rows[0].pg_version.split(',')[0],
              timestamp: new Date().toISOString(),
            },
            secHeaders
          );
          return;
        }

        if (req.method === 'GET' && url.pathname === '/api/admin/divisions') {
          const { rows } = await pool.query('SELECT slug, sys_name, sys_status FROM divisions');
          sendJson(res, 200, { divisions: rows }, secHeaders);
          return;
        }

        if (req.method === 'GET' && url.pathname === '/api/admin/summary') {
          const [
            usersCountRes,
            farmsRes,
            obsCountRes,
            satCountRes,
            histCountRes,
            inqCountRes,
            telCountRes,
            depCountRes,
            divCountRes,
          ] = await Promise.all([
            pool.query('SELECT COUNT(*)::int AS count FROM users'),
            pool.query('SELECT id, area_hectares FROM farms ORDER BY id ASC'),
            pool.query("SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status != 'resolved')::int AS open_count FROM farm_observations"),
            pool.query('SELECT COUNT(*)::int AS count FROM satellite_imagery_history'),
            pool.query('SELECT COUNT(*)::int AS count FROM field_historical_records'),
            pool.query('SELECT COUNT(*)::int AS count FROM inquiries'),
            pool.query('SELECT COUNT(*)::int AS count FROM telemetry_logs'),
            pool.query('SELECT COUNT(*)::int AS count FROM deployments'),
            pool.query('SELECT COUNT(*)::int AS count FROM divisions'),
          ]);

          const farms = farmsRes.rows;
          const total_farmland_hectares = Number(
            farms.reduce((sum, f) => sum + Number(f.area_hectares || 0), 0).toFixed(2)
          );

          let accurate_predictions = 0;
          let confidenceSum = 0;
          let total_estimated_yield_tons = 0;

          if (farms.length > 0) {
            const evals = await Promise.all(
              farms.map(async (f) => {
                const [ai, rec] = await Promise.all([
                  predictHealthForFarm(pool, f.id),
                  recommendCropForFarm(pool, f.id),
                ]);
                return { ai, rec };
              })
            );
            for (const { ai, rec } of evals) {
              const conf = Number(rec?.confidence_score ?? 75);
              confidenceSum += conf;
              if (conf >= 70 && (ai?.predicted_health_score ?? 0) >= 50) {
                accurate_predictions += 1;
              }
              total_estimated_yield_tons += Number(ai?.yield_detection?.estimated_total_tons || 0);
            }
          }

          const prediction_accuracy_pct = farms.length ? Math.round(confidenceSum / farms.length) : 0;

          sendJson(
            res,
            200,
            {
              total_users: usersCountRes.rows[0].count,
              total_farms: farms.length,
              total_farmland_hectares,
              total_predictions: farms.length,
              accurate_predictions,
              prediction_accuracy_pct,
              total_estimated_yield_tons: Number(total_estimated_yield_tons.toFixed(2)),
              total_observations: obsCountRes.rows[0].total,
              open_observations: obsCountRes.rows[0].open_count,
              total_satellite_passes: satCountRes.rows[0].count,
              total_historical_records: histCountRes.rows[0].count,
              total_inquiries: inqCountRes.rows[0].count,
              total_telemetry: telCountRes.rows[0].count,
              total_deployments: depCountRes.rows[0].count,
              total_divisions: divCountRes.rows[0].count,
            },
            secHeaders
          );
          return;
        }

        if (req.method === 'GET' && url.pathname === '/api/admin/inquiries') {
          const { rows } = await pool.query('SELECT * FROM inquiries ORDER BY id DESC LIMIT 50');
          sendJson(res, 200, { inquiries: rows }, secHeaders);
          return;
        }

        if (req.method === 'DELETE' && url.pathname.startsWith('/api/admin/inquiries/')) {
          if (!hasPrivilege('manage_inquiries')) {
            sendJson(res, 403, { error: 'Privilege manage_inquiries required.' }, secHeaders);
            return;
          }
          const id = Number(url.pathname.split('/').pop());
          if (!Number.isInteger(id) || id <= 0) {
            sendJson(res, 400, { error: 'Invalid inquiry ID.' }, secHeaders);
            return;
          }
          const { rowCount } = await pool.query('DELETE FROM inquiries WHERE id = $1', [id]);
          if (rowCount === 0) {
            sendJson(res, 404, { error: 'Inquiry not found.' }, secHeaders);
            return;
          }
          await recordAuditLog(adminAccount.username, 'delete_inquiry', 'inquiry', String(id), {}, req);
          sendJson(res, 200, { deleted: id }, secHeaders);
          return;
        }

        if (req.method === 'GET' && url.pathname === '/api/admin/farms') {
          const { rows } = await pool.query('SELECT * FROM farms ORDER BY id DESC LIMIT 50');
          sendJson(res, 200, { farms: rows.map((f) => ({ ...f, id_number: maskIdNumber(f.id_number) })) }, secHeaders);
          return;
        }

        async function enrichUsersWithAllData(users) {
          if (!users.length) return [];
          const [allFarmsRes, allObsRes, allInqRes] = await Promise.all([
            pool.query('SELECT * FROM farms ORDER BY id DESC'),
            pool.query('SELECT * FROM farm_observations ORDER BY status ASC, id DESC'),
            pool.query('SELECT * FROM inquiries ORDER BY id DESC'),
          ]);
          const allFarms = allFarmsRes.rows;
          const allObs = allObsRes.rows;
          const allInq = allInqRes.rows;

          return Promise.all(
            users.map(async (u) => {
              const uPhone = String(u.phone_number || '').trim();
              const uName = String(u.full_name || '').trim().toLowerCase();
              const uEmail = String(u.email || '').trim().toLowerCase();

              const userFarms = allFarms.filter(
                (f) =>
                  (uPhone && (f.phone_number === uPhone || f.contact === uPhone)) ||
                  (uName && String(f.farmer_name || '').trim().toLowerCase() === uName)
              );

              const farmIds = new Set(userFarms.map((f) => f.id));
              const userObservations = allObs.filter((o) => farmIds.has(o.farm_id));
              const userInquiries = allInq.filter(
                (i) =>
                  (uEmail && String(i.email || '').trim().toLowerCase() === uEmail) ||
                  (uName && String(i.name || '').trim().toLowerCase() === uName)
              );

              const userAiReports = await Promise.all(
                userFarms.map(async (f) => {
                  const [aiHealth, cropRec] = await Promise.all([
                    predictHealthForFarm(pool, f.id),
                    recommendCropForFarm(pool, f.id),
                  ]);
                  return {
                    farm_id: f.id,
                    farm_name: f.farm_name,
                    crop_type: f.crop_type,
                    area_hectares: Number(f.area_hectares),
                    plan_tier: f.plan_tier,
                    ai_health: aiHealth,
                    crop_recommendation: cropRec,
                  };
                })
              );

              const total_user_hectares = Number(
                userFarms.reduce((sum, f) => sum + Number(f.area_hectares || 0), 0).toFixed(2)
              );
              const total_user_yield_tons = Number(
                userAiReports
                  .reduce((sum, r) => sum + Number(r.ai_health?.yield_detection?.estimated_total_tons || 0), 0)
                  .toFixed(2)
              );

              return {
                ...u,
                id_number: maskIdNumber(u.id_number),
                total_user_hectares,
                total_user_yield_tons,
                farms: userFarms.map((f) => ({ ...f, id_number: maskIdNumber(f.id_number) })),
                observations: userObservations,
                inquiries: userInquiries,
                ai_reports: userAiReports,
              };
            })
          );
        }

        if (req.method === 'GET' && url.pathname === '/api/admin/users') {
          if (!hasPrivilege('view_overview')) {
            sendJson(res, 403, { error: 'Privilege view_overview required.' }, secHeaders);
            return;
          }
          const { rows } = await pool.query('SELECT * FROM users ORDER BY id DESC LIMIT 100');
          const enrichedUsers = await enrichUsersWithAllData(rows);
          sendJson(res, 200, { users: enrichedUsers }, secHeaders);
          return;
        }

        if (req.method === 'GET' && /^\/api\/admin\/sectors\/[a-zA-Z0-9_-]+$/.test(url.pathname)) {
          const rawSector = url.pathname.split('/')[4];
          const sectorMap = {
            agriculture: { slug: 'agriculture', name: 'farmS', priv: 'view_farms' },
            farms: { slug: 'agriculture', name: 'farmS', priv: 'view_farms' },
            logistics: { slug: 'logistics', name: 'Tlog', priv: 'view_mining' },
            tlog: { slug: 'logistics', name: 'Tlog', priv: 'view_mining' },
            mining: { slug: 'logistics', name: 'Tlog', priv: 'view_mining' },
            vmines: { slug: 'logistics', name: 'Tlog', priv: 'view_mining' },
            biotech: { slug: 'biotech', name: 'Biotx', priv: 'view_biotech' },
            biotx: { slug: 'biotech', name: 'Biotx', priv: 'view_biotech' },
            aiml: { slug: 'aiml', name: 'techx', priv: 'view_aiml' },
            techx: { slug: 'aiml', name: 'techx', priv: 'view_aiml' },
          };
          const target = sectorMap[rawSector.toLowerCase()];
          if (!target) {
            sendJson(res, 404, { error: 'Unknown sector.' }, secHeaders);
            return;
          }
          if (!hasPrivilege(target.priv)) {
            sendJson(res, 403, { error: `Privilege ${target.priv} required to access ${target.name}.` }, secHeaders);
            return;
          }

          const [divRes, usersRes, inqRes, telRes, depRes] = await Promise.all([
            pool.query('SELECT * FROM divisions WHERE slug = $1', [target.slug]),
            pool.query(
              'SELECT * FROM users WHERE selected_services @> $1::jsonb ORDER BY id DESC LIMIT 100',
              [JSON.stringify([target.name])]
            ),
            pool.query(
              'SELECT * FROM inquiries WHERE LOWER(division) = LOWER($1) ORDER BY id DESC LIMIT 100',
              [target.name]
            ),
            pool.query(
              'SELECT * FROM telemetry_logs WHERE division = $1 ORDER BY id DESC LIMIT 50',
              [target.slug]
            ),
            pool.query(
              'SELECT * FROM deployments WHERE division_slug = $1 OR LOWER(sector) = LOWER($2) ORDER BY id ASC',
              [target.slug, target.name]
            ),
          ]);

          let farms = [];
          let observations = [];
          let historical_records = [];
          let satellite_imagery = [];
          let farm_ai_reports = [];

          if (target.slug === 'agriculture') {
            const [farmsRes, obsRes, histRes, satRes] = await Promise.all([
              pool.query('SELECT * FROM farms ORDER BY id DESC LIMIT 100'),
              pool.query(
                `SELECT o.*, f.farm_name
                 FROM farm_observations o
                 LEFT JOIN farms f ON f.id = o.farm_id
                 ORDER BY o.status ASC, o.id DESC LIMIT 100`
              ),
              pool.query('SELECT * FROM field_historical_records ORDER BY id ASC LIMIT 100'),
              pool.query('SELECT * FROM satellite_imagery_history ORDER BY captured_at DESC LIMIT 100'),
            ]);
            farms = farmsRes.rows;
            observations = obsRes.rows;
            historical_records = histRes.rows;
            satellite_imagery = satRes.rows;

            farm_ai_reports = await Promise.all(
              farms.map(async (f) => {
                const [aiHealth, cropRec] = await Promise.all([
                  predictHealthForFarm(pool, f.id),
                  recommendCropForFarm(pool, f.id),
                ]);
                return {
                  farm_id: f.id,
                  farm_name: f.farm_name,
                  farmer_name: f.farmer_name,
                  location: f.location,
                  crop_type: f.crop_type,
                  area_hectares: Number(f.area_hectares),
                  plan_tier: f.plan_tier,
                  ai_health: aiHealth,
                  crop_recommendation: cropRec,
                };
              })
            );
          }

          let tlog_dispatches = [];
          if (target.slug === 'logistics') {
            const tlogRes = await pool.query('SELECT * FROM tlog_dispatches ORDER BY id DESC LIMIT 50');
            tlog_dispatches = tlogRes.rows;
          }

          let sector_admins = [];
          if (adminAccount.role === 'super_admin') {
            const admRes = await pool.query(
              `SELECT id, username, full_name, role, assigned_function, privileges, is_active, created_by, created_at
               FROM admin_accounts
               ORDER BY CASE WHEN role = 'super_admin' THEN 0 ELSE 1 END, id ASC`
            );
            sector_admins = admRes.rows;
          }

          sendJson(
            res,
            200,
            {
              sector: {
                name: target.name,
                slug: target.slug,
                division: divRes.rows[0] || null,
              },
              counts: {
                users: usersRes.rows.length,
                inquiries: inqRes.rows.length,
                telemetry_logs: telRes.rows.length,
                deployments: depRes.rows.length,
                farms: farms.length,
                observations: observations.length,
                historical_records: historical_records.length,
                satellite_imagery: satellite_imagery.length,
                ai_reports: farm_ai_reports.length,
                tlog_dispatches: tlog_dispatches.length,
              },
              users: await enrichUsersWithAllData(usersRes.rows),
              inquiries: inqRes.rows,
              telemetry_logs: telRes.rows,
              deployments: depRes.rows,
              farms: farms.map((f) => ({ ...f, id_number: maskIdNumber(f.id_number) })),
              observations,
              historical_records,
              satellite_imagery,
              farm_ai_reports,
              tlog_dispatches,
              sector_admins,
            },
            secHeaders
          );
          return;
        }

        if (req.method === 'GET' && url.pathname === '/api/admin/telemetry') {
          const { rows } = await pool.query('SELECT * FROM telemetry_logs ORDER BY id DESC LIMIT 20');
          sendJson(res, 200, { logs: rows }, secHeaders);
          return;
        }

        if (req.method === 'POST' && url.pathname === '/api/admin/telemetry') {
          if (!hasPrivilege('push_telemetry')) {
            sendJson(res, 403, { error: 'Privilege push_telemetry required.' }, secHeaders);
            return;
          }
          const body = await readJsonBody(req);
          const nodeId = String(body.node_id || '').trim();
          const division = String(body.division || '').trim();
          const metricName = String(body.metric_name || '').trim();
          const metricValue = String(body.metric_value || '').trim();

          if (!nodeId || !division || !metricName || !metricValue) {
            sendJson(res, 400, { error: 'All telemetry fields are required.' }, secHeaders);
            return;
          }
          const { rows } = await pool.query(
            `INSERT INTO telemetry_logs (node_id, division, metric_name, metric_value)
             VALUES ($1, $2, $3, $4) RETURNING *`,
            [nodeId, division, metricName, metricValue]
          );
          await recordAuditLog(adminAccount.username, 'push_telemetry', 'telemetry_log', String(rows[0].id), { nodeId, division, metricName }, req);
          sendJson(res, 201, rows[0], secHeaders);
          return;
        }
      }

      sendJson(res, 404, { error: 'Not found' }, secHeaders);
      return;
    }

    /* ======================================================================
       PUBLIC ROOT DOMAIN ROUTING (localhost / PUBLIC_DOMAIN)
       ====================================================================== */
    // Strict 404 for any /admin* or /api/admin* path on public domain
    if (
      url.pathname === '/admin' ||
      url.pathname.startsWith('/admin/') ||
      url.pathname === '/admin.html' ||
      url.pathname === '/admin.js' ||
      url.pathname.startsWith('/api/admin')
    ) {
      sendJson(res, 404, { error: 'Not found' }, secHeaders);
      return;
    }

    if (PUBLIC_HOMEPAGE_ONLY) {
      const pubCookies = parseCookies(req.headers.cookie || '');
      const pubAdminSession = verifySessionToken(pubCookies.tx_admin_session);
      let isAdminUser = false;
      if (pubAdminSession) {
        const { rows: admCheck } = await pool.query(
          'SELECT id FROM admin_accounts WHERE username = $1 AND is_active = true',
          [pubAdminSession.user]
        );
        isAdminUser = admCheck.length > 0;
      }

      if (!isAdminUser) {
        const match = url.pathname.match(/^\/(farms|tlog|vmines|biotx|techx|register)(\.html)?$/);
        if (match) {
          const sectorNames = {
            farms: 'farmS',
            tlog: 'Tlog',
            vmines: 'Tlog',
            biotx: 'Biotx',
            techx: 'techx',
            register: 'TX Registration',
          };
          const label = sectorNames[match[1]] || 'TX Sector';
          const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>TX — ${label} Coming Soon</title>
  <link rel="icon" type="image/svg+xml" href="/assets/ton618.svg" />
  <link rel="stylesheet" href="/index.css" />
</head>
<body>
  <header class="site-header">
    <div class="container header-inner">
      <a href="/" class="brand-mark" aria-label="TX Home">
        <span>TX</span>
      </a>
      <a href="/" class="btn btn--secondary" style="padding: 0.5rem 1rem; font-size: 0.85rem;">&larr; Back to Home</a>
    </div>
  </header>
  <main style="padding-block: clamp(4rem, 10vw, 7rem);">
    <div class="container">
      <div class="hub-card" style="max-width: 640px; margin-inline: auto; text-align: center; padding: clamp(2rem, 4vw, 3.25rem);">
        <span class="eyebrow">TX // ${label}</span>
        <h1 class="section-title" style="margin-top: 0.5rem;">Coming Soon</h1>
        <p style="color: var(--ink-secondary); font-size: 1rem; line-height: 1.65; margin-top: 0.75rem;">
          <strong>${label}</strong> is currently in private operations and will be opening to the public soon.
        </p>
        <div style="margin-top: 1.5rem;">
          <a href="/" class="btn btn--primary">&larr; Back to Home</a>
        </div>
      </div>
    </div>
  </main>
</body>
</html>`;
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...secHeaders });
          res.end(html);
          return;
        }
        if (url.pathname.startsWith('/api/') && url.pathname !== '/api/health' && url.pathname !== '/api/mobile/links') {
          sendJson(res, 403, { error: 'Admin access required. Public access is restricted to the homepage.' }, secHeaders);
          return;
        }
      }
    }

    // Public static files
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      await sendStaticFile(res, 'index.html', 200, secHeaders);
      return;
    }
    if (req.method === 'GET' && (url.pathname === '/register' || url.pathname === '/register.html')) {
      await sendStaticFile(res, 'register.html', 200, secHeaders);
      return;
    }
    if (req.method === 'GET' && /^\/vmines(\.html)?$/.test(url.pathname)) {
      res.writeHead(302, { Location: '/tlog', ...secHeaders });
      res.end();
      return;
    }
    if (req.method === 'GET' && /^\/(farms|tlog|biotx|techx)(\.html)?$/.test(url.pathname)) {
      const page = url.pathname.replace(/^\//, '').replace(/\.html$/, '') + '.html';
      await sendStaticFile(res, page, 200, secHeaders);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/index.css') {
      await sendStaticFile(res, 'index.css', 200, secHeaders);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/main.js') {
      await sendStaticFile(res, 'main.js', 200, secHeaders);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/cropAdvisor.js') {
      await sendStaticFile(res, 'cropAdvisor.js', 200, secHeaders);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/fieldNavigator.js') {
      await sendStaticFile(res, 'fieldNavigator.js', 200, secHeaders);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/hausaLocalization.js') {
      await sendStaticFile(res, 'hausaLocalization.js', 200, secHeaders);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/farmHealthAI.js') {
      await sendStaticFile(res, 'farmHealthAI.js', 200, secHeaders);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/sw.js') {
      await sendStaticFile(res, 'sw.js', 200, secHeaders);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/manifest.webmanifest') {
      await sendStaticFile(res, 'manifest.webmanifest', 200, secHeaders);
      return;
    }
    if (req.method === 'GET' && /^\/assets\/((farms|tlog|vmines|biotx|techx)\.jpg|ton618\.svg|ton618_sketch\.gif)$/.test(url.pathname)) {
      await sendStaticFile(res, url.pathname.slice(1), 200, secHeaders);
      return;
    }

    // Public APIs
    if (req.method === 'GET' && url.pathname === '/api/health') {
      const { rows } = await pool.query('SELECT current_database() AS db');
      sendJson(res, 200, { status: 'ok', service: 'tx-public', database: rows[0].db }, secHeaders);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/divisions') {
      const { rows } = await pool.query('SELECT * FROM divisions');
      const result = {};
      for (const r of rows) {
        result[r.slug] = {
          eyebrow: r.eyebrow,
          title: r.title,
          desc: r.description,
          bullets: r.bullets,
          sysName: r.sys_name,
          sysStatus: r.sys_status,
          kpis: r.kpis,
          stack: r.stack,
          leadRole: r.lead_role,
        };
      }
      sendJson(res, 200, result, secHeaders);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/deployments') {
      const { rows } = await pool.query('SELECT * FROM deployments ORDER BY id ASC');
      sendJson(res, 200, { deployments: rows }, secHeaders);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/farms/historical-records') {
      const { rows } = await pool.query('SELECT * FROM field_historical_records ORDER BY id ASC');
      sendJson(res, 200, { records: rows }, secHeaders);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/farms/satellite-history') {
      const { rows } = await pool.query('SELECT * FROM satellite_imagery_history ORDER BY captured_at ASC');
      sendJson(res, 200, { records: rows }, secHeaders);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/farms/satellite-sources') {
      sendJson(res, 200, {
        basemaps: getSatelliteBasemapCatalog(),
        stac_provider: {
          name: 'Element84 Earth Search',
          collection: 'sentinel-2-l2a',
          resolution: '10m multispectral',
          free: true,
          apiKeyRequired: false,
        },
      }, secHeaders);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/farms/satellite-scenes') {
      const lat = Number(url.searchParams.get('lat') ?? 11.98);
      const lng = Number(url.searchParams.get('lng') ?? 8.52);
      const cloudMax = Number(url.searchParams.get('cloudMax') ?? 35);
      const limit = Number(url.searchParams.get('limit') ?? 6);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        sendJson(res, 400, { error: 'Valid numeric lat and lng query parameters are required.' }, secHeaders);
        return;
      }
      const data = await fetchSentinel2Scenes({ lat, lng, cloudMax, limit });
      sendJson(res, 200, data, secHeaders);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/farms/satellite-sync-status') {
      sendJson(res, 200, getSatelliteSyncStatus(), secHeaders);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/farms/satellite-sync') {
      const result = await syncSatelliteAndCoEngines(pool);
      sendJson(res, 200, result, secHeaders);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/farms/predict-health') {
      const body = await readJsonBody(req);
      const coordinates = Array.isArray(body.coordinates) ? body.coordinates : [];
      if (coordinates.length < 3) {
        sendJson(res, 400, { error: 'At least 3 GPS coordinates are required.' }, secHeaders);
        return;
      }
      const prediction = await predictHealthForPolygon(pool, coordinates, body.weather || {}, body.crop_type || 'Maize');
      sendJson(res, 200, prediction, secHeaders);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/farms/ai-recommendations') {
      const body = await readJsonBody(req);
      const coordinates = Array.isArray(body.coordinates) ? body.coordinates : [];
      if (coordinates.length < 3) {
        sendJson(res, 400, { error: 'At least 3 GPS coordinates are required.' }, secHeaders);
        return;
      }
      const recommendations = await recommendFromAIForPolygon(
        pool,
        coordinates,
        body.weather || {},
        body.crop_type || 'Maize'
      );
      sendJson(res, 200, recommendations, secHeaders);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/farms/recommend-crop') {
      const body = await readJsonBody(req);
      const coordinates = Array.isArray(body.coordinates) ? body.coordinates : [];
      if (coordinates.length < 3) {
        sendJson(res, 400, { error: 'At least 3 GPS coordinates are required.' }, secHeaders);
        return;
      }
      const recommendation = await recommendCropForPolygon(pool, coordinates, body.current_conditions || {});
      sendJson(res, 200, recommendation, secHeaders);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/users/register') {
      const body = await readJsonBody(req);
      const fullName = String(body.full_name || '').trim();
      const phoneNumber = String(body.phone_number || '').trim();
      const email = String(body.email || '').trim();
      const location = String(body.location || '').trim();
      const idType = String(body.id_type || 'NIN').trim();
      const idNumber = String(body.id_number || '').trim();
      const allowedServices = ['farmS', 'Tlog', 'Biotx', 'techx'];
      const selectedServices = Array.isArray(body.selected_services)
        ? body.selected_services.filter((s) => allowedServices.includes(s))
        : [];

      if (!fullName || !phoneNumber || !location || !idNumber || selectedServices.length === 0) {
        sendJson(
          res,
          400,
          { error: 'Full name, phone number, location, verifiable ID, and at least one selected service are required.' },
          secHeaders
        );
        return;
      }

      const rl = checkRateLimit(`pub-reg:${getClientIp(req)}`, 30, 5 * 60 * 1000);
      if (!rl.allowed) {
        sendJson(res, 429, { error: 'Too many registration requests.' }, { ...secHeaders, 'Retry-After': String(rl.retryAfterSec) });
        return;
      }

      const langInfo = detectNigerianLanguage(location);
      const preferredLanguage = body.preferred_language || 'en';
      const encryptedId = encryptSensitiveField(idNumber);

      const { rows } = await pool.query(
        `INSERT INTO users (full_name, phone_number, email, location, id_type, id_number, id_verification_status, selected_services, hausa_dialect, preferred_language)
         VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7::jsonb, $8, $9)
         RETURNING id, full_name, phone_number, email, location, id_type, id_verification_status, selected_services, hausa_dialect, preferred_language, created_at`,
        [fullName, phoneNumber, email, location, idType, encryptedId, JSON.stringify(selectedServices), langInfo.dialect || '', preferredLanguage]
      );
      sendJson(res, 201, { user: rows[0], language_detection: langInfo, status: 'registered' }, secHeaders);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/farms') {
      // Public farm list includes coordinates for offline navigation/analysis, excludes private farmer contact PII
      const { rows } = await pool.query(
        'SELECT id, farm_name, crop_type, plan_tier, coordinates, area_hectares FROM farms ORDER BY id DESC LIMIT 50'
      );
      sendJson(res, 200, { farms: rows }, secHeaders);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/farms') {
      const rl = checkRateLimit(`pub-farm:${getClientIp(req)}`, 30, 5 * 60 * 1000);
      if (!rl.allowed) {
        sendJson(res, 429, { error: 'Too many farm registration requests.' }, { ...secHeaders, 'Retry-After': String(rl.retryAfterSec) });
        return;
      }

      const body = await readJsonBody(req);
      const farmerName = String(body.farmer_name || '').trim();
      const phoneNumber = String(body.phone_number || body.contact || '').trim();
      const email = String(body.email || '').trim();
      const location = String(body.location || '').trim();
      const idType = String(body.id_type || 'NIN').trim();
      const idNumber = String(body.id_number || '').trim();
      const farmName = String(body.farm_name || '').trim();
      const cropType = String(body.crop_type || '').trim();
      const planTier = ['free', 'pro', 'enterprise'].includes(body.plan_tier) ? body.plan_tier : 'free';
      const coordinates = Array.isArray(body.coordinates) ? body.coordinates : [];
      const areaHectares = Number(body.area_hectares || 0);

      if (!farmerName || !phoneNumber || !location || !idNumber || !farmName || !cropType || coordinates.length < 3 || areaHectares <= 0) {
        sendJson(
          res,
          400,
          { error: 'Farmer name, phone number, location, verifiable ID (NIN/ID), farm name, and at least 3 GPS coordinates are required.' },
          secHeaders
        );
        return;
      }

      const langInfo = detectNigerianLanguage(location);
      const preferredLanguage = body.preferred_language || 'en';
      const encryptedId = encryptSensitiveField(idNumber);

      const { rows } = await pool.query(
        `INSERT INTO farms (farmer_name, contact, phone_number, email, location, id_type, id_number, id_verification_status, farm_name, crop_type, plan_tier, coordinates, area_hectares, hausa_dialect, preferred_language)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', $8, $9, $10, $11::jsonb, $12, $13, $14)
         RETURNING id, farm_name, crop_type, plan_tier, phone_number, email, location, id_type, id_verification_status, hausa_dialect, preferred_language, coordinates, area_hectares`,
        [farmerName, phoneNumber, phoneNumber, email, location, idType, encryptedId, farmName, cropType, planTier, JSON.stringify(coordinates), areaHectares, langInfo.dialect || '', preferredLanguage]
      );
      runUnifiedAIEngineForFarm(pool, rows[0].id).catch(() => {});
      const alerts = await sendFarmServiceAlerts(pool, {
        farm: rows[0],
        eventType: 'farm_registered',
        title: 'Farm Registered & AI Monitoring Active',
        summary: `${farmName} (${areaHectares} ha, ${cropType}) is now monitored by farmS satellite & weather alerts.`,
      });
      sendJson(res, 201, { farm: rows[0], language_detection: langInfo, alerts, status: 'registered' }, secHeaders);
      return;
    }

    if (req.method === 'GET' && /^\/api\/farms\/\d+\/crop-recommendation$/.test(url.pathname)) {
      const farmId = Number(url.pathname.split('/')[3]);
      const rec = await recommendCropForFarm(pool, farmId);
      if (!rec) {
        sendJson(res, 404, { error: 'Farm not found.' }, secHeaders);
        return;
      }
      sendJson(res, 200, rec, secHeaders);
      return;
    }

    if (req.method === 'GET' && /^\/api\/farms\/\d+\/observations$/.test(url.pathname)) {
      const farmId = Number(url.pathname.split('/')[3]);
      const { rows } = await pool.query(
        'SELECT * FROM farm_observations WHERE farm_id = $1 ORDER BY status ASC, id DESC',
        [farmId]
      );
      sendJson(res, 200, { observations: rows }, secHeaders);
      return;
    }

    if (req.method === 'POST' && /^\/api\/farms\/\d+\/observations$/.test(url.pathname)) {
      const farmId = Number(url.pathname.split('/')[3]);
      const body = await readJsonBody(req);
      const title = String(body.title || '').trim();
      const obsType = String(body.observation_type || 'general').trim();
      const severity = ['low', 'medium', 'high'].includes(body.severity) ? body.severity : 'medium';
      const notes = String(body.notes || '').trim();
      const lat = Number(body.lat);
      const lng = Number(body.lng);

      if (!title || Number.isNaN(lat) || Number.isNaN(lng)) {
        sendJson(res, 400, { error: 'title, lat, and lng are required.' }, secHeaders);
        return;
      }

      const { rows } = await pool.query(
        `INSERT INTO farm_observations (farm_id, title, observation_type, severity, notes, lat, lng)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [farmId, title, obsType, severity, notes, lat, lng]
      );
      runUnifiedAIEngineForFarm(pool, farmId).catch(() => {});
      const { rows: fRows } = await pool.query('SELECT * FROM farms WHERE id = $1', [farmId]);
      const alerts = fRows.length
        ? await sendFarmServiceAlerts(pool, {
            farm: fRows[0],
            eventType: 'observation_created',
            title: `Field Observation (${severity.toUpperCase()}): ${title}`,
            summary: notes || `New ${obsType} alert logged at (${lat.toFixed(4)}, ${lng.toFixed(4)}).`,
          })
        : null;
      sendJson(res, 201, { observation: rows[0], alerts }, secHeaders);
      return;
    }

    if (req.method === 'POST' && /^\/api\/farms\/\d+\/observations\/\d+\/resolve$/.test(url.pathname)) {
      const parts = url.pathname.split('/');
      const farmId = Number(parts[3]);
      const obsId = Number(parts[5]);
      const { rows } = await pool.query(
        `UPDATE farm_observations SET status = 'resolved' WHERE id = $1 AND farm_id = $2 RETURNING *`,
        [obsId, farmId]
      );
      if (!rows.length) {
        sendJson(res, 404, { error: 'Observation not found.' }, secHeaders);
        return;
      }
      runUnifiedAIEngineForFarm(pool, farmId).catch(() => {});
      const { rows: fRows } = await pool.query('SELECT * FROM farms WHERE id = $1', [farmId]);
      const alerts = fRows.length
        ? await sendFarmServiceAlerts(pool, {
            farm: fRows[0],
            eventType: 'observation_resolved',
            title: `Observation Resolved: ${rows[0].title}`,
            summary: `Issue "${rows[0].title}" marked resolved on ${fRows[0].farm_name}.`,
          })
        : null;
      sendJson(res, 200, { observation: rows[0], alerts }, secHeaders);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/ai/config') {
      sendJson(res, 200, { config: getAIConfig(), satellite_sync: getSatelliteSyncStatus() }, secHeaders);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/mobile/links') {
      sendJson(
        res,
        200,
        {
          google_play_url: process.env.GOOGLE_PLAY_URL || '',
          app_store_url: process.env.APP_STORE_URL || '',
          pwa_manifest: '/manifest.webmanifest',
        },
        secHeaders
      );
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/farms/alerts') {
      const { rows } = await pool.query(
        "SELECT * FROM notification_logs WHERE sector = 'farmS' ORDER BY id DESC LIMIT 30"
      );
      sendJson(res, 200, { alerts: rows }, secHeaders);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/tlog/otp/send') {
      const body = await readJsonBody(req);
      try {
        const result = await generateAndSendTlogOtp(pool, {
          phone_number: body.phone_number,
          email: body.email,
        });
        sendJson(res, 200, result, secHeaders);
      } catch (e) {
        sendJson(res, 400, { error: e.message }, secHeaders);
      }
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/tlog/otp/verify') {
      const body = await readJsonBody(req);
      const result = await verifyTlogOtp(pool, {
        phone_number: body.phone_number,
        email: body.email,
        otp: body.otp,
      });
      sendJson(res, result.verified ? 200 : 400, result, secHeaders);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/tlog/dispatches') {
      const { rows } = await pool.query('SELECT * FROM tlog_dispatches ORDER BY id DESC LIMIT 50');
      sendJson(res, 200, { dispatches: rows }, secHeaders);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/tlog/quote') {
      const body = await readJsonBody(req);
      const quote = calculateTRideQuote({
        pickupLat: body.pickup_lat,
        pickupLng: body.pickup_lng,
        dropoffLat: body.dropoff_lat,
        dropoffLng: body.dropoff_lng,
        rideType: body.ride_type,
      });
      sendJson(res, 200, quote, secHeaders);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/tlog/dispatches') {
      const body = await readJsonBody(req);
      const riderName = String(body.rider_name || '').trim();
      const phoneNumber = String(body.phone_number || '').trim();
      const email = String(body.email || '').trim();
      const pickupLocation = String(body.pickup_location || '').trim();
      const dropoffLocation = String(body.dropoff_location || '').trim();
      const rideType = String(body.ride_type || 'tlog-passenger').trim();

      if (!riderName || !pickupLocation || !dropoffLocation) {
        sendJson(res, 400, { error: 'rider_name, pickup_location, and dropoff_location are required.' }, secHeaders);
        return;
      }

      let otpVerified = Boolean(body.otp_verified);
      if (!otpVerified && body.otp) {
        const v = await verifyTlogOtp(pool, { phone_number: phoneNumber, email, otp: body.otp });
        if (!v.verified) {
          sendJson(res, 400, { error: v.error || 'Invalid OTP.' }, secHeaders);
          return;
        }
        otpVerified = true;
      } else if (!otpVerified && (phoneNumber || email)) {
        const { rows: recentOtp } = await pool.query(
          `SELECT id FROM tlog_otps
           WHERE verified = true AND created_at > NOW() - INTERVAL '30 minutes'
             AND ((phone_number != '' AND phone_number = $1) OR (email != '' AND LOWER(email) = LOWER($2)))
           ORDER BY id DESC LIMIT 1`,
          [phoneNumber, email]
        );
        otpVerified = recentOtp.length > 0;
      }

      if (!otpVerified) {
        sendJson(res, 403, { error: 'OTP verification is required before dispatching Tlog.' }, secHeaders);
        return;
      }

      const pickupLat = Number.isFinite(Number(body.pickup_lat)) ? Number(body.pickup_lat) : 11.9964;
      const pickupLng = Number.isFinite(Number(body.pickup_lng)) ? Number(body.pickup_lng) : 8.5167;
      const dropoffLat = Number.isFinite(Number(body.dropoff_lat)) ? Number(body.dropoff_lat) : 12.0215;
      const dropoffLng = Number.isFinite(Number(body.dropoff_lng)) ? Number(body.dropoff_lng) : 8.5542;

      const quote = calculateTRideQuote({ pickupLat, pickupLng, dropoffLat, dropoffLng, rideType });
      const { rows: countRows } = await pool.query('SELECT COUNT(*)::int AS count FROM tlog_dispatches');
      const driver = assignTRideDriver(quote.ride_type, countRows[0].count);

      const { rows } = await pool.query(
        `INSERT INTO tlog_dispatches
          (ride_type, rider_name, phone_number, email, otp_verified, pickup_location, dropoff_location, pickup_lat, pickup_lng, dropoff_lat, dropoff_lng, distance_km, eta_minutes, estimated_fare_ngn, driver_name, vehicle_plate, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, 'dispatched')
         RETURNING *`,
        [
          quote.ride_type,
          riderName,
          phoneNumber,
          email,
          otpVerified,
          pickupLocation,
          dropoffLocation,
          pickupLat,
          pickupLng,
          dropoffLat,
          dropoffLng,
          quote.distance_km,
          quote.eta_minutes,
          quote.estimated_fare_ngn,
          driver.driver_name,
          driver.vehicle_plate,
        ]
      );
      sendJson(res, 201, { dispatch: rows[0], quote }, secHeaders);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/tlog/escrow/initialize') {
      const body = await readJsonBody(req);
      const dispatchId = Number(body.dispatch_id);
      if (!Number.isFinite(dispatchId)) {
        sendJson(res, 400, { error: 'dispatch_id is required.' }, secHeaders);
        return;
      }
      const { rows } = await pool.query('SELECT * FROM tlog_dispatches WHERE id = $1', [dispatchId]);
      if (!rows.length) {
        sendJson(res, 404, { error: 'Tlog dispatch not found.' }, secHeaders);
        return;
      }
      const init = await initializePaystackEscrow(pool, {
        dispatch: rows[0],
        email: body.email || rows[0].email,
        phone_number: body.phone_number || rows[0].phone_number,
        callbackUrl: body.callback_url || '',
      });
      sendJson(res, 200, init, secHeaders);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/tlog/escrow/verify') {
      const body = await readJsonBody(req);
      try {
        const result = await verifyPaystackEscrowAndSendReceipts(pool, { reference: body.reference });
        sendJson(res, 200, result, secHeaders);
      } catch (e) {
        sendJson(res, 400, { error: e.message }, secHeaders);
      }
      return;
    }

    if (req.method === 'POST' && /^\/api\/tlog\/dispatches\/\d+\/status$/.test(url.pathname)) {
      const dispatchId = Number(url.pathname.split('/')[4]);
      const body = await readJsonBody(req);
      const nextStatus = ['dispatched', 'en_route', 'completed'].includes(body.status) ? body.status : 'completed';
      const { rows } = await pool.query(
        'UPDATE tlog_dispatches SET status = $1 WHERE id = $2 RETURNING *',
        [nextStatus, dispatchId]
      );
      if (!rows.length) {
        sendJson(res, 404, { error: 'Tlog dispatch not found.' }, secHeaders);
        return;
      }
      const dispatch = rows[0];
      let releaseReceipts = null;
      if (nextStatus === 'completed' && dispatch.payment_status === 'escrow_held' && dispatch.escrow_ref) {
        await pool.query(
          "UPDATE tlog_escrow_transactions SET escrow_status = 'escrow_released' WHERE reference = $1",
          [dispatch.escrow_ref]
        );
        await pool.query("UPDATE tlog_dispatches SET payment_status = 'escrow_released' WHERE id = $1", [dispatch.id]);
        dispatch.payment_status = 'escrow_released';
        const [em, sm] = await Promise.all([
          sendEmailAlert({
            to: dispatch.email,
            subject: `[Tlog Escrow Released] Ref ${dispatch.escrow_ref}`,
            body: `Your Tlog delivery (${dispatch.pickup_location} -> ${dispatch.dropoff_location}) is completed.\nPaystack Escrow funds (₦${Number(dispatch.estimated_fare_ngn).toLocaleString()}) have been released to ${dispatch.driver_name}.`,
            sector: 'Tlog',
            eventType: 'escrow_released',
            pool,
          }),
          sendSmsAlert({
            to: dispatch.phone_number,
            message: `Tlog Delivery Complete: ₦${Number(dispatch.estimated_fare_ngn).toLocaleString()} escrow released (${dispatch.escrow_ref}).`,
            sector: 'Tlog',
            eventType: 'escrow_released',
            pool,
          }),
        ]);
        releaseReceipts = { email: em, sms: sm };
      }
      sendJson(res, 200, { dispatch, release_receipts: releaseReceipts }, secHeaders);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/ai/config') {
      const body = await readJsonBody(req);
      const updated = updateAIConfig(body);
      sendJson(res, 200, { config: updated }, secHeaders);
      return;
    }

    if (req.method === 'POST' && /^\/api\/farms\/\d+\/ai-sync$/.test(url.pathname)) {
      const farmId = Number(url.pathname.split('/')[3]);
      const synced = await runUnifiedAIEngineForFarm(pool, farmId);
      if (!synced) {
        sendJson(res, 404, { error: 'Farm not found.' }, secHeaders);
        return;
      }
      sendJson(res, 200, synced, secHeaders);
      return;
    }

    if (req.method === 'GET' && /^\/api\/farms\/\d+\/ai-health$/.test(url.pathname)) {
      const farmId = Number(url.pathname.split('/')[3]);
      const prediction = await predictHealthForFarm(pool, farmId);
      if (!prediction) {
        sendJson(res, 404, { error: 'Farm not found.' }, secHeaders);
        return;
      }
      sendJson(res, 200, prediction, secHeaders);
      return;
    }

    if (req.method === 'GET' && /^\/api\/farms\/\d+\/ai-recommendations$/.test(url.pathname)) {
      const farmId = Number(url.pathname.split('/')[3]);
      const rec = await recommendFromAIForFarm(pool, farmId);
      if (!rec) {
        sendJson(res, 404, { error: 'Farm not found.' }, secHeaders);
        return;
      }
      sendJson(res, 200, rec, secHeaders);
      return;
    }

    if (req.method === 'GET' && /^\/api\/farms\/\d+\/insights$/.test(url.pathname)) {
      const farmId = Number(url.pathname.split('/')[3]);
      const { rows } = await pool.query('SELECT * FROM farms WHERE id = $1', [farmId]);
      if (!rows.length) {
        sendJson(res, 404, { error: 'Farm not found.' }, secHeaders);
        return;
      }

      const farm = rows[0];
      const unified = await runUnifiedAIEngineForFarm(pool, farm.id);
      const centroid = unified.centroid;
      const weather = unified.weather;
      const aiHealthPrediction = unified.ai_health_prediction;
      const cropRecommendation = unified.crop_recommendation;
      const ndviVal = Number(aiHealthPrediction?.spectral_indices?.ndvi ?? 0.72).toFixed(2);
      const moisture = weather.soil_moisture_pct ?? 42;
      const isPaid = farm.plan_tier !== 'free';

      sendJson(
        res,
        200,
        {
          farm_id: farm.id,
          farm_name: farm.farm_name,
          crop_type: farm.crop_type,
          plan_tier: farm.plan_tier,
          area_hectares: Number(farm.area_hectares),
          centroid: { lat: Number(centroid.lat.toFixed(4)), lng: Number(centroid.lng.toFixed(4)) },
          weather,
          crop_health: {
            ndvi: Number(ndviVal),
            status: Number(ndviVal) >= 0.72 ? 'Healthy Canopy' : 'Moderate Moisture Stress',
            soil_moisture_pct: moisture,
            pest_risk: isPaid
              ? `Drought ${aiHealthPrediction?.risk_probabilities?.drought_stress_pct ?? 15}% · Pest ${aiHealthPrediction?.risk_probabilities?.pest_disease_pct ?? 12}%`
              : 'Upgrade to Pro for Pest Alerts',
            irrigation_advisory: isPaid
              ? `Apply ${Math.max(8, Math.round(28 - moisture * 0.4))} mm drip cycle in 48h`
              : 'Basic weekly advisory (Free Tier)',
            agronomist_note: isPaid
              ? `AI Engine (${unified.ai_config.model_version}) verified ${farm.crop_type} canopy at ${farm.area_hectares} ha.`
              : 'Upgrade to Pro Subscription for dedicated agronomist review & variable-rate maps.',
          },
          crop_recommendation: cropRecommendation,
          ai_health_prediction: aiHealthPrediction,
          ai_config: unified.ai_config,
          synced_observations_added: unified.synced_observations_added,
        },
        secHeaders
      );
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/inquiries') {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      const email = String(body.email || '').trim();
      const organization = String(body.organization || '').trim();
      const division = String(body.division || '').trim();
      const message = String(body.message || '').trim();

      if (!name || !email || !organization || !division || !message) {
        sendJson(res, 400, { error: 'All fields are required.' }, secHeaders);
        return;
      }

      const { rows } = await pool.query(
        `INSERT INTO inquiries (name, email, organization, division, message)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, name, division, created_at`,
        [name, email, organization, division, message]
      );
      sendJson(res, 201, { ...rows[0], status: 'logged' }, secHeaders);
      return;
    }

    sendJson(res, 404, { error: 'Not found' }, secHeaders);
  } catch (err) {
    sendJson(res, 500, { error: err.message || 'Internal server error' }, secHeaders);
  }
});

await initDatabase();
startSatelliteSyncScheduler(pool, {
  intervalMs: Number(process.env.SAT_SYNC_INTERVAL_MS || DEFAULT_SYNC_INTERVAL_MS),
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`TX Host-Routed Server running on port ${PORT}`);
  console.log(`  Public site: http://${PUBLIC_DOMAIN}:${PORT}`);
  console.log(`  Admin console: http://${ADMIN_DOMAIN}:${PORT}`);
});
