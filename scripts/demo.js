// Isolated local demonstration: never connects to the database in .env.
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
(async () => {
  process.env.NODE_ENV = 'development';
  process.env.SESSION_SECRET = crypto.randomBytes(48).toString('hex');
  process.env.MONGOMS_DOWNLOAD_DIR = require('node:path').join(__dirname, '../.cache/mongodb');
  const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: '7.0.14' } });
  process.env.MONGODB_URI = mongo.getUri('nobivilla_demo');
  for (const key of ['CLOUDINARY_CLOUD_NAME','COLOUD_NAME','SMTP_HOST','SMTP_USER','SMTP_PASS']) process.env[key] = '';
  require('dotenv').config({path:require('node:path').join(__dirname,'../.env.portals.local')});
  const password = process.env.CUSTOMER_SEED_PASSWORD;
  if(!password)throw Error('Configure the administrator and customer seed passwords in .env.portals.local.');
  const config = require('../config');
  await mongoose.connect(config.mongoUrl);
  await require('../init').seed({ password, allow: true });
  await Promise.all(Object.values(mongoose.models).map(model => model.init()));
  const app = require('../app').createApp();
  const port = Number(process.env.PORT || 8080);
  const server = app.listen(port, () => {
    console.log(`NobiVilla isolated demo: http://localhost:${port}\nAccounts: nobiadmin, nobicustomer. Passwords are in .env.portals.local. Register a customer to test bookings. Temporary data; configured database untouched.`);
  });
  app.locals.voiceLive.attach(server);
  const stop = () => { app.locals.voiceLive.close(); server.close(async () => { await app.locals.sessionStore.close(); await mongoose.disconnect(); await mongo.stop(); process.exit(0); }); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
})().catch(err => { console.error(err.message); process.exit(1); });
