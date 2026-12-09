require('../config');
const mongoose = require('mongoose');

(async () => {
  const password = process.env.ADMIN_RECOVERY_PASSWORD;
  delete process.env.ADMIN_RECOVERY_PASSWORD;
  if (typeof password !== 'string' || password.length < 10 || password.length > 128) {
    throw new Error('Set ADMIN_RECOVERY_PASSWORD to a new 10–128 character password.');
  }
  if (!process.env.ADMIN_RECOVERY_USERNAME) throw new Error('Set ADMIN_RECOVERY_USERNAME.');
  await mongoose.connect(require('../config').mongoUrl, { autoIndex: false, autoCreate: false });
  await require('./backup')(mongoose.connection);
  const user = await require('../models/user').findOne({ role: 'admin', username: process.env.ADMIN_RECOVERY_USERNAME });
  if (!user) throw new Error('No matching administrator exists. Recovery never promotes another account.');
  await user.setPassword(password);
  user.authVersion++;
  user.mustChangePassword = false;
  user.suspended = false;
  user.resetHash = undefined;
  user.resetExpires = undefined;
  user.pendingEmail = undefined;
  user.verificationHash = undefined;
  user.verificationExpires = undefined;
  await user.save();
  await require('../models/audit').create({ actor: user._id, actorRole: 'admin', action: 'administrator recovered through local terminal', target: user.id });
  console.log('Administrator password changed; existing sessions and reset links revoked.');
})().catch(error => {
  console.error(error.message.replace(/mongodb(?:\+srv)?:\/\/\S+/gi, '[database]'));
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
