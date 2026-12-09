const mongoose = require('mongoose');
module.exports = mongoose.model('Payment', new mongoose.Schema({
  booking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', required: true, unique: true }, amount: { type: Number, required: true }, currency: { type: String, default: 'INR' },
  mode: { type: String, enum: ['demo'], default: 'demo' }, status: { type: String, enum: ['simulated', 'cancelled'], default: 'simulated' }
}, { timestamps: true }));
