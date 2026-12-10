import { haversineMeters } from '../fieldNavigator.js';

export const TRIDE_RATES = {
  't-ride-passenger': { label: 'T-Ride Passenger', baseNgn: 700, perKmNgn: 220, speedKmh: 38 },
  't-ride-cargo': { label: 'T-Ride Cargo Freight', baseNgn: 1800, perKmNgn: 420, speedKmh: 30 },
  't-ride-express': { label: 'T-Ride Express Parcel', baseNgn: 1100, perKmNgn: 300, speedKmh: 45 },
};

const TRIDE_CAPTAINS = [
  { driver_name: 'Musa Abdullahi', vehicle_plate: 'TRD-402-KN', hub: 'Kano Central Hub' },
  { driver_name: 'Chinedu Okafor', vehicle_plate: 'TRD-819-ABJ', hub: 'Abuja Wuse Hub' },
  { driver_name: 'Tunde Adeyemi', vehicle_plate: 'TRD-205-LG', hub: 'Lagos Ikeja Hub' },
  { driver_name: 'Sadiq Bello', vehicle_plate: 'TRD-514-KD', hub: 'Kaduna South Hub' },
];

export function calculateTRideQuote({
  pickupLat = 11.9964,
  pickupLng = 8.5167,
  dropoffLat = 12.0215,
  dropoffLng = 8.5542,
  rideType = 't-ride-passenger',
} = {}) {
  const rate = TRIDE_RATES[rideType] || TRIDE_RATES['t-ride-passenger'];
  const pLat = Number(pickupLat);
  const pLng = Number(pickupLng);
  const dLat = Number(dropoffLat);
  const dLng = Number(dropoffLng);

  const meters =
    Number.isFinite(pLat) && Number.isFinite(pLng) && Number.isFinite(dLat) && Number.isFinite(dLng)
      ? haversineMeters({ lat: pLat, lng: pLng }, { lat: dLat, lng: dLng })
      : 4200;

  const distanceKm = Number(Math.max(0.8, meters / 1000).toFixed(2));
  const etaMinutes = Math.max(4, Math.round((distanceKm / rate.speedKmh) * 60 + 3));
  const estimatedFareNgn = Math.round(rate.baseNgn + distanceKm * rate.perKmNgn);

  return {
    ride_type: rideType in TRIDE_RATES ? rideType : 't-ride-passenger',
    service_label: rate.label,
    distance_km: distanceKm,
    eta_minutes: etaMinutes,
    estimated_fare_ngn: estimatedFareNgn,
    currency: 'NGN',
  };
}

export function assignTRideDriver(rideType = 't-ride-passenger', seedIndex = 0) {
  const idx = Math.abs(Number(seedIndex) || 0) % TRIDE_CAPTAINS.length;
  const captain = TRIDE_CAPTAINS[idx];
  return {
    ...captain,
    ride_type: rideType in TRIDE_RATES ? rideType : 't-ride-passenger',
  };
}
