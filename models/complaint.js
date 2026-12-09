const mongoose = require('mongoose');
module.exports = mongoose.model('Complaint', new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  subject: { type: String, required: true, maxlength: 150 }, message: { type: String, required: true, maxlength: 3000 },
  status: { type: String, enum: ['open', 'investigating', 'resolved'], default: 'open' }, response: String,
  assignedTo:{type:mongoose.Schema.Types.ObjectId,ref:'User'},
  history:[{status:String,response:String,actor:{type:mongoose.Schema.Types.ObjectId,ref:'User'},at:Date}]
}, { timestamps: true }));
