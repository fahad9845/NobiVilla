// Run from a trusted local terminal. The password is read from the environment, never argv/logs.
require('../config');
const mongoose=require('mongoose');
(async()=>{
  const admin=process.argv.includes('--admin');
  const key=admin?'ADMIN_RECOVERY_PASSWORD':'OWNER_RECOVERY_PASSWORD';
  const password=process.env[key];
  if(admin && !process.env.ADMIN_RECOVERY_USERNAME) throw Error('Administrator username required.');
  delete process.env[key];
  delete process.env.OWNER_RECOVERY_PASSWORD;
  if(typeof password!=='string'||password.length<10||password.length>128)throw Error('Set OWNER_RECOVERY_PASSWORD to a new 10–128 character password.');
  await mongoose.connect(require('../config').mongoUrl,{autoIndex:false,autoCreate:false});
  await require('./backup')(mongoose.connection);
  const user=await require('../models/user').findOne(admin ? {role:'admin',username:process.env.ADMIN_RECOVERY_USERNAME} : {role:'superadmin'});
  if(!user)throw Error('No platform owner exists. Recovery never promotes another account.');
  await user.setPassword(password);user.authVersion++;user.mustChangePassword=false;if(!admin)user.suspended=false;user.resetHash=undefined;user.resetExpires=undefined;user.pendingEmail=undefined;user.verificationHash=undefined;user.verificationExpires=undefined;await user.save();
  await require('../models/audit').create({actor:user._id,action:(admin?'administrator':'owner')+' recovered through local terminal',target:user.id});
  console.log('Account password changed; existing sessions and reset links revoked.');
})().catch(()=>{console.error('Owner recovery failed. Check the password policy and database configuration.');process.exitCode=1;}).finally(()=>mongoose.disconnect());
