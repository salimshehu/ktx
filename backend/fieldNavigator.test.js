import test from 'node:test';
import assert from 'node:assert/strict';
import {
  haversineMeters,
  computeBearingDeg,
  bearingToCardinal,
  isPointInPolygon,
  getNavigationGuidance,
} from '../fieldNavigator.js';

const POLYGON = [
  { lat: 11.981, lng: 8.520 },
  { lat: 11.985, lng: 8.520 },
  { lat: 11.985, lng: 8.524 },
  { lat: 11.981, lng: 8.524 },
];

test('haversineMeters computes accurate distance between coordinates', () => {
  const d = haversineMeters({ lat: 11.981, lng: 8.520 }, { lat: 11.982, lng: 8.520 });
  assert.ok(d > 105 && d < 115, `Expected ~111m, got ${d}`);
});

test('computeBearingDeg and bearingToCardinal return expected directions', () => {
  const degNorth = computeBearingDeg({ lat: 11.981, lng: 8.520 }, { lat: 11.985, lng: 8.520 });
  assert.equal(bearingToCardinal(degNorth), 'N');

  const degEast = computeBearingDeg({ lat: 11.981, lng: 8.520 }, { lat: 11.981, lng: 8.524 });
  assert.equal(bearingToCardinal(degEast), 'E');
});

test('isPointInPolygon detects inside vs outside coordinates', () => {
  assert.equal(isPointInPolygon({ lat: 11.983, lng: 8.522 }, POLYGON), true);
  assert.equal(isPointInPolygon({ lat: 11.990, lng: 8.530 }, POLYGON), false);
});

test('getNavigationGuidance detects arrival within 4m and gives turn instructions otherwise', () => {
  const target = { lat: 11.983, lng: 8.522, title: 'Moisture Pocket' };

  const far = getNavigationGuidance({ lat: 11.982, lng: 8.522 }, target, {
    headingDeg: 90,
    polygon: POLYGON,
  });
  assert.equal(far.arrived, false);
  assert.equal(far.in_farm_boundary, true);
  assert.ok(far.instruction.includes('Turn left'));

  const near = getNavigationGuidance({ lat: 11.98301, lng: 8.52201 }, target, {
    polygon: POLYGON,
  });
  assert.equal(near.arrived, true);
  assert.ok(near.instruction.includes('Arrived'));
});
