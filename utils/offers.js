const Offer = require('../models/offer');
const E = require('./ExpressError');
exports.apply = async (pricing, code, session) => {
  if (!code) return null;
  if (typeof code !== 'string' || !/^[A-Z0-9_-]{3,32}$/i.test(code.trim())) throw new E(400,'Invalid coupon code.');
  const offer = await Offer.findOne({code:code.trim().toUpperCase(),active:true,starts:{$lte:new Date()},ends:{$gt:new Date()},$expr:{$lt:['$used','$limit']}}).session(session || null);
  if (!offer || pricing.total < offer.minimum) throw new E(400,'Coupon is unavailable or the minimum booking amount is not met.');
  const discount = Math.min(pricing.total, Math.round((offer.kind === 'fixed' ? offer.amount : pricing.total * offer.amount / 100)*100)/100);
  pricing.couponDiscount = discount;
  pricing.total = Math.round((pricing.total-discount)*100)/100;
  return offer;
};
exports.redeem = async (offer, session) => {
  if (!offer) return;
  const result = await Offer.updateOne({_id:offer._id,active:true,ends:{$gt:new Date()},$expr:{$lt:['$used','$limit']}},{$inc:{used:1}},{session});
  if (!result.modifiedCount) throw new E(409,'Coupon usage limit reached. Start a new booking.');
};
