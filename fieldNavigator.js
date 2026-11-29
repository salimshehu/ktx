/* ==========================================================================
   farmSense — Precision In-Field Observation Navigation Engine
   Shared ES module used by browser offline/online navigation & unit tests.
   ========================================================================== */

const EARTH_RADIUS_M = 6371000;

function toRad(deg) {
  return (deg * Math.PI) / 180;
}

function toDeg(rad) {
  return (rad * 180) / Math.PI;
}

export function haversineMeters(a, b) {
  const lat1 = toRad(Number(a.lat));
  const lat2 = toRad(Number(b.lat));
  const dLat = lat2 - lat1;
  const dLng = toRad(Number(b.lng) - Number(a.lng));

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function computeBearingDeg(a, b) {
  const lat1 = toRad(Number(a.lat));
  const lat2 = toRad(Number(b.lat));
  const dLng = toRad(Number(b.lng) - Number(a.lng));

  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export function bearingToCardinal(deg) {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const idx = Math.round(((deg % 360) + 360) % 360 / 45) % 8;
  return dirs[idx];
}

export function isPointInPolygon(point, polygon = []) {
  if (!Array.isArray(polygon) || polygon.length < 3) return false;
  const x = Number(point.lng);
  const y = Number(point.lat);
  let inside = false;

  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = Number(polygon[i].lng);
    const yi = Number(polygon[i].lat);
    const xj = Number(polygon[j].lng);
    const yj = Number(polygon[j].lat);

    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function getNavigationGuidance(currentPos, targetObs, options = {}) {
  const arrivalThresholdM = options.arrivalThresholdM ?? 4;
  const walkingSpeedMps = options.walkingSpeedMps ?? 1.25;
  const distance_m = Math.round(haversineMeters(currentPos, targetObs) * 10) / 10;
  const bearing_deg = Math.round(computeBearingDeg(currentPos, targetObs));
  const cardinal = bearingToCardinal(bearing_deg);
  const arrived = distance_m <= arrivalThresholdM;
  const eta_seconds = arrived ? 0 : Math.ceil(distance_m / walkingSpeedMps);

  let turn_instruction = `Head ${cardinal} (${bearing_deg}°)`;
  if (typeof options.headingDeg === 'number' && !Number.isNaN(options.headingDeg)) {
    const delta = ((bearing_deg - options.headingDeg + 540) % 360) - 180;
    if (Math.abs(delta) <= 15) {
      turn_instruction = 'Continue straight ahead';
    } else if (delta > 15) {
      turn_instruction = `Turn right ${Math.round(delta)}° toward ${cardinal}`;
    } else {
      turn_instruction = `Turn left ${Math.round(Math.abs(delta))}° toward ${cardinal}`;
    }
  }

  const instruction = arrived
    ? `Arrived at "${targetObs.title || 'observation'}" (within ${arrivalThresholdM} m).`
    : `${turn_instruction} for ${distance_m} m (~${eta_seconds}s walk).`;

  return {
    distance_m,
    bearing_deg,
    cardinal,
    arrived,
    eta_seconds,
    instruction,
    in_farm_boundary: Array.isArray(options.polygon) && options.polygon.length >= 3
      ? isPointInPolygon(currentPos, options.polygon)
      : null,
  };
}
