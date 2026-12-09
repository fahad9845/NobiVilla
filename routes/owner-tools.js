const router = require('express').Router();
const crypto = require('node:crypto');
const Joi = require('joi');
const mongoose = require('mongoose');
const User = require('../models/user');
const Audit = require('../models/audit');
const Event = require('../models/email-event');
const Offer = require('../models/offer');
const mail = require('../utils/notify');
const users = require('../controllers/users');
const E = require('../utils/ExpressError');
const { validate } = require('../schema');

function administrator(req, res, next) {
  if (!req.user) return res.redirect('/admin/login');
  if (req.user.role !== 'admin' || req.user.suspended) throw new E(403, 'Administrator access required.');
  res.set('Cache-Control', 'no-store');
  next();
}

async function reauthenticate(req) {
  if (typeof req.body.currentPassword !== 'string' || req.body.currentPassword.length > 128 || !(await req.user.authenticate(req.body.currentPassword)).user) {
    throw new E(403, 'Current password is required.');
  }
}

router.get('/admin/coupons', administrator, async (req, res) => {
  res.render('portals/coupons', { offers: await Offer.find().sort({ createdAt: -1 }).limit(100), title: 'Coupon management' });
});
router.post('/admin/coupons', administrator, async (req, res) => {
  if (req.body.action === 'toggle') {
    if (!mongoose.isValidObjectId(req.body.id)) throw new E(400, 'Invalid offer.');
    if (!await Offer.findByIdAndUpdate(req.body.id, { $set: { active: req.body.active === 'yes' } })) throw new E(404, 'Offer not found.');
  } else if (req.body.action === 'create') {
    const data = validate(Joi.object({
      code: Joi.string().trim().uppercase().pattern(/^[A-Z0-9_-]{3,32}$/).required(),
      kind: Joi.string().valid('percentage', 'fixed').required(),
      amount: Joi.number().positive().max(1000000).precision(2).required(),
      minimum: Joi.number().min(0).max(10000000).precision(2).required(),
      starts: Joi.date().required(),
      ends: Joi.date().greater(Joi.ref('starts')).required(),
      limit: Joi.number().integer().min(1).max(1000000).required()
    }), Object.fromEntries(['code', 'kind', 'amount', 'minimum', 'starts', 'ends', 'limit'].map(key => [key, req.body[key]])));
    if (data.kind === 'percentage' && data.amount > 100) throw new E(400, 'Percentage must not exceed 100.');
    await Offer.create(data);
  } else throw new E(400, 'Invalid action.');
  await Audit.create({ actor: req.user._id, actorRole: 'admin', action: 'coupon ' + req.body.action, target: 'offers' });
  req.flash('success', 'Coupon saved.');
  res.redirect('/admin/coupons');
});

router.get('/admin/platform-details', administrator, async (req, res) => {
  res.render('portals/platform', { title: 'Platform details', setting: await require('../models/settings').findById('platform') || {} });
});
router.post('/admin/platform-details', administrator, async (req, res) => {
  const data = validate(Joi.object({
    name: Joi.string().trim().min(1).max(80).required(),
    logo: Joi.string().uri({ scheme: ['https'] }).max(1000).allow(''),
    contactEmail: Joi.string().email({ tlds: { allow: false } }).max(254).allow(''),
    supportInfo: Joi.string().max(1000).allow(''),
    bookingPolicy: Joi.string().max(5000).allow(''),
    cancellationPolicy: Joi.string().max(5000).allow('')
  }), Object.fromEntries(['name', 'logo', 'contactEmail', 'supportInfo', 'bookingPolicy', 'cancellationPolicy'].map(key => [key, req.body[key] || ''])));
  await require('../models/settings').updateOne({ _id: 'platform' }, { $set: data }, { upsert: true, runValidators: true });
  await Audit.create({ actor: req.user._id, actorRole: 'admin', action: 'platform details updated', target: 'platform' });
  req.flash('success', 'Platform information saved.');
  res.redirect('/admin/platform-details');
});

router.get('/admin/bookings/export', administrator, async (req, res) => {
  const filter = {};
  if (req.query.from || req.query.to) {
    filter.createdAt = {};
    if (req.query.from) filter.createdAt.$gte = require('../utils/pricing').parseDate(req.query.from);
    if (req.query.to) filter.createdAt.$lt = new Date(+require('../utils/pricing').parseDate(req.query.to) + 86400000);
  }
  const bookings = await Booking.find(filter).sort({ createdAt: -1 }).limit(5000).select('reference bookingId title checkIn checkOut status pricing.total commissionAmount paymentMode paid').lean();
  const csv = value => '"' + String(value ?? '').replace(/^[=+@-]/, "'$&").replaceAll('"', '""') + '"';
  const rows = [['Booking ID', 'Villa', 'Check-in', 'Check-out', 'Status', 'Total INR', 'Commission INR', 'Payment mode', 'Paid'],
    ...bookings.map(item => [item.reference || item.bookingId, item.title, item.checkIn?.toISOString().slice(0, 10), item.checkOut?.toISOString().slice(0, 10), item.status, item.pricing?.total, item.commissionAmount, item.paymentMode, item.paid])];
  await Audit.create({ actor: req.user._id, actorRole: 'admin', action: 'bookings exported', target: 'bookings', reason: String(bookings.length) + ' records' });
  res.attachment('nobivilla-bookings.csv').type('text/csv').send(rows.map(row => row.map(csv).join(',')).join('\r\n'));
});

router.get(['/admin/security', '/admin/email-settings'], administrator, async (req, res) => {
  const security = req.path.endsWith('/security');
  const events = security ? await Audit.find({ actor: req.user._id }).sort({ createdAt: -1 }).limit(50) : await Event.find({ actor: req.user._id }).sort({ createdAt: -1 }).limit(50);
  res.render('portals/tools', {
    security, sessions: security ? await personalSessions(req) : [], events,
    title: security ? 'Account security' : 'Email settings',
    mail: {
      configured: mail.emailConfigured(), local: mail.localMail(),
      host: process.env.SMTP_HOST || (process.env.SMTP_USER || process.env.EMAIL ? 'smtp.gmail.com' : ''),
      port: process.env.SMTP_PORT || '587',
      sender: process.env.MAIL_FROM_EMAIL || process.env.EMAIL_FROM || process.env.SMTP_USER || process.env.EMAIL || '',
      name: process.env.MAIL_FROM_NAME || 'NobiVilla'
    }
  });
});

router.post('/admin/email-settings', administrator, async (req, res) => {
  let status, error;
  if (req.body.action === 'preferences') {
    await User.updateOne({ _id: req.user._id }, { $set: { optionalEmails: req.body.enabled === 'yes' } });
    req.flash('success', 'Email preference saved.');
    return res.redirect('/admin/email-settings');
  }
  if (req.body.action === 'verify') {
    const result = await mail.verifyEmailConfig();
    status = !result.configured ? 'Not Configured' : result.verified ? result.mode === 'local-outbox' ? 'Local Outbox' : 'Connection Verified' : 'Delivery Failed';
    error = result.error;
  } else if (req.body.action === 'send') {
    await reauthenticate(req);
    if (!req.user.emailVerified || req.body.recipient !== req.user.email) throw new E(400, 'Select your verified administrator address.');
    try {
      const sent = await mail.email(req.user.email, 'NobiVilla email configuration test', 'This is the test email requested from the administrator dashboard.');
      status = !sent ? 'Not Configured' : mail.localMail() ? 'Local Outbox' : 'Email Accepted by Provider';
    } catch { status = 'Delivery Failed'; error = 'SMTP delivery failed.'; }
  } else throw new E(400, 'Invalid action.');
  await Event.create({ actor: req.user._id, recipient: req.body.action === 'send' ? req.user.email : undefined, status, error });
  req.flash(status === 'Delivery Failed' ? 'error' : 'success', status + '. Provider acceptance does not confirm inbox delivery.');
  res.redirect('/admin/email-settings');
});

router.post('/admin/security', administrator, async (req, res, next) => {
  await reauthenticate(req);
  if (!['others', 'all'].includes(req.body.action)) throw new E(400, 'Invalid action.');
  const updated = await User.findByIdAndUpdate(req.user._id, { $inc: { authVersion: 1 } }, { new: true });
  await Audit.create({ actor: req.user._id, action: 'sessions revoked', target: req.user.id, reason: req.body.action });
  if (req.body.action === 'all') return require('../utils/password-policy').signOut(req, res, next);
  req.session.passport.user.version = updated.authVersion;
  req.flash('success', 'Other sessions revoked.');
  res.redirect('/admin/security');
});

async function personalSessions(req) {
  const sessions = [];
  const cursor = mongoose.connection.db.collection('sessions').find({ expires: { $gt: new Date() } }, { projection: { _id: 1 } });
  for await (const record of cursor) {
    const session = await new Promise(resolve => req.app.locals.sessionStore.get(record._id, (error, value) => resolve(error ? null : value)));
    if (String(session?.passport?.user?.id) === req.user.id && session.passport.user.version === req.user.authVersion) {
      sessions.push({ expires: session.cookie?.expires, loginAt: session.loginAt });
    }
  }
  return sessions;
}

router.get('/admin/reset-password', async (req, res) => {
  const token = typeof req.query.token === 'string' ? req.query.token : '';
  if (!/^[a-f0-9]{64}$/.test(token)) throw new E(400, 'Invalid reset link.');
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  if (!await User.exists({ resetHash: hash, resetExpires: { $gt: new Date() }, role: 'admin', suspended: false })) {
    throw new E(400, 'Reset link has expired or was already used.');
  }
  res.render('users/recovery', { recoveryPath: '/admin/forgot-password', reset: true, token, title: 'Reset administrator password' });
});
router.post('/admin/reset-password', (req, res) => { req.params.token = req.body.token; return users.reset(req, res); });

module.exports = router;
