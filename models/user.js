const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  email: { type: String, required: true, lowercase: true, trim: true, unique: true }, displayName: { type: String, maxlength: 100 }, bio: { type: String, maxlength: 1000 },
  phone: { type: String, trim: true, maxlength: 22 },
  avatarUrl: {type:String,maxlength:1000},
  role: { type: String, enum: ['user', 'host', 'admin', 'superadmin', 'owner'], default: 'user' }, suspended: { type: Boolean, default: false },
  developmentCredential: {type:Boolean,default:false},
  mustChangePassword: {type:Boolean,default:false},
  emailVerified: {type:Boolean,default:false},
  lastLogin: Date,
  optionalEmails: {type:Boolean,default:true},
  verificationHash: {type:String,select:false}, verificationExpires: {type:Date,select:false},
  pendingEmail: {type:String,select:false,lowercase:true,trim:true},
  permissions:{type:[String],default:()=>['hosts','properties','bookings','users','reports']},
  recentlyViewed: [{type:mongoose.Schema.Types.ObjectId,ref:'Listing'}],
  wishlist: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Listing' }], resetHash: { type: String, select: false }, resetExpires: { type: Date, select: false }, authVersion: { type: Number, default: 0 }
}, { timestamps: true });
schema.plugin(require('passport-local-mongoose'));
const setPassword=schema.methods.setPassword;
schema.methods.setPassword=function(password,callback){
  const development=require('../utils/development-password')(password);
  if(development&&process.env.NODE_ENV==='production')return Promise.reject(new Error('Development passwords are prohibited in production.'));
  this.developmentCredential=development;
  return setPassword.call(this,password,callback);
};
schema.index({role:1},{unique:true,partialFilterExpression:{role:'superadmin'},name:'single_platform_owner'});
module.exports = mongoose.model('User', schema);
