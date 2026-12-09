require('../config');
const mongoose = require('mongoose');
const User = require('../models/user');
(async () => {
  if (!process.env.OWNER_EMAIL) throw new Error('Set OWNER_EMAIL to an existing account email.');
  await mongoose.connect(require('../config').mongoUrl);
  const user = await User.findOneAndUpdate({ email: process.env.OWNER_EMAIL.trim().toLowerCase() }, { $set: { role: 'superadmin', suspended: false } });
  if (!user) throw new Error('Create the account through Sign up before granting administrator access.');
  console.log('Platform owner role granted to the configured account.');
})().catch(err => { console.error(err.message); process.exitCode = 1; }).finally(() => mongoose.disconnect());
