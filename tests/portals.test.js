const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const mongoose=require('mongoose');
const request=require('supertest');
const {MongoMemoryReplSet}=require('mongodb-memory-server');
process.env.NODE_ENV='test';process.env.SESSION_SECRET='portal-test-session-secret-more-than-32-chars';
process.env.MONGOMS_DOWNLOAD_DIR=require('node:path').join(__dirname,'../.cache/mongodb');
let mongo,app,owner,admin,customer,host,ownerToken,adminToken,customerToken,hostToken,property;
const User=require('../models/user'),Listing=require('../models/listing'),Booking=require('../models/booking'),Application=require('../models/application');
const password='Portal-test-password!';
const csrf=r=>r.text.match(/name="csrf-token" content="([^"]+)"/)[1];
async function login(username,portal='owner',pass=password){const agent=request.agent(app);let token=csrf(await agent.get('/'+portal+'/login').expect(200));const response=await agent.post('/'+portal+'/login').type('form').send({_csrf:token,username,password:pass});return [agent,response];}
async function post(agent,token,section,id,data){return agent.post('/'+(agent===owner?'owner':'admin')+'/action/'+section+'/'+id).type('form').send({_csrf:token,...data});}
before(async()=>{
 mongo=await MongoMemoryReplSet.create({replSet:{count:1},binary:{version:'7.0.14'}});process.env.MONGODB_URI=mongo.getUri('portals_test');await mongoose.connect(process.env.MONGODB_URI);app=require('../app').createApp({test:true});
 await Promise.all(Object.values(mongoose.models).map(M=>M.init()));
 for(const [username,role] of [['owner','superadmin'],['admin','admin'],['customer','user'],['host','host']])await User.register(new User({username,email:username+'@example.test',role}),password);
 [owner]=await login('owner');ownerToken=csrf(await owner.get('/owner/dashboard').expect(200));
 [admin]=await login('admin','admin');adminToken=csrf(await admin.get('/admin/dashboard').expect(200));
 async function ordinary(username){const a=request.agent(app);const t=csrf(await a.get('/login'));await a.post('/login').type('form').send({_csrf:t,username,password}).expect(302);return [a,csrf(await a.get('/dashboard'))];}
 [customer,customerToken]=await ordinary('customer');[host,hostToken]=await ordinary('host');
 property=await Listing.create({title:'Preserved villa',description:'Existing approved property',price:1000,location:'Coorg',country:'India',status:'approved',owner:(await User.findOne({username:'host'}))._id});
},{timeout:600000});
after(async()=>{if(app)await app.locals.sessionStore.close();await mongoose.disconnect();if(mongo)await mongo.stop();});
test('separate portals authenticate email and reject incorrect credentials and roles',async()=>{
 const [email,response]=await login('owner@example.test');assert.equal(response.headers.location,'/owner/dashboard');await email.get('/owner/dashboard').expect(200);
 for(const [name,prefix,pass] of [['admin','owner',password],['host','admin',password],['customer','admin',password],['owner','admin',password],['owner','owner','wrong']]){const [agent,result]=await login(name,prefix,pass);assert.equal(result.headers.location,'/'+prefix+'/login');await agent.get('/'+prefix+'/dashboard').expect(302);}
 await admin.get('/owner/dashboard').expect(403);await host.get('/admin/dashboard').expect(403);await customer.get('/owner/dashboard').expect(403);
});
test('all owner sections render and every administrator section is authorized by assigned scope',async()=>{
 for(const section of ['overview','applications','approvals','properties','hosts','administrators','customers','bookings','revenue','offers','analytics','complaints','suspicious','notifications','logs','settings','password'])await owner.get('/owner/dashboard?section='+section).expect(200);
 for(const section of ['overview','bookings','verification','customers','applications','approvals','suspicious','complaints','notifications','profile','password'])await admin.get('/admin/dashboard?section='+section).expect(200);
 for(const section of ['administrators','revenue','settings','hosts','offers','properties','logs'])await admin.get('/admin/dashboard?section='+section).expect(403);
 await admin.post('/owner/action/settings/platform').send({_csrf:adminToken,commissionRate:25}).expect(403);
 await owner.post('/owner/action/settings/platform').send({commissionRate:25}).expect(403);
});
test('owner approves hosts; administrators cannot approve through new or legacy routes',async()=>{
 await customer.post('/become-host').type('form').send({_csrf:customerToken,name:'Applicant',email:'customer@example.test',phone:'9999999999',city:'Coorg',state:'Karnataka',propertyType:'Villa',experience:'',reason:'I would like to host guests.',terms:'yes'}).expect(302);
 const application=await Application.findOne({user:(await User.findOne({username:'customer'}))._id});
 assert.match((await owner.get('/owner/dashboard?section=applications')).text,/Applicant/);
 await admin.post('/admin/action/applications/'+application.id).send({_csrf:adminToken,action:'approved',reason:'Reviewed'}).expect(403);
 await admin.post('/admin/host-applications/'+application.id).send({_csrf:adminToken,status:'approved'}).expect(403);
 await owner.post('/owner/action/applications/'+application.id).send({_csrf:ownerToken,action:'information requested',reason:'Please upload verification'}).expect(302);
 await customer.post('/become-host/documents?_csrf='+customerToken).attach('document',Buffer.from('%PDF-1.4\nverification test'),{filename:'identity.pdf',contentType:'application/pdf'}).expect(302);
 const saved=await Application.findById(application.id);const path='/owner/documents/'+saved.id+'/'+saved.documents[0].id;
 await owner.get(path).expect(200).expect('Cache-Control','no-store');await customer.get(path).expect(403);
 await owner.post('/owner/action/applications/'+application.id).send({_csrf:ownerToken,action:'approved',reason:'Verified documents'}).expect(302);
 assert.equal((await User.findOne({username:'customer'})).role,'host');
});
test('property approvals preserve existing catalog, enforce owner authority, and appear in public search',async()=>{
 const item=await Listing.create({title:'New pending villa',description:'Host submission',price:1200,location:'Coorg',country:'India',owner:property.owner});
 await request(app).get('/listings/'+item.id).expect(404);
 await admin.post('/admin/action/approvals/'+item.id).send({_csrf:adminToken,action:'approved',reason:'Publish'}).expect(403);
 await admin.post('/admin/listings/'+item.id).send({_csrf:adminToken,status:'approved'}).expect(403);
 await owner.post('/owner/action/approvals/'+item.id).send({_csrf:ownerToken,action:'approved',reason:'Ready to publish'}).expect(302);
 assert.match((await request(app).get('/listings?q=New%20pending')).text,/New pending villa/);
 await request(app).get('/listings/'+property.id).expect(200);assert.equal((await Listing.findById(property.id)).price,1000);
 await owner.post('/owner/action/offers/'+item.id).send({_csrf:ownerToken,discountPercent:15}).expect(302);assert.equal((await Listing.findById(item.id)).discountPercent,15);
});
test('owner manages administrators, invalidates sessions and cannot be modified through account routes',async()=>{
 const ownerId=(await User.findOne({username:'owner'})).id;
 await owner.post('/owner/action/administrators/new').send({_csrf:ownerToken,action:'create',username:'limited',email:'limited@example.test',password,confirmPassword:password,permissions:['bookings']}).expect(302);
 const limited=await User.findOne({username:'limited'});const [agent]=await login('limited','admin');
 await agent.get('/admin/dashboard').expect(302);
 const changeToken=csrf(await agent.get('/profile').expect(200));
 await agent.post('/profile/password').send({_csrf:changeToken,oldPassword:password,password:'Limited-new-password!',confirmPassword:'Limited-new-password!'}).expect(302);
 await agent.get('/admin/dashboard').expect(302);
 let loginToken=csrf(await agent.get('/admin/login'));await agent.post('/admin/login').send({_csrf:loginToken,username:'limited',password:'Limited-new-password!'}).expect(302);
 await agent.get('/admin/dashboard').expect(200);
 await agent.get('/admin/dashboard?section=bookings').expect(200);await agent.get('/admin/dashboard?section=customers').expect(403);
 await owner.post('/owner/action/administrators/'+limited.id).send({_csrf:ownerToken,action:'edit',username:'limited',email:'limited@example.test',displayName:'Booking reviewer',permissions:['bookings','reports']}).expect(302);
 await agent.get('/admin/dashboard').expect(302);
 await owner.post('/owner/action/administrators/'+limited.id).send({_csrf:ownerToken,action:'password',password:'Replacement-password!',confirmPassword:'Replacement-password!'}).expect(302);
 const [,result]=await login('limited','admin','Replacement-password!');assert.equal(result.headers.location,'/admin/dashboard');
 await owner.post('/owner/action/administrators/'+limited.id).send({_csrf:ownerToken,action:'revoke'}).expect(302);assert.equal((await User.findById(limited.id)).role,'user');
 await admin.post('/admin/users/'+ownerId).send({_csrf:adminToken,action:'suspend',reason:'unauthorized'}).expect(400);
 await owner.post('/owner/action/administrators/'+ownerId).send({_csrf:ownerToken,action:'suspend'}).expect(404);
});
test('booking commission is calculated on server and frozen across setting changes; no demo revenue',async()=>{
 await owner.post('/owner/action/settings/platform').send({_csrf:ownerToken,commissionRate:10,acceptApplications:'yes'}).expect(302);
 const date=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10);
 const result=await customer.post('/listings/'+property.id+'/book').send({_csrf:customerToken,checkIn:date(30),checkOut:date(32),guests:1,commissionRate:99}).expect(302);
 const id=result.headers.location.split('/').pop();let booking=await Booking.findById(id);assert.equal(booking.commissionRate,10);assert.equal(booking.commissionAmount,Math.round(booking.pricing.total*10)/100);
 await owner.post('/owner/action/settings/platform').send({_csrf:ownerToken,commissionRate:20,acceptApplications:'yes'}).expect(302);assert.equal((await Booking.findById(id)).commissionRate,10);
 await customer.post('/bookings/'+id+'/confirm').send({_csrf:customerToken}).expect(302);
 await admin.post('/admin/action/bookings/'+id).send({_csrf:adminToken,action:'approve',reason:'Verified request'}).expect(302);assert.equal((await Booking.findById(id)).status,'confirmed');
 await owner.post('/owner/action/bookings/'+id).send({_csrf:ownerToken,action:'cancel',reason:'Customer requested cancellation'}).expect(302);booking=await Booking.findById(id);assert.equal(booking.status,'cancelled');assert.equal(booking.reason,'Customer requested cancellation');
 assert.deepEqual(booking.history.map(event=>event.status),['confirmed','cancelled']);
 assert.equal((await Listing.findById(property.id)).reservations.length,0);
 const page=await owner.get('/owner/dashboard?section=revenue').expect(200);assert.match(page.text,/Demonstration/);assert.equal(await Booking.countDocuments({paid:true}),0);
});
test('historical bookings display safely, count accurately and retain their original fields',async()=>{
 const historical={listing:property._id,bookingId:'OLD-100',name:'Historical guest',status:'Confirmed',totalAmount:5000,bookedAt:new Date('2025-11-01'),checkIn:new Date('2025-12-01'),checkOut:new Date('2025-12-03')};
 const result=await Booking.collection.insertOne(historical);
 assert.match((await owner.get('/owner/dashboard?section=bookings&q=OLD-100').expect(200)).text,/Historical guest/);
 const detail=await owner.get('/bookings/'+result.insertedId).expect(200);assert.match(detail.text,/Historical booking/);assert.match(detail.text,/5,000/);
 await customer.get('/bookings/'+result.insertedId).expect(404);
 assert.equal((await Booking.collection.findOne({_id:result.insertedId})).status,'Confirmed');
});
test('notification search filters actual messages',async()=>{
 const Notification=require('../models/notification');const id=(await User.findOne({username:'owner'}))._id;
 await Notification.create([{user:id,message:'Needle notification'},{user:id,message:'Unrelated notification'}]);
 const results=await owner.get('/owner/dashboard?section=notifications&q=Needle').expect(200);
 assert.match(results.text,/Needle notification/);assert.doesNotMatch(results.text,/Unrelated notification/);
});

test('host-scoped pagination retains its filters',async()=>{
 const records=await Listing.insertMany(Array.from({length:31},(_,i)=>({title:'Scoped property '+i,description:'Pagination regression fixture',price:100,location:'Coorg',country:'India',owner:property.owner})));
 const page=await owner.get('/owner/dashboard').query({section:'properties',host:String(property.owner),q:'Scoped'}).expect(200);
 assert.match(page.text,new RegExp('name="host" value="'+property.owner+'"'));
 const next=page.text.match(/href="([^"]+)"[^>]*>Next/)[1].replaceAll('&amp;','&');
 assert.equal(new URL(next,'http://test').searchParams.get('host'),String(property.owner));
 await Listing.deleteMany({_id:{$in:records.map(r=>r._id)}});
});

test('email changes invalidate old verification and recovery links on both profile routes',async()=>{
 const crypto=require('node:crypto');
 for(const portal of [false,true,'owner-edit']){
  const username='emailchange'+(portal==='owner-edit'?'owner':Number(portal)),raw=crypto.randomBytes(32).toString('hex');
  const u=await User.register(new User({username,email:username+'@example.test',role:'admin',emailVerified:true,verificationHash:crypto.createHash('sha256').update(raw).digest('hex'),verificationExpires:new Date(Date.now()+600000),resetHash:'previous-reset-hash',resetExpires:new Date(Date.now()+600000)}),password);
  const [agent]=await login(username,'admin');const token=csrf(await agent.get('/profile'));
  if(portal==='owner-edit')await owner.post('/owner/action/administrators/'+u.id).send({_csrf:ownerToken,action:'edit',username,email:username+'-new@example.test',displayName:'Changed email',permissions:[]}).expect(302);
  else await agent.post(portal?'/admin/action/profile/self':'/profile').send({_csrf:token,displayName:'Changed email',email:username+'-new@example.test',bio:''}).expect(302);
  const updated=await User.findById(u._id).select('+verificationHash +resetHash');
  assert.equal(updated.emailVerified,false);assert.equal(updated.verificationHash,undefined);assert.equal(updated.resetHash,undefined);
  await agent.get('/verify-email/'+raw).expect(400);
 }
});

test('portal recovery keeps its form action and labels local delivery honestly',async()=>{
 const agent=request.agent(app);const page=await agent.get('/owner/forgot-password').expect(200);
 assert.match(page.text,/action="\/owner\/forgot-password"/);
 process.env.LOCAL_EMAIL_OUTBOX='true';
 try{
  const result=await agent.post('/owner/forgot-password').send({_csrf:csrf(page),email:'absent@example.test'}).expect(302);
  assert.equal(result.headers.location,'/owner/forgot-password');
  assert.match((await agent.get(result.headers.location)).text,/no external email is sent/i);
 }finally{delete process.env.LOCAL_EMAIL_OUTBOX;}
});

test('failed SMTP delivery does not promise mail and invalidates the undelivered token',async()=>{
 const nodemailer=require('nodemailer'),original=nodemailer.createTransport;
 const saved=Object.fromEntries(['SMTP_HOST','SMTP_USER','SMTP_PASS','LOCAL_EMAIL_OUTBOX'].map(k=>[k,process.env[k]]));
 Object.assign(process.env,{SMTP_HOST:'test.invalid',SMTP_USER:'test',SMTP_PASS:'test',LOCAL_EMAIL_OUTBOX:'false'});
 nodemailer.createTransport=()=>({sendMail:async()=>{throw Error('Simulated delivery failure');}});
 try{
  const agent=request.agent(app),token=csrf(await agent.get('/admin/forgot-password'));
  await agent.post('/admin/forgot-password').send({_csrf:token,email:'admin@example.test'}).expect(302);
  const page=await agent.get('/admin/forgot-password');assert.match(page.text,/Delivery is not confirmed/);assert.doesNotMatch(page.text,/email will be sent/);
  assert.equal((await User.findOne({username:'admin'}).select('+resetHash')).resetHash,undefined);
 }finally{nodemailer.createTransport=original;for(const [key,value] of Object.entries(saved))if(value===undefined)delete process.env[key];else process.env[key]=value;}
});

test('suspicious activity search filters duplicate groups by booking reference',async()=>{
 const base={user:(await User.findOne({username:'customer'}))._id,listing:property._id,status:'submitted',checkIn:new Date('2030-01-01'),checkOut:new Date('2030-01-03')};
 const inserted=await Booking.collection.insertMany([{...base,reference:'MATCH-ONE'},{...base,reference:'MATCH-TWO'},{...base,checkIn:new Date('2030-02-01'),reference:'OTHER-ONE'},{...base,checkIn:new Date('2030-02-01'),reference:'OTHER-TWO'}]);
 try{const page=await owner.get('/owner/dashboard?section=suspicious&q=MATCH').expect(200);assert.match(page.text,/MATCH-ONE/);assert.doesNotMatch(page.text,/OTHER-ONE/);}finally{await Booking.deleteMany({_id:{$in:Object.values(inserted.insertedIds)}});}
});

test('complaints, notifications, profile, password changes and logout work',async()=>{
 await customer.post('/complaints').send({_csrf:customerToken,subject:'Booking question',message:'Please help with my reservation.'}).expect(302);
 const Complaint=require('../models/complaint');const complaint=await Complaint.findOne();
 await admin.post('/admin/action/complaints/'+complaint.id).send({_csrf:adminToken,action:'resolved',reason:'Reservation question answered'}).expect(302);assert.equal((await Complaint.findById(complaint.id)).status,'resolved');
 await admin.post('/admin/action/profile/self').send({_csrf:adminToken,displayName:'Operations team',email:'admin@example.test'}).expect(302);
 await owner.post('/owner/action/notifications/all').send({_csrf:ownerToken}).expect(302);
 const [second]=await login('owner');
 await owner.post('/owner/action/password/self').send({_csrf:ownerToken,oldPassword:password,password:'Changed-owner-password!',confirmPassword:'Changed-owner-password!'}).expect(302);
 await second.get('/owner/dashboard').expect(302);await owner.get('/owner/dashboard').expect(302);[owner]=await login('owner','owner','Changed-owner-password!');ownerToken=csrf(await owner.get('/owner/dashboard').expect(200));
 await owner.post('/logout').send({_csrf:ownerToken}).expect(302);await owner.get('/owner/dashboard').expect(302);
});
test('single owner index and production guards reject unsafe deployment',async()=>{
 await assert.rejects(User.register(new User({username:'secondowner',email:'secondowner@example.test',role:'superadmin'}),password));
 const administrator=await User.findOne({username:'admin'});administrator.developmentCredential=true;await administrator.save();
 try{
  process.env.NODE_ENV='production';
  await assert.rejects(require('../utils/production-guard')(),/Rotate development credentials/);
  await assert.rejects(require('../scripts/seed-portals')(),/development\/test only/);
 }finally{process.env.NODE_ENV='test';}
 await administrator.setPassword('Rotated-unique-password!');await administrator.save();assert.equal(administrator.developmentCredential,false);
 try{process.env.NODE_ENV='production';await require('../utils/production-guard')();}finally{process.env.NODE_ENV='test';}
});
