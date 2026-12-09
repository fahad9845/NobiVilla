// Explicit operator command; never runs at application startup.
require('../config');
const mongoose = require('mongoose');
const User = require('../models/user');
(async () => {
  const password = process.env.OWNER_PASSWORD;
  delete process.env.OWNER_PASSWORD;
  const username = process.env.OWNER_USERNAME || 'nobiowner';
  const email = String(process.env.OWNER_EMAIL || '').trim().toLowerCase();
  if (!/^[a-zA-Z0-9_-]{3,40}$/.test(username) || !require('joi').string().email({tlds:{allow:false}}).validate(email).value || require('joi').string().email({tlds:{allow:false}}).validate(email).error) throw Error('Set valid OWNER_USERNAME and OWNER_EMAIL.');
  await mongoose.connect(require('../config').mongoUrl, { autoCreate:false, autoIndex:false });
  const existing = await User.findOne({ $or:[{role:{$in:['superadmin','owner']}},{username},{email}] });
  if (existing) {
    if (existing.username !== username || existing.email !== email || existing.role !== 'superadmin') throw Error('Existing account conflict. No account changed.');
    console.log('Owner already exists. Password and account state preserved.');
    return;
  }
  if (typeof password !== 'string' || password.length < (process.env.NODE_ENV === 'production' ? 16 : 10) || password.length > 128) throw Error('Set OWNER_PASSWORD to 10–128 characters (at least 16 in production).');
  if (process.env.NODE_ENV === 'production' && require('../utils/development-password')(password)) throw Error('Development credentials prohibited.');
  await require('./backup')(mongoose.connection);
  await User.collection.createIndex({role:1},{unique:true,partialFilterExpression:{role:'superadmin'},name:'single_platform_owner'});
  const owner = await User.register(new User({username,email,role:'superadmin',emailVerified:false}),password);
  await require('../models/audit').create({actor:owner._id,actorRole:'superadmin',action:'owner bootstrapped by operator',target:owner.id});
  console.log('Owner created. Sign in and verify the recovery email from the Security Center.');
})().catch(error=>{console.error(error.code === 11000 ? 'Account already exists. No password changed.' : error.message.replace(/mongodb(?:\+srv)?:\/\/\S+/gi,'[database]'));process.exitCode=1;}).finally(()=>mongoose.disconnect());
