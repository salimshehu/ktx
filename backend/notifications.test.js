import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sendFarmServiceAlerts,
  generateAndSendTlogOtp,
  verifyTlogOtp,
  initializePaystackEscrow,
  verifyPaystackEscrowAndSendReceipts,
} from './notifications.js';

test('sendFarmServiceAlerts dispatches both email and SMS alerts for farmS feedback', async () => {
  const inserts = [];
  const mockPool = {
    query: async (sql, params) => {
      inserts.push({ sql, params });
      return { rows: [{ id: 1, channel: params[1], recipient: params[2], status: params[6] }] };
    },
  };

  const res = await sendFarmServiceAlerts(mockPool, {
    farm: { farm_name: 'Kano Maize Plot', crop_type: 'Maize', email: 'amina@farm.ng', phone_number: '+2348034519021' },
    eventType: 'ai_health_alert',
    title: 'Low Nitrogen Detected',
    summary: 'Apply split urea 50 kg/ha within 48h.',
  });

  assert.equal(res.email.sent, true);
  assert.equal(res.sms.sent, true);
  assert.equal(inserts.length, 2);
});

test('generateAndSendTlogOtp and verifyTlogOtp issue and validate 6-digit OTP', async () => {
  let savedOtpRow = null;
  const mockPool = {
    query: async (sql, params) => {
      if (sql.includes('INSERT INTO tlog_otps')) {
        savedOtpRow = { id: 1, phone_number: params[0], email: params[1], otp_hash: params[2], salt: params[3], attempts: 0 };
        return { rows: [savedOtpRow] };
      }
      if (sql.includes('FROM tlog_otps')) {
        return { rows: savedOtpRow ? [savedOtpRow] : [] };
      }
      return { rows: [{ id: 1 }] };
    },
  };

  const gen = await generateAndSendTlogOtp(mockPool, { phone_number: '+2348034519021', email: 'rider@tlog.ng' });
  assert.equal(gen.ok, true);
  assert.match(gen.preview_otp, /^\d{6}$/);

  const bad = await verifyTlogOtp(mockPool, { phone_number: '+2348034519021', otp: '000000' });
  assert.equal(bad.verified, false);

  const ok = await verifyTlogOtp(mockPool, { phone_number: '+2348034519021', otp: gen.preview_otp });
  assert.equal(ok.verified, true);
});

test('initializePaystackEscrow and verifyPaystackEscrowAndSendReceipts hold escrow and send email+SMS receipts', async () => {
  let savedTx = null;
  const mockPool = {
    query: async (sql, params) => {
      if (sql.includes('INSERT INTO tlog_escrow_transactions')) {
        savedTx = { id: 10, dispatch_id: params[0], reference: params[1], email: params[2], phone_number: params[3], amount_ngn: params[4], amount_kobo: params[5], escrow_status: 'pending' };
        return { rows: [savedTx] };
      }
      if (sql.includes('FROM tlog_escrow_transactions WHERE reference')) {
        return { rows: savedTx ? [savedTx] : [] };
      }
      if (sql.includes('UPDATE tlog_escrow_transactions')) {
        savedTx.escrow_status = 'escrow_held';
        return { rows: [savedTx] };
      }
      if (sql.includes('UPDATE tlog_dispatches')) {
        return { rows: [{ id: 1, pickup_location: 'Kano Hub', dropoff_location: 'Dawanau', driver_name: 'Musa', vehicle_plate: 'TRD-402-KN' }] };
      }
      return { rows: [{ id: 1 }] };
    },
  };

  const init = await initializePaystackEscrow(mockPool, {
    dispatch: { id: 1, estimated_fare_ngn: 4500 },
    email: 'shipper@tlog.ng',
    phone_number: '+2348034519021',
  });
  assert.ok(init.reference.startsWith('TX-ESC-1-'));
  assert.equal(init.amount_ngn, 4500);
  assert.equal(init.amount_kobo, 450000);

  const verified = await verifyPaystackEscrowAndSendReceipts(mockPool, { reference: init.reference });
  assert.equal(verified.transaction.escrow_status, 'escrow_held');
  assert.equal(verified.receipts.email.sent, true);
  assert.equal(verified.receipts.sms.sent, true);
});
