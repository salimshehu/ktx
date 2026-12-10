const API_BASE = '/api/admin';

let activeSectorSlug = null;
let currentAdmin = null;
let cachedAdmins = [];

const SECTOR_PRIV_MAP = {
  agriculture: 'view_farms',
  logistics: 'view_mining',
  mining: 'view_mining',
  biotech: 'view_biotech',
  aiml: 'view_aiml',
};

function isSuperAdmin() {
  return currentAdmin?.role === 'super_admin';
}

function hasPriv(priv) {
  if (!currentAdmin) return false;
  if (isSuperAdmin()) return true;
  const privs = Array.isArray(currentAdmin.privileges) ? currentAdmin.privileges : [];
  return privs.includes('*') || privs.includes(priv);
}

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
  document.getElementById('partition-tab-overview')?.addEventListener('click', showSectorHub);
  document.getElementById('sec-telemetry-form')?.addEventListener('submit', handleSectorTelemetrySubmit);
  document.getElementById('assign-admin-form')?.addEventListener('submit', handleAssignAdminSubmit);
  document.getElementById('sec-assign-admin-form')?.addEventListener('submit', handleSectorAssignAdminSubmit);
  document.getElementById('adm-cancel-edit-btn')?.addEventListener('click', resetAdminForm);
  document.getElementById('adm-select-all-btn')?.addEventListener('click', () => {
    document.querySelectorAll('#adm-priv-checkboxes input[name="priv"]').forEach((cb) => {
      cb.checked = true;
    });
  });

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
      currentAdmin = await res.json();
      applyAdminPrivilegesToUI();
      showDashboard();
      await loadDashboard();
      return;
    }
  } catch {
    // ignore
  }
  showLogin();
}

function applyAdminPrivilegesToUI() {
  const roleBadge = document.getElementById('admin-role-badge');
  if (roleBadge && currentAdmin) {
    const label = isSuperAdmin() ? 'SUPER ADMIN' : 'SECTOR ADMIN';
    roleBadge.textContent = `${label}: ${currentAdmin.user} (${currentAdmin.assigned_function || 'Operations'})`;
  }

  const superPanel = document.getElementById('super-admin-panel');
  if (superPanel) {
    superPanel.style.display = isSuperAdmin() ? 'block' : 'none';
  }

  const overviewTab = document.getElementById('partition-tab-overview');
  if (overviewTab) {
    overviewTab.style.display = isSuperAdmin() ? 'inline-flex' : 'none';
  }

  const accessNote = document.getElementById('partition-access-note');
  if (accessNote) {
    accessNote.textContent = isSuperAdmin()
      ? 'Super Admin: Full access & privilege allocation across all sectors'
      : 'Restricted to Super Admin allocated sector privileges';
  }

  const usersPanel = document.getElementById('overview-users-panel');
  if (usersPanel) {
    usersPanel.style.display = isSuperAdmin() || hasPriv('view_overview') ? 'block' : 'none';
  }

  const telForm = document.getElementById('sec-telemetry-form');
  if (telForm) {
    telForm.style.display = hasPriv('push_telemetry') ? 'grid' : 'none';
  }

  let firstAllowedSector = null;
  for (const [slug, priv] of Object.entries(SECTOR_PRIV_MAP)) {
    if (slug === 'mining') continue;
    const card = document.querySelector(`[data-sector-card="${slug}"]`);
    const btn = card?.querySelector('[data-enter-sector]');
    const allowed = hasPriv(priv);
    if (allowed && !firstAllowedSector) firstAllowedSector = slug;
    if (card) card.style.opacity = allowed ? '1' : '0.45';
    if (btn) {
      btn.disabled = !allowed;
      btn.textContent = allowed ? `Enter ${card.querySelector('h3')?.textContent} Data →` : 'Restricted (No Privilege)';
    }
    document.querySelectorAll(`#sec-quick-switch [data-enter-sector="${slug}"], #admin-partition-bar [data-enter-sector="${slug}"]`).forEach((qBtn) => {
      qBtn.style.display = allowed ? 'inline-flex' : 'none';
    });
  }

  if (!isSuperAdmin() && firstAllowedSector && !activeSectorSlug) {
    enterSector(firstAllowedSector);
  }
}

function showLogin() {
  activeSectorSlug = null;
  currentAdmin = null;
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
    currentAdmin = await res.json();
    feedback.classList.remove('is-visible');
    applyAdminPrivilegesToUI();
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
    const [healthRes, summaryRes] = await Promise.all([
      fetch(`${API_BASE}/health`, opts),
      fetch(`${API_BASE}/summary`, opts),
    ]);

    if (healthRes.status === 401) {
      showLogin();
      return;
    }

    const health = await healthRes.json();
    const summary = await summaryRes.json();

    document.getElementById('admin-pg-badge').textContent = `${health.engine.toUpperCase()} // ${health.database} · PG16`;
    document.getElementById('stat-users').textContent = summary.total_users ?? 0;
    document.getElementById('stat-farms').textContent = summary.total_farms ?? 0;
    document.getElementById('stat-hectares').textContent = `${summary.total_farmland_hectares ?? 0} ha`;
    document.getElementById('stat-predictions').textContent = `${summary.accurate_predictions ?? 0} / ${summary.total_predictions ?? 0} (${summary.prediction_accuracy_pct ?? 0}%)`;
    document.getElementById('stat-yield').textContent = `${summary.total_estimated_yield_tons ?? 0} t`;
    document.getElementById('stat-observations').textContent = `${summary.open_observations ?? 0} open / ${summary.total_observations ?? 0}`;
    document.getElementById('stat-sat-records').textContent = `${summary.total_satellite_passes ?? 0} sat · ${summary.total_historical_records ?? 0} hist`;
    document.getElementById('stat-ops').textContent = `${summary.total_inquiries ?? 0} inq · ${summary.total_telemetry ?? 0} tel`;

    if (hasPriv('view_overview')) {
      const usersRes = await fetch(`${API_BASE}/users`, opts);
      if (usersRes.ok) {
        const usersData = await usersRes.json();
        renderOverviewUsers(usersData.users || []);
      }
    }

    if (hasPriv('manage_admins')) {
      await loadAdmins();
    }

    for (const [slug, priv] of Object.entries(SECTOR_PRIV_MAP)) {
      const el = document.getElementById(`hub-counts-${slug}`);
      if (!el) continue;
      if (!hasPriv(priv)) {
        el.innerHTML = '<span>Access restricted to assigned privilege</span>';
        continue;
      }
      const sRes = await fetch(`${API_BASE}/sectors/${slug}`, opts);
      if (!sRes.ok) continue;
      const data = await sRes.json();
      const c = data.counts;
      if (!c) continue;
      const baseCounts = `
        <span>Users: <strong>${c.users}</strong></span>
        <span>Inquiries: <strong>${c.inquiries}</strong></span>
        <span>Telemetry: <strong>${c.telemetry_logs}</strong></span>
        <span>Deployments: <strong>${c.deployments}</strong></span>
      `;
      const extraCounts =
        slug === 'agriculture'
          ? `<span>Farms: <strong>${c.farms}</strong></span><span>AI Reports: <strong>${c.ai_reports || 0}</strong></span><span>Satellite Passes: <strong>${c.satellite_imagery}</strong></span>`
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

  document.querySelectorAll('#sec-quick-switch [data-enter-sector], #admin-partition-bar [data-enter-sector]').forEach((btn) => {
    const isActive = btn.dataset.enterSector === data.sector.slug;
    btn.style.backgroundColor = isActive ? 'var(--accent-pine)' : 'transparent';
    btn.style.color = isActive ? '#ffffff' : 'var(--ink-primary)';
  });
  const overviewTab = document.getElementById('partition-tab-overview');
  if (overviewTab) {
    overviewTab.style.backgroundColor = 'transparent';
    overviewTab.style.color = 'var(--ink-primary)';
  }

  const div = data.sector.division;
  if (div) {
    document.getElementById('sec-sys-name').textContent = `${div.sys_name} — ${div.title}`;
    document.getElementById('sec-sys-status').textContent = div.sys_status;
    document.getElementById('sec-sys-desc').textContent = div.description;
    document.getElementById('sec-sys-kpis').innerHTML = (div.kpis || [])
      .map((k) => `<span>${escapeHtml(k.label || k.desc || '')}: <strong style="color:var(--ink-primary);">${escapeHtml(k.val || k.num || '')}</strong></span>`)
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
    renderSectorAiReports(data.farm_ai_reports || []);
    renderSectorObservations(data.observations || []);
    renderSectorHistorical(data.historical_records || []);
    renderSectorSatellite(data.satellite_imagery || []);
  } else {
    farmsResources.style.display = 'none';
  }

  const tlogPanel = document.getElementById('sec-tlog-panel');
  if (tlogPanel) {
    if (data.sector.slug === 'logistics') {
      tlogPanel.style.display = 'block';
      renderSectorTlogDispatches(data.tlog_dispatches || []);
    } else {
      tlogPanel.style.display = 'none';
    }
  }

  const secAdminPanel = document.getElementById('sec-admin-panel');
  if (secAdminPanel) {
    if (isSuperAdmin()) {
      secAdminPanel.style.display = 'block';
      document.getElementById('sec-admin-title').textContent = `${data.sector.name} — Admin & Privilege Panel`;
      renderSectorAdmins(data.sector_admins || [], data.sector.slug);
    } else {
      secAdminPanel.style.display = 'none';
    }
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

function renderOverviewUsers(users) {
  const badge = document.getElementById('overview-users-badge');
  const tbody = document.getElementById('overview-users-tbody');
  if (badge) badge.textContent = `${users.length} Users`;
  if (!tbody) return;
  renderUserDossierRows(users, tbody, 'No users registered yet.');
}

function renderSectorUsers(users) {
  document.getElementById('sec-users-badge').textContent = `${users.length} Users`;
  const tbody = document.getElementById('sec-users-tbody');
  if (!tbody) return;
  renderUserDossierRows(users, tbody, 'No users registered for this sector yet.');
}

function renderUserDossierRows(users, tbody, emptyMsg) {
  if (!users.length) {
    tbody.innerHTML = `<tr><td colspan="6">${escapeHtml(emptyMsg)}</td></tr>`;
    return;
  }
  tbody.innerHTML = users
    .map((u) => {
      const lang = u.hausa_dialect
        ? `${u.hausa_dialect} (${u.preferred_language || 'en'})`
        : (u.preferred_language || 'en');
      const farms = u.farms || [];
      const aiReports = u.ai_reports || [];
      const obs = u.observations || [];
      const inqs = u.inquiries || [];

      const farmsHtml = farms.length
        ? farms
            .map(
              (f) =>
                `<div><strong>${escapeHtml(f.farm_name)}</strong> (${escapeHtml(f.crop_type)} · ${f.area_hectares} ha · ${escapeHtml(String(f.plan_tier || 'free').toUpperCase())})</div>`
            )
            .join('') +
          `<small style="color:var(--ink-muted);">Total: ${u.total_user_hectares ?? 0} ha</small>`
        : '<small style="color:var(--ink-muted);">No farms linked</small>';

      const aiHtml = aiReports.length
        ? aiReports
            .map((r) => {
              const ai = r.ai_health;
              const yd = ai?.yield_detection;
              const fd = ai?.ai_recommendations?.fertilizer_decision;
              const wp = ai?.ai_recommendations?.water_management_plan;
              return `
                <div style="margin-bottom:0.35rem;">
                  <strong>${escapeHtml(r.farm_name)}:</strong> ${ai?.predicted_health_score ?? '—'}/100 (${escapeHtml(ai?.predicted_status || '—')})<br />
                  <small>Yield: ${yd ? `${yd.estimated_yield_tons_per_ha} t/ha (${yd.estimated_total_tons} t)` : '—'} · Best Crop: ${escapeHtml(r.crop_recommendation?.recommended_crop || '—')}</small><br />
                  <small>Fert: ${fd?.apply_fertilizer ? 'APPLY' : 'HOLD'} · Water: ${escapeHtml(wp?.condition || 'balanced')}</small>
                </div>`;
            })
            .join('')
        : '<small style="color:var(--ink-muted);">No AI farm telemetry</small>';

      const obsInqHtml = `
        <div><small><strong>Obs (${obs.length}):</strong> ${obs.length ? obs.slice(0, 2).map((o) => `${escapeHtml(o.title)} [${escapeHtml(o.status)}]`).join(', ') : 'None'}</small></div>
        <div style="margin-top:0.2rem;"><small><strong>Inquiries (${inqs.length}):</strong> ${inqs.length ? inqs.slice(0, 2).map((i) => escapeHtml(i.division)).join(', ') : 'None'}</small></div>
      `;

      return `
      <tr>
        <td>#${u.id} · <strong>${escapeHtml(u.full_name)}</strong><br /><small>${escapeHtml(u.phone_number)}</small>${u.email ? `<br /><small>${escapeHtml(u.email)}</small>` : ''}</td>
        <td>${escapeHtml(u.location)}<br /><small>Lang: ${escapeHtml(lang)}</small></td>
        <td>${escapeHtml(u.id_type)}: ${escapeHtml(u.id_number)} (${escapeHtml(u.id_verification_status)})<br />${(u.selected_services || []).map((s) => `<span class="badge-tag">${escapeHtml(s)}</span>`).join(' ')}</td>
        <td>${farmsHtml}</td>
        <td>${aiHtml}</td>
        <td>${obsInqHtml}</td>
      </tr>`;
    })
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
    .map((f) => {
      const lang = f.hausa_dialect ? `${f.hausa_dialect} (${f.preferred_language || 'en'})` : (f.preferred_language || 'en');
      return `
      <tr>
        <td>#${f.id}</td>
        <td><strong>${escapeHtml(f.farmer_name)}</strong><br /><small>${escapeHtml(f.phone_number || f.contact)}</small><br /><small>${escapeHtml(f.location || '—')} · ${escapeHtml(lang)}</small></td>
        <td><strong>${escapeHtml(f.farm_name)}</strong><br /><small>${escapeHtml(f.crop_type)}</small><br /><small>${escapeHtml(f.id_type || 'NIN')}: ${escapeHtml(f.id_number || '—')} (${escapeHtml(f.id_verification_status || 'pending')})</small></td>
        <td>${f.area_hectares} ha (${(f.coordinates || []).length} GPS pts)</td>
        <td><span class="badge-tag">${escapeHtml(f.plan_tier.toUpperCase())}</span></td>
      </tr>`;
    })
    .join('');
}

function renderSectorAiReports(reports) {
  const badge = document.getElementById('sec-ai-badge');
  const tbody = document.getElementById('sec-ai-tbody');
  if (badge) badge.textContent = `${reports.length} AI Reports`;
  if (!tbody) return;
  if (!reports.length) {
    tbody.innerHTML = '<tr><td colspan="5">No AI field reports available yet.</td></tr>';
    return;
  }

  tbody.innerHTML = reports
    .map((r) => {
      const ai = r.ai_health;
      const rec = ai?.ai_recommendations;
      const yd = ai?.yield_detection;
      const fd = rec?.fertilizer_decision;
      const wp = rec?.water_management_plan;
      const cropRec = r.crop_recommendation;
      const zones = rec?.attention_zones || [];

      const healthCell = ai
        ? `<strong>${ai.predicted_health_score}/100</strong> (${escapeHtml(ai.predicted_status)})<br />
           <small>14d NDVI: ${ai.projected_ndvi_14d} · NDVI ${ai.spectral_indices?.ndvi} · NDRE ${ai.spectral_indices?.ndre} · NDWI ${ai.spectral_indices?.ndwi}</small><br />
           <small>Risks — Drought ${ai.risk_probabilities?.drought_stress_pct}% · Nutrient ${ai.risk_probabilities?.nutrient_stress_pct}% · Pest ${ai.risk_probabilities?.pest_disease_pct}%</small>`
        : '—';

      const yieldCell = yd
        ? `<strong>${yd.estimated_yield_tons_per_ha} t/ha</strong> (${yd.estimated_total_tons} t total)<br />
           <small>${yd.yield_efficiency_pct}% of ${yd.baseline_potential_tons_per_ha} t/ha · ${escapeHtml(yd.yield_grade)}</small><br />
           <small>Limit: ${escapeHtml(yd.limiting_index)}</small>`
        : '—';

      const adviceCell = `
        <div><strong>Fert:</strong> ${escapeHtml(fd?.decision_summary || '—')}</div>
        <div style="margin-top:0.2rem;"><strong>Water (${escapeHtml(wp?.condition || 'balanced')}):</strong> ${escapeHtml(wp?.economic_correction_methods?.[0] || '—')}</div>
        <div style="margin-top:0.2rem;"><strong>Best Crop:</strong> ${escapeHtml(cropRec?.recommended_crop || '—')} (${cropRec?.confidence_score || 0}% match · Alt: ${escapeHtml(cropRec?.alternative_crop || '—')})</div>
      `;

      const zoneNames = zones.map((z) => `${z.zone_name} [${z.issue_type}]`).join(', ');
      const interpCell = `
        <div style="font-size:0.8rem; line-height:1.4;">${escapeHtml(ai?.human_interpretation || '—')}</div>
        <div style="margin-top:0.25rem; font-size:0.75rem; color:var(--ink-muted);"><strong>Attention Zones (${zones.length}):</strong> ${escapeHtml(zoneNames || 'None')}</div>
      `;

      return `
      <tr>
        <td><strong>${escapeHtml(r.farm_name)}</strong> (#${r.farm_id})<br /><small>${escapeHtml(r.farmer_name)} · ${escapeHtml(r.crop_type)} · ${r.area_hectares} ha</small></td>
        <td>${healthCell}</td>
        <td>${yieldCell}</td>
        <td>${adviceCell}</td>
        <td>${interpCell}</td>
      </tr>`;
    })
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
        <td>${escapeHtml(o.farm_name || `Farm #${o.farm_id}`)}<br /><small>(${o.lat}, ${o.lng})</small></td>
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

async function loadAdmins() {
  const [res, auditRes] = await Promise.all([
    fetch(`${API_BASE}/admins`, { credentials: 'same-origin' }),
    fetch(`${API_BASE}/audit-logs`, { credentials: 'same-origin' }),
  ]);
  if (res.ok) {
    const data = await res.json();
    cachedAdmins = data.admins || [];
    renderAdminsTable(cachedAdmins);
  }
  if (auditRes.ok) {
    const auditData = await auditRes.json();
    renderAuditLogs(auditData.logs || []);
  }
}

function renderAuditLogs(logs) {
  const badge = document.getElementById('stat-audit-badge');
  const tbody = document.getElementById('audit-logs-tbody');
  if (badge) badge.textContent = `${logs.length} Events`;
  if (!tbody) return;
  if (!logs.length) {
    tbody.innerHTML = '<tr><td colspan="5">No audit events recorded yet.</td></tr>';
    return;
  }
  tbody.innerHTML = logs
    .map(
      (l) => `
      <tr>
        <td><small>${escapeHtml(String(l.created_at).replace('T', ' ').slice(0, 19))}</small></td>
        <td><strong>${escapeHtml(l.actor_username)}</strong></td>
        <td><span class="badge-tag">${escapeHtml(l.action)}</span></td>
        <td><small>${escapeHtml(l.target_type)}${l.target_id ? ` #${escapeHtml(l.target_id)}` : ''}</small></td>
        <td><code>${escapeHtml(l.ip_address || '—')}</code></td>
      </tr>`
    )
    .join('');
}

function renderAdminsTable(admins) {
  const badge = document.getElementById('stat-admins-badge');
  const tbody = document.getElementById('admins-tbody');
  if (badge) badge.textContent = `${admins.length} Admins`;
  if (!tbody) return;
  if (!admins.length) {
    tbody.innerHTML = '<tr><td colspan="5">No admin accounts found.</td></tr>';
    return;
  }

  tbody.innerHTML = admins
    .map((a) => {
      const isSuper = a.role === 'super_admin';
      const privTags = (a.privileges || [])
        .map((p) => `<span class="badge-tag">${escapeHtml(p === '*' ? 'ALL (*)' : p)}</span>`)
        .join(' ');
      const actions = isSuper
        ? '<small style="color:var(--ink-muted);">Primary Super Admin</small>'
        : `
          <div style="display:flex; gap:0.35rem; flex-wrap:wrap; margin-top:0.3rem;">
            <button type="button" class="btn-sm" onclick="startEditAdmin(${a.id})">Edit Privileges</button>
            <button type="button" class="btn-sm" onclick="toggleAdminActive(${a.id}, ${!a.is_active})">${a.is_active ? 'Disable' : 'Enable'}</button>
            <button type="button" class="btn-sm" style="border-color:#991B1B;color:#991B1B;" onclick="deleteAdminAccount(${a.id})">Remove</button>
          </div>`;

      return `
      <tr>
        <td>#${a.id} · <strong>${escapeHtml(a.username)}</strong><br /><small>By: ${escapeHtml(a.created_by || 'system')}</small></td>
        <td><strong>${escapeHtml(a.full_name)}</strong><br /><small>${escapeHtml(a.assigned_function)}</small></td>
        <td><span class="badge-tag" style="${isSuper ? 'background:rgba(184,93,59,0.14);color:#B85D3B;' : ''}">${isSuper ? 'SUPER ADMIN' : 'ADMIN'}</span></td>
        <td>${privTags || '<small>None</small>'}</td>
        <td><span class="badge-tag">${a.is_active ? 'ACTIVE' : 'DISABLED'}</span>${actions}</td>
      </tr>`;
    })
    .join('');
}

async function handleAssignAdminSubmit(e) {
  e.preventDefault();
  const editId = document.getElementById('admin-edit-id').value;
  const username = document.getElementById('adm-username').value.trim();
  const full_name = document.getElementById('adm-fullname').value.trim();
  const assigned_function = document.getElementById('adm-function').value.trim();
  const password = document.getElementById('adm-password').value;
  const feedback = document.getElementById('assign-admin-feedback');
  const privileges = Array.from(document.querySelectorAll('#adm-priv-checkboxes input[name="priv"]:checked')).map(
    (cb) => cb.value
  );

  const isEdit = Boolean(editId);
  const url = isEdit ? `${API_BASE}/admins/${editId}` : `${API_BASE}/admins`;
  const method = isEdit ? 'PATCH' : 'POST';
  const payload = isEdit
    ? { assigned_function, privileges, ...(password ? { password } : {}) }
    : { username, full_name, assigned_function, password, privileges };

  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (res.ok) {
    feedback.textContent = isEdit
      ? `Updated "${data.admin.username}" (${data.admin.assigned_function}).`
      : `Assigned new admin "${data.admin.username}" as ${data.admin.assigned_function}.`;
    feedback.classList.add('is-visible');
    resetAdminForm();
    await loadAdmins();
  } else {
    feedback.textContent = data.error || 'Could not save admin account.';
    feedback.classList.add('is-visible');
  }
}

window.startEditAdmin = function startEditAdmin(id) {
  const admin = cachedAdmins.find((a) => a.id === id);
  if (!admin) return;
  document.getElementById('admin-edit-id').value = String(admin.id);
  document.getElementById('adm-username').value = admin.username;
  document.getElementById('adm-username').disabled = true;
  document.getElementById('adm-fullname').value = admin.full_name;
  document.getElementById('adm-fullname').disabled = true;
  document.getElementById('adm-function').value = admin.assigned_function;
  document.getElementById('adm-password').value = '';
  document.getElementById('adm-pwd-hint').textContent = '(optional to keep current)';
  document.getElementById('adm-submit-btn').textContent = 'Save Admin Privileges';
  document.getElementById('adm-cancel-edit-btn').style.display = 'inline-flex';

  const privSet = new Set(admin.privileges || []);
  document.querySelectorAll('#adm-priv-checkboxes input[name="priv"]').forEach((cb) => {
    cb.checked = privSet.has('*') || privSet.has(cb.value);
  });
};

function resetAdminForm() {
  document.getElementById('assign-admin-form')?.reset();
  document.getElementById('admin-edit-id').value = '';
  document.getElementById('adm-username').disabled = false;
  document.getElementById('adm-fullname').disabled = false;
  document.getElementById('adm-pwd-hint').textContent = '(min 6 chars)';
  document.getElementById('adm-submit-btn').textContent = 'Assign New Admin';
  document.getElementById('adm-cancel-edit-btn').style.display = 'none';
}

window.toggleAdminActive = async function toggleAdminActive(id, nextActive) {
  const res = await fetch(`${API_BASE}/admins/${id}`, {
    method: 'PATCH',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ is_active: nextActive }),
  });
  if (res.ok) await loadAdmins();
};

window.deleteAdminAccount = async function deleteAdminAccount(id) {
  const res = await fetch(`${API_BASE}/admins/${id}`, { method: 'DELETE', credentials: 'same-origin' });
  if (res.ok) await loadAdmins();
};

function renderSectorTlogDispatches(dispatches) {
  const badge = document.getElementById('sec-tlog-badge');
  const tbody = document.getElementById('sec-tlog-tbody');
  if (badge) badge.textContent = `${dispatches.length} Dispatches`;
  if (!tbody) return;
  if (!dispatches.length) {
    tbody.innerHTML = '<tr><td colspan="5">No T-Ride dispatches recorded yet.</td></tr>';
    return;
  }
  tbody.innerHTML = dispatches
    .map(
      (d) => `
      <tr>
        <td><span class="badge-tag">${escapeHtml(d.ride_type)}</span><br /><small>${escapeHtml(d.vehicle_plate)}</small></td>
        <td><strong>${escapeHtml(d.rider_name)}</strong><br /><small>Captain: ${escapeHtml(d.driver_name)}</small></td>
        <td>${escapeHtml(d.pickup_location)} &rarr; ${escapeHtml(d.dropoff_location)}</td>
        <td>${d.distance_km} km (${d.eta_minutes} min)<br /><strong>₦${Number(d.estimated_fare_ngn).toLocaleString()}</strong></td>
        <td><span class="badge-tag">${escapeHtml(String(d.status).toUpperCase())}</span></td>
      </tr>`
    )
    .join('');
}

function renderSectorAdmins(admins, sectorSlug) {
  const privKey = SECTOR_PRIV_MAP[sectorSlug];
  const badge = document.getElementById('sec-admin-badge');
  const tbody = document.getElementById('sec-admins-tbody');
  if (!tbody) return;

  const sectorAdmins = admins.filter((a) => {
    if (a.role === 'super_admin') return true;
    const privs = Array.isArray(a.privileges) ? a.privileges : [];
    return privs.includes('*') || privs.includes(privKey);
  });
  if (badge) badge.textContent = `${sectorAdmins.length} Allocated`;

  if (!admins.length) {
    tbody.innerHTML = '<tr><td colspan="4">No admin accounts found.</td></tr>';
    return;
  }

  tbody.innerHTML = admins
    .map((a) => {
      const privs = Array.isArray(a.privileges) ? a.privileges : [];
      const hasAccess = a.role === 'super_admin' || privs.includes('*') || privs.includes(privKey);
      const privTags = privs.slice(0, 5).map((p) => `<span class="badge-tag">${escapeHtml(p)}</span>`).join(' ');
      return `
        <tr>
          <td><strong>${escapeHtml(a.username)}</strong><br /><small>${escapeHtml(a.full_name)}</small></td>
          <td>${escapeHtml(a.assigned_function || 'Operations')}<br /><small>${a.role === 'super_admin' ? 'SUPER ADMIN' : 'SECTOR ADMIN'}</small></td>
          <td>${privTags || '<small>None</small>'}</td>
          <td>
            ${
              a.role === 'super_admin'
                ? '<span class="badge-tag">ALL PRIVILEGES</span>'
                : `<div style="display:flex; gap:0.4rem; flex-wrap:wrap;">
                     <button type="button" class="btn-sm" onclick="toggleSectorPrivilege(${a.id}, '${privKey}', ${!hasAccess})">
                       ${hasAccess ? 'Revoke Sector' : 'Grant Sector'}
                     </button>
                     <button type="button" class="btn-sm" onclick="deleteAdminAccount(${a.id}).then(() => enterSector('${sectorSlug}'))">Remove</button>
                   </div>`
            }
          </td>
        </tr>`;
    })
    .join('');
}

window.toggleSectorPrivilege = async function toggleSectorPrivilege(adminId, privKey, grant) {
  const res = await fetch(`${API_BASE}/admins`, { credentials: 'same-origin' });
  if (!res.ok) return;
  const data = await res.json();
  const target = (data.admins || []).find((a) => a.id === adminId);
  if (!target) return;

  const currentPrivs = Array.isArray(target.privileges) ? target.privileges : [];
  const nextPrivs = grant
    ? Array.from(new Set([...currentPrivs, privKey]))
    : currentPrivs.filter((p) => p !== privKey);

  const patchRes = await fetch(`${API_BASE}/admins/${adminId}`, {
    method: 'PATCH',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ privileges: nextPrivs }),
  });
  if (patchRes.ok && activeSectorSlug) {
    await enterSector(activeSectorSlug);
  }
};

async function handleSectorAssignAdminSubmit(e) {
  e.preventDefault();
  if (!activeSectorSlug || !isSuperAdmin()) return;
  const feedback = document.getElementById('sec-assign-admin-feedback');
  const username = document.getElementById('sec-adm-username').value.trim().toLowerCase();
  const full_name = document.getElementById('sec-adm-fullname').value.trim();
  const assigned_function = document.getElementById('sec-adm-function').value.trim();
  const password = document.getElementById('sec-adm-password').value;

  const sectorPriv = SECTOR_PRIV_MAP[activeSectorSlug];
  const privileges = [];
  document.querySelectorAll('#sec-adm-priv-checkboxes input[name="sec_priv"]:checked').forEach((cb) => {
    if (cb.value === 'sector_access') {
      if (sectorPriv) privileges.push(sectorPriv);
    } else {
      privileges.push(cb.value);
    }
  });
  if (sectorPriv && !privileges.includes(sectorPriv)) privileges.push(sectorPriv);

  const res = await fetch(`${API_BASE}/admins`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, full_name, assigned_function, password, role: 'admin', privileges }),
  });
  const body = await res.json().catch(() => ({}));
  if (res.ok) {
    feedback.textContent = `Allocated "${username}" to ${activeSectorSlug} with privileges: ${privileges.join(', ')}.`;
    feedback.classList.add('is-visible');
    e.target.reset();
    await enterSector(activeSectorSlug);
  } else {
    feedback.textContent = body.error || 'Failed to add sector admin.';
    feedback.classList.add('is-visible');
  }
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
