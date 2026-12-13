const router = require('express').Router();
const mongoose = require('mongoose');
const User = require('../models/user');
const Listing = require('../models/listing');
const Booking = require('../models/booking');
const Notification = require('../models/notification');
const { isloggedIn } = require('../middleware');
const booking = require('../controllers/booking');
const E = require('../utils/ExpressError');

router.get(['/dashboard', '/bookings'], isloggedIn, async (req, res) => {
  await require('../utils/booking-maintenance').completeStays();
  const q = String(req.query.q || '').trim().slice(0, 80);
  const filter = { user: req.user._id };
  if (q) {
    const regex = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ reference: regex }, { bookingId: regex }, { title: regex }];
  }
  const [bookings, notifications] = await Promise.all([
    Booking.find(filter).sort({ createdAt: -1 }),
    Notification.find({ user: req.user._id }).sort({ createdAt: -1 }).limit(30)
  ]);
  res.render('dashboard/user', { bookings, notifications, q, title: 'Your trips · NobiVilla' });
});

router.post('/notifications/read', isloggedIn, async (req, res) => {
  await Notification.updateMany({ user: req.user._id }, { $set: { read: true } });
  res.redirect('/dashboard');
});

router.get('/wishlist', isloggedIn, async (req, res) => {
  const listings = await Listing.find({ _id: { $in: req.user.wishlist }, ...require('../controllers/listings').publicStatus });
  res.render('dashboard/wishlist', { listings, title: 'Saved stays · NobiVilla' });
});

router.get('/bookings/:bookingId', isloggedIn, booking.details);
router.get('/bookings/:bookingId/receipt', isloggedIn, booking.receipt);
router.post('/bookings/:bookingId/confirm', isloggedIn, require('express-rate-limit').rateLimit({ windowMs: 60000, limit: 12 }), booking.confirm);
router.post('/bookings/:bookingId/fail', isloggedIn, booking.fail);
router.post('/bookings/:bookingId/cancel', isloggedIn, booking.cancel);

router.get('/manage-booking', isloggedIn, async (req, res) => {
  const reference = String(req.query.reference || '').trim().slice(0, 100);
  let booking = null;
  let property = null;
  let customer = null;
  if (reference) {
    const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const id = mongoose.isObjectIdOrHexString(reference) ? [{ _id: reference }] : [];
    booking = await Booking.findOne({
      user: req.user._id,
      $or: [{ reference: new RegExp(`^${escapeRegex(reference)}$`, 'i') }, { bookingId: reference }, ...id]
    }).populate('history.actor', 'username displayName role');
    if (!booking) throw new E(404, 'No matching booking in your account.');
    [property, customer] = await Promise.all([
      Listing.findById(booking.listing).select('image cancellationPolicy'),
      User.findById(booking.user).select('username displayName email phone')
    ]);
  }
  res.render('bookings/manage', { booking, property, customer, title: 'Manage Booking · NobiVilla' });
});
router.post('/manage-booking', isloggedIn, require('express-rate-limit').rateLimit({ windowMs: 60000, limit: 15 }), async (req, res) => {
  const reference = String(req.body.reference || '').trim().slice(0, 100);
  if (!reference) throw new E(400, 'Enter a Booking ID.');
  const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const id = mongoose.isObjectIdOrHexString(reference) ? [{ _id: reference }] : [];
  const item = await Booking.findOne({
    user: req.user._id,
    $or: [{ reference: new RegExp(`^${escapeRegex(reference)}$`, 'i') }, { bookingId: reference }, ...id]
  });
  if (!item) throw new E(404, 'No matching booking in your account.');
  res.redirect('/manage-booking?reference=' + encodeURIComponent(item.reference || item.id));
});

module.exports = router;
