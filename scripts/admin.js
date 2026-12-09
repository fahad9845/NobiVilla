require('../config');
const mongoose = require('mongoose');
const User = require('../models/user');
(async () => {
  if (!process.env.ADMIN_EMAIL) throw new Error('Set ADMIN_EMAIL to an existing account email.');
  await mongoose.connect(require('../config').mongoUrl);
  const user = await User.findOneAndUpdate({ email: process.env.ADMIN_EMAIL.trim().toLowerCase(), role:{$nin:['owner','superadmin']} }, { $set: { role: 'admin', suspended: false } });
  if (!user) throw new Error('Create the account through Sign up before granting administrator access.');
  console.log('Administrator role granted to the configured account.');
})().catch(err => { console.error(err.message); process.exitCode = 1; }).finally(() => mongoose.disconnect());
