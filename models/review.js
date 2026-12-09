const mongoose = require('mongoose');
const { Schema } = mongoose;
module.exports = mongoose.model('Review', new Schema({
  comment: { type: String, required: true, maxlength: 2000 }, rating: { type: Number, min: 1, max: 5, required: true },
  author: { type: Schema.Types.ObjectId, ref: 'User', required: true }, listing: { type: Schema.Types.ObjectId, ref: 'Listing', index: true },
  booking: { type: Schema.Types.ObjectId, ref: 'Booking', unique: true, sparse: true }, created_at: { type: Date, default: Date.now }
}, { timestamps: true }));
