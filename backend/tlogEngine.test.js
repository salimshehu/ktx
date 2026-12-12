import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateTRideQuote, assignTRideDriver } from './tlogEngine.js';

test('calculateTRideQuote computes distance, ETA, and fare for passenger and cargo Tlog modes', () => {
  const passenger = calculateTRideQuote({
    pickupLat: 11.9964,
    pickupLng: 8.5167,
    dropoffLat: 12.0215,
    dropoffLng: 8.5542,
    rideType: 'tlog-passenger',
  });
  assert.equal(passenger.ride_type, 'tlog-passenger');
  assert.ok(passenger.distance_km > 3);
  assert.ok(passenger.eta_minutes >= 4);
  assert.ok(passenger.estimated_fare_ngn > 1000);

  const cargo = calculateTRideQuote({
    pickupLat: 11.9964,
    pickupLng: 8.5167,
    dropoffLat: 12.0215,
    dropoffLng: 8.5542,
    rideType: 'tlog-cargo',
  });
  assert.equal(cargo.ride_type, 'tlog-cargo');
  assert.ok(cargo.estimated_fare_ngn > passenger.estimated_fare_ngn);
});

test('assignTRideDriver returns a valid Tlog captain and vehicle plate', () => {
  const d = assignTRideDriver('tlog-express', 1);
  assert.ok(d.driver_name);
  assert.ok(d.vehicle_plate.startsWith('TRD-'));
  assert.equal(d.ride_type, 'tlog-express');
});
