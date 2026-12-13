const mongoose = require('mongoose');
const Listing = require('../models/listing');
const Booking = require('../models/booking');
const Payment = require('../models/payment');
const User = require('../models/user');
const config = require('../config');
const { quote } = require('../utils/pricing');
const {
  notify, emailConfigured, localMail, sendBookingApprovalEmail, sendBookingCancellationEmail,
  sendBookingRequestConfirmationEmail, sendBookingRejectionEmail, sendPartnerBookingRequestEmail,
  sendPartnerBookingCancellationEmail
} = require('../utils/notify');
const ErrorResponse = require('../utils/ExpressError');
const { publicStatus } = require('./listings');
const { createBookingReference } = require('../utils/booking-reference');
async function notifyBookingAdministrators(message, href, eventKey, excludedUsers) {
  const excluded = excludedUsers ? (Array.isArray(excludedUsers) ? excludedUsers : [excludedUsers]) : [];
  const administrators = await User.find({
    role: 'admin',
    suspended: false,
    ...(excluded.length ? { _id: { $nin: excluded } } : {})
  }).select('_id');
  await Promise.all(administrators.map(admin => notify(admin._id, message, href, `${eventKey}-${admin.id}`)));
}

async function deliverBookingEmail(delivery, description) {
  if (!emailConfigured()) return;
  try {
    await delivery();
  } catch {
    console.error(`Booking ${description} email delivery failed.`);
  }
}

function requiredReason(value) {
  const reason = String(value || '').trim();
  if (!reason || reason.length > 500) throw new ErrorResponse(400, 'Enter a reason of 1–500 characters.');
  return reason;
}

function canCancelBooking(booking) {
  return ['pending', 'submitted', 'confirmed'].includes(booking.status) && booking.checkIn > new Date();
}

async function verifyPartnerAccess(user, session) {
  if (user.role !== 'partner') return;
  const UserQuery = User.exists({ _id: user._id, role: 'partner', suspended: { $ne: true } });
  const ApplicationQuery = require('../models/partner-application').exists({ user: user._id, status: 'Approved' });
  if (session) {
    UserQuery.session(session);
    ApplicationQuery.session(session);
  }
  const [active, approved] = await Promise.all([UserQuery, ApplicationQuery]);
  if (!active || !approved) throw new ErrorResponse(403, 'An approved, active partner account is required.');
}

exports.renderForm = async (req, res) => {
  const listing = await Listing.findOne({ _id: req.params.id, ...publicStatus });
  if (!listing) throw new ErrorResponse(404, 'Property not available.');
  const bookingForm = req.session.bookingForm;
  delete req.session.bookingForm;
  res.render('bookings/new', { listing, bookingForm, title: 'Plan your stay · NobiVilla' });
};
exports.createBooking = async (req, res) => {
  const listing = await Listing.findOne({ _id: req.params.id, ...publicStatus });
  if (!listing) throw new ErrorResponse(404, 'Property not available.');
  if (listing.owner.equals(req.user._id)) throw new ErrorResponse(400, 'Villa owners cannot book their own property.');
  if (req.user.role !== 'user' || !(await User.exists({ _id: req.user._id, role: 'user', suspended: { $ne: true } }))) {
    throw new ErrorResponse(403, 'An active customer account is required to book a stay.');
  }
  const stay = quote(listing, req.body);
  const coupon = await require('../utils/offers').apply(stay.pricing, req.body.couponCode);
  if(await Booking.exists({listing:listing._id,status:{$in:['confirmed','checked-in','Confirmed']},checkIn:{$lt:stay.checkOut},checkOut:{$gt:stay.checkIn}}))throw new ErrorResponse(409,'These dates are reserved by a historical booking.');
  if (listing.reservations.some(r => r.checkIn < stay.checkOut && r.checkOut > stay.checkIn)) throw new ErrorResponse(409, 'These dates are already reserved.');
  const commissionRate = (await require('../models/settings').findById('finance'))?.commissionRate ?? 10;
  const commissionAmount = Math.round(stay.pricing.total * commissionRate) / 100;
  const requestKey = require('node:crypto').createHash('sha256').update(JSON.stringify([req.user.id, listing.id, stay.checkIn, stay.checkOut, stay.guests, stay.pricing, coupon?.code || null])).digest('hex');
  let booking;
  let duplicateSubmission = false;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      booking = await Booking.create({
        reference: createBookingReference(),
        requestKey,
        autoConfirmEligible: false,
        couponCode: coupon?.code,
        commissionRate,
        commissionAmount,
        hostEarnings: Math.round((stay.pricing.total - commissionAmount) * 100) / 100,
        listing: listing._id,
        user: req.user._id,
        host: listing.owner,
        title: listing.title,
        location: `${listing.location}, ${listing.country}`,
        ...stay,
        status: 'submitted',
        history: [{ status: 'submitted', reason: 'Booking request received', actor: req.user._id }]
      });
      break;
    } catch (error) {
      if (error?.code === 11000 && error.keyPattern?.requestKey) {
        booking = await Booking.findOne({ requestKey, user: req.user._id });
        if (booking) {
          duplicateSubmission = true;
          break;
        }
        throw error;
      }
      if (error?.code !== 11000 || !error.keyPattern?.reference || attempt === 4) throw error;
    }
  }
  if (!booking) throw new ErrorResponse(500, 'Unable to create a unique booking ID. Please try again.');
  if (!duplicateSubmission) {
    const hostUser = await User.findById(booking.host).select('role');
    try {
      await Promise.all([
        notify(booking.host, `New booking request ${booking.reference} for ${booking.title}.`, '/partner/dashboard?section=bookings', `booking-request-host-${booking.id}`),
        notifyBookingAdministrators(
          `New booking request ${booking.reference} for ${booking.title}.`,
          '/admin/dashboard?section=pending',
          `booking-request-admin-${booking.id}`,
          hostUser?.role === 'admin' ? booking.host : undefined
        )
      ]);
    } catch {
      console.error('Booking request notification persistence failed.');
    }
    const [guest, host] = await Promise.all([User.findById(booking.user), User.findById(booking.host)]);
    await Promise.all([
      deliverBookingEmail(() => sendBookingRequestConfirmationEmail(guest, booking), 'request confirmation'),
      deliverBookingEmail(() => sendPartnerBookingRequestEmail(host, booking), 'partner request')
    ]);
  }
  const destination = `/bookings/${booking.id}`;
  if (req.get('accept') === 'application/json') {
    return res.status(duplicateSubmission ? 200 : 201).json({
      bookingId: booking.reference,
      redirect: destination,
      message: duplicateSubmission
        ? 'This booking request has already been processed. View your booking.'
        : 'Your booking has been created successfully!'
    });
  }
  req.flash('success', duplicateSubmission
    ? 'This booking request has already been processed. View your booking.'
    : 'Your booking has been created successfully!');
  return res.redirect(destination);
};
exports.details = async (req, res) => {
  await verifyPartnerAccess(req.user);
  const booking = await Booking.findById(req.params.bookingId).populate('history.actor', 'username displayName role');
  if (!booking || !canViewBooking(req.user, booking)) throw new ErrorResponse(404, 'Booking not found.');
  if(!booking.user)return res.render('bookings/legacy',{booking,property:await Listing.findById(booking.listing),title:'Historical booking'});
  const payment = await Payment.findOne({ booking: booking._id });
  const [customer, property] = await Promise.all([User.findById(booking.user).select('username displayName email phone'),Listing.findById(booking.listing).select('image cancellationPolicy')]);
  res.render('bookings/detail', { booking, payment, customer, property, title: 'Booking details · NobiVilla' });
};
function canViewBooking(user, booking) {
  if (user.role === 'user' && booking.user?.equals(user._id)) return true;
  if (user.role === 'admin') return true;
  if (user.role === 'partner' && booking.host?.equals(user._id)) return true;
  return false;
}
exports.confirm = async (req, res) => {
  let confirmed, newlyConfirmed = false;
  try {
    await mongoose.connection.transaction(async session => {
    confirmed = undefined;
    newlyConfirmed = false;
    const booking = await Booking.findById(req.params.bookingId).session(session);
    if (!booking) throw new ErrorResponse(404, 'Booking not found.');
    await verifyPartnerAccess(req.user, session);
    const customerOwns = booking.user?.equals(req.user._id);
    const reviewer = req.user.role === 'admin' ||
      (req.user.role === 'partner' && booking.host?.equals(req.user._id));
    if (!customerOwns && !reviewer) throw new ErrorResponse(404, 'Booking not found.');
    if (['confirmed', 'checked-in', 'completed'].includes(booking.status)) { confirmed = booking; return; }
    const customerConfirmation = customerOwns && req.user.role === 'user' &&
      booking.status === 'pending' && booking.autoConfirmEligible === true;
    const manualReview = reviewer && booking.status === 'submitted';
    if (!customerConfirmation && !manualReview) {
      throw new ErrorResponse(409, booking.status === 'pending'
        ? 'This older pending booking is preserved and requires manual review.'
        : 'This booking cannot be confirmed.');
    }
    if (customerConfirmation) {
      const customer = await User.findOne({ _id: req.user._id, role: 'user', suspended: { $ne: true } }).session(session);
      if (!customer) throw new ErrorResponse(403, 'An active customer account is required to confirm this booking.');
      if (booking.paymentMode !== 'demo' || booking.paid) throw new ErrorResponse(409, 'A verified real payment is required before this booking can be confirmed.');
    }
    if (await Booking.exists({
      _id: { $ne: booking._id }, listing: booking.listing, status: { $in: ['confirmed', 'checked-in', 'Confirmed'] },
      checkIn: { $lt: booking.checkOut }, checkOut: { $gt: booking.checkIn }
    }).session(session)) throw new ErrorResponse(409, 'These dates are reserved by an existing booking.');
    const listing = await Listing.findOne({ _id: booking.listing, ...publicStatus }).session(session);
    if (!listing) throw new ErrorResponse(409, 'This property is no longer available.');
    if (listing.reservations.some(r => r.checkIn < booking.checkOut && r.checkOut > booking.checkIn)) {
      throw new ErrorResponse(409, 'These dates were already reserved. Please choose another stay.');
    }
    const current = quote(listing, { checkIn: booking.checkIn.toISOString().slice(0, 10), checkOut: booking.checkOut.toISOString().slice(0, 10), guests: booking.guests });
    const coupon = await require('../utils/offers').apply(current.pricing, booking.couponCode, session);
    if (Object.entries(current.pricing).some(([key, value]) => value !== booking.pricing[key])) throw new ErrorResponse(409, 'The price has changed. Please start a new booking to review it.');
    const locked = await Listing.updateOne({ _id: listing._id, reservations: { $not: { $elemMatch: { checkIn: { $lt: booking.checkOut }, checkOut: { $gt: booking.checkIn } } } } },
      { $push: { reservations: { booking: booking._id, checkIn: booking.checkIn, checkOut: booking.checkOut } } }, { session });
    if (!locked.modifiedCount) throw new ErrorResponse(409, 'These dates were just reserved. Please choose another stay.');
    await require('../utils/offers').redeem(coupon, session);
    await Payment.updateOne({ booking: booking._id }, { $setOnInsert: { amount: booking.pricing.total, mode: 'demo', status: 'simulated' } }, { upsert: true, session });
    if (manualReview) {
      booking.reviewedBy = req.user._id;
      booking.reviewedAt = new Date();
      await require('../models/audit').create([{
        actor: req.user._id,
        actorRole: req.user.role,
        action: 'approve booking',
        target: booking.id,
        reason: 'Availability and quote verified'
      }], { session });
    }
    const previousStatus = booking.status;
    booking.status = 'confirmed';
    booking.paid = false;
    booking.autoConfirmEligible = false;
    booking.history.push({ previousStatus, status: 'confirmed', reason: 'Availability and quote verified', actor: req.user._id });
    await booking.save({ session }); confirmed = booking;
    newlyConfirmed = true;
    });
  } catch (error) {
    const automaticFailure = new Set([
      'This property is no longer available.',
      'These dates are reserved by an existing booking.',
      'These dates were already reserved. Please choose another stay.',
      'These dates were just reserved. Please choose another stay.',
      'The price has changed. Please start a new booking to review it.',
      'Coupon is unavailable or the minimum booking amount is not met.',
      'Coupon usage limit reached. Start a new booking.'
    ]);
    if ([400, 409].includes(error.statusCode) && automaticFailure.has(error.message)) {
      const reason = error.message;
      const reviewer = req.user.role === 'admin' || req.user.role === 'partner';
      const rejected = await Booking.findOneAndUpdate(
        reviewer
          ? {
            _id: req.params.bookingId,
            status: 'submitted',
            ...(req.user.role === 'partner' ? { host: req.user._id } : {})
          }
          : { _id: req.params.bookingId, user: req.user._id, status: 'pending', autoConfirmEligible: true },
        {
          $unset: { requestKey: 1 },
          $set: { reviewedBy: req.user._id, reviewedAt: new Date(), status: 'rejected', reason, autoConfirmEligible: false },
          $push: { history: { previousStatus: reviewer ? 'submitted' : 'pending', status: 'rejected', reason, actor: req.user._id } }
        },
        { new: true }
      );
      if (rejected) {
        try {
          await notify(rejected.user, `Booking ${rejected.reference} could not be confirmed: ${reason}`, `/bookings/${rejected.id}`, `rejected-guest-${rejected.id}`);
        } catch {
          console.error('Booking rejection notification persistence failed.');
        }
        const customer = await User.findById(rejected.user);
        await deliverBookingEmail(() => sendBookingRejectionEmail(customer, rejected, reason), 'rejection');
        req.flash('error', reason + ' The booking request was rejected.');
        return res.redirect(`/bookings/${rejected.id}`);
      }
    }
    throw error;
  }
  if (!newlyConfirmed) {
    req.flash('success', 'This booking is already confirmed. No real payment was processed.');
    return res.redirect(`/bookings/${confirmed.id}`);
  }
  try {
    await Promise.all([
    notify(confirmed.user, 'Booking confirmed. No money was collected.', `/bookings/${confirmed.id}`, `confirmed-guest-${confirmed.id}`),
    notify(confirmed.host, `New reservation for ${confirmed.title}.`, `/bookings/${confirmed.id}`, `confirmed-host-${confirmed.id}`)
    ]);
  } catch {
    console.error('Booking confirmation notification persistence failed.');
  }
  req.flash('success', 'Booking confirmed. No real payment was made.');
  // Notification failures never change reservation or payment state.
  const guestUser = await User.findById(confirmed.user);
  const mailConfigured = emailConfigured();
  let sent = false;
  if (mailConfigured) {
    try {
      sent = await sendBookingApprovalEmail(guestUser, confirmed);
    } catch {
      console.error('Booking confirmation email delivery failed.');
    }
  }
  if (sent) req.flash('success', localMail() ? 'Confirmation message saved to the local email outbox.' : 'Confirmation email accepted by the mail provider.');
  else if (mailConfigured) req.flash('error', 'Booking confirmed, but the confirmation email could not be sent.');
  res.redirect(`/bookings/${confirmed.id}`);
};
exports.reject = async (req, res) => {
  const reason = requiredReason(req.body.reason);
  if (!['admin', 'partner'].includes(req.user.role)) throw new ErrorResponse(403, 'Booking review access required.');
  await verifyPartnerAccess(req.user);
  const owned = await Booking.findById(req.params.bookingId).select('host');
  if (!owned || (req.user.role === 'partner' && !owned.host?.equals(req.user._id))) {
    throw new ErrorResponse(404, 'Booking not found.');
  }
  const booking = await Booking.findOneAndUpdate({
    _id: req.params.bookingId,
    status: 'submitted',
    ...(req.user.role === 'partner' ? { host: req.user._id } : {})
  }, {
    $unset: { requestKey: 1 },
    $set: { status: 'rejected', reason, reviewedBy: req.user._id, reviewedAt: new Date() },
    $push: { history: { previousStatus: 'submitted', status: 'rejected', reason, actor: req.user._id } }
  }, { new: true });
  if (!booking) throw new ErrorResponse(409, 'This booking has already been reviewed.');
  try {
    await notify(booking.user, `Booking ${booking.reference} was rejected: ${reason}`, `/bookings/${booking.id}`, `rejected-guest-${booking.id}`);
  } catch {
    console.error('Booking rejection notification persistence failed.');
  }
  const customer = await User.findById(booking.user);
  await deliverBookingEmail(() => sendBookingRejectionEmail(customer, booking, reason), 'rejection');
  req.flash('success', 'Booking request rejected.');
  res.redirect(req.user.role === 'partner'
    ? '/partner/dashboard?section=bookings'
    : '/admin/dashboard?section=bookings');
};

exports.checkIn = async (req, res) => {
  await verifyPartnerAccess(req.user);
  const booking = await Booking.findById(req.params.bookingId).select('host status checkIn checkOut');
  if (!booking || !['admin', 'partner'].includes(req.user.role) ||
      (req.user.role === 'partner' && !booking.host?.equals(req.user._id))) {
    throw new ErrorResponse(404, 'Booking not found.');
  }
  const now = new Date();
  if (booking.status !== 'confirmed' || booking.checkIn > now || booking.checkOut <= now) {
    throw new ErrorResponse(409, 'Only a confirmed stay in its check-in window can be marked checked in.');
  }
  const updated = await Booking.findOneAndUpdate(
    { _id: req.params.bookingId, status: 'confirmed', checkIn: { $lte: now }, checkOut: { $gt: now } },
    { $set: { status: 'checked-in' }, $push: { history: { previousStatus: 'confirmed', status: 'checked-in', reason: 'Guest checked in', actor: req.user._id } } },
    { new: true }
  );
  if (!updated) throw new ErrorResponse(409, 'This booking has already changed.');
  req.flash('success', 'Guest checked in.');
  res.redirect(req.user.role === 'partner'
    ? '/partner/dashboard?section=bookings'
    : '/admin/dashboard?section=bookings');
};
exports.fail = async (req, res) => {
  const booking = await Booking.findOne({ _id: req.params.bookingId, user: req.user._id, status: 'pending' });
  if (!booking) throw new ErrorResponse(409, 'Only pending checkout can simulate failure.');
  await notify(req.user._id, 'Checkout could not be completed. No charge or reservation was made.', `/bookings/${booking.id}`);
  req.flash('error', 'Simulated payment failure. No money charged. You can retry checkout.'); res.redirect(`/bookings/${booking.id}`);
};
exports.cancel = async (req, res) => {
  await verifyPartnerAccess(req.user);
  const reason = requiredReason(req.body.reason);
  let cancelledNow = false;
  await mongoose.connection.transaction(async session => {
    cancelledNow = false;
    const booking = await Booking.findById(req.params.bookingId).session(session);
    if(booking&&!booking.user)throw new ErrorResponse(409,'Historical records without linked customer accounts are read-only.');
    if (!booking || !canViewBooking(req.user, booking)) throw new ErrorResponse(404, 'Booking not found.');
    if (booking.status === 'cancelled') return;
    if (!canCancelBooking(booking)) throw new ErrorResponse(409, 'Cancellation is allowed only before check-in (00:00 UTC).');
    const previousStatus = booking.status;
    booking.reason = reason; booking.status = 'cancelled';
    booking.requestKey = undefined;
    booking.history.push({ previousStatus, status: 'cancelled', reason, actor: req.user._id });
    if (req.user.role !== 'user') await require('../models/audit').create([{
      actor: req.user._id,
      actorRole: req.user.role,
      action: 'cancel booking',
      target: booking.id,
      reason
    }], { session });
    booking.cancelledAt = new Date(); await booking.save({ session });
    await Listing.updateOne({ _id: booking.listing }, { $pull: { reservations: { booking: booking._id } } }, { session });
    await Payment.updateOne({ booking: booking._id }, { $set: { status: 'cancelled' } }, { session });
    cancelledNow = true;
  });
  const booking = await Booking.findById(req.params.bookingId);
  if (!booking || !canViewBooking(req.user, booking)) throw new ErrorResponse(404, 'Booking not found.');
  if (cancelledNow) {
    const [guestUser, hostUser] = await Promise.all([User.findById(booking.user), User.findById(booking.host)]);
    try {
      await Promise.all([
        notify(booking.user, `Booking ${booking.reference} was cancelled.`, `/bookings/${booking.id}`, `cancel-guest-${booking.id}`),
        notify(booking.host, `Booking ${booking.reference} was cancelled.`, `/bookings/${booking.id}`, `cancel-host-${booking.id}`),
        notifyBookingAdministrators(
          `Booking ${booking.reference} for ${booking.title} was cancelled.`,
          '/admin/dashboard?section=cancelled',
          `cancel-admin-${booking.id}`,
          [
            ...(req.user.role === 'admin' ? [req.user._id] : []),
            ...(hostUser?.role === 'admin' ? [booking.host] : [])
          ]
        )
      ]);
    } catch {
      console.error('Booking cancellation notification persistence failed.');
    }
    await Promise.all([
      deliverBookingEmail(() => sendBookingCancellationEmail(guestUser, booking, reason, req.user.role), 'cancellation'),
      req.user.role === 'user' && hostUser?.role === 'partner'
        ? deliverBookingEmail(() => sendPartnerBookingCancellationEmail(hostUser, booking, reason), 'partner cancellation')
        : Promise.resolve()
    ]);
  }
  req.flash('success', cancelledNow ? 'Booking cancelled. No real refund was processed.' : 'This booking is already cancelled.');
  res.redirect(req.user.role === 'partner'
    ? '/partner/dashboard?section=bookings'
    : `/bookings/${booking.id}`);
};

exports.receipt = async (req, res) => {
  await verifyPartnerAccess(req.user);
  const booking = await Booking.findById(req.params.bookingId);
  if (!booking || !canViewBooking(req.user, booking)) {
    throw new ErrorResponse(404, 'Booking not found.');
  }
  const esc = v => String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  const money = v => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(v || 0);
  const dateStr = v => (v ? new Date(v).toISOString().slice(0, 10) : 'Not recorded');
  const ref = (booking.reference || booking.bookingId || booking.id).replace(/[^a-zA-Z0-9_-]/g, '');
  const total = booking.pricing?.total ?? booking.totalAmount ?? 0;
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>NobiVilla Receipt ${esc(ref)}</title><style>body{font-family:Segoe UI,Arial,sans-serif;max-width:680px;margin:32px auto;padding:24px;color:#1c2421;border:1px solid #dce3dd;border-radius:12px}h1{color:#12372A;margin-top:0}dl{display:grid;grid-template-columns:1fr auto;gap:10px}dt{font-weight:600}dd{margin:0;text-align:right}.note{background:#faf5e9;border:1px solid #e8dfc8;padding:12px;border-radius:8px;font-size:13px;margin:18px 0}</style></head><body><h1>NobiVilla · Booking Receipt</h1><p>Reference: <strong>${esc(ref)}</strong> · Status: <strong>${esc(booking.status)}</strong></p><dl><dt>Property</dt><dd>${esc(booking.title || 'Stay')}</dd><dt>Location</dt><dd>${esc(booking.location || '')}</dd><dt>Check-in</dt><dd>${esc(dateStr(booking.checkIn))}</dd><dt>Check-out</dt><dd>${esc(dateStr(booking.checkOut))}</dd><dt>Guests</dt><dd>${esc(booking.guests ?? '')}</dd><dt>Total (INR)</dt><dd><strong>${esc(money(total))}</strong></dd></dl><div class="note">Simulated checkout receipt. No real payment was collected.</div></body></html>`;
  res.set({
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Disposition': `attachment; filename="NobiVilla-Receipt-${ref}.html"`,
    'X-Content-Type-Options': 'nosniff'
  }).send(html);
};
