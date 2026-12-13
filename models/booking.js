const mongoose = require('mongoose');
const { Schema } = mongoose;
const { createBookingReference } = require('../utils/booking-reference');
const schema = new Schema({
  // Original reservation fields retained for read-only historical receipts.
  bookingId:String,name:String,email:String,address:String,phone:String,bookedAt:Date,nightlyRate:Number,totalAmount:Number,nights:Number,
  listing: { type: Schema.Types.ObjectId, ref: 'Listing', required: true, index: true }, user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true }, host: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  reference: { type: String, unique: true, sparse: true, immutable: true },
  requestKey: { type: String, unique: true, sparse: true },
  autoConfirmEligible: { type: Boolean, default: false },
  couponCode:String,
  reason: String, reviewedBy: { type: Schema.Types.ObjectId, ref: 'User' }, reviewedAt: Date,
  history: [{previousStatus:String,status:String,reason:String,actor:{type:Schema.Types.ObjectId,ref:'User'},at:{type:Date,default:Date.now}}],
  commissionRate: {type:Number,min:0,max:100,immutable:true}, commissionAmount: {type:Number,immutable:true}, hostEarnings: {type:Number,immutable:true},
  title: String, location: String,
  checkIn: { type: Date, required: true },
  checkOut: {
    type: Date,
    required: true,
    validate: {
      validator: function (value) {
        return !this.checkIn || value > this.checkIn;
      },
      message: 'Check-out must be after check-in.'
    }
  },
  guests: { type: Number, required: true, min: 1, max: 50, validate: Number.isInteger },
  status: { type: String, enum: ['pending', 'submitted', 'rejected', 'confirmed', 'checked-in', 'cancelled', 'completed'], default: 'pending', index: true },
  pricing: { nights: Number, nightly: Number, subtotal: Number, cleaning: Number, additionalCharges: Number, service: Number, discount: Number, couponDiscount:Number, tax: Number, total: Number, taxRate: Number, serviceRate: Number },
  paymentMode: { type: String, enum: ['demo'], default: 'demo' }, paid: { type: Boolean, default: false }, cancelledAt: Date
}, { timestamps: true });
schema.pre('validate', function () {
  if (this.isNew && !this.reference) this.reference = createBookingReference();
});
schema.index({ listing: 1, checkIn: 1, checkOut: 1, status: 1 });
module.exports = mongoose.model('Booking', schema);
