const mongoose = require('mongoose');
module.exports = mongoose.model('Notification', new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true }, message: { type: String, required: true }, href: String, read: { type: Boolean, default: false }, eventKey: { type: String, unique: true, sparse: true }
}, { timestamps: true }));
