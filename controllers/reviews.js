const mongoose = require('mongoose');
const Listing = require('../models/listing');
const Review = require('../models/review');
const Booking = require('../models/booking');
const { reviewSchema, validate } = require('../schema');
const ErrorResponse = require('../utils/ExpressError');
exports.createReview = async (req, res) => {
  const data = validate(reviewSchema, req.body.review);
  await mongoose.connection.transaction(async session => {
    const booking = await Booking.findOne({ _id: req.body.booking, listing: req.params.id, user: req.user._id, status: { $in: ['confirmed', 'completed'] }, checkOut: { $lte: new Date() } }).session(session);
    if (!booking) throw new ErrorResponse(403, 'Reviews require a completed stay.');
    booking.status = 'completed'; await booking.save({ session });
    const [review] = await Review.create([{ ...data, booking: booking._id, listing: req.params.id, author: req.user._id }], { session });
    await Listing.updateOne({ _id: req.params.id }, { $addToSet: { reviews: review._id } }, { session });
  });
  req.flash('success', 'Review published.'); res.redirect(`/listings/${req.params.id}`);
};
exports.updateReview = async (req, res) => {
  const data = validate(reviewSchema, req.body.review);
  await Review.updateOne({ _id: req.review._id }, { $set: data }, { runValidators: true });
  req.flash('success', 'Review updated.'); res.redirect(`/listings/${req.params.id}`);
};
exports.destroyReview = async (req, res) => {
  await mongoose.connection.transaction(async session => {
    await Listing.updateOne({ _id: req.params.id }, { $pull: { reviews: req.review._id } }, { session });
    await Review.deleteOne({ _id: req.review._id }, { session });
  });
  req.flash('success', 'Review removed.'); res.redirect(`/listings/${req.params.id}`);
};
