/* ==========================================================================
   TX — Landing Page & Offline-Capable farmSense Logic
   ========================================================================== */

import { recommendBestCrop } from '/cropAdvisor.js';
import { getNavigationGuidance } from '/fieldNavigator.js';
import { detectNigerianLanguage, UI_TRANSLATIONS } from '/hausaLocalization.js';
import { predictAndInterpretFarmHealth, generateAIRecommendations, estimateFieldYieldFromIndices } from '/farmHealthAI.js';

const API_BASE = '/api';
const CACHE_KEY = 'farms_offline_cache_v1';
const SYNC_QUEUE_KEY = 'farms_sync_queue_v1';
let currentLanguage = 'en';
let detectedDialectInfo = { detected: false, state: null, region: null, languageCode: 'en', languageName: 'English', dialect: null, greeting: null };

document.addEventListener('DOMContentLoaded', () => {
  registerServiceWorker();
  initHeaderScroll();
  initMobileNav();
  initSectorSlideshow();
  const sectorApi = initSectorToggles();
  initHausaLocalization();
  initUserRegistration(sectorApi);
  initFarmerHub();
  initSectorPreviews();
  initReviews();
  initMobileAppDownload();
  initTlogTRideConsole();
});

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

function readCache() {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY) || '{}');
  } catch {
    return {};
  }
}

function writeCache(patch) {
  try {
    const next = { ...readCache(), ...patch };
    localStorage.setItem(CACHE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

function readSyncQueue() {
  try {
    return JSON.parse(localStorage.getItem(SYNC_QUEUE_KEY) || '[]');
  } catch {
    return [];
  }
}

function writeSyncQueue(queue) {
  try {
    localStorage.setItem(SYNC_QUEUE_KEY, JSON.stringify(queue));
  } catch {
    // ignore
  }
}

function updateOfflineBadge() {
  const el = document.getElementById('offline-status-bar');
  if (!el) return;
  const qLen = readSyncQueue().length;
  if (navigator.onLine) {
    el.textContent = qLen ? `Online · Syncing (${qLen})` : 'Online · Offline Cache Ready';
  } else {
    el.textContent = `Offline Mode · ${qLen} queued`;
  }
}

function initHeaderScroll() {
  const header = document.getElementById('site-header');
  if (!header) return;
  const onScroll = () => header.classList.toggle('is-scrolled', window.scrollY > 16);
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
}

function initMobileNav() {
  const toggleBtn = document.getElementById('nav-toggle-btn');
  const nav = document.getElementById('primary-nav');
  if (!toggleBtn || !nav) return;

  toggleBtn.addEventListener('click', () => {
    const isOpen = nav.classList.toggle('is-open');
    toggleBtn.setAttribute('aria-expanded', String(isOpen));
  });

  nav.querySelectorAll('a').forEach((link) => {
    link.addEventListener('click', () => {
      nav.classList.remove('is-open');
      toggleBtn.setAttribute('aria-expanded', 'false');
    });
  });
}

function initSectorSlideshow() {
  const container = document.getElementById('sector-slideshow');
  const slides = Array.from(document.querySelectorAll('.sector-slide'));
  const dots = Array.from(document.querySelectorAll('.slideshow-dot'));
  const prevBtn = document.getElementById('slide-prev-btn');
  const nextBtn = document.getElementById('slide-next-btn');
  if (!container || !slides.length) return;

  let index = 0;
  let timer = null;

  function goTo(i) {
    index = (i + slides.length) % slides.length;
    slides.forEach((s, idx) => s.classList.toggle('is-active', idx === index));
    dots.forEach((d, idx) => d.classList.toggle('is-active', idx === index));
  }

  function startAuto() {
    stopAuto();
    timer = setInterval(() => goTo(index + 1), 4000);
  }

  function stopAuto() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  prevBtn?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    goTo(index - 1);
    startAuto();
  });

  nextBtn?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    goTo(index + 1);
    startAuto();
  });

  dots.forEach((dot) => {
    dot.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      goTo(Number(dot.dataset.slideTo));
      startAuto();
    });
  });

  container.addEventListener('mouseenter', stopAuto);
  container.addEventListener('mouseleave', startAuto);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopAuto();
    else startAuto();
  });

  startAuto();
}

function initSectorToggles() {
  const panel = document.getElementById('active-sector-panel');
  const closeBtn = document.getElementById('close-sector-panel-btn');
  const workspaces = document.querySelectorAll('.sector-workspace');
  const cards = document.querySelectorAll('.sector-slide');
  if (!panel) return;

  function openSector(targetId) {
    panel.hidden = false;
    workspaces.forEach((ws) => {
      ws.hidden = ws.id !== targetId;
    });
    cards.forEach((c) => {
      c.setAttribute('aria-expanded', String(c.dataset.openSector === targetId));
    });
    panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function closeAll() {
    panel.hidden = true;
    workspaces.forEach((ws) => {
      ws.hidden = true;
    });
    cards.forEach((c) => c.setAttribute('aria-expanded', 'false'));
  }

  document.querySelectorAll('[data-open-sector]').forEach((trigger) => {
    trigger.addEventListener('click', (e) => {
      if (trigger.tagName === 'A') e.preventDefault();
      openSector(trigger.dataset.openSector);
    });
  });

  closeBtn?.addEventListener('click', closeAll);
  return { openSector };
}

function applyLanguage(lang) {
  currentLanguage = lang;
  const dict = UI_TRANSLATIONS[lang] || UI_TRANSLATIONS.en;

  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.dataset.i18n;
    if (dict[key]) el.textContent = dict[key];
  });

  const farmSubmit = document.getElementById('farm-submit-btn');
  if (farmSubmit) farmSubmit.textContent = dict.farmSubmit;
  const insightsH = document.querySelector('#farm-insights-panel h2');
  if (insightsH) insightsH.textContent = dict.insightsTitle;
  const obsH = document.querySelector('#obs-navigator-card h2');
  if (obsH) obsH.textContent = dict.obsTitle;
  const btnGps = document.getElementById('btn-obs-gps');
  if (btnGps) btnGps.textContent = dict.takeMeThere;
  const btnSim = document.getElementById('btn-obs-sim');
  if (btnSim) btnSim.textContent = dict.simWalkStep;
  const btnRes = document.getElementById('btn-obs-resolve');
  if (btnRes) btnRes.textContent = dict.markResolved;

  const langName = detectedDialectInfo.languageName || 'Local Language';
  const dialectLabel = detectedDialectInfo.dialect ? ` (${detectedDialectInfo.dialect})` : '';
  const toggleText = currentLanguage !== 'en' ? 'Switch to English' : `Switch to ${langName}${dialectLabel}`;
  const b1 = document.getElementById('btn-toggle-hausa');
  const b2 = document.getElementById('btn-toggle-hausa-ws');
  if (b1) b1.textContent = toggleText;
  if (b2) b2.textContent = toggleText;
}

function updateDialectDetection(locationStr) {
  const info = detectNigerianLanguage(locationStr);
  detectedDialectInfo = info;

  const regBanner = document.getElementById('hausa-lang-banner');
  const regText = document.getElementById('hausa-lang-text');
  const wsBanner = document.getElementById('farms-lang-banner');
  const wsText = document.getElementById('farms-lang-text');

  if (info.detected) {
    const msg = `${info.state} (${info.region}) detected · Native Language: ${info.dialect}. ${info.greeting}`;
    if (regBanner && regText) {
      regText.textContent = msg;
      regBanner.style.display = 'flex';
    }
    if (wsBanner && wsText) {
      wsText.textContent = `${info.state} (${info.dialect})`;
      wsBanner.style.display = 'flex';
    }
    applyLanguage(currentLanguage);
  } else {
    if (regBanner) regBanner.style.display = 'none';
    if (wsBanner) wsBanner.style.display = 'none';
  }
}

function initHausaLocalization() {
  const userLoc = document.getElementById('user-location');
  const farmLoc = document.getElementById('farm-location');
  const toggle1 = document.getElementById('btn-toggle-hausa');
  const toggle2 = document.getElementById('btn-toggle-hausa-ws');

  userLoc?.addEventListener('input', () => updateDialectDetection(userLoc.value));
  farmLoc?.addEventListener('input', () => updateDialectDetection(farmLoc.value));

  const onToggle = () => {
    const targetCode = detectedDialectInfo.languageCode && detectedDialectInfo.languageCode !== 'en'
      ? detectedDialectInfo.languageCode
      : 'ha';
    applyLanguage(currentLanguage === 'en' ? targetCode : 'en');
  };
  toggle1?.addEventListener('click', onToggle);
  toggle2?.addEventListener('click', onToggle);
}

function initUserRegistration(sectorApi) {
  const SERVICE_TO_WORKSPACE = {
    farmS: 'farms-workspace',
    Tlog: 'tlog-workspace',
    Biotx: 'biotx-workspace',
    techx: 'techx-workspace',
  };

  function prefillFarmForm(user) {
    if (!user) return;
    const fName = document.getElementById('farm-farmer-name');
    const fPhone = document.getElementById('farm-phone');
    const fLoc = document.getElementById('farm-location');
    const fIdType = document.getElementById('farm-id-type');
    const fIdNum = document.getElementById('farm-id-number');
    if (fName && !fName.value) fName.value = user.full_name || '';
    if (fPhone && !fPhone.value) fPhone.value = user.phone_number || '';
    if (fLoc && !fLoc.value) fLoc.value = user.location || '';
    if (fIdType && user.id_type) fIdType.value = user.id_type;
    if (fIdNum && !fIdNum.value) fIdNum.value = user.id_number || '';
    if (user.location) updateDialectDetection(user.location);
  }

  // On index.html: handle ?launch=<service> redirect from /register and prefill saved user
  const launchService = new URLSearchParams(window.location.search).get('launch');
  if (launchService && SERVICE_TO_WORKSPACE[launchService] && sectorApi && document.getElementById('active-sector-panel')) {
    sectorApi.openSector(SERVICE_TO_WORKSPACE[launchService]);
  }
  try {
    const savedUser = JSON.parse(localStorage.getItem('tx_registered_user_v1') || 'null');
    if (savedUser) prefillFarmForm(savedUser);
  } catch {
    // ignore
  }

  const form = document.getElementById('user-reg-form');
  const feedback = document.getElementById('user-reg-feedback');
  if (!form || !feedback) return;

  const requestedService = new URLSearchParams(window.location.search).get('service');
  if (requestedService && SERVICE_TO_WORKSPACE[requestedService]) {
    const regHeading = document.getElementById('register-heading');
    if (regHeading) regHeading.textContent = `Register for ${requestedService}`;
    const submitBtn = document.getElementById('user-reg-submit-btn');
    if (submitBtn) submitBtn.textContent = `Register & Launch ${requestedService} →`;
    const serviceField = document.getElementById('service-selector-field');
    if (serviceField) serviceField.style.display = 'none';
    form.querySelectorAll('input[name="selected_services"]').forEach((cb) => {
      cb.checked = cb.value === requestedService;
    });
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const full_name = form.full_name.value.trim();
    const phone_number = form.phone_number.value.trim();
    const email = form.email.value.trim();
    const location = form.location.value.trim();
    const id_type = form.id_type.value;
    const id_number = form.id_number.value.trim();
    const selected_services = Array.from(form.querySelectorAll('input[name="selected_services"]:checked')).map((el) => el.value);

    if (!full_name || !phone_number || !location || !id_number || !selected_services.length) {
      feedback.textContent = 'Please complete your details, ID number, and select at least one service.';
      feedback.classList.add('is-visible');
      return;
    }

    try {
      const res = await fetch(`${API_BASE}/users/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          full_name,
          phone_number,
          email,
          location,
          id_type,
          id_number,
          selected_services,
          preferred_language: currentLanguage,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        try {
          localStorage.setItem('tx_registered_user_v1', JSON.stringify(data.user));
        } catch {
          // ignore
        }
        const primaryService = selected_services[0];
        feedback.textContent = `Welcome, ${full_name}! Registered with ${selected_services.join(', ')}. Launching ${primaryService}...`;
        feedback.classList.add('is-visible');

        const targetWs = SERVICE_TO_WORKSPACE[primaryService];
        if (targetWs && sectorApi && document.getElementById('active-sector-panel')) {
          if (selected_services.includes('farmS')) prefillFarmForm(data.user);
          sectorApi.openSector(targetWs);
        } else {
          window.location.href = `/?launch=${encodeURIComponent(primaryService)}#active-sector-panel`;
        }
        return;
      }
    } catch {
      // ignore
    }

    feedback.textContent = 'Unable to register right now. Please try again.';
    feedback.classList.add('is-visible');
  });
}

/* Interactive Previews & Simulators for Tlog, techx, and Biotx */
function initSectorPreviews() {
  const tlogRates = {
    passenger: { base: 700, perKm: 220, speed: 38, label: 'Tlog Passenger fare' },
    cargo: { base: 1800, perKm: 420, speed: 30, label: 'Tlog Cargo freight' },
    express: { base: 1100, perKm: 300, speed: 45, label: 'Tlog Express parcel' },
  };
  let activeTlogMode = 'passenger';
  const distanceSlider = document.getElementById('tl-distance-slider');

  function updateTlogPreview() {
    const dist = Number(distanceSlider?.value || 8);
    const rate = tlogRates[activeTlogMode] || tlogRates.passenger;
    const fare = Math.round(rate.base + dist * rate.perKm);
    const eta = Math.max(4, Math.round((dist / rate.speed) * 60 + 3));
    const dVal = document.getElementById('tl-distance-val');
    if (dVal) dVal.textContent = `${dist.toFixed(1)} km`;
    const m1 = document.getElementById('tl-m1-val');
    const s1 = document.getElementById('tl-m1-sub');
    const m2 = document.getElementById('tl-m2-val');
    if (m1) m1.textContent = `₦${fare.toLocaleString()}`;
    if (s1) s1.textContent = rate.label;
    if (m2) m2.textContent = `${eta} min`;
    const bar1 = document.getElementById('tl-bar-1');
    const bar2 = document.getElementById('tl-bar-2');
    if (bar1) bar1.style.width = `${Math.min(100, Math.round((fare / 22000) * 100))}%`;
    if (bar2) bar2.style.width = `${Math.min(100, Math.round((eta / 90) * 100))}%`;
  }

  document.querySelectorAll('[data-tlog]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-tlog]').forEach((b) => b.setAttribute('aria-selected', 'false'));
      btn.setAttribute('aria-selected', 'true');
      activeTlogMode = btn.dataset.tlog || 'passenger';
      updateTlogPreview();
    });
  });

  distanceSlider?.addEventListener('input', updateTlogPreview);

  const phSlider = document.getElementById('bx-ph-slider');
  let activeBiotxMode = 'soil';
  function updateBiotx() {
    const ph = Number(phSlider?.value || 6.8);
    document.getElementById('bx-ph-val').textContent = ph.toFixed(1);
    const optimal = activeBiotxMode === 'soil' ? 6.6 : 2.6;
    const viability = Math.max(42, Math.round(100 - Math.abs(ph - optimal) * 14));
    document.getElementById('bx-m1-val').textContent = `${viability}%`;
    const bar1 = document.getElementById('bx-bar-1');
    if (bar1) bar1.style.width = `${viability}%`;
  }
  phSlider?.addEventListener('input', updateBiotx);

  document.querySelectorAll('[data-biotx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-biotx]').forEach((b) => b.setAttribute('aria-selected', 'false'));
      btn.setAttribute('aria-selected', 'true');
      activeBiotxMode = btn.dataset.biotx;
      if (activeBiotxMode === 'soil') {
        if (phSlider) phSlider.value = '6.8';
        document.getElementById('bx-m2-val').textContent = '-41% Urea';
        document.getElementById('bx-m2-sub').textContent = 'Verified estate trials';
      } else {
        if (phSlider) phSlider.value = '2.6';
        document.getElementById('bx-m2-val').textContent = '88% Detox';
        document.getElementById('bx-m2-sub').textContent = 'Tailings bio-leaching';
      }
      updateBiotx();
    });
  });

  const techxData = {
    vision: { v1: '8 ms', s1: 'On-device TensorRT', v2: '99.1%', s2: 'Verified field precision', prompt: 'Geospatial ViT: 1.2 cm/px canopy frame ready.' },
    anomaly: { v1: '0 kbps', s1: 'Air-gapped inference', v2: '99.4%', s2: 'Equipment anomaly recall', prompt: 'Time-Series: Mill vibration stream buffered locally.' },
    grading: { v1: '11 ms', s1: 'Offline kernel grading', v2: '98.7%', s2: 'Moisture & grade accuracy', prompt: 'Grain Grading: Cooperative sample tray ready.' },
  };
  let activeTechx = 'vision';
  document.querySelectorAll('[data-techx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-techx]').forEach((b) => b.setAttribute('aria-selected', 'false'));
      btn.setAttribute('aria-selected', 'true');
      activeTechx = btn.dataset.techx;
      const d = techxData[activeTechx];
      document.getElementById('tx-m1-val').textContent = d.v1;
      document.getElementById('tx-m1-sub').textContent = d.s1;
      document.getElementById('tx-m2-val').textContent = d.v2;
      document.getElementById('tx-m2-sub').textContent = d.s2;
      document.getElementById('tx-sample-prompt').textContent = d.prompt;
    });
  });

  document.getElementById('btn-tx-run')?.addEventListener('click', () => {
    const latency = (6.2 + Math.random() * 3.4).toFixed(1);
    const conf = (97.5 + Math.random() * 2.1).toFixed(1);
    document.getElementById('tx-m1-val').textContent = `${latency} ms`;
    document.getElementById('tx-m2-val').textContent = `${conf}%`;
    document.getElementById('tx-sample-prompt').textContent = `Inference complete (${activeTechx}) — ${conf}% confidence in ${latency} ms (offline).`;
  });
}

/* User Reviews Section */
function initReviews() {
  const reviews = [
    {
      platform: 'farmS',
      author: 'Ibrahim Musa',
      role: 'Commercial Maize Grower · Kano',
      quote: 'Walking our 14.8 ha boundary on the farmS app took ten minutes. The rain alerts and NDVI stress warnings saved our second planting.',
    },
    {
      platform: 'Tlog',
      author: 'Alh. Musa Abdullahi',
      role: 'Agro-Cargo & Fleet Coordinator · Kano',
      quote: 'Tlog dispatch engine cut our commercial haulage wait times to under 15 minutes with live fare and GPS tracking.',
    },
    {
      platform: 'techx',
      author: 'Dr. Grace Adeyemi',
      role: 'Cooperative Operations Lead',
      quote: 'techx runs completely offline at our rural collection hubs. Grain grading now takes seconds with transparent visual evidence.',
    },
    {
      platform: 'Biotx',
      author: 'Dr. Samuel Kofi',
      role: 'Agronomy & Soil Director',
      quote: 'Pairing Biotx rhizosphere inoculants with farmS dosing maps reduced our synthetic urea spend by 41% across three seasons.',
    },
  ];

  const grid = document.getElementById('reviews-grid');
  const filterBtns = document.querySelectorAll('[data-rev]');
  if (!grid) return;

  function render(filter) {
    const list = filter === 'all' ? reviews : reviews.filter((r) => r.platform === filter);
    grid.innerHTML = list
      .map(
        (r) => `
        <article class="case-card">
          <span class="case-card__sector">${escapeHtml(r.platform)}</span>
          <p class="case-card__body" style="color: var(--ink-primary); font-size: 1rem;">&ldquo;${escapeHtml(r.quote)}&rdquo;</p>
          <div class="case-card__outcome">${escapeHtml(r.author)} &middot; ${escapeHtml(r.role)}</div>
        </article>`
      )
      .join('');
  }

  render('all');
  filterBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      filterBtns.forEach((b) => b.setAttribute('aria-selected', 'false'));
      btn.setAttribute('aria-selected', 'true');
      render(btn.dataset.rev);
    });
  });
}

/* farmSense Hub: Walk-Around GPS, Crop Suitability & Observation Navigation */
async function initFarmerHub() {
  const canvas = document.getElementById('walk-canvas');
  const pointsCountEl = document.getElementById('walk-points-count');
  const areaDisplayEl = document.getElementById('walk-area-display');
  const cropPreviewEl = document.getElementById('walk-crop-preview');
  const simBtn = document.getElementById('btn-sim-walk');
  const gpsBtn = document.getElementById('btn-device-gps');
  const clearBtn = document.getElementById('btn-clear-walk');
  const form = document.getElementById('farm-reg-form');
  const feedback = document.getElementById('farm-reg-feedback');
  const farmSelect = document.getElementById('registered-farm-select');

  const obsSelect = document.getElementById('obs-select');
  const obsCanvas = document.getElementById('obs-nav-canvas');
  const obsGuidanceEl = document.getElementById('obs-nav-guidance');
  const obsDetailsEl = document.getElementById('obs-nav-details');
  const btnObsGps = document.getElementById('btn-obs-gps');
  const btnObsSim = document.getElementById('btn-obs-sim');
  const btnObsResolve = document.getElementById('btn-obs-resolve');

  if (!canvas || !form || !farmSelect) return;
  const ctx = canvas.getContext('2d');
  const obsCtx = obsCanvas?.getContext('2d');

  let points = [];
  const baseLat = 11.98;
  const baseLng = 8.52;

  let cachedFarms = readCache().farms || [];
  let cachedHistorical = readCache().historicalRecords || [];
  let cachedSatelliteHistory = readCache().satelliteHistory || [];
  let activeFarm = null;
  let activeObservations = [];
  let currentWalkerPos = null;
  let gpsWatchId = null;

  // High-resolution free satellite imagery map (Esri 0.3m-0.5m + Sentinel-2 10m)
  const satMapEl = document.getElementById('sat-map');
  const satLayerSelect = document.getElementById('sat-layer-select');
  const satMapMetaEl = document.getElementById('sat-map-meta');
  const satScenesStripEl = document.getElementById('sat-scenes-strip');
  const btnSyncSentinel = document.getElementById('btn-sync-sentinel');

  const SAT_LAYERS = {
    'esri-world-imagery': {
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      attribution: 'Tiles &copy; Esri &mdash; Maxar Vivid (0.3m–0.5m)',
      maxZoom: 19,
      label: 'Esri World Imagery (0.3m–0.5m HD)',
    },
    'esri-clarity': {
      url: 'https://clarity.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      attribution: 'Tiles &copy; Esri Clarity (0.3m Ortho)',
      maxZoom: 19,
      label: 'Esri Clarity (0.3m Sharp Ortho)',
    },
    'sentinel2-cloudless': {
      url: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2021_3857/default/g/{z}/{y}/{x}.jpg',
      attribution: 'Sentinel-2 cloudless &copy; EOX / ESA Copernicus (10m)',
      maxZoom: 15,
      label: 'Copernicus Sentinel-2 Cloudless (10m)',
    },
    'osm-reference': {
      url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
      label: 'OpenStreetMap Reference',
    },
  };

  let satMap = null;
  let satTileLayer = null;
  let satOverlayGroup = null;

  function setSatBaseLayer(layerKey) {
    if (!satMap || !window.L) return;
    const cfg = SAT_LAYERS[layerKey] || SAT_LAYERS['esri-world-imagery'];
    if (satTileLayer) satMap.removeLayer(satTileLayer);
    satTileLayer = window.L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: cfg.maxZoom,
    }).addTo(satMap);
    if (satMapMetaEl) {
      satMapMetaEl.textContent = `Active feed: ${cfg.label} · Free & keyless`;
    }
  }

  if (satMapEl && window.L) {
    satMap = window.L.map(satMapEl, { zoomControl: true }).setView([baseLat, baseLng], 15);
    satOverlayGroup = window.L.layerGroup().addTo(satMap);
    setSatBaseLayer(satLayerSelect?.value || 'esri-world-imagery');
    satLayerSelect?.addEventListener('change', () => setSatBaseLayer(satLayerSelect.value));
  }

  function updateSatelliteMap(farm, observations = []) {
    if (!satMap || !satOverlayGroup || !window.L) return;
    satOverlayGroup.clearLayers();
    const coords = (farm?.coordinates || []).filter((c) => Number.isFinite(Number(c.lat)) && Number.isFinite(Number(c.lng)));
    if (coords.length >= 3) {
      const latLngs = coords.map((c) => [Number(c.lat), Number(c.lng)]);
      const poly = window.L.polygon(latLngs, {
        color: '#10b981',
        weight: 2.5,
        fillColor: '#10b981',
        fillOpacity: 0.16,
      }).addTo(satOverlayGroup);
      poly.bindPopup(`<strong>${escapeHtml(farm.farm_name || 'Farm Plot')}</strong><br/>${farm.area_hectares || '—'} ha · ${escapeHtml(farm.crop_type || '')}`);
      satMap.fitBounds(poly.getBounds(), { padding: [28, 28], maxZoom: 18 });
    } else if (coords.length > 0) {
      satMap.setView([Number(coords[0].lat), Number(coords[0].lng)], 16);
    }

    for (const obs of observations) {
      if (!Number.isFinite(Number(obs.lat)) || !Number.isFinite(Number(obs.lng))) continue;
      const color = obs.severity === 'high' ? '#ef4444' : obs.severity === 'medium' ? '#f59e0b' : '#38bdf8';
      window.L.circleMarker([Number(obs.lat), Number(obs.lng)], {
        radius: 6,
        color: '#ffffff',
        weight: 1.5,
        fillColor: color,
        fillOpacity: 0.92,
      })
        .bindPopup(`<strong>${escapeHtml(obs.title || 'Observation')}</strong><br/>${escapeHtml(obs.observation_type || '')} (${escapeHtml(obs.severity || 'low')})`)
        .addTo(satOverlayGroup);
    }
    setTimeout(() => satMap.invalidateSize(), 120);
  }

  async function loadSentinel2Scenes(centroid) {
    if (!satScenesStripEl || !centroid) return;
    const lat = Number(centroid.lat);
    const lng = Number(centroid.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    satScenesStripEl.innerHTML = '<div class="insight-tile" style="font-size: 0.82rem; color: var(--ink-secondary);">Querying Element84 Earth Search (Sentinel-2 L2A 10m)...</div>';
    try {
      const res = await fetch(`${API_BASE}/farms/satellite-scenes?lat=${lat}&lng=${lng}&cloudMax=35&limit=4`);
      if (!res.ok) throw new Error('STAC request failed');
      const data = await res.json();
      const scenes = data.scenes || [];
      if (!scenes.length) {
        satScenesStripEl.innerHTML = `<div class="insight-tile" style="font-size: 0.82rem; color: var(--ink-secondary);">No recent cloud-free Sentinel-2 scenes cached (${escapeHtml(data.source || 'offline')}). High-res Esri basemap remains active.</div>`;
        return;
      }
      satScenesStripEl.innerHTML = scenes
        .map(
          (sc) => `
          <div class="insight-tile" style="display: grid; gap: 0.35rem;">
            ${sc.thumbnail_url ? `<img src="${escapeHtml(sc.thumbnail_url)}" alt="Sentinel-2 pass ${escapeHtml(sc.date)}" style="width: 100%; height: 96px; object-fit: cover; border-radius: 4px;" loading="lazy" />` : ''}
            <div class="insight-tile__label">${escapeHtml(sc.date)} · ${escapeHtml(sc.platform)}</div>
            <div style="font-size: 0.84rem; font-weight: 600; color: var(--ink-primary);">Cloud: ${sc.cloud_cover ?? '—'}% · ${sc.resolution_m}m</div>
            <div class="insight-tile__sub">Tile ${escapeHtml(sc.mgrs_tile)} · Sun ${sc.sun_elevation ?? '—'}&deg;</div>
          </div>`
        )
        .join('');
    } catch {
      satScenesStripEl.innerHTML = '<div class="insight-tile" style="font-size: 0.82rem; color: var(--ink-secondary);">Sentinel-2 STAC offline; using cached local indices &amp; Esri tiles.</div>';
    }
  }

  btnSyncSentinel?.addEventListener('click', async () => {
    const origText = btnSyncSentinel.textContent;
    btnSyncSentinel.disabled = true;
    btnSyncSentinel.textContent = 'Syncing Cloud + Co-Engines...';
    try {
      const syncRes = await fetch(`${API_BASE}/farms/satellite-sync`, { method: 'POST' });
      if (syncRes.ok) {
        const syncData = await syncRes.json();
        if (satMapMetaEl) {
          satMapMetaEl.textContent = `Cloud-streamed (0 local image storage) · ${syncData.new_passes_ingested} new pass(es) · ${syncData.co_engines_updated} co-engine(s) updated`;
        }
        if (activeFarm?.id) {
          await loadFarmInsights(activeFarm.id);
        }
      }
    } catch {
      // fallback to scene preview refresh
    } finally {
      btnSyncSentinel.disabled = false;
      btnSyncSentinel.textContent = origText;
    }
    const coords = activeFarm?.coordinates || [];
    const centroid = coords.length
      ? {
          lat: coords.reduce((s, c) => s + Number(c.lat), 0) / coords.length,
          lng: coords.reduce((s, c) => s + Number(c.lng), 0) / coords.length,
        }
      : { lat: baseLat, lng: baseLng };
    loadSentinel2Scenes(centroid);
  });

  updateOfflineBadge();

  // Fetch & cache historical records for offline crop suitability
  try {
    const hRes = await fetch(`${API_BASE}/farms/historical-records`);
    if (hRes.ok) {
      cachedHistorical = (await hRes.json()).records || [];
      writeCache({ historicalRecords: cachedHistorical });
    }
  } catch {
    // use cachedHistorical
  }

  // Fetch & cache historical satellite imagery for offline AI health prediction
  try {
    const sRes = await fetch(`${API_BASE}/farms/satellite-history`);
    if (sRes.ok) {
      cachedSatelliteHistory = (await sRes.json()).records || [];
      writeCache({ satelliteHistory: cachedSatelliteHistory });
    }
  } catch {
    // use cachedSatelliteHistory
  }

  function computeAreaHectares(pts) {
    if (pts.length < 3) return 0;
    let area = 0;
    for (let i = 0; i < pts.length; i++) {
      const j = (i + 1) % pts.length;
      area += pts[i].x * pts[j].y - pts[j].x * pts[i].y;
    }
    const sqMeters = Math.abs(area / 2) * (2.2 * 2.2);
    return Number((sqMeters / 10000).toFixed(2));
  }

  async function updatePolygonCropPreview() {
    if (!cropPreviewEl) return;
    if (points.length < 3) {
      cropPreviewEl.textContent = 'Map >= 3 boundary points to preview historical crop suitability.';
      return;
    }
    const coordinates = points.map((p) => ({ lat: p.lat, lng: p.lng }));
    let rec = null;
    try {
      const res = await fetch(`${API_BASE}/farms/recommend-crop`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ coordinates }),
      });
      if (res.ok) rec = await res.json();
    } catch {
      // Offline fallback using cached historical records
    }
    if (!rec) {
      rec = recommendBestCrop(cachedHistorical, coordinates);
    }
    cropPreviewEl.textContent = `Recommended: ${rec.recommended_crop} (${rec.confidence_score}% match · Alt: ${rec.alternative_crop})`;
  }

  function drawWalkCanvas() {
    ctx.fillStyle = '#FAF9F5';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = 'rgba(31, 74, 56, 0.08)';
    ctx.lineWidth = 1;
    for (let x = 40; x < canvas.width; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, canvas.height);
      ctx.stroke();
    }
    for (let y = 35; y < canvas.height; y += 35) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(canvas.width, y);
      ctx.stroke();
    }

    if (points.length > 0) {
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
      if (points.length >= 3) {
        ctx.closePath();
        ctx.fillStyle = 'rgba(31, 74, 56, 0.14)';
        ctx.fill();
      }
      ctx.strokeStyle = '#1F4A38';
      ctx.lineWidth = 2;
      ctx.stroke();

      points.forEach((p, idx) => {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = idx === 0 ? '#B56734' : '#1F4A38';
        ctx.fill();
      });
    }

    const ha = computeAreaHectares(points);
    pointsCountEl.textContent = `${points.length} points`;
    areaDisplayEl.textContent = `${ha.toFixed(2)} ha`;
    updatePolygonCropPreview();
  }

  function addPoint(x, y, latOverride, lngOverride) {
    const lat = latOverride ?? Number((baseLat + (canvas.height - y) * 0.00004).toFixed(5));
    const lng = lngOverride ?? Number((baseLng + x * 0.00004).toFixed(5));
    points.push({ x, y, lat, lng });
    drawWalkCanvas();
  }

  canvas.addEventListener('click', (e) => {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    addPoint((e.clientX - rect.left) * scaleX, (e.clientY - rect.top) * scaleY);
  });

  simBtn?.addEventListener('click', () => {
    points = [];
    const cx = canvas.width / 2 + (Math.random() * 40 - 20);
    const cy = canvas.height / 2 + (Math.random() * 20 - 10);
    const rx = 120 + Math.random() * 40;
    const ry = 55 + Math.random() * 20;
    for (let i = 0; i < 5; i++) {
      const angle = (i / 5) * Math.PI * 2;
      const jitter = 0.85 + Math.random() * 0.3;
      addPoint(cx + Math.cos(angle) * rx * jitter, cy + Math.sin(angle) * ry * jitter);
    }
  });

  gpsBtn?.addEventListener('click', () => {
    if (!navigator.geolocation) {
      simBtn?.click();
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const idx = points.length;
        addPoint(100 + (idx * 90) % 340, 60 + ((idx * 55) % 110), Number(pos.coords.latitude.toFixed(5)), Number(pos.coords.longitude.toFixed(5)));
      },
      () => simBtn?.click(),
      { timeout: 3000 }
    );
  });

  clearBtn?.addEventListener('click', () => {
    points = [];
    drawWalkCanvas();
  });

  drawWalkCanvas();

  function drawObsMap() {
    if (!obsCtx || !obsCanvas) return;
    obsCtx.fillStyle = '#FAF9F5';
    obsCtx.fillRect(0, 0, obsCanvas.width, obsCanvas.height);

    if (!activeFarm || !Array.isArray(activeFarm.coordinates) || activeFarm.coordinates.length < 3) return;

    const allPts = [...activeFarm.coordinates, ...activeObservations, ...(currentWalkerPos ? [currentWalkerPos] : [])];
    const lats = allPts.map((p) => Number(p.lat));
    const lngs = allPts.map((p) => Number(p.lng));
    const minLat = Math.min(...lats) - 0.0006;
    const maxLat = Math.max(...lats) + 0.0006;
    const minLng = Math.min(...lngs) - 0.0006;
    const maxLng = Math.max(...lngs) + 0.0006;

    const project = (pt) => ({
      x: 24 + ((Number(pt.lng) - minLng) / Math.max(0.0001, maxLng - minLng)) * (obsCanvas.width - 48),
      y: obsCanvas.height - 24 - ((Number(pt.lat) - minLat) / Math.max(0.0001, maxLat - minLat)) * (obsCanvas.height - 48),
    });

    // Draw farm polygon
    obsCtx.beginPath();
    activeFarm.coordinates.forEach((c, idx) => {
      const p = project(c);
      if (idx === 0) obsCtx.moveTo(p.x, p.y);
      else obsCtx.lineTo(p.x, p.y);
    });
    obsCtx.closePath();
    obsCtx.fillStyle = 'rgba(31, 74, 56, 0.1)';
    obsCtx.fill();
    obsCtx.strokeStyle = '#1F4A38';
    obsCtx.lineWidth = 2;
    obsCtx.stroke();

    const selectedId = Number(obsSelect?.value);
    const targetObs = activeObservations.find((o) => o.id === selectedId);

    // Draw line from walker to target observation
    if (currentWalkerPos && targetObs) {
      const wP = project(currentWalkerPos);
      const tP = project(targetObs);
      obsCtx.beginPath();
      obsCtx.setLineDash([5, 4]);
      obsCtx.moveTo(wP.x, wP.y);
      obsCtx.lineTo(tP.x, tP.y);
      obsCtx.strokeStyle = '#B56734';
      obsCtx.lineWidth = 2;
      obsCtx.stroke();
      obsCtx.setLineDash([]);
    }

    // Draw observations
    activeObservations.forEach((o) => {
      const p = project(o);
      obsCtx.beginPath();
      obsCtx.arc(p.x, p.y, o.id === selectedId ? 7 : 5, 0, Math.PI * 2);
      obsCtx.fillStyle = o.status === 'resolved' ? '#676E69' : '#B56734';
      obsCtx.fill();
    });

    // Draw farmer walker position
    if (currentWalkerPos) {
      const wP = project(currentWalkerPos);
      obsCtx.beginPath();
      obsCtx.arc(wP.x, wP.y, 6, 0, Math.PI * 2);
      obsCtx.fillStyle = '#1F4A38';
      obsCtx.fill();
      obsCtx.strokeStyle = '#FFFFFF';
      obsCtx.lineWidth = 2;
      obsCtx.stroke();
    }
  }

  function updateNavGuidance(headingDeg) {
    if (!obsSelect || !obsGuidanceEl || !obsDetailsEl) return;
    const selectedId = Number(obsSelect.value);
    const target = activeObservations.find((o) => o.id === selectedId);
    if (!target || !currentWalkerPos) {
      obsGuidanceEl.textContent = 'No open observations for this farm.';
      obsDetailsEl.textContent = '—';
      drawObsMap();
      return;
    }
    const nav = getNavigationGuidance(currentWalkerPos, target, {
      headingDeg,
      polygon: activeFarm?.coordinates || [],
    });
    obsGuidanceEl.textContent = nav.instruction;
    obsDetailsEl.textContent = `${target.observation_type.toUpperCase()} · Severity: ${target.severity} · ${target.notes}`;
    drawObsMap();
  }

  async function loadObservations(farmId) {
    if (!obsSelect) return;
    let obs = [];
    try {
      const res = await fetch(`${API_BASE}/farms/${farmId}/observations`);
      if (res.ok) {
        obs = (await res.json()).observations || [];
        const cache = readCache();
        writeCache({ observationsByFarm: { ...(cache.observationsByFarm || {}), [farmId]: obs } });
      }
    } catch {
      obs = (readCache().observationsByFarm || {})[farmId] || [];
    }

    activeObservations = obs;
    if (!obs.length) {
      obsSelect.innerHTML = '<option value="">No observations</option>';
      updateNavGuidance();
      return;
    }

    obsSelect.innerHTML = obs
      .map((o) => `<option value="${o.id}">${escapeHtml(o.title)} [${o.status.toUpperCase()}]</option>`)
      .join('');

    if (activeFarm?.coordinates?.length) {
      currentWalkerPos = { ...activeFarm.coordinates[0] };
    }
    updateNavGuidance();
  }

  obsSelect?.addEventListener('change', () => updateNavGuidance());

  btnObsSim?.addEventListener('click', () => {
    const target = activeObservations.find((o) => o.id === Number(obsSelect?.value));
    if (!target || !currentWalkerPos) return;
    currentWalkerPos = {
      lat: currentWalkerPos.lat + (Number(target.lat) - currentWalkerPos.lat) * 0.4,
      lng: currentWalkerPos.lng + (Number(target.lng) - currentWalkerPos.lng) * 0.4,
    };
    updateNavGuidance();
  });

  btnObsGps?.addEventListener('click', () => {
    if (!navigator.geolocation) {
      btnObsSim?.click();
      return;
    }
    if (gpsWatchId != null) navigator.geolocation.clearWatch(gpsWatchId);
    gpsWatchId = navigator.geolocation.watchPosition(
      (pos) => {
        currentWalkerPos = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        updateNavGuidance(pos.coords.heading);
      },
      () => btnObsSim?.click(),
      { enableHighAccuracy: true, timeout: 4000 }
    );
  });

  btnObsResolve?.addEventListener('click', async () => {
    const obsId = Number(obsSelect?.value);
    if (!activeFarm || !obsId) return;
    try {
      const res = await fetch(`${API_BASE}/farms/${activeFarm.id}/observations/${obsId}/resolve`, { method: 'POST' });
      if (res.ok) {
        await loadObservations(activeFarm.id);
        return;
      }
    } catch {
      // Queue offline resolution
      const q = readSyncQueue();
      q.push({ type: 'resolve_observation', farmId: activeFarm.id, obsId });
      writeSyncQueue(q);
      activeObservations = activeObservations.map((o) => (o.id === obsId ? { ...o, status: 'resolved' } : o));
      updateOfflineBadge();
      updateNavGuidance();
    }
  });

  async function loadRegisteredFarms(selectId) {
    try {
      const res = await fetch(`${API_BASE}/farms`);
      if (res.ok) {
        cachedFarms = (await res.json()).farms || [];
        writeCache({ farms: cachedFarms });
      }
    } catch {
      // use cachedFarms
    }

    if (!cachedFarms.length) {
      farmSelect.innerHTML = '<option value="">No farms registered</option>';
      return;
    }
    farmSelect.innerHTML = cachedFarms
      .map((f) => `<option value="${f.id}">${escapeHtml(f.farm_name)} (${escapeHtml(f.crop_type)} · ${f.area_hectares} ha)</option>`)
      .join('');
    if (selectId) farmSelect.value = String(selectId);
    await loadFarmInsights(farmSelect.value);
  }

  function renderAiHealthPrediction(ai, weather = {}) {
    const scoreEl = document.getElementById('ai-health-score');
    const statusEl = document.getElementById('ai-health-status');
    const prevCropsEl = document.getElementById('ai-prev-crops');
    const ndvi14dEl = document.getElementById('ai-ndvi-14d');
    const spectralEl = document.getElementById('ai-spectral-summary');
    const yieldValEl = document.getElementById('ai-yield-val');
    const yieldSubEl = document.getElementById('ai-yield-sub');
    const riskEl = document.getElementById('ai-risk-breakdown');
    const interpEl = document.getElementById('ai-interpretation');
    const prescEl = document.getElementById('ai-prescriptions');
    if (!scoreEl || !ai) return;

    scoreEl.textContent = `${ai.predicted_health_score}/100`;
    statusEl.textContent = ai.predicted_status;
    if (ai.predicted_health_score >= 75) {
      statusEl.style.background = 'rgba(27, 67, 50, 0.12)';
      statusEl.style.color = '#1B4332';
    } else if (ai.predicted_health_score >= 55) {
      statusEl.style.background = 'rgba(184, 93, 59, 0.12)';
      statusEl.style.color = '#B85D3B';
    } else {
      statusEl.style.background = 'rgba(185, 28, 28, 0.12)';
      statusEl.style.color = '#991B1B';
    }

    const prev = (ai.previously_cultivated || []).slice(0, 3).map((c) => `${c.crop} (${c.season})`).join(', ');
    prevCropsEl.textContent = prev ? `Previous: ${prev}` : 'Previous: Baseline satellite zone';
    ndvi14dEl.textContent = `NDVI ${ai.projected_ndvi_14d}`;
    if (ai.spectral_indices) {
      spectralEl.textContent = `NDVI ${ai.spectral_indices.ndvi} · NDRE ${ai.spectral_indices.ndre} · NDWI ${ai.spectral_indices.ndwi}`;
    }
    const yd =
      ai.yield_detection ||
      estimateFieldYieldFromIndices(
        ai.spectral_indices || {},
        activeFarm?.crop_type || 'Maize',
        activeFarm?.area_hectares || 1,
        ai.projected_ndvi_14d
      );
    if (yieldValEl && yieldSubEl && yd) {
      yieldValEl.textContent = `${yd.estimated_yield_tons_per_ha} t/ha · ${yd.estimated_total_tons} t`;
      yieldSubEl.textContent = `${yd.yield_efficiency_pct}% of ${yd.baseline_potential_tons_per_ha} t/ha · ${yd.yield_grade} · Limit: ${yd.limiting_index}`;
    }
    if (ai.risk_probabilities) {
      riskEl.textContent = `Drought ${ai.risk_probabilities.drought_stress_pct}% · Nutrient ${ai.risk_probabilities.nutrient_stress_pct}% · Pest ${ai.risk_probabilities.pest_disease_pct}%`;
    }
    interpEl.textContent = ai.human_interpretation || 'No interpretation available.';
    if (Array.isArray(ai.actionable_prescriptions) && ai.actionable_prescriptions.length) {
      prescEl.innerHTML = ai.actionable_prescriptions.map((p) => `<li>${escapeHtml(p)}</li>`).join('');
    } else {
      prescEl.innerHTML = '<li>Continue standard monitoring schedule.</li>';
    }

    const rec = ai.ai_recommendations || generateAIRecommendations(ai, {
      weather,
      currentCrop: activeFarm?.crop_type || 'Maize',
      coordinates: activeFarm?.coordinates || [],
      observations: activeObservations,
    });
    const strategyEl = document.getElementById('ai-rec-strategy');
    const fertEl = document.getElementById('ai-fert-decision');
    const waterEl = document.getElementById('ai-water-plan');
    const zonesEl = document.getElementById('ai-attention-zones');
    const actionsEl = document.getElementById('ai-rec-actions');
    const cropsEl = document.getElementById('ai-rec-crops');
    if (strategyEl && rec) {
      strategyEl.textContent = `${rec.overall_strategy} (${String(rec.priority_level || 'medium').toUpperCase()} PRIORITY)`;
    }
    if (fertEl && rec?.fertilizer_decision) {
      const fd = rec.fertilizer_decision;
      const fertColor = fd.apply_fertilizer ? '#B85D3B' : '#1B4332';
      const fertBg = fd.apply_fertilizer ? 'rgba(184, 93, 59, 0.08)' : 'rgba(27, 67, 50, 0.06)';
      fertEl.style.background = fertBg;
      fertEl.style.borderColor = fertColor;
      fertEl.innerHTML = `
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; flex-wrap: wrap;">
          <strong style="font-size: 0.86rem; color: ${fertColor};">${escapeHtml(fd.decision_summary)}</strong>
          <span style="font-family: var(--font-mono); font-size: 0.7rem; font-weight: 600; color: ${fertColor}; text-transform: uppercase;">${escapeHtml(fd.urgency)}</span>
        </div>
        <div style="font-size: 0.82rem; color: var(--ink-primary); margin-top: 0.3rem;"><strong>Easiest Method:</strong> ${escapeHtml(fd.easiest_method)}</div>
        <div style="font-size: 0.78rem; color: var(--ink-secondary); margin-top: 0.25rem;"><strong>Recommended Inputs:</strong> ${(fd.recommended_inputs || []).map((i) => escapeHtml(i)).join(' · ')}</div>
      `;
    }
    if (waterEl && rec?.water_management_plan) {
      const wp = rec.water_management_plan;
      const wColor = wp.condition === 'waterlogging' ? '#991B1B' : wp.condition === 'water_stress' ? '#B85D3B' : '#1B4332';
      const wBg = wp.condition === 'waterlogging' ? 'rgba(153, 27, 27, 0.06)' : wp.condition === 'water_stress' ? 'rgba(184, 93, 59, 0.07)' : 'rgba(27, 67, 50, 0.04)';
      waterEl.style.background = wBg;
      waterEl.style.borderColor = wColor;
      waterEl.innerHTML = `
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; flex-wrap: wrap;">
          <strong style="font-size: 0.85rem; color: ${wColor};">${escapeHtml(wp.summary)}</strong>
          <span style="font-family: var(--font-mono); font-size: 0.7rem; font-weight: 600; color: ${wColor}; text-transform: uppercase;">${escapeHtml(wp.condition.replace('_', ' '))} · ${escapeHtml(wp.severity)}</span>
        </div>
        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 0.65rem; margin-top: 0.45rem;">
          <div>
            <div style="font-family: var(--font-mono); font-size: 0.7rem; font-weight: 600; color: #1B4332;">MOST ECONOMIC-WISE METHODS</div>
            <ul style="margin: 0.25rem 0 0; padding-left: 1.1rem; font-size: 0.79rem; color: var(--ink-primary); line-height: 1.45;">
              ${(wp.economic_correction_methods || []).map((m) => `<li>${escapeHtml(m)}</li>`).join('')}
            </ul>
          </div>
          <div>
            <div style="font-family: var(--font-mono); font-size: 0.7rem; font-weight: 600; color: #1B4332;">GLOBAL BEST PRACTICES</div>
            <ul style="margin: 0.25rem 0 0; padding-left: 1.1rem; font-size: 0.79rem; color: var(--ink-secondary); line-height: 1.45;">
              ${(wp.global_best_practices || []).map((g) => `<li>${escapeHtml(g)}</li>`).join('')}
            </ul>
          </div>
        </div>
      `;
    }
    if (zonesEl) {
      const zones = rec?.attention_zones || [];
      if (!zones.length) {
        zonesEl.innerHTML = '<div style="font-size: 0.82rem; color: var(--ink-secondary);">No critical stress regions detected inside this farm boundary.</div>';
      } else {
        zonesEl.innerHTML = zones
          .map((z, idx) => {
            const sevColor = z.severity === 'high' ? '#991B1B' : z.severity === 'medium' ? '#B85D3B' : '#1B4332';
            return `
              <div style="padding: 0.6rem 0.75rem; background: var(--bg-primary, #F9F7F2); border-radius: 4px; border: 1px solid rgba(27,67,50,0.14);">
                <div style="display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; flex-wrap: wrap;">
                  <strong style="font-size: 0.86rem; color: var(--ink-primary);">${escapeHtml(z.zone_name)}</strong>
                  <span style="font-family: var(--font-mono); font-size: 0.7rem; font-weight: 600; color: ${sevColor}; text-transform: uppercase;">${escapeHtml(z.issue_type)} · ${escapeHtml(z.severity)}</span>
                </div>
                <div style="font-size: 0.78rem; color: var(--ink-secondary); margin-top: 0.2rem;"><strong>Data Read:</strong> ${escapeHtml(z.data_evidence)} (${z.lat}°, ${z.lng}°)</div>
                <div style="font-size: 0.81rem; color: var(--ink-primary); margin-top: 0.25rem;"><strong>Easiest Effective Method:</strong> ${escapeHtml(z.easiest_effective_method)}</div>
                <div style="font-size: 0.77rem; color: var(--ink-secondary); margin-top: 0.2rem;"><strong>Inputs:</strong> ${(z.input_recommendations || []).map((i) => escapeHtml(i)).join(' · ')}</div>
                <div style="margin-top: 0.45rem;">
                  <button type="button" class="btn-sm" data-nav-zone-idx="${idx}" style="border-color: #1B4332; color: #1B4332; font-weight: 600;">Navigate to Zone &rarr;</button>
                </div>
              </div>
            `;
          })
          .join('');

        zonesEl.querySelectorAll('[data-nav-zone-idx]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const zone = zones[Number(btn.dataset.navZoneIdx)];
            if (!zone) return;
            navigateToAttentionZone(zone);
          });
        });
      }
    }
    if (actionsEl && Array.isArray(rec?.recommended_actions)) {
      actionsEl.innerHTML = rec.recommended_actions
        .map((item) => {
          const badgeColor =
            item.priority === 'high' ? '#991B1B' : item.priority === 'medium' ? '#B85D3B' : '#1B4332';
          return `
            <div style="padding: 0.55rem 0.7rem; background: var(--bg-primary, #F9F7F2); border-radius: 4px; border: 1px solid rgba(27,67,50,0.1);">
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; flex-wrap: wrap;">
                <strong style="font-size: 0.85rem; color: var(--ink-primary);">${escapeHtml(item.category)}: ${escapeHtml(item.title)}</strong>
                <span style="font-family: var(--font-mono); font-size: 0.7rem; font-weight: 600; color: ${badgeColor}; text-transform: uppercase;">${escapeHtml(item.priority)} · ${escapeHtml(item.timing_window)}</span>
              </div>
              <div style="font-size: 0.83rem; color: var(--ink-primary); margin-top: 0.25rem;">${escapeHtml(item.action)}</div>
              <div style="font-size: 0.76rem; color: var(--ink-secondary); margin-top: 0.15rem;">${escapeHtml(item.rationale)}</div>
            </div>
          `;
        })
        .join('');
    }
    if (cropsEl && Array.isArray(rec?.next_cycle_crop_recommendations)) {
      cropsEl.innerHTML = rec.next_cycle_crop_recommendations
        .map(
          (c) => `
          <div style="padding: 0.5rem 0.65rem; background: var(--bg-primary, #F9F7F2); border-radius: 4px; border: 1px solid rgba(27,67,50,0.12);">
            <div style="display: flex; justify-content: space-between; font-weight: 600; font-size: 0.85rem; color: #1B4332;">
              <span>${escapeHtml(c.crop)}</span>
              <span>${c.suitability_score}%</span>
            </div>
            <div style="font-size: 0.75rem; color: var(--ink-secondary); margin-top: 0.2rem; line-height: 1.35;">${escapeHtml(c.reason)}</div>
          </div>
        `
        )
        .join('');
    }
  }

  function navigateToAttentionZone(zone) {
    const navCard = document.getElementById('obs-navigator-card');
    if (obsSelect && zone) {
      let targetId = zone.obs_id;
      if (!targetId) {
        const syntheticId = -1 * (Math.abs(zone.zone_id.split('').reduce((a, c) => a + c.charCodeAt(0), 0)) + 100);
        targetId = syntheticId;
        const syntheticObs = {
          id: syntheticId,
          title: zone.zone_name,
          observation_type: zone.issue_type,
          severity: zone.severity,
          notes: `${zone.easiest_effective_method} | Inputs: ${(zone.input_recommendations || []).join(', ')}`,
          lat: zone.lat,
          lng: zone.lng,
          status: 'open',
        };
        activeObservations = [syntheticObs, ...activeObservations.filter((o) => o.id !== syntheticId)];
        obsSelect.innerHTML = activeObservations
          .map((o) => `<option value="${o.id}">${escapeHtml(o.title)} [${o.status.toUpperCase()}]</option>`)
          .join('');
      }
      obsSelect.value = String(targetId);
      if (!currentWalkerPos && activeFarm?.coordinates?.length) {
        currentWalkerPos = { ...activeFarm.coordinates[0] };
      }
      updateNavGuidance();
      if (obsDetailsEl) {
        obsDetailsEl.textContent = `${zone.issue_type.toUpperCase()} (${zone.severity}) · Method: ${zone.easiest_effective_method} · Inputs: ${(zone.input_recommendations || []).join(', ')}`;
      }
      navCard?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  async function loadFarmInsights(farmId) {
    if (!farmId) return;
    activeFarm = cachedFarms.find((f) => String(f.id) === String(farmId)) || null;
    let d = null;

    try {
      const res = await fetch(`${API_BASE}/farms/${farmId}/insights`);
      if (res.ok) {
        d = await res.json();
        const cache = readCache();
        writeCache({ insightsByFarm: { ...(cache.insightsByFarm || {}), [farmId]: d } });
      }
    } catch {
      d = (readCache().insightsByFarm || {})[farmId] || null;
    }

    if (!d && activeFarm) {
      const rec = recommendBestCrop(cachedHistorical, activeFarm.coordinates || []);
      const offlineWeather = { temperature_c: rec.field_summary.temperature_c, rain_probability_pct: 35, humidity_pct: 55, forecast: 'Offline cached forecast' };
      const offlineAi = predictAndInterpretFarmHealth(cachedSatelliteHistory, offlineWeather, activeFarm.coordinates || [], activeFarm.crop_type);
      d = {
        farm_name: activeFarm.farm_name,
        area_hectares: activeFarm.area_hectares,
        plan_tier: activeFarm.plan_tier,
        centroid: rec.centroid,
        weather: offlineWeather,
        crop_health: { ndvi: 0.78, status: 'Healthy Canopy (Cached)', soil_moisture_pct: rec.field_summary.soil_moisture_pct, irrigation_advisory: 'Offline schedule', pest_risk: 'Cached advisory', agronomist_note: 'Offline mode active.' },
        crop_recommendation: rec,
        ai_health_prediction: offlineAi,
      };
    }

    await loadObservations(farmId);

    if (d) {
      document.getElementById('farm-meta-bar').textContent =
        `${d.farm_name} · ${d.area_hectares} ha · GPS (${d.centroid.lat}°, ${d.centroid.lng}°) · ${d.plan_tier.toUpperCase()}`;
      document.getElementById('ins-temp').textContent = `${d.weather.temperature_c}°C · ${d.weather.rain_probability_pct}% Rain`;
      document.getElementById('ins-forecast').textContent = d.weather.forecast;
      document.getElementById('ins-ndvi').textContent = `NDVI ${d.crop_health.ndvi}`;
      document.getElementById('ins-ndvi-status').textContent = d.crop_health.status;
      document.getElementById('ins-moisture').textContent = `${d.crop_health.soil_moisture_pct}%`;
      document.getElementById('ins-irrigation').textContent = d.crop_health.irrigation_advisory;
      document.getElementById('ins-pest').textContent = d.crop_health.pest_risk;
      document.getElementById('ins-agronomist').textContent = d.crop_health.agronomist_note;

      if (d.crop_recommendation) {
        document.getElementById('ins-best-crop').textContent = `${d.crop_recommendation.recommended_crop} (${d.crop_recommendation.confidence_score}%)`;
        document.getElementById('ins-best-crop-sub').textContent = `Alt: ${d.crop_recommendation.alternative_crop} · ${d.crop_recommendation.field_summary.historical_samples} historical records`;
      }

      const ai =
        d.ai_health_prediction ||
        (activeFarm
          ? predictAndInterpretFarmHealth(cachedSatelliteHistory, d.weather, activeFarm.coordinates || [], activeFarm.crop_type, {
              observations: activeObservations,
              area_hectares: activeFarm.area_hectares,
            })
          : null);
      if (ai) renderAiHealthPrediction(ai, d.weather);
      updateSatelliteMap(activeFarm, activeObservations);
      if (d.centroid) loadSentinel2Scenes(d.centroid);
    } else if (activeFarm) {
      updateSatelliteMap(activeFarm, activeObservations);
    }
  }

  farmSelect.addEventListener('change', () => loadFarmInsights(farmSelect.value));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const farmer_name = form.farmer_name.value.trim();
    const phone_number = form.phone_number.value.trim();
    const email = form.email?.value.trim() || '';
    const location = form.location.value.trim();
    const id_type = form.id_type.value;
    const id_number = form.id_number.value.trim();
    const farm_name = form.farm_name.value.trim();
    const crop_type = form.crop_type.value;
    const plan_tier = form.plan_tier.value;
    const area_hectares = computeAreaHectares(points);

    if (!farmer_name || !phone_number || !location || !id_number || !farm_name || points.length < 3 || area_hectares <= 0) {
      feedback.textContent = 'Please enter farmer name, phone, location, NIN/ID number, farm name, and map at least 3 GPS points.';
      feedback.classList.add('is-visible');
      return;
    }

    const coordinates = points.map((p) => ({ lat: p.lat, lng: p.lng }));
    const payload = { farmer_name, phone_number, email, location, id_type, id_number, farm_name, crop_type, plan_tier, coordinates, area_hectares };

    try {
      const res = await fetch(`${API_BASE}/farms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const saved = await res.json();
        const alertParts = [];
        if (saved.alerts?.sms?.sent) alertParts.push(`SMS sent to ${phone_number}`);
        if (saved.alerts?.email?.sent) alertParts.push(`Email sent to ${email}`);
        const alertNote = alertParts.length ? ` Alerts: ${alertParts.join(' & ')}.` : '';
        feedback.textContent = `Registered "${farm_name}" (${area_hectares} ha) to farmS! ${id_type} (${id_number}) queued for verification.${alertNote}`;
        feedback.classList.add('is-visible');
        form.reset();
        points = [];
        drawWalkCanvas();
        await loadRegisteredFarms(saved.farm.id);
        return;
      }
    } catch {
      // Queue offline farm registration
      const q = readSyncQueue();
      q.push({ type: 'register_farm', payload });
      writeSyncQueue(q);
      const tempId = Date.now();
      cachedFarms.unshift({ id: tempId, farm_name, crop_type, plan_tier, coordinates, area_hectares });
      writeCache({ farms: cachedFarms });
      updateOfflineBadge();
      feedback.textContent = `Saved "${farm_name}" offline! Will auto-sync when online.`;
      feedback.classList.add('is-visible');
      form.reset();
      points = [];
      drawWalkCanvas();
      await loadRegisteredFarms(tempId);
    }
  });

  window.addEventListener('online', async () => {
    const queue = readSyncQueue();
    if (!queue.length) {
      updateOfflineBadge();
      return;
    }
    const remaining = [];
    for (const item of queue) {
      try {
        if (item.type === 'register_farm') {
          await fetch(`${API_BASE}/farms`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(item.payload),
          });
        } else if (item.type === 'resolve_observation') {
          await fetch(`${API_BASE}/farms/${item.farmId}/observations/${item.obsId}/resolve`, { method: 'POST' });
        }
      } catch {
        remaining.push(item);
      }
    }
    writeSyncQueue(remaining);
    updateOfflineBadge();
    await loadRegisteredFarms();
  });

  window.addEventListener('offline', updateOfflineBadge);

  await loadRegisteredFarms();
}

/* Contact Form */
function initContactForm() {
  const form = document.getElementById('partnership-form');
  const feedback = document.getElementById('form-feedback');
  if (!form || !feedback) return;

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = form.name.value.trim();
    const email = form.email.value.trim();
    const organization = form.organization.value.trim();
    const division = form.division.value;
    const message = form.message.value.trim();

    if (!name || !email || !organization || !message) {
      feedback.textContent = 'Please complete all required fields.';
      feedback.classList.add('is-visible');
      return;
    }

    try {
      const res = await fetch(`${API_BASE}/inquiries`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, organization, division, message }),
      });
      if (res.ok) {
        const saved = await res.json();
        feedback.textContent = `Thank you, ${name}. Inquiry #${saved.id} (${division}) saved.`;
        feedback.classList.add('is-visible');
        form.reset();
        return;
      }
    } catch {
      // ignore
    }
    feedback.textContent = `Thank you, ${name}. Inquiry logged.`;
    feedback.classList.add('is-visible');
    form.reset();
  });
}

/* Daylight Topographic Canvas */
function initHeroTelemetryCanvas() {
  const canvas = document.getElementById('hero-telemetry-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let width = 0;
  let height = 0;
  let phase = 0;

  function resize() {
    const rect = canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = rect.width;
    height = rect.height;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function draw() {
    ctx.fillStyle = '#F4F2EA';
    ctx.fillRect(0, 0, width, height);

    const layers = 12;
    for (let i = 0; i < layers; i++) {
      const baseY = (height / (layers + 1)) * (i + 1.1);
      ctx.beginPath();
      for (let x = 0; x <= width; x += 14) {
        const y = baseY + Math.sin(x * 0.008 + phase + i * 0.45) * 16 + Math.cos(x * 0.015 - phase * 0.6 + i * 0.3) * 9;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = i === 5 || i === 9 ? 'rgba(181, 103, 52, 0.6)' : 'rgba(31, 74, 56, 0.22)';
      ctx.lineWidth = i === 5 || i === 9 ? 1.4 : 1;
      ctx.stroke();
    }

    const nodes = [
      { x: width * 0.26, y: height * 0.34, label: 'farmS' },
      { x: width * 0.66, y: height * 0.28, label: 'Tlog' },
      { x: width * 0.34, y: height * 0.66, label: 'techx' },
      { x: width * 0.68, y: height * 0.62, label: 'Biotx' },
    ];

    nodes.forEach((node, idx) => {
      const pulse = prefersReduced ? 11 : 11 + Math.sin(phase * 2 + idx) * 3.5;
      ctx.beginPath();
      ctx.arc(node.x, node.y, pulse, 0, Math.PI * 2);
      ctx.strokeStyle = idx === 1 ? 'rgba(181, 103, 52, 0.45)' : 'rgba(31, 74, 56, 0.4)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(node.x, node.y, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = idx === 1 ? '#B56734' : '#1F4A38';
      ctx.fill();

      ctx.font = '600 11px "IBM Plex Mono", monospace';
      ctx.fillStyle = '#181C19';
      ctx.fillText(node.label, node.x + 11, node.y + 4);
    });

    if (!prefersReduced) {
      phase += 0.012;
      requestAnimationFrame(draw);
    }
  }

  resize();
  window.addEventListener('resize', resize);
  draw();
}

function initMobileAppDownload() {
  const androidBtn = document.getElementById('btn-download-android');
  const iosBtn = document.getElementById('btn-download-ios');
  const pwaInstallBtn = document.getElementById('btn-install-pwa');
  const tabAndroid = document.getElementById('guide-tab-android');
  const tabIos = document.getElementById('guide-tab-ios');
  const stepsAndroid = document.getElementById('guide-steps-android');
  const stepsIos = document.getElementById('guide-steps-ios');
  if (!androidBtn && !iosBtn && !tabAndroid) return;

  let storeLinks = { google_play_url: '', app_store_url: '' };
  fetch(`${API_BASE}/mobile/links`)
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      if (d) storeLinks = d;
    })
    .catch(() => {});

  let deferredPrompt = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    if (pwaInstallBtn) pwaInstallBtn.hidden = false;
  });

  function selectGuide(platform) {
    const isIos = platform === 'ios';
    tabAndroid?.setAttribute('aria-selected', String(!isIos));
    tabIos?.setAttribute('aria-selected', String(isIos));
    if (stepsAndroid) stepsAndroid.hidden = isIos;
    if (stepsIos) stepsIos.hidden = !isIos;
  }

  tabAndroid?.addEventListener('click', () => selectGuide('android'));
  tabIos?.addEventListener('click', () => selectGuide('ios'));

  pwaInstallBtn?.addEventListener('click', async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    await deferredPrompt.userChoice.catch(() => {});
    deferredPrompt = null;
    pwaInstallBtn.hidden = true;
  });

  androidBtn?.addEventListener('click', async () => {
    if (storeLinks.google_play_url) {
      window.open(storeLinks.google_play_url, '_blank', 'noopener');
      return;
    }
    selectGuide('android');
    if (deferredPrompt) {
      deferredPrompt.prompt();
      await deferredPrompt.userChoice.catch(() => {});
      deferredPrompt = null;
      if (pwaInstallBtn) pwaInstallBtn.hidden = true;
    } else {
      document.getElementById('mobile-install-guide')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  });

  iosBtn?.addEventListener('click', () => {
    if (storeLinks.app_store_url) {
      window.open(storeLinks.app_store_url, '_blank', 'noopener');
      return;
    }
    selectGuide('ios');
    document.getElementById('mobile-install-guide')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
}

function initTlogTRideConsole() {
  const form = document.getElementById('tride-booking-form');
  const listEl = document.getElementById('tride-dispatches-list');
  if (!form || !listEl) return;

  const presetSel = document.getElementById('tride-route-preset');
  const pickupInput = document.getElementById('tride-pickup');
  const dropoffInput = document.getElementById('tride-dropoff');
  const pLatInput = document.getElementById('tride-pickup-lat');
  const pLngInput = document.getElementById('tride-pickup-lng');
  const dLatInput = document.getElementById('tride-dropoff-lat');
  const dLngInput = document.getElementById('tride-dropoff-lng');
  const quoteBtn = document.getElementById('btn-tride-quote');
  const quoteValEl = document.getElementById('tride-quote-val');
  const quoteSubEl = document.getElementById('tride-quote-sub');
  const refreshBtn = document.getElementById('btn-tride-refresh');
  const feedbackEl = document.getElementById('tride-feedback');
  const receiptBoxEl = document.getElementById('tlog-receipt-box');

  const sendOtpBtn = document.getElementById('btn-tlog-send-otp');
  const verifyOtpBtn = document.getElementById('btn-tlog-verify-otp');
  const otpInput = document.getElementById('tride-otp');
  const otpStatusEl = document.getElementById('tride-otp-status');
  const otpHintEl = document.getElementById('tride-otp-hint');
  let otpVerified = false;

  const PRESETS = {
    kano: { pickup: 'Dawakin Tofa Agro Hub', dropoff: 'Kano Dawanau Grain Market', pLat: 11.9812, pLng: 8.5201, dLat: 12.045, dLng: 8.481 },
    abuja: { pickup: 'Abuja Wuse II Terminal', dropoff: 'Garki Area 11 Hub', pLat: 9.0765, pLng: 7.4799, dLat: 9.0358, dLng: 7.4951 },
    lagos: { pickup: 'Ikeja Logistics Hub', dropoff: 'Apapa Port Terminal', pLat: 6.6018, pLng: 3.3515, dLat: 6.4488, dLng: 3.359 },
  };

  sendOtpBtn?.addEventListener('click', async () => {
    const phone_number = form.phone_number?.value.trim() || '';
    const email = form.email?.value.trim() || '';
    if (!phone_number && !email) {
      if (otpHintEl) otpHintEl.textContent = 'Enter your phone number or email first to receive an OTP.';
      return;
    }
    sendOtpBtn.disabled = true;
    try {
      const res = await fetch(`${API_BASE}/tlog/otp/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone_number, email }),
      });
      const data = await res.json();
      if (res.ok) {
        otpVerified = false;
        if (otpStatusEl) otpStatusEl.textContent = 'OTP Sent';
        if (otpHintEl) {
          otpHintEl.textContent = data.preview_otp
            ? `OTP dispatched via SMS & Email. Sandbox preview code: ${data.preview_otp}`
            : '6-digit OTP sent to your phone & email (valid 10 min).';
        }
      } else if (otpHintEl) {
        otpHintEl.textContent = data.error || 'Could not send OTP.';
      }
    } catch {
      if (otpHintEl) otpHintEl.textContent = 'Unable to reach OTP service.';
    } finally {
      sendOtpBtn.disabled = false;
    }
  });

  verifyOtpBtn?.addEventListener('click', async () => {
    const phone_number = form.phone_number?.value.trim() || '';
    const email = form.email?.value.trim() || '';
    const otp = otpInput?.value.trim() || '';
    if (!otp) {
      if (otpHintEl) otpHintEl.textContent = 'Enter the 6-digit OTP code.';
      return;
    }
    const res = await fetch(`${API_BASE}/tlog/otp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone_number, email, otp }),
    });
    const data = await res.json();
    if (res.ok && data.verified) {
      otpVerified = true;
      if (otpStatusEl) {
        otpStatusEl.textContent = 'OTP Verified';
        otpStatusEl.style.backgroundColor = 'var(--accent-pine)';
        otpStatusEl.style.color = '#ffffff';
      }
      if (otpHintEl) otpHintEl.textContent = 'Phone & email verified. You can now dispatch Tlog and pay to Paystack Escrow.';
    } else if (otpHintEl) {
      otpHintEl.textContent = data.error || 'Invalid OTP.';
    }
  });

  async function refreshQuote() {
    try {
      const res = await fetch(`${API_BASE}/tlog/quote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ride_type: form.ride_type.value,
          pickup_lat: Number(pLatInput.value),
          pickup_lng: Number(pLngInput.value),
          dropoff_lat: Number(dLatInput.value),
          dropoff_lng: Number(dLngInput.value),
        }),
      });
      if (!res.ok) return;
      const q = await res.json();
      if (quoteValEl) quoteValEl.textContent = `₦${Number(q.estimated_fare_ngn).toLocaleString()} · ${q.eta_minutes} min ETA`;
      if (quoteSubEl) quoteSubEl.textContent = `${q.service_label} · ${q.distance_km} km GPS route`;
    } catch {
      // ignore offline
    }
  }

  presetSel?.addEventListener('change', () => {
    const p = PRESETS[presetSel.value];
    if (!p) return;
    pickupInput.value = p.pickup;
    dropoffInput.value = p.dropoff;
    pLatInput.value = String(p.pLat);
    pLngInput.value = String(p.pLng);
    dLatInput.value = String(p.dLat);
    dLngInput.value = String(p.dLng);
    refreshQuote();
  });

  form.ride_type?.addEventListener('change', refreshQuote);
  quoteBtn?.addEventListener('click', refreshQuote);

  function showEscrowReceipt(result) {
    if (!receiptBoxEl || !result?.transaction) return;
    const tx = result.transaction;
    const emailSent = result.receipts?.email?.sent ? `Email (${tx.email})` : '';
    const smsSent = result.receipts?.sms?.sent ? `SMS (${tx.phone_number})` : '';
    const channels = [emailSent, smsSent].filter(Boolean).join(' & ');
    receiptBoxEl.style.display = 'block';
    receiptBoxEl.innerHTML = `
      <div class="insight-tile__label">Paystack Escrow Receipt · ${escapeHtml(tx.reference)}</div>
      <div style="font-weight: 600; font-size: 0.94rem; margin-top: 0.2rem;">
        ₦${Number(tx.amount_ngn).toLocaleString()} — ${escapeHtml(String(tx.escrow_status).toUpperCase())}
      </div>
      <div class="insight-tile__sub" style="margin-top: 0.2rem;">
        Transaction receipts dispatched via ${escapeHtml(channels || 'notification log')}. Funds release on delivery completion.
      </div>
    `;
  }

  async function loadDispatches() {
    try {
      const res = await fetch(`${API_BASE}/tlog/dispatches`);
      if (!res.ok) throw new Error('Failed to load');
      const data = await res.json();
      const rows = data.dispatches || [];
      if (!rows.length) {
        listEl.innerHTML = '<div class="insight-tile" style="font-size: 0.86rem;">No Tlog dispatches yet. Book one on the left!</div>';
        return;
      }
      listEl.innerHTML = rows
        .map((d) => {
          const nextStatus = d.status === 'dispatched' ? 'en_route' : d.status === 'en_route' ? 'completed' : null;
          const nextLabel = d.status === 'dispatched' ? 'Mark En Route' : d.status === 'en_route' ? 'Complete & Release Escrow' : '';
          const payStatus = d.payment_status || 'unpaid';
          return `
            <div class="insight-tile" style="display: grid; gap: 0.35rem;">
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; flex-wrap: wrap;">
                <span class="insight-tile__label">${escapeHtml(d.ride_type.toUpperCase())} · ${escapeHtml(d.vehicle_plate)}</span>
                <div style="display: flex; gap: 0.35rem; flex-wrap: wrap;">
                  <span class="app-badge" style="padding: 0.2rem 0.55rem; font-size: 0.7rem;">${escapeHtml(d.status.toUpperCase())}</span>
                  <span class="app-badge" style="padding: 0.2rem 0.55rem; font-size: 0.7rem;">${escapeHtml(payStatus.toUpperCase())}</span>
                </div>
              </div>
              <div style="font-weight: 600; font-size: 0.94rem; color: var(--ink-primary);">
                ${escapeHtml(d.pickup_location)} &rarr; ${escapeHtml(d.dropoff_location)}
              </div>
              <div class="insight-tile__sub">
                Rider: ${escapeHtml(d.rider_name)} · Captain: ${escapeHtml(d.driver_name)} · ${d.distance_km} km (${d.eta_minutes} min) · ₦${Number(d.estimated_fare_ngn).toLocaleString()}
              </div>
              <div style="margin-top: 0.25rem; display: flex; gap: 0.45rem; flex-wrap: wrap;">
                ${
                  payStatus === 'unpaid'
                    ? `<button type="button" class="btn-sm" data-escrow-id="${d.id}" data-escrow-email="${escapeHtml(d.email || '')}" data-escrow-phone="${escapeHtml(d.phone_number || '')}">Pay to Escrow (Paystack)</button>`
                    : ''
                }
                ${
                  nextStatus
                    ? `<button type="button" class="btn-sm" data-tride-id="${d.id}" data-tride-next="${nextStatus}">${nextLabel}</button>`
                    : ''
                }
              </div>
            </div>`;
        })
        .join('');

      listEl.querySelectorAll('[data-escrow-id]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          btn.textContent = 'Processing Paystack Escrow...';
          try {
            const initRes = await fetch(`${API_BASE}/tlog/escrow/initialize`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                dispatch_id: Number(btn.dataset.escrowId),
                email: btn.dataset.escrowEmail || form.email?.value.trim(),
                phone_number: btn.dataset.escrowPhone || form.phone_number?.value.trim(),
              }),
            });
            const initData = await initRes.json();
            if (!initRes.ok) throw new Error(initData.error || 'Escrow init failed');
            if (initData.authorization_url) {
              window.open(initData.authorization_url, '_blank', 'noopener');
            }
            const verRes = await fetch(`${API_BASE}/tlog/escrow/verify`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ reference: initData.reference }),
            });
            const verData = await verRes.json();
            if (verRes.ok) {
              showEscrowReceipt(verData);
              await loadDispatches();
            }
          } catch {
            btn.disabled = false;
            btn.textContent = 'Pay to Escrow (Paystack)';
          }
        });
      });

      listEl.querySelectorAll('[data-tride-id]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.dataset.trideId;
          const status = btn.dataset.trideNext;
          const r = await fetch(`${API_BASE}/tlog/dispatches/${id}/status`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status }),
          });
          if (r.ok) {
            const rData = await r.json();
            if (rData.release_receipts && receiptBoxEl) {
              receiptBoxEl.style.display = 'block';
              receiptBoxEl.innerHTML = `<div class="insight-tile__label">Escrow Released</div><div class="insight-tile__sub">Delivery completed &amp; escrow release Email + SMS receipts sent.</div>`;
            }
            await loadDispatches();
          }
        });
      });
    } catch {
      listEl.innerHTML = '<div class="insight-tile" style="font-size: 0.86rem;">Tlog fleet offline. Reconnect to sync dispatches.</div>';
    }
  }

  refreshBtn?.addEventListener('click', loadDispatches);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const rider_name = form.rider_name.value.trim();
    const phone_number = form.phone_number.value.trim();
    const email = form.email?.value.trim() || '';
    const otp = otpInput?.value.trim() || '';
    const pickup_location = pickupInput.value.trim();
    const dropoff_location = dropoffInput.value.trim();
    if (!rider_name || !pickup_location || !dropoff_location) {
      if (feedbackEl) {
        feedbackEl.textContent = 'Please enter rider/shipper name, pickup, and dropoff locations.';
        feedbackEl.classList.add('is-visible');
      }
      return;
    }

    try {
      const res = await fetch(`${API_BASE}/tlog/dispatches`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ride_type: form.ride_type.value,
          rider_name,
          phone_number,
          email,
          otp,
          otp_verified: otpVerified,
          pickup_location,
          dropoff_location,
          pickup_lat: Number(pLatInput.value),
          pickup_lng: Number(pLngInput.value),
          dropoff_lat: Number(dLatInput.value),
          dropoff_lng: Number(dLngInput.value),
        }),
      });
      const data = await res.json();
      if (res.ok) {
        if (feedbackEl) {
          feedbackEl.textContent = `Dispatched ${data.dispatch.vehicle_plate} (${data.dispatch.driver_name}) · Fare ₦${Number(data.dispatch.estimated_fare_ngn).toLocaleString()} · ETA ${data.dispatch.eta_minutes} min. Click "Pay to Escrow (Paystack)" to fund escrow & receive Email/SMS receipts.`;
          feedbackEl.classList.add('is-visible');
        }
        form.rider_name.value = '';
        await loadDispatches();
      } else if (feedbackEl) {
        feedbackEl.textContent = data.error || 'OTP verification required before dispatch.';
        feedbackEl.classList.add('is-visible');
      }
    } catch {
      if (feedbackEl) {
        feedbackEl.textContent = 'Unable to reach Tlog dispatch server.';
        feedbackEl.classList.add('is-visible');
      }
    }
  });

  refreshQuote();
  loadDispatches();
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
