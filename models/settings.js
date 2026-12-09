const mongoose = require('mongoose');
module.exports = mongoose.models.PlatformSetting || mongoose.model('PlatformSetting', new mongoose.Schema({
  _id: String, acceptApplications: Boolean, commissionRate: { type: Number, min: 0, max: 100, default: 10 },
  name:String, logo:String, contactEmail:String, supportInfo:String, bookingPolicy:String, cancellationPolicy:String
}));
