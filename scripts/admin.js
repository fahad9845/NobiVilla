require('../config');
const mongoose = require('mongoose');
const User = require('../models/user');
(async () => {
  if (!process.env.ADMIN_EMAIL) throw new Error('Set ADMIN_EMAIL to an existing account email.');
  await mongoose.connect(require('../config').mongoUrl);
  const email = process.env.ADMIN_EMAIL.trim().toLowerCase();
  const matches = await User.find({ email, role: 'user' }).select('_id');
  if (matches.length !== 1) throw new Error('ADMIN_EMAIL must identify exactly one existing customer account.');
  await require('./backup')(mongoose.connection);
  const user = await User.findOneAndUpdate({ _id: matches[0]._id, role: 'user' }, { $set: { role: 'admin', suspended: false }, $inc: { authVersion: 1 } });
  if (!user) throw new Error('Create the account through Sign up before granting administrator access.');
  console.log('Administrator role granted to the configured account.');
})().catch(err => { console.error(err.message); process.exitCode = 1; }).finally(() => mongoose.disconnect());
