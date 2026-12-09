module.exports=async function preserveCatalog(connection){
  await require('./backup')(connection);
  const db=connection.db;
  const listings=db.collection('listings');
  const session=await connection.startSession();
  let counts;
  try {
    await session.withTransaction(async()=>{
      counts={examined:0,approved:0,review:0,preserved:0};
      const ownerIds=new Set((await db.collection('users').find({role:{$in:['owner','superadmin','admin']}},{session,projection:{_id:1}}).toArray()).map(u=>String(u._id)));
      for await(const record of listings.find({}, {session})){
        counts.examined++;
        if(record.catalogVersion===2){counts.preserved++;continue;}
        let status=record.status;
        const ownerCreated=ownerIds.has(String(record.owner));
        const lastDecision=await db.collection('adminactivities').find({target:String(record._id),action:/^property /},{session}).sort({createdAt:-1,_id:-1}).limit(1).next();
        const ownerDecision=lastDecision?.action==='property approved' && ownerIds.has(String(lastDecision.actor));
        const priorApproval=ownerIds.has(String(record.approvedBy)) || ownerDecision;
        if(!status || status==='pending'){
          status=ownerCreated || priorApproval ? 'approved':'pending';
        }
        const changes={status,legacyProperty:true,catalogVersion:2};
        await listings.updateOne({_id:record._id},{$set:changes},{session});
        const actual=await listings.findOne({_id:record._id},{session});
        if(!require('node:util').isDeepStrictEqual(actual,{...record,...changes}))throw Error('Listing preservation verification failed.');
        if(status==='approved')counts.approved++;else if(status==='pending')counts.review++;else counts.preserved++;
      }
    });
  } finally {await session.endSession();}
  console.log('Catalog verification:',JSON.stringify(counts));
};
if(require.main===module){
  const mongoose=require('mongoose');
  mongoose.connect(require('../config').mongoUrl,{autoIndex:false,autoCreate:false}).then(()=>module.exports(mongoose.connection)).catch(err=>{console.error('Catalog migration stopped:',err.codeName || err.name, String(err.message).replace(/mongodb(?:\+srv)?:\/\/[^ ]+/gi,'[database]'));process.exitCode=1;}).finally(()=>mongoose.disconnect());
}
