import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateTRideQuote, assignTRideDriver } from './tlogEngine.js';

test('calculateTRideQuote computes distance, ETA, and fare for passenger and cargo T-Ride modes', () => {
  const passenger = calculateTRideQuote({
    pickupLat: 11.9964,
    pickupLng: 8.5167,
    dropoffLat: 12.0215,
    dropoffLng: 8.5542,
    rideType: 't-ride-passenger',
  });
  assert.equal(passenger.ride_type, 't-ride-passenger');
  assert.ok(passenger.distance_km > 3);
  assert.ok(passenger.eta_minutes >= 4);
  assert.ok(passenger.estimated_fare_ngn > 1000);

  const cargo = calculateTRideQuote({
    pickupLat: 11.9964,
    pickupLng: 8.5167,
    dropoffLat: 12.0215,
    dropoffLng: 8.5542,
    rideType: 't-ride-cargo',
  });
  assert.equal(cargo.ride_type, 't-ride-cargo');
  assert.ok(cargo.estimated_fare_ngn > passenger.estimated_fare_ngn);
});

test('assignTRideDriver returns a valid T-Ride captain and vehicle plate', () => {
  const d = assignTRideDriver('t-ride-express', 1);
  assert.ok(d.driver_name);
  assert.ok(d.vehicle_plate.startsWith('TRD-'));
  assert.equal(d.ride_type, 't-ride-express');
});
