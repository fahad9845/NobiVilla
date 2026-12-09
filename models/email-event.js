const mongoose = require('mongoose');
module.exports = mongoose.model('EmailEvent', new mongoose.Schema({
  recipient: String,
  status: { type: String, enum: ['Connection Verified', 'Email Accepted by Provider', 'Delivery Failed', 'Local Outbox', 'Not Configured'] },
  error: String,
  actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true }));
