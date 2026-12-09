// Adds only the three requested development accounts; never clears collections.
const path = require('node:path');
async function seedPortals({rotate=false}={}) {
 if(!['development','test'].includes(process.env.NODE_ENV))throw Error('Portal seed is development/test only.');
 const User=require('../models/user');
 const host=User.db.host;
 if(!['127.0.0.1','localhost','::1'].includes(host))throw Error('Development accounts may only be seeded into a local database.');
 await User.collection.createIndex({role:1},{unique:true,partialFilterExpression:{role:'superadmin'},name:'single_platform_owner'});
 const definitions=[['nobiowner',process.env.OWNER_SEED_EMAIL||'owner@nobivilla.example','superadmin','OWNER_SEED_PASSWORD'],['nobiadmin',process.env.ADMIN_SEED_EMAIL||'admin@nobivilla.example','admin','ADMIN_SEED_PASSWORD'],['host01','host01@nobivilla.example','host','HOST_SEED_PASSWORD']];
 for(const [,,,key] of definitions)if(typeof process.env[key]!=='string'||process.env[key].length!==10)throw Error(key+' must contain exactly 10 characters.');
 for(const [username,email,role,key] of definitions){
  const password=process.env[key];if(typeof password!=='string'||password.length!==10)throw Error(key+' must contain exactly 10 characters.');
  const existing=await User.findOne({$or:[{username},{email}]});
  if(existing){
   if(existing.username===username&&existing.developmentCredential&&existing.email===({superadmin:'owner@nobivilla.example',admin:'admin@nobivilla.example'}[role]))existing.email=email;
   if(existing.username!==username||existing.email!==email||![role,...(role==='superadmin'?['owner']:[])].includes(existing.role))throw Error('Account identity conflict: '+username);
   if(existing.role==='owner'){existing.role='superadmin';existing.authVersion++;}
   if(rotate){await existing.setPassword(password);existing.developmentCredential=true;existing.authVersion++;}
   await existing.save();
   continue; // Rerunning never resets an existing password.
  }
  if(role==='superadmin'&&await User.exists({role:{$in:['owner','superadmin']}}))throw Error('An owner already exists. Migrate that account explicitly; a second owner was not created.');
  const created=await User.register(new User({username,email,role}),password);
  created.developmentCredential=true;await created.save();
 }
 // Retire only identities from the old, explicitly marked local fixture setup.
 // Preserve records and references; never delete customer or booking history.
 if(await User.db.db.collection('localsetup').findOne({_id:'catalog'})){
  const names=['host02','guest01','guest02','guest03','guest04','guest05'];
  await User.updateMany({$or:names.map(username=>({username,email:username+'@nobivilla.example'})),suspended:false},{$set:{suspended:true},$inc:{authVersion:1}});
 }
 console.log('Portal accounts ready. Existing accounts, hosts, properties and bookings preserved.');
}
if(require.main===module)(async()=>{
 require('dotenv').config({path:path.join(__dirname,'../.env.portals.local')});
 const mongoose=require('mongoose');const config=require('../config');
 try{await mongoose.connect(config.mongoUrl,{autoIndex:false,autoCreate:false});await require('./backup')(mongoose.connection);await seedPortals({rotate:process.argv.includes('--rotate-requested')});}finally{await mongoose.disconnect();}
})().catch(error=>{console.error(error.message.replace(/mongodb(?:\+srv)?:\/\/\S+/gi,'[database]'));process.exitCode=1;});
module.exports=seedPortals;
