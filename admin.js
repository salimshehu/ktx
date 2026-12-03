const API_BASE = '/api/admin';

let activeSectorSlug = null;

document.addEventListener('DOMContentLoaded', async () => {
  await loadPublicConfig();
  await checkSession();

  document.getElementById('admin-login-box')?.addEventListener('submit', handleLogin);
  document.getElementById('logout-btn')?.addEventListener('click', handleLogout);
  document.getElementById('refresh-admin-btn')?.addEventListener('click', async () => {
    if (activeSectorSlug) await enterSector(activeSectorSlug);
    else await loadDashboard();
  });
  document.getElementById('back-to-sectors-btn')?.addEventListener('click', showSectorHub);
  document.getElementById('sec-telemetry-form')?.addEventListener('submit', handleSectorTelemetrySubmit);

  document.querySelectorAll('[data-enter-sector]').forEach((btn) => {
    btn.addEventListener('click', () => enterSector(btn.dataset.enterSector));
  });
});

async function loadPublicConfig() {
  try {
    const res = await fetch(`${API_BASE}/config`);
    if (res.ok) {
      const cfg = await res.json();
      const link = document.getElementById('back-to-site-btn');
      if (link && cfg.publicUrl) link.href = cfg.publicUrl;
    }
  } catch {
    // ignore
  }
}

async function checkSession() {
  try {
    const res = await fetch(`${API_BASE}/session`, { credentials: 'same-origin' });
    if (res.ok) {
      showDashboard();
      await loadDashboard();
      return;
    }
  } catch {
    // ignore
  }
  showLogin();
}

function showLogin() {
  activeSectorSlug = null;
  document.getElementById('admin-login-box').style.display = 'grid';
  document.getElementById('admin-dashboard').style.display = 'none';
  document.getElementById('logout-btn').style.display = 'none';
  document.getElementById('refresh-admin-btn').style.display = 'none';
}

function showDashboard() {
  document.getElementById('admin-login-box').style.display = 'none';
  document.getElementById('admin-dashboard').style.display = 'block';
  document.getElementById('logout-btn').style.display = 'inline-flex';
  document.getElementById('refresh-admin-btn').style.display = 'inline-flex';
}

function showSectorHub() {
  activeSectorSlug = null;
  document.getElementById('admin-overview-view').style.display = 'block';
  document.getElementById('admin-sector-view').style.display = 'none';
  loadDashboard();
}

async function handleLogin(e) {
  e.preventDefault();
  const username = document.getElementById('login-username').value.trim();
  const password = document.getElementById('login-password').value;
  const feedback = document.getElementById('login-feedback');

  const res = await fetch(`${API_BASE}/login`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });

  if (res.ok) {
    feedback.classList.remove('is-visible');
    showDashboard();
    await loadDashboard();
  } else {
    feedback.textContent = 'Invalid admin credentials.';
    feedback.classList.add('is-visible');
  }
}

async function handleLogout() {
  await fetch(`${API_BASE}/logout`, { method: 'POST', credentials: 'same-origin' });
  showLogin();
}

async function loadDashboard() {
  try {
    const opts = { credentials: 'same-origin' };
    const [healthRes, divRes, inqRes, telRes, agriRes, miningRes, bioRes, aimlRes] = await Promise.all([
      fetch(`${API_BASE}/health`, opts),
      fetch(`${API_BASE}/divisions`, opts),
      fetch(`${API_BASE}/inquiries`, opts),
      fetch(`${API_BASE}/telemetry`, opts),
      fetch(`${API_BASE}/sectors/agriculture`, opts),
      fetch(`${API_BASE}/sectors/mining`, opts),
      fetch(`${API_BASE}/sectors/biotech`, opts),
      fetch(`${API_BASE}/sectors/aiml`, opts),
    ]);

    if (healthRes.status === 401) {
      showLogin();
      return;
    }

    const health = await healthRes.json();
    const divData = await divRes.json();
    const inqData = await inqRes.json();
    const telData = await telRes.json();

    document.getElementById('admin-pg-badge').textContent = `${health.engine.toUpperCase()} // ${health.database}`;
    document.getElementById('stat-engine').textContent = 'PostgreSQL 16';
    document.getElementById('stat-divisions').textContent = (divData.divisions || []).length;
    document.getElementById('stat-inquiries').textContent = (inqData.inquiries || []).length;
    document.getElementById('stat-telemetry').textContent = (telData.logs || []).length;

    const sectorPayloads = [
      ['agriculture', await agriRes.json()],
      ['mining', await miningRes.json()],
      ['biotech', await bioRes.json()],
      ['aiml', await aimlRes.json()],
    ];

    for (const [slug, data] of sectorPayloads) {
      const el = document.getElementById(`hub-counts-${slug}`);
      if (!el || !data?.counts) continue;
      const c = data.counts;
      const baseCounts = `
        <span>Users: <strong>${c.users}</strong></span>
        <span>Inquiries: <strong>${c.inquiries}</strong></span>
        <span>Telemetry: <strong>${c.telemetry_logs}</strong></span>
        <span>Deployments: <strong>${c.deployments}</strong></span>
      `;
      const extraCounts =
        slug === 'agriculture'
          ? `<span>Farms: <strong>${c.farms}</strong></span><span>Satellite Passes: <strong>${c.satellite_imagery}</strong></span>`
          : '';
      el.innerHTML = baseCounts + extraCounts;
    }
  } catch {
    document.getElementById('admin-pg-badge').textContent = 'API Offline';
  }
}

async function enterSector(slug) {
  if (!slug) return;
  activeSectorSlug = slug;

  const res = await fetch(`${API_BASE}/sectors/${encodeURIComponent(slug)}`, { credentials: 'same-origin' });
  if (res.status === 401) {
    showLogin();
    return;
  }
  if (!res.ok) return;

  const data = await res.json();
  document.getElementById('admin-overview-view').style.display = 'none';
  document.getElementById('admin-sector-view').style.display = 'block';

  document.getElementById('sec-view-eyebrow').textContent = `SECTOR DATABASE // ${data.sector.slug.toUpperCase()}`;
  document.getElementById('sec-view-title').textContent = `${data.sector.name} Resources`;
  document.getElementById('sec-tel-division').value = data.sector.slug;

  document.querySelectorAll('#sec-quick-switch [data-enter-sector]').forEach((btn) => {
    const isActive = btn.dataset.enterSector === data.sector.slug;
    btn.style.backgroundColor = isActive ? 'var(--accent-pine)' : 'transparent';
    btn.style.color = isActive ? '#ffffff' : 'var(--ink-primary)';
  });

  const div = data.sector.division;
  if (div) {
    document.getElementById('sec-sys-name').textContent = `${div.sys_name} — ${div.title}`;
    document.getElementById('sec-sys-status').textContent = div.sys_status;
    document.getElementById('sec-sys-desc').textContent = div.description;
    document.getElementById('sec-sys-kpis').innerHTML = (div.kpis || [])
      .map((k) => `<span>${escapeHtml(k.label)}: <strong style="color:var(--ink-primary);">${escapeHtml(k.val)}</strong></span>`)
      .join('');
  }

  renderSectorInquiries(data.inquiries || []);
  renderSectorTelemetry(data.telemetry_logs || []);
  renderSectorUsers(data.users || []);
  renderSectorDeployments(data.deployments || []);

  const farmsResources = document.getElementById('sec-farms-resources');
  if (data.sector.slug === 'agriculture') {
    farmsResources.style.display = 'block';
    renderSectorFarms(data.farms || []);
    renderSectorObservations(data.observations || []);
    renderSectorHistorical(data.historical_records || []);
    renderSectorSatellite(data.satellite_imagery || []);
  } else {
    farmsResources.style.display = 'none';
  }
}

function renderSectorInquiries(inquiries) {
  document.getElementById('sec-inq-badge').textContent = `${inquiries.length} Inquiries`;
  const tbody = document.getElementById('sec-inquiries-tbody');
  if (!inquiries.length) {
    tbody.innerHTML = '<tr><td colspan="4">No inquiries for this sector.</td></tr>';
    return;
  }
  tbody.innerHTML = inquiries
    .map(
      (row) => `
      <tr>
        <td>#${row.id}</td>
        <td><strong>${escapeHtml(row.name)}</strong><br /><span>${escapeHtml(row.organization)}</span><br /><small>${escapeHtml(row.email)}</small></td>
        <td>${escapeHtml(row.message)}</td>
        <td><button class="btn-sm" type="button" onclick="deleteInquiry(${row.id})">Resolve</button></td>
      </tr>`
    )
    .join('');
}

function renderSectorTelemetry(logs) {
  document.getElementById('sec-tel-badge').textContent = `${logs.length} Readings`;
  const tbody = document.getElementById('sec-telemetry-tbody');
  if (!logs.length) {
    tbody.innerHTML = '<tr><td colspan="3">No telemetry readings for this sector.</td></tr>';
    return;
  }
  tbody.innerHTML = logs
    .map(
      (log) => `
      <tr>
        <td><strong>${escapeHtml(log.node_id)}</strong></td>
        <td>${escapeHtml(log.metric_name)}</td>
        <td><code>${escapeHtml(log.metric_value)}</code></td>
      </tr>`
    )
    .join('');
}

function renderSectorUsers(users) {
  document.getElementById('sec-users-badge').textContent = `${users.length} Users`;
  const tbody = document.getElementById('sec-users-tbody');
  if (!users.length) {
    tbody.innerHTML = '<tr><td colspan="5">No users registered for this sector yet.</td></tr>';
    return;
  }
  tbody.innerHTML = users
    .map(
      (u) => `
      <tr>
        <td>#${u.id}</td>
        <td><strong>${escapeHtml(u.full_name)}</strong><br /><small>${escapeHtml(u.phone_number)}</small></td>
        <td>${escapeHtml(u.location)}</td>
        <td>${escapeHtml(u.id_type)}: ${escapeHtml(u.id_number)} (${escapeHtml(u.id_verification_status)})</td>
        <td>${(u.selected_services || []).map((s) => `<span class="badge-tag">${escapeHtml(s)}</span>`).join(' ')}</td>
      </tr>`
    )
    .join('');
}

function renderSectorDeployments(deployments) {
  document.getElementById('sec-dep-badge').textContent = `${deployments.length} Deployments`;
  const tbody = document.getElementById('sec-deployments-tbody');
  if (!deployments.length) {
    tbody.innerHTML = '<tr><td colspan="4">No deployments recorded for this sector.</td></tr>';
    return;
  }
  tbody.innerHTML = deployments
    .map(
      (d) => `
      <tr>
        <td>#${d.id}</td>
        <td><strong>${escapeHtml(d.title)}</strong></td>
        <td>${escapeHtml(d.summary)}</td>
        <td><span class="badge-tag">${escapeHtml(d.outcome)}</span></td>
      </tr>`
    )
    .join('');
}

function renderSectorFarms(farms) {
  document.getElementById('sec-farms-badge').textContent = `${farms.length} Farms`;
  const tbody = document.getElementById('sec-farms-tbody');
  if (!farms.length) {
    tbody.innerHTML = '<tr><td colspan="5">No farms registered yet.</td></tr>';
    return;
  }
  tbody.innerHTML = farms
    .map(
      (f) => `
      <tr>
        <td>#${f.id}</td>
        <td><strong>${escapeHtml(f.farmer_name)}</strong><br /><small>${escapeHtml(f.phone_number || f.contact)}</small><br /><small>${escapeHtml(f.location || '—')}</small></td>
        <td><strong>${escapeHtml(f.farm_name)}</strong><br /><small>${escapeHtml(f.crop_type)}</small><br /><small>${escapeHtml(f.id_type || 'NIN')}: ${escapeHtml(f.id_number || '—')} (${escapeHtml(f.id_verification_status || 'pending')})</small></td>
        <td>${f.area_hectares} ha (${(f.coordinates || []).length} GPS pts)</td>
        <td><span class="badge-tag">${escapeHtml(f.plan_tier.toUpperCase())}</span></td>
      </tr>`
    )
    .join('');
}

function renderSectorObservations(observations) {
  document.getElementById('sec-obs-badge').textContent = `${observations.length} Observations`;
  const tbody = document.getElementById('sec-obs-tbody');
  if (!observations.length) {
    tbody.innerHTML = '<tr><td colspan="5">No field observations recorded.</td></tr>';
    return;
  }
  tbody.innerHTML = observations
    .map(
      (o) => `
      <tr>
        <td>#${o.id}</td>
        <td>${escapeHtml(o.farm_name || `Farm #${o.farm_id}`)}</td>
        <td><strong>${escapeHtml(o.title)}</strong><br /><small>${escapeHtml(o.notes || '')}</small></td>
        <td>${escapeHtml(o.observation_type)} · ${escapeHtml(o.severity)}</td>
        <td><span class="badge-tag">${escapeHtml(o.status.toUpperCase())}</span></td>
      </tr>`
    )
    .join('');
}

function renderSectorHistorical(records) {
  document.getElementById('sec-hist-badge').textContent = `${records.length} Records`;
  const tbody = document.getElementById('sec-hist-tbody');
  if (!records.length) {
    tbody.innerHTML = '<tr><td colspan="5">No historical field records.</td></tr>';
    return;
  }
  tbody.innerHTML = records
    .map(
      (r) => `
      <tr>
        <td><strong>${escapeHtml(r.region_name)}</strong><br /><small>(${r.lat}, ${r.lng})</small></td>
        <td>${escapeHtml(r.season)}</td>
        <td><strong>${escapeHtml(r.crop_grown)}</strong><br /><small>${r.yield_tons_per_ha} t/ha</small></td>
        <td>${r.soil_moisture_pct}% · ${r.temperature_c}°C · ${r.rainfall_mm}mm</td>
        <td>N:${r.nitrogen_ppm} P:${r.phosphorus_ppm} K:${r.potassium_ppm}<br /><small>NDVI ${r.ndvi_mean}</small></td>
      </tr>`
    )
    .join('');
}

function renderSectorSatellite(passes) {
  document.getElementById('sec-sat-badge').textContent = `${passes.length} Passes`;
  const tbody = document.getElementById('sec-sat-tbody');
  if (!passes.length) {
    tbody.innerHTML = '<tr><td colspan="5">No satellite passes recorded.</td></tr>';
    return;
  }
  tbody.innerHTML = passes
    .map(
      (s) => `
      <tr>
        <td><strong>${escapeHtml(s.region_name)}</strong><br /><small>(${s.lat}, ${s.lng})</small></td>
        <td>${escapeHtml(s.season)}<br /><small>${String(s.captured_at).slice(0, 10)}</small></td>
        <td>${escapeHtml(s.crop_cultivated)}</td>
        <td>NDVI ${s.ndvi} · NDRE ${s.ndre} · NDWI ${s.ndwi}</td>
        <td><span class="badge-tag">${escapeHtml(s.health_label)}</span></td>
      </tr>`
    )
    .join('');
}

async function handleSectorTelemetrySubmit(e) {
  e.preventDefault();
  const node_id = document.getElementById('sec-tel-node').value.trim();
  const division = document.getElementById('sec-tel-division').value;
  const metric_name = document.getElementById('sec-tel-metric').value.trim();
  const metric_value = document.getElementById('sec-tel-value').value.trim();

  if (!node_id || !metric_name || !metric_value) return;

  const res = await fetch(`${API_BASE}/telemetry`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ node_id, division, metric_name, metric_value }),
  });

  if (res.ok) {
    e.target.reset();
    document.getElementById('sec-tel-division').value = activeSectorSlug || division;
    if (activeSectorSlug) await enterSector(activeSectorSlug);
    else await loadDashboard();
  }
}

window.deleteInquiry = async function deleteInquiry(id) {
  const res = await fetch(`${API_BASE}/inquiries/${id}`, { method: 'DELETE', credentials: 'same-origin' });
  if (res.ok) {
    if (activeSectorSlug) await enterSector(activeSectorSlug);
    else await loadDashboard();
  }
};

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
