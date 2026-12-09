const mongoose = require('mongoose');
const Listing = require('../models/listing');
const Booking = require('../models/booking');
const Payment = require('../models/payment');
const { quote } = require('../utils/pricing');
const { notify, emailConfigured, sendBookingApprovalEmail, sendBookingCancellationEmail } = require('../utils/notify');
const ErrorResponse = require('../utils/ExpressError');
const { publicStatus } = require('./listings');
exports.renderForm = async (req, res) => {
  const listing = await Listing.findOne({ _id: req.params.id, ...publicStatus });
  if (!listing) throw new ErrorResponse(404, 'Property not available.');
  res.render('bookings/new', { listing, title: 'Plan your stay · NobiVilla' });
};
exports.createBooking = async (req, res) => {
  const listing = await Listing.findOne({ _id: req.params.id, ...publicStatus });
  if (!listing) throw new ErrorResponse(404, 'Property not available.');
  if (listing.owner.equals(req.user._id)) throw new ErrorResponse(400, 'Hosts cannot book their own property.');
  const stay = quote(listing, req.body);
  const coupon = await require('../utils/offers').apply(stay.pricing, req.body.couponCode);
  if(await Booking.exists({listing:listing._id,status:'Confirmed',checkIn:{$lt:stay.checkOut},checkOut:{$gt:stay.checkIn}}))throw new ErrorResponse(409,'These dates are reserved by a historical booking.');
  if (listing.reservations.some(r => r.checkIn < stay.checkOut && r.checkOut > stay.checkIn)) throw new ErrorResponse(409, 'These dates are already reserved.');
  const commissionRate = (await require('../models/settings').findById('finance'))?.commissionRate ?? 10;
  const commissionAmount = Math.round(stay.pricing.total * commissionRate) / 100;
  const requestKey = require('node:crypto').createHash('sha256').update(JSON.stringify([req.user.id, listing.id, stay.checkIn, stay.checkOut, stay.guests, stay.pricing, coupon?.code || null])).digest('hex');
  let booking;
  try {
    booking = await Booking.create({ requestKey, couponCode:coupon?.code, commissionRate, commissionAmount, hostEarnings: Math.round((stay.pricing.total-commissionAmount)*100)/100, listing: listing._id, user: req.user._id, host: listing.owner, title: listing.title, location: `${listing.location}, ${listing.country}`, ...stay });
  } catch (error) {
    if (error.code !== 11000) throw error;
    booking = await Booking.findOne({ requestKey, user: req.user._id });
    if (!booking) throw error;
  }
  res.redirect(`/bookings/${booking.id}`);
};
exports.details = async (req, res) => {
  if (req.user.role === 'admin' && !req.user.permissions.includes('bookings')) throw new ErrorResponse(403, 'Booking permission required.');
  const booking = await Booking.findById(req.params.bookingId);
  if (!booking || (!['admin','superadmin'].includes(req.user.role) && !booking.user?.equals(req.user._id) && !booking.host?.equals(req.user._id))) throw new ErrorResponse(404, 'Booking not found.');
  if(!booking.user)return res.render('bookings/legacy',{booking,property:await Listing.findById(booking.listing),title:'Historical booking'});
  const payment = await Payment.findOne({ booking: booking._id });
  const [customer, property] = await Promise.all([require('../models/user').findById(booking.user).select('username displayName email'),Listing.findById(booking.listing).select('image')]);
  res.render('bookings/detail', { booking, payment, customer, property, title: 'Booking details · NobiVilla' });
};
exports.confirm = async (req, res) => {
  let confirmed;
  await mongoose.connection.transaction(async session => {
    const booking = await Booking.findOne({ _id: req.params.bookingId, }).session(session);
    if (!booking) throw new ErrorResponse(404, 'Booking not found.');
    if (['confirmed', 'completed'].includes(booking.status)) { confirmed = booking; return; }
    if (booking.status !== 'submitted') throw new ErrorResponse(409, 'This booking cannot be confirmed.');
    if(await Booking.exists({listing:booking.listing,status:'Confirmed',checkIn:{$lt:booking.checkOut},checkOut:{$gt:booking.checkIn}}).session(session))throw new ErrorResponse(409,'These dates are reserved by a historical booking.');
    const listing = await Listing.findOne({ _id: booking.listing, ...publicStatus }).session(session);
    if (!listing) throw new ErrorResponse(409, 'This property is no longer available.');
    const current = quote(listing, { checkIn: booking.checkIn.toISOString().slice(0, 10), checkOut: booking.checkOut.toISOString().slice(0, 10), guests: booking.guests });
    const coupon = await require('../utils/offers').apply(current.pricing, booking.couponCode, session);
    if (Object.entries(current.pricing).some(([key, value]) => value !== booking.pricing[key])) throw new ErrorResponse(409, 'The price has changed. Please start a new booking to review it.');
    const locked = await Listing.updateOne({ _id: listing._id, reservations: { $not: { $elemMatch: { checkIn: { $lt: booking.checkOut }, checkOut: { $gt: booking.checkIn } } } } },
      { $push: { reservations: { booking: booking._id, checkIn: booking.checkIn, checkOut: booking.checkOut } } }, { session });
    if (!locked.modifiedCount) throw new ErrorResponse(409, 'These dates were just reserved. Please choose another stay.');
    await require('../utils/offers').redeem(coupon, session);
    await Payment.updateOne({ booking: booking._id }, { $setOnInsert: { amount: booking.pricing.total, mode: 'demo', status: 'simulated' } }, { upsert: true, session });
    booking.reviewedBy = req.user._id; booking.reviewedAt = new Date(); booking.status = 'confirmed'; booking.paid = false;
    booking.history.push({status:'confirmed',reason:'Availability and quote verified',actor:req.user._id});
    await require('../models/audit').create([{actor:req.user._id,action:'approve booking',target:booking.id,reason:'Availability and quote verified'}],{session});
    await booking.save({ session }); confirmed = booking;
  });
  await Promise.all([
    notify(confirmed.user, 'Demo booking confirmed. No money was collected.', `/bookings/${confirmed.id}`, `confirmed-guest-${confirmed.id}`),
    notify(confirmed.host, `New demo reservation for ${confirmed.title}.`, `/bookings/${confirmed.id}`, `confirmed-host-${confirmed.id}`)
  ]);
  req.flash('success', 'Demo booking confirmed. No real payment was made.');
  // Notification failures never change reservation or payment state.
  if (emailConfigured()) {
    try {
      const guestUser = await require('../models/user').findById(confirmed.user);
      const sent = await sendBookingApprovalEmail(guestUser, confirmed);
      req.flash('success', sent ? 'Confirmation email sent.' : 'Email is not configured; your confirmation is available here.');
    } catch {
      req.flash('error', 'Booking confirmed, but the email could not be sent.');
    }
  }
  res.redirect(`/bookings/${confirmed.id}`);
};
exports.fail = async (req, res) => {
  const booking = await Booking.findOne({ _id: req.params.bookingId, user: req.user._id, status: 'pending' });
  if (!booking) throw new ErrorResponse(409, 'Only pending checkout can simulate failure.');
  await notify(req.user._id, 'Demo checkout failed. No charge or reservation was made.', `/bookings/${booking.id}`);
  req.flash('error', 'Simulated payment failure. No money charged. You can retry checkout.'); res.redirect(`/bookings/${booking.id}`);
};
exports.cancel = async (req, res) => {
  if(req.user.role==='admin' && !req.user.permissions.includes('bookings')) throw new ErrorResponse(403,'Booking permission required.');
  await mongoose.connection.transaction(async session => {
    const booking = await Booking.findById(req.params.bookingId).session(session);
    if(booking&&!booking.user)throw new ErrorResponse(409,'Historical records without linked customer accounts are read-only.');
    if (!booking || (!booking.user.equals(req.user._id) && !['admin','superadmin'].includes(req.user.role))) throw new ErrorResponse(404, 'Booking not found.');
    if (booking.status === 'cancelled') return;
    if (['completed','rejected'].includes(booking.status) || (booking.status === 'confirmed' && booking.checkIn <= new Date())) throw new ErrorResponse(409, 'Cancellation is allowed only before check-in (00:00 UTC).');
    booking.reason = String(req.body.reason || 'Cancelled by account holder').slice(0,500); booking.status = 'cancelled';
    booking.requestKey = undefined;
    booking.history.push({status:'cancelled',reason:booking.reason,actor:req.user._id});
    if(['superadmin','admin'].includes(req.user.role))await require('../models/audit').create([{actor:req.user._id,action:'cancel booking',target:booking.id,reason:booking.reason}],{session});
    booking.cancelledAt = new Date(); await booking.save({ session });
    await Listing.updateOne({ _id: booking.listing }, { $pull: { reservations: { booking: booking._id } } }, { session });
    await Payment.updateOne({ booking: booking._id }, { $set: { status: 'cancelled' } }, { session });
  });
  const booking = await Booking.findById(req.params.bookingId);
  await Promise.all([notify(booking.user, 'Your booking was cancelled.', `/bookings/${booking.id}`, `cancel-guest-${booking.id}`), notify(booking.host, 'A reservation was cancelled.', `/bookings/${booking.id}`, `cancel-host-${booking.id}`)]);
  if (emailConfigured()) {
    try {
      const guestUser = await require('../models/user').findById(booking.user);
      await sendBookingCancellationEmail(guestUser, booking, booking.reason);
    } catch { /* Non-fatal notification */ }
  }
  req.flash('success', 'Booking cancelled. No real refund is due for demo checkout.'); res.redirect(`/bookings/${booking.id}`);
};

exports.receipt = async (req, res) => {
  if (req.user.role === 'admin' && !req.user.permissions.includes('bookings')) throw new ErrorResponse(403, 'Booking permission required.');
  const booking = await Booking.findById(req.params.bookingId);
  if (!booking || (!['admin', 'superadmin'].includes(req.user.role) && !booking.user?.equals(req.user._id) && !booking.host?.equals(req.user._id))) {
    throw new ErrorResponse(404, 'Booking not found.');
  }
  const esc = v => String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  const money = v => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(v || 0);
  const dateStr = v => (v ? new Date(v).toISOString().slice(0, 10) : 'Not recorded');
  const ref = (booking.reference || booking.bookingId || booking.id).replace(/[^a-zA-Z0-9_-]/g, '');
  const total = booking.pricing?.total ?? booking.totalAmount ?? 0;
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>NobiVilla Receipt ${esc(ref)}</title><style>body{font-family:Segoe UI,Arial,sans-serif;max-width:680px;margin:32px auto;padding:24px;color:#1c2421;border:1px solid #dce3dd;border-radius:12px}h1{color:#12372A;margin-top:0}dl{display:grid;grid-template-columns:1fr auto;gap:10px}dt{font-weight:600}dd{margin:0;text-align:right}.note{background:#faf5e9;border:1px solid #e8dfc8;padding:12px;border-radius:8px;font-size:13px;margin:18px 0}</style></head><body><h1>NobiVilla · Booking Receipt</h1><p>Reference: <strong>${esc(ref)}</strong> · Status: <strong>${esc(booking.status)}</strong></p><dl><dt>Property</dt><dd>${esc(booking.title || 'Stay')}</dd><dt>Location</dt><dd>${esc(booking.location || '')}</dd><dt>Check-in</dt><dd>${esc(dateStr(booking.checkIn))}</dd><dt>Check-out</dt><dd>${esc(dateStr(booking.checkOut))}</dd><dt>Guests</dt><dd>${esc(booking.guests ?? '')}</dd><dt>Total (INR)</dt><dd><strong>${esc(money(total))}</strong></dd></dl><div class="note">Demonstration checkout receipt. No real payment was collected.</div></body></html>`;
  res.set({
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Disposition': `attachment; filename="NobiVilla-Receipt-${ref}.html"`,
    'X-Content-Type-Options': 'nosniff'
  }).send(html);
};
