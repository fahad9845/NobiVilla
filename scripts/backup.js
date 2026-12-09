const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { BSON } = require('mongodb');
const { gzipSync, gunzipSync } = require('node:zlib');

module.exports = async function backup(connection) {
  const db = connection.db;
  const descriptors = await db.listCollections().toArray();
  const folder = path.join(process.env.BACKUP_DIR || path.join(__dirname, '../private-backups'), crypto.randomUUID());
  await fs.mkdir(folder, { recursive: true, mode: 0o700 });
  const manifest = [];
  const snapshot = connection.getClient().startSession({ snapshot: true });
  try {
    for (const descriptor of descriptors) {
      if (descriptor.type !== 'collection' || descriptor.name.startsWith('system.')) continue;
      const collection = db.collection(descriptor.name);
      const documents = await collection.find({}, {session:snapshot, promoteValues:false}).toArray();
      const buffer = Buffer.concat(documents.map(document => BSON.serialize(document)));
      const filename = manifest.length + '.bson.gz';
      await fs.writeFile(path.join(folder,filename), gzipSync(buffer), {flag:'wx',mode:0o600});
      if (!gunzipSync(await fs.readFile(path.join(folder,filename))).equals(buffer)) throw Error('Backup verification failed.');
      manifest.push({collection:descriptor.name,options:descriptor.options,indexes:await collection.indexes(),filename,count:documents.length,sha256:crypto.createHash('sha256').update(buffer).digest('hex')});
    }
  } finally { await snapshot.endSession(); }
  await fs.writeFile(path.join(folder,'manifest.json'), BSON.EJSON.stringify({database:db.databaseName,collections:manifest}),{flag:'wx',mode:0o600});
  console.log('Verified backup:',folder);
  return folder;
};

if(require.main===module){const mongoose=require("mongoose");mongoose.connect(require("../config").mongoUrl,{autoIndex:false,autoCreate:false,serverSelectionTimeoutMS:10000}).then(()=>module.exports(mongoose.connection)).catch(()=>{console.error("Backup failed; no migration performed.");process.exitCode=1;}).finally(()=>mongoose.disconnect());}
