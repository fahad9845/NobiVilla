const mongoose = require('mongoose');

const activitySchema = new mongoose.Schema({
  status: { type: String, required: true },
  message: { type: String, required: true, maxlength: 500 },
  actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  at: { type: Date, required: true, default: Date.now }
}, { _id: false });

const schema = new mongoose.Schema({
  applicationId: { type: String, required: true, unique: true, index: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true, index: true },
  fullName: { type: String, required: true, trim: true, maxlength: 100 },
  username: { type: String, required: true, trim: true, maxlength: 30 },
  email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
  phone: { type: String, required: true, trim: true, maxlength: 22 },
  businessName: { type: String, required: true, trim: true, maxlength: 150 },
  businessType: { type: String, required: true, enum: ['Hotel', 'Villa', 'Resort', 'Homestay', 'Guest house', 'Holiday rental', 'Other accommodation'] },
  applicantRole: { type: String, required: true, enum: ['Hotel Manager', 'Villa Owner', 'Property Manager', 'Authorized Business Representative'] },
  propertyLocation: { type: String, required: true, trim: true, maxlength: 180 },
  city: { type: String, required: true, trim: true, maxlength: 120 },
  state: { type: String, required: true, trim: true, maxlength: 120 },
  businessAddress: { type: String, required: true, trim: true, maxlength: 500 },
  propertyCount: { type: Number, required: true, min: 0, max: 10000 },
  businessDescription: { type: String, required: true, trim: true, maxlength: 3000 },
  website: { type: String, trim: true, maxlength: 500 },
  authorized: { type: Boolean, required: true, default: false },
  status: {
    type: String,
    enum: ['Pending Approval', 'Under Review', 'Approved', 'Rejected', 'Changes Requested', 'Suspended'],
    default: 'Pending Approval',
    index: true
  },
  decisionReason: { type: String, maxlength: 500 },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  reviewedAt: Date,
  statusUpdatedAt: { type: Date, default: Date.now },
  activity: { type: [activitySchema], default: [] }
}, { timestamps: true });

schema.index({ email: 1, status: 1 });

module.exports = mongoose.model('PartnerApplication', schema);
