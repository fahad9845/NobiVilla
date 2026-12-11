const router = require('express').Router();
const mongoose = require('mongoose');
const Joi = require('joi');
const User = require('../models/user');
const Listing = require('../models/listing');
const Booking = require('../models/booking');
const Review = require('../models/review');
const Audit = require('../models/audit');
const Notification = require('../models/notification');
const Complaint = require('../models/complaint');
const Payment = require('../models/payment');
const Settings = require('../models/settings');
const PartnerApplication = require('../models/partner-application');
const E = require('../utils/ExpressError');
const { validate } = require('../schema');
const notify = require('../utils/notify');
const listingController = require('../controllers/listings');
const { isOwner, validateCsrf } = require('../middleware');
const { upload } = require('../utils/uploads');

const escapeRegex = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const customerFilter = { role: 'user' };
const sections = {
  overview: ['Overview'],
  properties: ['Villas'],
  bookings: ['Bookings'],
  pending: ['Pending bookings'],
  confirmed: ['Confirmed bookings'],
  cancelled: ['Cancelled bookings'],
  completed: ['Completed bookings'],
  customers: ['Customers'],
  revenue: ['Revenue'],
  offers: ['Offers'],
  reviews: ['Reviews'],
  complaints: ['Complaints'],
  notifications: ['Notifications'],
  logs: ['Activity Log'],
  settings: ['Settings'],
  profile: ['Profile'],
  password: ['Password']
};

function administrator(req, res, next) {
  if (!req.user) return res.redirect('/admin/login');
  if (req.user.role !== 'admin' || req.user.suspended) throw new E(403, 'Administrator access required.');
  res.set('Cache-Control', 'no-store');
  next();
}

function audit(req, action, target, reason = '') {
  return Audit.create({ actor: req.user._id, actorRole: 'admin', result: 'success', action, target: String(target), reason });
}

function requiredReason(req) {
  const value = String(req.body.reason || '').trim();
  if (!value || value.length > 500) throw new E(400, 'Enter a reason of 1–500 characters.');
  return value;
}

router.get('/admin/login', (req, res) => res.render('portals/login', { prefix: 'admin', title: 'Administrator Portal' }));
router.get('/admin/villas', administrator, (req, res) => res.redirect('/admin/dashboard?section=properties'));
router.get('/admin/villas/new', administrator, listingController.rendernewForm);
router.post('/admin/villas/new', administrator, upload, validateCsrf, listingController.createListing);
router.get('/admin/villas/:id/edit', administrator, isOwner, listingController.renderEditForm);
router.post('/admin/villas/:id', administrator, isOwner, upload, validateCsrf, listingController.updateListing);
router.post('/admin/login', async (req, res, next) => {
  const identity = typeof req.body.username === 'string' ? req.body.username.trim() : '';
  if (!identity || typeof req.body.password !== 'string' || req.body.password.length > 128) throw new E(400, 'Enter your username or email and password.');
  const user = (await User.findOne({ username: identity, role: 'admin' })) ||
    (await User.findOne({ email: new RegExp(`^${escapeRegex(identity)}$`, 'i'), role: 'admin' }));
  const result = user && await user.authenticate(req.body.password);
  if (!result?.user || user.suspended) {
    await Audit.create({ actor: user?._id, action: 'failed portal login', result: 'failure', target: 'admin', reason: 'Invalid credentials or suspended account' });
    req.flash('error', 'Invalid administrator credentials.');
    return res.redirect('/admin/login');
  }
  req.login(user, async error => {
    if (error) return next(error);
    req.session.cookie.maxAge = req.body.remember === 'yes' ? 7 * 86400000 : 8 * 3600000;
    req.session.loginAt = new Date().toISOString();
    await User.updateOne({ _id: user._id }, { $set: { lastLogin: new Date() } });
    await audit(req, 'portal login', user.id);
    res.redirect('/admin/dashboard');
  });
});

router.get(['/admin', '/admin/dashboard'], administrator, async (req, res) => {
  const section = Object.hasOwn(sections, req.query.section) ? req.query.section : 'overview';
  const q = String(req.query.q || '').trim().slice(0, 100);
  const regex = new RegExp(escapeRegex(q), 'i');
  const page = Math.max(1, Math.min(10000, parseInt(req.query.page, 10) || 1));
  const period = {};
  if (req.query.from) period.$gte = require('../utils/pricing').parseDate(req.query.from);
  if (req.query.to) period.$lt = new Date(+require('../utils/pricing').parseDate(req.query.to) + 86400000);
  if (period.$gte && period.$lt && period.$gte >= period.$lt) throw new E(400, 'Choose a valid date range.');
  const dated = filter => Object.keys(period).length ? { $and: [filter, { createdAt: period }] } : filter;
  let rows = [], count = 0, stats = [], charts = [], setting = null, payments = [], recentBookings = [], upcomingBookings = [], pendingQueue = [], popularProperties = [];

  const fetch = async (Model, filter = {}, populate) => {
    filter = dated(filter);
    let query = Model.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * 30).limit(30);
    if (populate) query = query.populate(populate);
    [rows, count] = await Promise.all([query, Model.countDocuments(filter)]);
  };

  if (section === 'overview') {
    const definitions = [
      ['Customers', User, customerFilter],
      ['Villas', Listing, {}],
      ['Published villas', Listing, { status: 'approved' }],
      ['Unpublished villas', Listing, { status: { $ne: 'approved' } }],
      ['Bookings', Booking, {}],
      ['Pending bookings', Booking, { status: { $in: ['pending', 'submitted'] } }],
      ['Confirmed bookings', Booking, { status: 'confirmed' }],
      ['Cancelled bookings', Booking, { status: { $in: ['cancelled', 'Cancelled'] } }],
      ['Completed bookings', Booking, { status: 'completed' }],
      ['Open complaints', Complaint, { status: { $ne: 'resolved' } }],
      ['Total partners', PartnerApplication, { status: { $in: ['Approved', 'Suspended'] } }],
      ['Pending partner applications', PartnerApplication, { status: 'Pending Approval' }],
      ['Approved partners', PartnerApplication, { status: 'Approved' }],
      ['Pending partner properties', Listing, { status: { $in: ['pending', 'under review', 'changes requested'] }, owner: { $in: await User.find({ role: 'partner' }).distinct('_id') } }]
    ];
    stats = await Promise.all(definitions.map(async ([label, Model, filter]) => ({ label, value: await Model.countDocuments(dated(filter)) })));
    const revenue = await Booking.aggregate([{ $match: dated({ paid: true, paymentMode: { $ne: 'demo' }, status: { $in: ['confirmed', 'completed'] } }) }, { $group: { _id: null, total: { $sum: '$pricing.total' } } }]);
    stats.push({ label: 'Verified revenue', value: revenue[0]?.total || 0, money: true });
    const [monthlyBookings, monthlyRevenue, statusDistribution] = await Promise.all([
      Booking.aggregate([{ $match: dated({}) }, { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$createdAt' } }, value: { $sum: 1 } } }, { $sort: { _id: 1 } }, { $limit: 12 }]),
      Booking.aggregate([{ $match: dated({ paid: true, paymentMode: { $ne: 'demo' }, status: { $in: ['confirmed', 'completed'] } }) }, { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$createdAt' } }, value: { $sum: '$pricing.total' } } }, { $sort: { _id: 1 } }, { $limit: 12 }]),
      Booking.aggregate([{ $match: dated({}) }, { $group: { _id: '$status', value: { $sum: 1 } } }, { $sort: { value: -1 } }])
    ]);
    charts = [
      { label: 'Monthly bookings', data: monthlyBookings },
      { label: 'Monthly verified revenue', data: monthlyRevenue },
      { label: 'Booking status distribution', data: statusDistribution }
    ];
    [recentBookings, upcomingBookings, pendingQueue, popularProperties] = await Promise.all([
      Booking.find(dated({})).sort({ createdAt: -1 }).limit(5).populate(['user', 'listing']),
      Booking.find(dated({ status: 'confirmed', checkIn: { $gte: new Date() } })).sort({ checkIn: 1 }).limit(5).populate(['user', 'listing']),
      Booking.find(dated({ status: 'submitted' })).sort({ createdAt: -1 }).limit(10).populate(['user', 'listing']),
      Booking.aggregate([{ $match: dated({ status: { $in: ['confirmed', 'completed'] } }) }, { $group: { _id: '$listing', count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 5 }, { $lookup: { from: 'listings', localField: '_id', foreignField: '_id', as: 'listing' } }, { $unwind: '$listing' }, { $project: { _id: 0, title: '$listing.title', count: 1 } }])
    ]);
  } else if (section === 'properties') {
    const filter = q ? { title: regex } : {};
    if (req.query.status) filter.status = req.query.status;
    if (mongoose.isValidObjectId(req.query.owner)) filter.owner = req.query.owner;
    await fetch(Listing, filter, 'owner');
  } else if (['bookings', 'pending', 'confirmed', 'cancelled', 'completed'].includes(section)) {
    const filter = {};
    const statusFilters = {
      pending: { $in: ['pending', 'submitted'] },
      confirmed: 'confirmed',
      cancelled: { $in: ['cancelled', 'Cancelled'] },
      completed: 'completed'
    };
    if (statusFilters[section]) filter.status = statusFilters[section];
    else if (req.query.status) filter.status = req.query.status;
    if (mongoose.isValidObjectId(req.query.user)) filter.user = req.query.user;
    if (mongoose.isValidObjectId(req.query.host)) filter.host = req.query.host;
    if (q) filter.$or = [{ reference: regex }, { bookingId: regex }, { name: regex }, { title: regex }];
    await fetch(Booking, filter, ['user', 'listing']);
  } else if (section === 'customers') {
    const filter = { ...customerFilter };
    if (['active', 'suspended'].includes(req.query.status)) filter.suspended = req.query.status === 'suspended';
    if (q) filter.$or = [{ username: regex }, { email: regex }, { displayName: regex }];
    await fetch(User, filter);
    const totals = await Booking.aggregate([{ $match: { user: { $in: rows.map(row => row._id) } } }, { $group: { _id: '$user', count: { $sum: 1 } } }]);
    rows.forEach(row => { row.bookingCount = totals.find(item => String(item._id) === row.id)?.count || 0; });
  } else if (section === 'revenue') {
    await fetch(Booking, q ? { $or: [{ reference: regex }, { name: regex }] } : {}, ['user', 'listing']);
    payments = await Payment.find().sort({ createdAt: -1 }).limit(30).populate('booking');
    stats = [
      { label: 'Verified revenue', value: await Booking.aggregate([{ $match: dated({ paid: true, paymentMode: { $ne: 'demo' }, status: { $in: ['confirmed', 'completed'] } }) }, { $group: { _id: null, total: { $sum: '$pricing.total' } } }]).then(x => x[0]?.total || 0), money: true },
      { label: 'Pending payments', value: await Booking.countDocuments(dated({ paid: false, status: { $in: ['submitted', 'confirmed'] } })) },
      { label: 'Real refunds', value: await Payment.countDocuments(dated({ mode: { $ne: 'demo' }, status: 'refunded' })) }
    ];
  } else if (section === 'offers') {
    await fetch(Listing, q ? { title: regex } : {});
  } else if (section === 'reviews') {
    await fetch(Review, q ? { comment: regex } : {}, ['author', 'listing']);
  } else if (section === 'complaints') {
    await fetch(Complaint, q ? { subject: regex } : {}, 'user');
  } else if (section === 'notifications') {
    await fetch(Notification, { user: req.user._id, ...(q ? { message: regex } : {}) });
  } else if (section === 'logs') {
    await fetch(Audit, q ? { $or: [{ action: regex }, { target: regex }] } : {}, 'actor');
  } else if (section === 'settings') {
    setting = await Settings.findById('finance');
  }

  const historyFilters = {};
  for (const key of ['from', 'to', 'status', 'user']) if (typeof req.query[key] === 'string') historyFilters[key] = req.query[key];
  res.render('portals/dashboard', {
    prefix: 'admin', section, sections: Object.entries(sections), rows, count, page, q, stats, charts, setting, payments,
    historyFilters, recentBookings, upcomingBookings, pendingQueue, popularProperties,
    assignees: section === 'complaints' ? await User.find({ role: 'admin', suspended: false }).select('username') : [],
    title: sections[section][0]
  });
});

router.post('/admin/action/:section/:id', administrator, async (req, res, next) => {
  const { section, id } = req.params;
  if (!Object.hasOwn(sections, section) || section === 'overview') throw new E(400, 'Unsupported action.');
  const action = String(req.body.action || '');

  if (section === 'password') {
    require('../utils/password-policy').confirm(req.body);
    const password = validate(Joi.string().min(10).max(128).required(), req.body.password);
    if (typeof req.body.oldPassword !== 'string' || password === req.body.oldPassword) throw new E(400, 'Enter your current password and a different new password.');
    try { await req.user.changePassword(req.body.oldPassword, password); } catch { throw new E(400, 'Current password is incorrect.'); }
    req.user.mustChangePassword = false;
    req.user.authVersion++;
    await req.user.save();
    await audit(req, 'password changed', req.user.id);
    return require('../utils/password-policy').signOut(req, res, next, '?passwordChanged=1');
  } else if (section === 'profile') {
    const data = validate(Joi.object({
      displayName: Joi.string().max(100).allow(''),
      phone: Joi.string().pattern(/^[+0-9 ()-]{7,22}$/).allow(''),
      avatarUrl: Joi.string().uri({ scheme: ['https'] }).max(1000).allow(''),
      email: Joi.string().trim().lowercase().email({ tlds: { allow: false } }).required()
    }), { displayName: req.body.displayName || '', email: req.body.email, phone: req.body.phone || '', avatarUrl: req.body.avatarUrl || '' });
    const changed = data.email !== req.user.email;
    if (changed) {
      await require('../controllers/users').requestRecoveryEmailChange(req, data.email);
      return res.redirect('/admin/dashboard?section=profile');
    }
    await User.updateOne({ _id: req.user._id }, { $set: data }, { runValidators: true });
    await audit(req, 'profile updated', req.user.id);
    req.flash('success', 'Profile saved.');
    return res.redirect('/admin/dashboard?section=profile');
  } else if (section === 'properties') {
    const valid = ['approved', 'rejected', 'under review', 'changes requested', 'unpublished', 'suspended', 'archived'];
    if (!valid.includes(action)) throw new E(400, 'Invalid villa status.');
    const listing = await Listing.findById(id);
    if (!listing) throw new E(404, 'Villa not found.');
    listing.status = action;
    listing.moderationReason = ['rejected', 'suspended', 'changes requested'].includes(action) ? requiredReason(req) : String(req.body.reason || '').slice(0, 500);
    if (action === 'approved') listing.approvedBy = req.user._id;
    await listing.save();
    await Notification.create({ user: listing.owner, message: `${listing.title}: ${action}.`, href: '/admin/dashboard?section=properties' });
  } else if (section === 'customers') {
    if (!['suspend', 'restore'].includes(action)) throw new E(400, 'Invalid account action.');
    const user = await User.findOne({ _id: id, ...customerFilter });
    if (!user) throw new E(404, 'Customer not found.');
    user.suspended = action === 'suspend';
    user.authVersion++;
    await user.save();
  } else if (['bookings', 'pending', 'confirmed', 'cancelled', 'completed'].includes(section)) {
    req.params.bookingId = id;
    if (action === 'approve') return require('../controllers/booking').confirm(req, res, next);
    if (action === 'cancel') {
      requiredReason(req);
      return require('../controllers/booking').cancel(req, res, next);
    }
    if (action !== 'reject') throw new E(400, 'Invalid booking decision.');
    const note = requiredReason(req);
    const booking = await Booking.findOneAndUpdate({ _id: id, status: 'submitted' }, {
      $unset: { requestKey: 1 },
      $set: { status: 'rejected', reason: note, reviewedBy: req.user._id, reviewedAt: new Date() },
      $push: { history: { status: 'rejected', reason: note, actor: req.user._id, at: new Date() } }
    }, { new: true });
    if (!booking) throw new E(409, 'Booking already reviewed.');
    await Notification.create({ user: booking.user, message: 'Booking rejected: ' + note, href: '/bookings/' + id });
  } else if (section === 'offers') {
    const discountPercent = Number(req.body.discountPercent);
    if (!Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent > 90) throw new E(400, 'Discount must be 0–90%.');
    if (!(await Listing.updateOne({ _id: id }, { $set: { discountPercent } }, { runValidators: true })).matchedCount) throw new E(404, 'Villa not found.');
  } else if (section === 'reviews') {
    if (action !== 'delete') throw new E(400, 'Invalid review action.');
    const review = await Review.findById(id);
    if (!review) throw new E(404, 'Review not found.');
    await Listing.updateOne({ _id: review.listing }, { $pull: { reviews: review._id } });
    await review.deleteOne();
  } else if (section === 'complaints') {
    if (!['open', 'investigating', 'resolved'].includes(action)) throw new E(400, 'Invalid complaint status.');
    const response = requiredReason(req);
    const update = { status: action, response };
    if (req.body.assignedTo) {
      if (!mongoose.isValidObjectId(req.body.assignedTo) || !await User.exists({ _id: req.body.assignedTo, role: 'admin', suspended: false })) throw new E(400, 'Choose an active administrator.');
      update.assignedTo = req.body.assignedTo;
    }
    const complaint = await Complaint.findByIdAndUpdate(id, { $set: update, $push: { history: { status: action, response, actor: req.user._id, at: new Date() } } }, { new: true });
    if (!complaint) throw new E(404, 'Complaint not found.');
    await Notification.create({ user: complaint.user, message: `Complaint ${action}: ${response}`, href: '/complaints' });
  } else if (section === 'notifications') {
    if (id !== 'all' && !mongoose.isValidObjectId(id)) throw new E(400, 'Invalid notification.');
    await Notification.updateMany({ user: req.user._id, ...(id === 'all' ? {} : { _id: id }) }, { $set: { read: true } });
  } else if (section === 'settings') {
    const commissionRate = Number(req.body.commissionRate);
    if (!Number.isFinite(commissionRate) || commissionRate < 0 || commissionRate > 100) throw new E(400, 'Commission must be between 0 and 100.');
    await Settings.updateOne({ _id: 'finance' }, { $set: { commissionRate } }, { upsert: true, runValidators: true });
  } else {
    throw new E(400, 'Unsupported action.');
  }
  await audit(req, section + ' updated', id, String(req.body.reason || '').slice(0, 500));
  req.flash('success', 'Changes saved.');
  res.redirect(`/admin/dashboard?section=${section}`);
});

router.get('/complaints', require('../middleware').isloggedIn, async (req, res) => {
  res.render('portals/complaints', { complaints: await Complaint.find({ user: req.user._id }).sort({ createdAt: -1 }).limit(100) });
});
router.post('/complaints', require('../middleware').isloggedIn, async (req, res) => {
  const { _csrf, ...input } = req.body;
  const data = validate(Joi.object({ subject: Joi.string().trim().min(3).max(150).required(), message: Joi.string().trim().min(10).max(3000).required() }), input);
  await Complaint.create({ ...data, user: req.user._id });
  req.flash('success', 'Complaint submitted.');
  res.redirect('/complaints');
});

module.exports = router;
