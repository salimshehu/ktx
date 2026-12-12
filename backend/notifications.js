import crypto from 'node:crypto';

const OTP_TTL_MS = 10 * 60 * 1000;

function hashOtp(code, salt) {
  return crypto.createHash('sha256').update(`${salt}:${code}`).digest('hex');
}

async function logNotification(pool, { sector, channel, recipient, eventType, subject = '', message, status = 'sent', metadata = {} }) {
  if (!pool) return null;
  try {
    const { rows } = await pool.query(
      `INSERT INTO notification_logs (sector, channel, recipient, event_type, subject, message, status, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
       RETURNING id, sector, channel, recipient, event_type, subject, status, created_at`,
      [sector, channel, recipient, eventType, subject, message, status, JSON.stringify(metadata)]
    );
    return rows[0];
  } catch {
    return null;
  }
}

export async function sendEmailAlert({
  to,
  subject,
  body,
  sector = 'farmS',
  eventType = 'service_alert',
  pool = null,
  fetchImpl = fetch,
}) {
  const recipient = String(to || '').trim();
  if (!recipient || !recipient.includes('@')) {
    return { sent: false, channel: 'email', reason: 'no-valid-email' };
  }

  let status = 'logged_sandbox';
  if (process.env.RESEND_API_KEY) {
    try {
      const res = await fetchImpl('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: process.env.EMAIL_FROM || 'alerts@tx-platform.com',
          to: [recipient],
          subject,
          text: body,
        }),
      });
      status = res.ok ? 'sent' : 'failed_provider';
    } catch {
      status = 'failed_provider';
    }
  } else if (process.env.NOTIFY_WEBHOOK_URL) {
    try {
      const res = await fetchImpl(process.env.NOTIFY_WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel: 'email', sector, eventType, to: recipient, subject, body }),
      });
      status = res.ok ? 'sent' : 'failed_webhook';
    } catch {
      status = 'failed_webhook';
    }
  }

  const record = await logNotification(pool, {
    sector,
    channel: 'email',
    recipient,
    eventType,
    subject,
    message: body,
    status,
  });

  return { sent: true, channel: 'email', recipient, status, record };
}

export async function sendSmsAlert({
  to,
  message,
  sector = 'farmS',
  eventType = 'service_alert',
  pool = null,
  fetchImpl = fetch,
}) {
  const recipient = String(to || '').trim();
  if (!recipient || recipient.length < 7) {
    return { sent: false, channel: 'sms', reason: 'no-valid-phone' };
  }

  let status = 'logged_sandbox';
  if (process.env.TERMII_API_KEY) {
    try {
      const res = await fetchImpl('https://v3.api.termii.com/api/sms/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: recipient,
          from: process.env.TERMII_SENDER_ID || 'TXPlatform',
          sms: message,
          type: 'plain',
          channel: 'generic',
          api_key: process.env.TERMII_API_KEY,
        }),
      });
      status = res.ok ? 'sent' : 'failed_provider';
    } catch {
      status = 'failed_provider';
    }
  } else if (process.env.NOTIFY_WEBHOOK_URL) {
    try {
      const res = await fetchImpl(process.env.NOTIFY_WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel: 'sms', sector, eventType, to: recipient, message }),
      });
      status = res.ok ? 'sent' : 'failed_webhook';
    } catch {
      status = 'failed_webhook';
    }
  }

  const record = await logNotification(pool, {
    sector,
    channel: 'sms',
    recipient,
    eventType,
    subject: '',
    message,
    status,
  });

  return { sent: true, channel: 'sms', recipient, status, record };
}

export async function sendFarmServiceAlerts(pool, { farm, eventType, title, summary, fetchImpl = fetch }) {
  if (!farm) return { email: { sent: false }, sms: { sent: false } };
  const phone = farm.phone_number || farm.contact || '';
  const email = farm.email || '';
  const subject = `[farmS Alert] ${title} — ${farm.farm_name || 'Your Farm'}`;
  const body = `farmS Service Update for ${farm.farm_name || 'your plot'} (${farm.crop_type || 'Crop'}):\n${title}\n${summary}`;
  const smsText = `farmS (${farm.farm_name || 'Plot'}): ${title}. ${summary}`.slice(0, 160);

  const [emailRes, smsRes] = await Promise.all([
    sendEmailAlert({ to: email, subject, body, sector: 'farmS', eventType, pool, fetchImpl }),
    sendSmsAlert({ to: phone, message: smsText, sector: 'farmS', eventType, pool, fetchImpl }),
  ]);

  return { email: emailRes, sms: smsRes };
}

export async function generateAndSendTlogOtp(pool, { phone_number = '', email = '', fetchImpl = fetch } = {}) {
  const phone = String(phone_number || '').trim();
  const mail = String(email || '').trim();
  if (!phone && !mail) {
    throw new Error('Phone number or email is required for Tlog OTP.');
  }

  const code = String(crypto.randomInt(100000, 999999));
  const salt = crypto.randomBytes(8).toString('hex');
  const otpHash = hashOtp(code, salt);
  const expiresAt = new Date(Date.now() + OTP_TTL_MS);

  await pool.query(
    `INSERT INTO tlog_otps (phone_number, email, otp_hash, salt, expires_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [phone, mail, otpHash, salt, expiresAt.toISOString()]
  );

  const smsMsg = `Tlog Verification Code: ${code}. Valid for 10 minutes. Do not share.`;
  const emailBody = `Your Tlog verification OTP is ${code}.\nIt expires in 10 minutes.`;

  const [smsRes, emailRes] = await Promise.all([
    sendSmsAlert({ to: phone, message: smsMsg, sector: 'Tlog', eventType: 'tlog_otp', pool, fetchImpl }),
    sendEmailAlert({ to: mail, subject: 'Tlog Verification OTP', body: emailBody, sector: 'Tlog', eventType: 'tlog_otp', pool, fetchImpl }),
  ]);

  const hasLiveProvider = Boolean(process.env.TERMII_API_KEY || process.env.RESEND_API_KEY);
  return {
    ok: true,
    expires_in_sec: 600,
    channels: { sms: smsRes.sent, email: emailRes.sent },
    preview_otp: !hasLiveProvider || process.env.NODE_ENV !== 'production' ? code : undefined,
  };
}

export async function verifyTlogOtp(pool, { phone_number = '', email = '', otp = '' } = {}) {
  const phone = String(phone_number || '').trim();
  const mail = String(email || '').trim();
  const code = String(otp || '').trim();
  if (!code || (!phone && !mail)) {
    return { verified: false, error: 'Phone/email and 6-digit OTP are required.' };
  }

  const { rows } = await pool.query(
    `SELECT * FROM tlog_otps
     WHERE verified = false AND expires_at > NOW()
       AND ((phone_number != '' AND phone_number = $1) OR (email != '' AND LOWER(email) = LOWER($2)))
     ORDER BY id DESC LIMIT 1`,
    [phone, mail]
  );

  if (!rows.length) {
    return { verified: false, error: 'No active OTP found or OTP expired.' };
  }

  const record = rows[0];
  if (record.attempts >= 5) {
    return { verified: false, error: 'Too many invalid OTP attempts. Request a new code.' };
  }

  const computed = hashOtp(code, record.salt);
  if (computed !== record.otp_hash) {
    await pool.query('UPDATE tlog_otps SET attempts = attempts + 1 WHERE id = $1', [record.id]);
    return { verified: false, error: 'Invalid OTP code.' };
  }

  await pool.query('UPDATE tlog_otps SET verified = true WHERE id = $1', [record.id]);
  return { verified: true, otp_id: record.id };
}

export async function initializePaystackEscrow(pool, { dispatch, email, phone_number, callbackUrl = '', fetchImpl = fetch }) {
  const amountNgn = Math.max(100, Math.round(Number(dispatch.estimated_fare_ngn) || 0));
  const amountKobo = amountNgn * 100;
  const reference = `TX-ESC-${dispatch.id}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const customerEmail = String(email || dispatch.email || 'customer@tx-platform.com').trim();
  const customerPhone = String(phone_number || dispatch.phone_number || '').trim();

  let authorizationUrl = null;
  let mode = 'sandbox';

  if (process.env.PAYSTACK_SECRET_KEY) {
    const res = await fetchImpl('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: customerEmail,
        amount: amountKobo,
        reference,
        callback_url: callbackUrl || undefined,
        metadata: {
          escrow_account: true,
          sector: 'Tlog',
          dispatch_id: dispatch.id,
          phone_number: customerPhone,
        },
      }),
    });
    const json = await res.json();
    if (!res.ok || !json.status) {
      throw new Error(json.message || 'Paystack initialization failed');
    }
    authorizationUrl = json.data?.authorization_url || null;
    mode = 'paystack_live';
  }

  const { rows } = await pool.query(
    `INSERT INTO tlog_escrow_transactions
      (dispatch_id, reference, email, phone_number, amount_ngn, amount_kobo, provider, escrow_status)
     VALUES ($1, $2, $3, $4, $5, $6, 'paystack', 'pending')
     RETURNING *`,
    [dispatch.id, reference, customerEmail, customerPhone, amountNgn, amountKobo]
  );

  return {
    transaction: rows[0],
    reference,
    amount_ngn: amountNgn,
    amount_kobo: amountKobo,
    authorization_url: authorizationUrl,
    mode,
  };
}

export async function verifyPaystackEscrowAndSendReceipts(pool, { reference, fetchImpl = fetch }) {
  const ref = String(reference || '').trim();
  if (!ref) throw new Error('Escrow payment reference is required.');

  const { rows: txRows } = await pool.query('SELECT * FROM tlog_escrow_transactions WHERE reference = $1', [ref]);
  if (!txRows.length) throw new Error('Escrow transaction not found.');
  const tx = txRows[0];

  if (process.env.PAYSTACK_SECRET_KEY) {
    const res = await fetchImpl(`https://api.paystack.co/transaction/verify/${encodeURIComponent(ref)}`, {
      headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}` },
    });
    const json = await res.json();
    if (!res.ok || !json.status || json.data?.status !== 'success') {
      throw new Error(json.data?.gateway_response || json.message || 'Paystack payment not verified yet.');
    }
  }

  const { rows: updatedTx } = await pool.query(
    `UPDATE tlog_escrow_transactions SET escrow_status = 'escrow_held', verified_at = NOW() WHERE id = $1 RETURNING *`,
    [tx.id]
  );

  const { rows: dispRows } = await pool.query(
    `UPDATE tlog_dispatches SET payment_status = 'escrow_held', escrow_ref = $1 WHERE id = $2 RETURNING *`,
    [ref, tx.dispatch_id]
  );
  const dispatch = dispRows[0] || {};

  const receiptSubject = `[Tlog Escrow Receipt] Ref ${ref} — ₦${Number(tx.amount_ngn).toLocaleString()}`;
  const receiptBody = [
    `Tlog Paystack Escrow Transaction Receipt`,
    `Reference: ${ref}`,
    `Amount Held in Escrow: ₦${Number(tx.amount_ngn).toLocaleString()}`,
    `Status: HELD IN ESCROW (Releases upon delivery completion)`,
    `Route: ${dispatch.pickup_location || ''} -> ${dispatch.dropoff_location || ''}`,
    `Assigned Captain: ${dispatch.driver_name || ''} (${dispatch.vehicle_plate || ''})`,
  ].join('\n');

  const smsReceipt = `Tlog Escrow Receipt: ₦${Number(tx.amount_ngn).toLocaleString()} HELD IN ESCROW via Paystack. Ref: ${ref}. Route: ${dispatch.pickup_location || ''} -> ${dispatch.dropoff_location || ''}.`;

  const [emailReceipt, smsRes] = await Promise.all([
    sendEmailAlert({ to: tx.email, subject: receiptSubject, body: receiptBody, sector: 'Tlog', eventType: 'escrow_receipt', pool, fetchImpl }),
    sendSmsAlert({ to: tx.phone_number, message: smsReceipt.slice(0, 160), sector: 'Tlog', eventType: 'escrow_receipt', pool, fetchImpl }),
  ]);

  return {
    transaction: updatedTx[0],
    dispatch,
    receipts: { email: emailReceipt, sms: smsRes },
  };
}
