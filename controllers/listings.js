const mongoose = require('mongoose');
const Listing = require('../models/listing');
const Booking = require('../models/booking');
const Review = require('../models/review');
const User = require('../models/user');
const config = require('../config');
const { listingSchema, validate } = require('../schema');
const { dates } = require('../utils/pricing');
const { saveImages, deleteImages } = require('../utils/uploads');
const { notify } = require('../utils/notify');
const ErrorResponse = require('../utils/ExpressError');
const publicStatus = { status: 'approved' };
exports.publicStatus = publicStatus;
function listingForm(req, res, listing, status = 200, error) {
  const base = listing && typeof listing.toObject === 'function' ? listing.toObject() : listing || {};
  const submitted = req.body?.listing || {};
  if (error) res.locals.error = [error.message];
  return res.status(status).render('listings/form', {
    listing: { ...base, ...submitted },
    formAction: req.path.startsWith('/admin/') ? (listing ? `/admin/villas/${listing.id}` : '/admin/villas/new') : (listing ? `/listings/${listing.id}?_method=PUT` : '/listings'),
    title: listing ? 'Edit villa · NobiVilla' : 'Add villa · NobiVilla'
  });
}
exports.index = async (req, res) => {
  const q = {...req.query};
  if (typeof q.q === 'string') {
    const budget = q.q.match(/\bunder\s*[^\d\s]{0,2}\s*([\d,]+)/i);
    const guests = q.q.match(/\bfor\s+(one|two|three|four|five|six|\d+)\s+(?:people|guests?)/i);
    if (budget) { q.maxPrice ||= budget[1].replaceAll(',',''); q.q=q.q.replace(budget[0],''); }
    if (guests) { q.guests ||= String(({one:1,two:2,three:3,four:4,five:5,six:6})[guests[1].toLowerCase()] || guests[1]); q.q=q.q.replace(guests[0],''); }
    if (/swimming pools?/i.test(q.q)) { q.amenity ||= 'Pool'; q.q=q.q.replace(/swimming pools?/ig,''); }
    q.q=q.q.replace(/\b(suggest|a|an|weekend|stay|stays|with|in|for|me)\b/gi,' ').trim().replace(/\s+/g,' ');
  }
  for (const value of Object.values(q)) if (typeof value !== 'string') throw new ErrorResponse(400, 'Invalid search filter.');
  const match = { ...publicStatus };
  const and = [];
  if(q.offers === 'yes') match.discountPercent = { $gt:0 };
  if (q.q) {
    const pattern = q.q.slice(0, 120).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    and.push({ $or: ['title', 'location', 'state', 'country','category','amenities'].map(key => ({ [key]: { $regex: pattern, $options: 'i' } })) });
  }
  if (q.category) { if (!config.categories.includes(q.category)) throw new ErrorResponse(400, 'Unknown category.'); match.category = q.category; }
  const number = (key, min, max) => { const n = Number(q[key]); if (!Number.isFinite(n) || n < min || n > max) throw new ErrorResponse(400, `Invalid ${key} filter.`); return n; };
  if (q.minPrice || q.maxPrice) { match.price = {}; if (q.minPrice) match.price.$gte = number('minPrice', 0, 1000000); if (q.maxPrice) match.price.$lte = number('maxPrice', 0, 1000000); }
  if(q.luxury==='yes')match.price={...match.price,$gt:10000};
  for (const key of ['guests', 'bedrooms', 'bathrooms']) if (q[key]) match[key] = { $gte: number(key, 0, 100) };
  if (q.amenity) { if (!config.amenities.includes(q.amenity)) throw new ErrorResponse(400, 'Unknown amenity.'); match.amenities = q.amenity; }
  if (q.checkIn || q.checkOut) {
    const stay = dates(q);
    match.reservations = { $not: { $elemMatch: { checkIn: { $lt: stay.checkOut }, checkOut: { $gt: stay.checkIn } } } };
    and.push({ $or: [{ availableFrom: null }, { availableFrom: { $lte: stay.checkIn } }] }, { $or: [{ availableUntil: null }, { availableUntil: { $gte: stay.checkOut } }] });
  }
  if (and.length) match.$and = and;
  const page = q.page ? number('page', 1, 10000) : 1;
  if (!Number.isInteger(page)) throw new ErrorResponse(400, 'Invalid page.');
  const pipeline = [{ $match: match }, { $lookup: { from: 'reviews', localField: 'reviews', foreignField: '_id', as: 'reviewData' } },
    { $addFields: { rating: { $ifNull: [{ $avg: '$reviewData.rating' }, 0] }, reviewCount: { $size: '$reviewData' } } }];
  if (q.rating) pipeline.push({ $match: { rating: { $gte: number('rating', 0, 5) } } });
  const sort = { low: { price: 1 }, high: { price: -1 }, rating: { rating: -1 }, recent: { createdAt: -1 } }[q.sort || 'recent'];
  if (!sort) throw new ErrorResponse(400, 'Unknown sort option.');
  pipeline.push({ $sort: { ...sort, _id: 1 } }, { $facet: { items: [{ $skip: (page - 1) * 12 }, { $limit: 12 }, { $project: { reservations: 0, reviewData: 0 } }], count: [{ $count: 'total' }] } });
  const [result] = await Listing.aggregate(pipeline);
  const total = result.count[0]?.total || 0;
  const url = changes => '/listings?' + new URLSearchParams({ ...q, ...changes }).toString();
  res.render('listings/index', { allListings: result.items, total, page, pages: Math.ceil(total / 12), url });
};
exports.rendernewForm = (req, res) => res.render('listings/form', {
  listing: null,
  formAction: req.path.startsWith('/admin/') ? '/admin/villas/new' : '/listings',
  title: 'Add villa · NobiVilla'
});
exports.renderEditForm = (req, res) => res.render('listings/form', {
  listing: req.listing,
  formAction: req.path.startsWith('/admin/') ? `/admin/villas/${req.listing.id}` : `/listings/${req.listing.id}?_method=PUT`,
  title: 'Edit villa · NobiVilla'
});
exports.showListing = async (req, res) => {
  const listing = await Listing.findById(req.params.id).populate('owner').populate({ path: 'reviews', populate: { path: 'author' } });
  if (!listing || (listing.status !== 'approved' && req.user?.role !== 'admin' && !listing.owner?._id.equals(req.user?._id))) throw new ErrorResponse(404, 'Property not available.');
  if(req.user && listing.status==='approved'){
    await User.updateOne({_id:req.user._id},[{$set:{recentlyViewed:{$slice:[{$concatArrays:[[listing._id],{$filter:{input:{$ifNull:['$recentlyViewed',[]]},as:'id',cond:{$ne:['$$id',listing._id]}}}]},20]}}}]);
  } else if(!req.user && listing.status==='approved'){
    req.session.recentlyViewed=[listing.id,...(req.session.recentlyViewed||[]).filter(id=>id!==listing.id)].slice(0,20);
  }
  const eligible = req.user ? await Booking.find({ user: req.user._id, listing: listing._id, status: { $in: ['confirmed', 'completed'] }, checkOut: { $lte: new Date() } }) : [];
  const reviewed = await Review.find({ booking: { $in: eligible.map(b => b._id) } }).distinct('booking');
  const unavailable = await Booking.find({listing:listing._id,status:{$in:['confirmed','checked-in','Confirmed']},checkOut:{$gt:new Date()}}).select('checkIn checkOut -_id').sort({checkIn:1}).lean();
  const bookingForm = req.session.bookingForm;
  const reviewForm = req.session.reviewForm;
  delete req.session.bookingForm;
  delete req.session.reviewForm;
  res.render('listings/show', { listing, unavailable, eligible: eligible.filter(b => !reviewed.some(id => id.equals(b._id))), bookingForm, reviewForm, title: `${listing.title} · NobiVilla` });
};
exports.createListing = async (req, res) => {
  let images = [];
  try {
    const data = validate(listingSchema, req.body.listing);
    images = await saveImages(req.files);
    const coverIndex = Number(req.body.coverImage);
    if (Number.isInteger(coverIndex) && coverIndex >= 0 && coverIndex < images.length) {
      images.unshift(...images.splice(coverIndex, 1));
    }
    let listing;
    try {
      listing = await Listing.create({ ...data, images, ...(images.length ? { image: images[0] } : {}), owner: req.user._id, catalogVersion:2, approvedBy:req.user._id, status: req.body.intent === 'draft' ? 'draft' : 'approved' });
    } catch (error) {
      await deleteImages(images);
      throw error;
    }
    await notify(req.user._id, 'Villa created.', `/listings/${listing.id}`);
    req.flash('success', listing.status==='approved'?'Villa published.':'Draft saved.');
    res.redirect(req.path.startsWith('/admin/') ? '/admin/dashboard?section=properties' : `/listings/${listing.id}`);
  } catch (error) {
    const status = error instanceof ErrorResponse ? error.statusCode : 500;
    const message = status >= 500 ? 'Villa could not be saved. Please review the details and try again.' : error.message;
    return listingForm(req, res, null, status, new Error(message));
  }
};
exports.updateListing = async (req, res) => {
  let images = [];
  let removedImages = [];
  try {
    const data = validate(listingSchema, req.body.listing);
    images = await saveImages(req.files);
    const removeSet = new Set(Array.isArray(req.body.removeImages) ? req.body.removeImages : req.body.removeImages ? [req.body.removeImages] : []);
    try {
      // The listing write serializes with reservation writes in checkout transactions.
      await mongoose.connection.transaction(async session => {
        const listing = await Listing.findById(req.params.id).session(session);
        if (!listing) throw new ErrorResponse(404, 'Property not found.');
        const upcoming = await Booking.find({ listing: listing._id, status: 'confirmed', checkOut: { $gt: new Date() } }).session(session);
        if (upcoming.some(b => b.guests > data.guests || (data.availableFrom && b.checkIn < data.availableFrom) || (data.availableUntil && b.checkOut > data.availableUntil))) throw new ErrorResponse(409, 'These changes conflict with a confirmed reservation.');
        const existingImages = listing.images?.length
          ? listing.images.map(img => ({ url: img.url, filename: img.filename }))
          : (listing.image?.url && listing.image.url !== '/images/property.svg' ? [{ url: listing.image.url, filename: listing.image.filename }] : []);
        removedImages = existingImages.filter(img => removeSet.has(img.url));
        const keptImages = existingImages.filter(img => img.url && img.url !== '/images/property.svg' && !removeSet.has(img.url));
        if (keptImages.length + images.length > 6) {
          throw new ErrorResponse(400, 'A villa can have at most 6 images. Remove some existing images before adding more.');
        }
        const combined = [...keptImages, ...images];
        const coverIndex = req.body.coverImage !== undefined && req.body.coverImage !== '' ? Number(req.body.coverImage) : -1;
        if (Number.isInteger(coverIndex) && coverIndex >= 0 && coverIndex < images.length) {
          const targetIdx = keptImages.length + coverIndex;
          combined.unshift(...combined.splice(targetIdx, 1));
        } else if (typeof req.body.existingCover === 'string' && req.body.existingCover) {
          const existingIdx = combined.findIndex(img => img.url === req.body.existingCover);
          if (existingIdx > 0) combined.unshift(...combined.splice(existingIdx, 1));
        }
        Object.assign(listing, data);
        if (!data.availableFrom) { listing.availableFrom = undefined; listing.availableUntil = undefined; }
        if (data.latitude === undefined) { listing.latitude = undefined; listing.longitude = undefined; }
        listing.images = combined;
        listing.image = combined.length ? combined[0] : { url: '/images/property.svg' };
        listing.status = 'approved';
        listing.approvedBy = req.user._id;
        await listing.save({ session });
      });
    } catch (error) {
      await deleteImages(images);
      throw error;
    }
    if (removedImages.length) await deleteImages(removedImages);
    req.flash('success', 'Villa updated.');
    res.redirect(req.path.startsWith('/admin/') ? '/admin/dashboard?section=properties' : `/listings/${req.params.id}`);
  } catch (error) {
    const status = error instanceof ErrorResponse ? error.statusCode : 500;
    const message = status >= 500 ? 'Villa could not be saved. Please review the details and try again.' : error.message;
    return listingForm(req, res, req.listing, status, new Error(message));
  }
};
exports.destroyListing = async (req, res) => {
  await Listing.updateOne({ _id: req.params.id }, { $set: { status: 'archived' } });
  req.flash('success', 'Villa archived. Existing reservations and receipts are preserved.'); res.redirect('/admin/dashboard?section=properties');
};
exports.wishlist = async (req, res) => {
  const listing = await Listing.findOne({ _id: req.params.id, ...publicStatus });
  if (!listing) throw new ErrorResponse(404, 'Property not found.');
  if (!['save', 'remove'].includes(req.body.action)) throw new ErrorResponse(400, 'Invalid wishlist action.');
  const saved = req.body.action === 'save';
  await User.updateOne({ _id: req.user._id }, saved ? { $addToSet: { wishlist: listing._id } } : { $pull: { wishlist: listing._id } });
  if (req.get('accept') === 'application/json') return res.json({ saved });
  req.flash('success', saved ? 'Property saved.' : 'Property removed from wishlist.'); res.redirect('/wishlist');
};
