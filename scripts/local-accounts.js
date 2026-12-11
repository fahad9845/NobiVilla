// Persistent, local-only development runner. Catalog and customer records are retained.
const path=require('node:path');
const fs=require('node:fs/promises');
const mongoose=require('mongoose');
const {MongoMemoryReplSet}=require('mongodb-memory-server');
(async()=>{
 if(!['development','test'].includes(process.env.NODE_ENV))throw Error('Select NODE_ENV=development or test.');
 if(process.argv[2]!=='start')throw Error('Destructive account reset is retired. Use portals:seed for additive setup.');
 require('dotenv').config({path:path.join(__dirname,'../.env.portals.local')});
 const dir=path.join(process.env.LOCALAPPDATA || require('node:os').homedir(),'NobiVilla','development-accounts');
 await fs.mkdir(dir,{recursive:true});process.env.MONGOMS_DOWNLOAD_DIR=path.join(__dirname,'../.cache/mongodb');
 const mongo=await MongoMemoryReplSet.create({binary:{version:'7.0.14'},instanceOpts:[{dbPath:dir,port:56499}],replSet:{count:1,ip:'127.0.0.1',name:'nvLocal',storageEngine:'wiredTiger'}});
 let store;
 try{
  process.env.MONGODB_URI=mongo.getUri('nobivilla_local_dev');
  process.env.APP_URL ||= 'http://127.0.0.1:'+(process.env.PORT||8080);
  await mongoose.connect(process.env.MONGODB_URI,{autoCreate:false,autoIndex:false});
  await require('./backup')(mongoose.connection);
  await require('./seed-portals')({rotate:process.argv.includes('--rotate-requested')});
  const app=require('../app').createApp();store=app.locals.sessionStore;
  await Promise.all(Object.values(mongoose.models).map(model=>model.createIndexes()));
  const server=app.listen(Number(process.env.PORT||8080),'127.0.0.1',()=>console.log('Local development: http://127.0.0.1:'+(process.env.PORT||8080)));
  app.locals.voiceLive.attach(server);
  await new Promise((resolve,reject)=>{server.on('error',reject);for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>{app.locals.voiceLive.close();server.close(resolve);});});
 }finally{if(store)await store.close();await mongoose.disconnect();await mongo.stop({doCleanup:false});}
})().catch(error=>{console.error(String(error.message).replace(/mongodb(?:\+srv)?:\/\/\S+/gi,'[database]'));process.exitCode=1;});
