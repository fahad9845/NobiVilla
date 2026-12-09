const router = require('express').Router();
const User = require('../models/user');
const Listing = require('../models/listing');
const Booking = require('../models/booking');
const Review = require('../models/review');
const Notification = require('../models/notification');
const Contact = require('../models/contact');
const Application = require('../models/application');
const { isloggedIn, isAdmin, requireVerifiedEmail } = require('../middleware');
const { publicStatus } = require('../controllers/listings');
const booking = require('../controllers/booking');
const ErrorResponse = require('../utils/ExpressError');
const {
  emailConfigured,
  sendBookingRequestConfirmationEmail,
  sendBookingRejectionEmail,
  sendPropertyApprovalEmail,
  sendPropertyRejectionEmail
} = require('../utils/notify');

async function completeStays() {
  await Booking.updateMany({ status: 'confirmed', checkOut: { $lte: new Date() } }, { $set: { status: 'completed' } });
}

router.get(['/dashboard', '/bookings'], isloggedIn, async (req, res) => {
  await completeStays();
  const q = String(req.query.q || '').trim().slice(0, 80);
  const bookingFilter = { user: req.user._id };
  if (q) {
    const regex = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    bookingFilter.$or = [{ reference: regex }, { bookingId: regex }, { title: regex }];
  }
  const [bookings, notifications, application] = await Promise.all([
    Booking.find(bookingFilter).sort({ createdAt: -1 }),
    Notification.find({ user: req.user._id }).sort({ createdAt: -1 }).limit(30),
    Application.findOne({ user: req.user._id })
  ]);
  res.render('dashboard/user', { bookings, notifications, application, q, title: 'Your trips · NobiVilla' });
});

router.post('/notifications/read', isloggedIn, async (req, res) => {
  await Notification.updateMany({ user: req.user._id }, { $set: { read: true } });
  const destination = req.get('referer')?.includes('/host') ? '/host/dashboard' : '/dashboard';
  res.redirect(destination);
});

router.get('/wishlist', isloggedIn, async (req, res) => {
  const listings = await Listing.find({ _id: { $in: req.user.wishlist }, ...publicStatus });
  res.render('dashboard/wishlist', { listings, title: 'Saved stays · NobiVilla' });
});

router.get(['/host', '/host/dashboard'], isloggedIn, require('../middleware').hostOnly, async (req, res) => {
  await completeStays();
  const [listings, bookings, notifications] = await Promise.all([
    Listing.find({ owner: req.user._id }).sort({ createdAt: -1 }),
    Booking.find({ host: req.user._id }).sort({ checkIn: 1 }),
    Notification.find({ user: req.user._id }).sort({ createdAt: -1 }).limit(30)
  ]);
  res.render('dashboard/host', { listings, bookings, notifications, title: 'Host dashboard · NobiVilla' });
});

router.get('/bookings/:bookingId', isloggedIn, booking.details);
router.get('/bookings/:bookingId/receipt', isloggedIn, booking.receipt);

router.post('/bookings/:bookingId/confirm', isloggedIn, requireVerifiedEmail, require('express-rate-limit').rateLimit({ windowMs: 60000, limit: 12 }), async (req, res) => {
  const draft = await Booking.findOne({ _id: req.params.bookingId, user: req.user._id, status: 'pending' });
  if (!draft || !(await Listing.exists({ _id: draft.listing, status: 'approved' }))) throw new ErrorResponse(409, 'This property is unavailable for submission.');
  const item = await Booking.findOneAndUpdate({ _id: req.params.bookingId, user: req.user._id, status: 'pending' }, { $set: { status: 'submitted' } }, { new: true });
  if (!item) throw new ErrorResponse(409, 'Request unavailable or already submitted.');
  await Notification.create({ user: item.user, message: 'Pending verification: ' + item.reference, href: '/bookings/' + item.id });
  if (emailConfigured()) {
    try { await sendBookingRequestConfirmationEmail(req.user, item); } catch { /* Non-fatal notification */ }
  }
  res.redirect('/bookings/' + item.id);
});

router.post('/admin/bookings/:bookingId/approve', isloggedIn, isAdmin, booking.confirm);

router.post('/admin/bookings/:bookingId/reject', isloggedIn, isAdmin, async (req, res) => {
  const reason = String(req.body.reason || '').trim().slice(0, 500);
  if (!reason) throw new ErrorResponse(400, 'Enter a rejection reason.');
  const item = await Booking.findOneAndUpdate(
    { _id: req.params.bookingId, status: 'submitted' },
    { $unset: { requestKey: 1 }, $set: { status: 'rejected', reviewedAt: new Date(), reviewedBy: req.user._id, reason }, $push: { history: { status: 'rejected', reason, actor: req.user._id, at: new Date() } } },
    { new: true }
  );
  if (!item) throw new ErrorResponse(409, 'Request already reviewed.');
  await require('../models/audit').create({ actor: req.user._id, action: 'reject booking', target: item.id, reason });
  await Notification.create({ user: item.user, message: 'Request rejected: ' + reason, href: '/bookings/' + item.id });
  if (emailConfigured()) {
    try {
      const customer = await User.findById(item.user);
      await sendBookingRejectionEmail(customer, item, reason);
    } catch { /* Non-fatal notification */ }
  }
  res.redirect('/bookings/' + item.id);
});

router.get('/manage-booking', isloggedIn, (req, res) => res.render('bookings/manage'));
router.post('/manage-booking', isloggedIn, require('express-rate-limit').rateLimit({ windowMs: 60000, limit: 15 }), async (req, res) => {
  const item = await Booking.findOne({ reference: String(req.body.reference || '').trim().toUpperCase(), user: req.user._id });
  if (!item) throw new ErrorResponse(404, 'No matching booking in your account.');
  res.redirect('/bookings/' + item.id);
});

router.post('/bookings/:bookingId/fail', isloggedIn, booking.fail);
router.post('/bookings/:bookingId/cancel', isloggedIn, booking.cancel);

router.get(['/admin', '/admin/dashboard'], isloggedIn, isAdmin, async (req, res) => {
  await completeStays();
  const propertySections = {
    'All Properties': {},
    'Existing Properties': { legacyProperty: true },
    'My Properties': { owner: req.user._id },
    'Pending Approvals': { status: { $in: ['pending', 'under review', 'changes requested'] } },
    'Approved Properties': { status: 'approved' },
    'Rejected Properties': { status: 'rejected' },
    'Suspended Properties': { status: 'suspended' }
  };
  const section = Object.hasOwn(propertySections, req.query.section) ? req.query.section : 'All Properties';
  const page = Math.max(1, Math.min(100000, parseInt(req.query.page, 10) || 1));
  const propertyCount = await Listing.countDocuments(propertySections[section]);
  const [users, listings, bookings, reviews, contacts, counts] = await Promise.all([
    User.find().sort({ createdAt: -1 }).limit(100),
    Listing.find(propertySections[section]).populate('owner').sort({ _id: -1 }).skip((page - 1) * 100).limit(100),
    Booking.find().sort({ createdAt: -1 }).limit(100),
    Review.find().populate('author').sort({ created_at: -1 }).limit(100),
    Contact.find().sort({ createdAt: -1 }).limit(100),
    Promise.all([User.countDocuments(), Listing.countDocuments(), Booking.countDocuments()])
  ]);
  const revenue = await Booking.aggregate([{ $match: { paid: true, status: { $in: ['confirmed', 'completed'] } } }, { $group: { _id: null, total: { $sum: '$pricing.total' } } }]);
  const stats = await Promise.all([
    User.countDocuments({ role: 'host', suspended: false }),
    Application.countDocuments({ status: { $in: ['pending', 'under review'] } }),
    Listing.countDocuments({ status: 'pending' }),
    Listing.countDocuments({ status: 'approved' }),
    ...['submitted', 'confirmed', 'cancelled'].map(status => Booking.countDocuments({ status }))
  ]);
  const duplicateRequests = await Booking.aggregate([
    { $match: { status: 'submitted' } },
    { $group: { _id: { user: '$user', listing: '$listing', start: '$checkIn', end: '$checkOut' }, count: { $sum: 1 }, references: { $push: '$reference' } } },
    { $match: { count: { $gt: 1 } } },
    { $limit: 100 }
  ]);
  res.render('dashboard/admin', { propertySections, section, page, propertyCount, duplicateRequests, stats, users, listings, bookings, reviews, contacts, counts, revenue: revenue[0]?.total || 0, title: 'Administration · NobiVilla' });
});

router.post('/admin/users/:id', isloggedIn, isAdmin, async (req, res) => {
  if (!['suspend', 'restore'].includes(req.body.action)) throw new ErrorResponse(400, 'Invalid account action.');
  const user = await User.findById(req.params.id);
  if (!user) throw new ErrorResponse(404, 'User not found.');
  if (['admin', 'superadmin', 'owner'].includes(user.role) || (req.user.role === 'admin' && user.role !== 'user')) {
    throw new ErrorResponse(400, 'Administrator accounts must be managed by the deployment operator.');
  }
  const reason = String(req.body.reason || '').trim().slice(0, 500);
  if (req.body.action === 'suspend' && !reason) throw new ErrorResponse(400, 'Enter a suspension reason.');
  await User.updateOne({ _id: user._id, role: { $nin: ['superadmin', 'admin'] } }, { $set: { suspended: req.body.action === 'suspend' }, $inc: { authVersion: 1 } });
  await require('../models/audit').create({ actor: req.user._id, action: req.body.action, target: user.id, reason });
  req.flash('success', 'Account status updated.');
  res.redirect('/admin');
});

router.post('/admin/listings/:id', isloggedIn, isAdmin, async (req, res) => {
  if (!['approved', 'rejected', 'under review', 'changes requested', 'unpublished', 'suspended', 'archived'].includes(req.body.status)) {
    throw new ErrorResponse(400, 'Invalid listing status.');
  }
  const reason = String(req.body.reason || '').trim().slice(0, 500);
  if (['rejected', 'suspended', 'changes requested'].includes(req.body.status) && !reason) {
    throw new ErrorResponse(400, 'Enter a reason for this decision.');
  }
  if (!['under review', 'changes requested'].includes(req.body.status) && req.user.role !== 'superadmin') {
    throw new ErrorResponse(403, 'Platform owner approval required.');
  }
  const result = await Listing.updateOne(
    { _id: req.params.id, ...(req.user.role === 'superadmin' ? {} : { owner: { $ne: req.user._id } }) },
    { $set: { status: req.body.status, moderationReason: reason, ...(req.body.status === 'approved' ? { approvedBy: req.user._id } : {}) } }
  );
  if (result.matchedCount) {
    const property = await Listing.findById(req.params.id);
    await Notification.create({ user: property.owner, message: `${property.title} — ${property.status} ${reason}`.trim(), href: '/host' });
    await require('../models/audit').create({ actor: req.user._id, action: 'property ' + property.status, target: property.id, reason });
    if (emailConfigured() && ['approved', 'rejected'].includes(property.status)) {
      try {
        const hostUser = await User.findById(property.owner);
        if (property.status === 'approved') await sendPropertyApprovalEmail(hostUser, property, reason);
        else await sendPropertyRejectionEmail(hostUser, property, reason);
      } catch { /* Non-fatal notification */ }
    }
  }
  if (!result.matchedCount) throw new ErrorResponse(404, 'Property not found.');
  req.flash('success', 'Property moderation updated.');
  res.redirect('/admin');
});

module.exports = router;
