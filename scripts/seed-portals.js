// Adds only the two supported development accounts; never clears collections.
const path = require('node:path');
async function seedPortals({rotate=false}={}) {
 if(!['development','test'].includes(process.env.NODE_ENV))throw Error('Portal seed is development/test only.');
 const User=require('../models/user');
 const host=User.db.host;
 if(!['127.0.0.1','localhost','::1'].includes(host))throw Error('Development accounts may only be seeded into a local database.');
 const definitions=[['nobiadmin',process.env.ADMIN_SEED_EMAIL||'admin@nobivilla.example','admin','ADMIN_SEED_PASSWORD'],['nobicustomer',process.env.CUSTOMER_SEED_EMAIL||'customer@nobivilla.example','user','CUSTOMER_SEED_PASSWORD']];
 for(const [,,,key] of definitions)if(typeof process.env[key]!=='string'||process.env[key].length!==10)throw Error(key+' must contain exactly 10 characters.');
 for(const [username,email,role,key] of definitions){
  const password=process.env[key];if(typeof password!=='string'||password.length!==10)throw Error(key+' must contain exactly 10 characters.');
  const existing=await User.findOne({$or:[{username},{email}]});
  if(existing){
   if(existing.username===username&&existing.developmentCredential&&existing.email===({admin:'admin@nobivilla.example',user:'customer@nobivilla.example'}[role]))existing.email=email;
   if(existing.username!==username||existing.email!==email||existing.role!==role)throw Error('Account identity conflict: '+username);
   if(rotate){await existing.setPassword(password);existing.developmentCredential=true;existing.authVersion++;}
   await existing.save();
   continue; // Rerunning never resets an existing password.
  }
  const created=await User.register(new User({username,email,role}),password);
  created.developmentCredential=true;await created.save();
 }
 // Retire only identities from the old, explicitly marked local fixture setup.
 // Preserve records and references; never delete customer or booking history.
 if(await User.db.db.collection('localsetup').findOne({_id:'catalog'})){
  const names=['host02','guest01','guest02','guest03','guest04','guest05'];
  await User.updateMany({$or:names.map(username=>({username,email:username+'@nobivilla.example'})),suspended:false},{$set:{suspended:true},$inc:{authVersion:1}});
 }
 console.log('Administrator and customer accounts ready. Existing properties and bookings preserved.');
}
if(require.main===module)(async()=>{
 require('dotenv').config({path:path.join(__dirname,'../.env.portals.local')});
 const mongoose=require('mongoose');const config=require('../config');
 try{await mongoose.connect(config.mongoUrl,{autoIndex:false,autoCreate:false});await require('./backup')(mongoose.connection);await seedPortals({rotate:process.argv.includes('--rotate-requested')});}finally{await mongoose.disconnect();}
})().catch(error=>{console.error(error.message.replace(/mongodb(?:\+srv)?:\/\/\S+/gi,'[database]'));process.exitCode=1;});
module.exports=seedPortals;
