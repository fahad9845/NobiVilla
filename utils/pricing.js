const config = require('../config');
const ExpressError = require('./ExpressError');
function parseDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ExpressError(400, 'Use valid check-in and check-out dates.');
  const date = new Date(value + 'T00:00:00.000Z');
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== value) throw new ExpressError(400, 'Invalid date.');
  return date;
}
function today() { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
function dates(input) {
  const checkIn = parseDate(input.checkIn), checkOut = parseDate(input.checkOut), nights = (checkOut - checkIn) / 86400000;
  if (input.checkIn < today() || nights < 1 || nights > 90) throw new ExpressError(400, 'Choose a future stay of 1 to 90 nights.');
  return { checkIn, checkOut, nights };
}
function quote(listing, input) {
  const stay = dates(input), guests = Number(input.guests);
  if (!Number.isInteger(guests) || guests < 1 || guests > listing.guests) throw new ExpressError(400, 'Guest count exceeds this property’s capacity.');
  if ((listing.availableFrom && stay.checkIn < listing.availableFrom) || (listing.availableUntil && stay.checkOut > listing.availableUntil)) throw new ExpressError(409, 'This stay is outside the host’s availability dates.');
  const round = v => Math.round(v * 100) / 100;
  const nightly = round(listing.price), subtotal = round(nightly * stay.nights), cleaning = round(listing.cleaningFee || 0), additionalCharges = round(listing.additionalCharges || 0), discount = round(subtotal * (listing.discountPercent || 0) / 100);
  const service = round((subtotal - discount) * config.serviceRate), tax = round((subtotal - discount + cleaning + additionalCharges + service) * config.taxRate);
  return { ...stay, guests, pricing: { nights: stay.nights, nightly, subtotal, cleaning, additionalCharges, discount, service, tax, total: round(subtotal - discount + cleaning + additionalCharges + service + tax), taxRate: config.taxRate, serviceRate: config.serviceRate } };
}
module.exports = { parseDate, dates, quote, today };
