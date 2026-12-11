const mongoose = require('mongoose');
const { categories, amenities } = require('../config');
const { Schema } = mongoose;
const image = { url: String, filename: String };
const moderationActivity = {
  status: { type: String, required: true },
  reason: { type: String, maxlength: 500 },
  actor: { type: Schema.Types.ObjectId, ref: 'User' },
  at: { type: Date, required: true, default: Date.now }
};
const schema = new Schema({
  title: { type: String, required: true, maxlength: 120 }, description: { type: String, required: true, maxlength: 6000 },
  image: { url: { type: String, default: '/images/property.svg' }, filename: String }, images: [image],
  price: { type: Number, required: true, min: 1, max: 1000000 }, cleaningFee: { type: Number, default: 0, min: 0 }, additionalCharges: { type: Number, default: 0, min: 0 }, discountPercent: { type: Number, default: 0, min: 0, max: 90 },
  location: { type: String, required: true }, address: String, state: String, country: { type: String, required: true },
  category: { type: String, enum: categories, default: 'Rooms' }, guests: { type: Number, default: 2, min: 1, max: 50 },
  bedrooms: { type: Number, default: 1, min: 0 }, bathrooms: { type: Number, default: 1, min: 0 }, beds: { type: Number, default: 1, min: 1 },
  amenities: [{ type: String, enum: amenities }], houseRules: { type: String, maxlength: 3000 },
  checkInTime: String, checkOutTime: String, cancellationPolicy: { type: String, maxlength: 3000 },
  availableFrom: Date, availableUntil: Date, latitude: Number, longitude: Number,
  legacyProperty: Boolean, catalogVersion: Number, approvedBy: {type:Schema.Types.ObjectId,ref:'User'}, moderationReason: String, status: { type: String, enum: ['draft','under review','changes requested','unpublished','suspended','approved', 'pending', 'rejected', 'archived'], default: 'pending', index: true },
  moderationActivity: { type: [moderationActivity], default: [] },
  owner: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true }, reviews: [{ type: Schema.Types.ObjectId, ref: 'Review' }],
  reservations: [{ booking: Schema.Types.ObjectId, checkIn: Date, checkOut: Date }], demoKey: { type: String, unique: true, sparse: true }
}, { timestamps: true });
schema.index({ category: 1, price: 1 });
module.exports = mongoose.model('Listing', schema);
