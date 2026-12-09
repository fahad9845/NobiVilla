const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const mongoose=require('mongoose');
const request=require('supertest');
const {MongoMemoryReplSet}=require('mongodb-memory-server');
process.env.NODE_ENV='test';
process.env.SESSION_SECRET='audit-test-session-secret-at-least-32-characters';
process.env.MONGOMS_DOWNLOAD_DIR=require('node:path').join(__dirname,'../.cache/mongodb');
for(const key of ['OWNER_SEED_PASSWORD','ADMIN_SEED_PASSWORD','HOST_SEED_PASSWORD'])process.env[key]='Audit-2026';
const User=require('../models/user'),Listing=require('../models/listing'),Booking=require('../models/booking');
let mongo,app,server,listing;
const csrf=r=>r.text.match(/name="csrf-token" content="([^"]+)"/)[1];
before(async()=>{
 mongo=await MongoMemoryReplSet.create({replSet:{count:1},binary:{version:'7.0.14'}});
 process.env.MONGODB_URI=mongo.getUri('audit_test');await mongoose.connect(process.env.MONGODB_URI);
 await require('../scripts/seed-portals')();app=require('../app').createApp({test:true});
 await Promise.all(Object.values(mongoose.models).map(model=>model.init()));
 await User.register(new User({username:'customer',email:'customer@example.test'}),'Customer-test!');
 listing=await Listing.create({title:'Audit villa',description:'A real test record',location:'Coorg',country:'India',price:1800,status:'approved',owner:(await User.findOne({username:'host01'}))._id});
 server=app.listen(0,'127.0.0.1');
},{timeout:600000});
after(async()=>{if(server)await new Promise(r=>server.close(r));if(app)await app.locals.sessionStore.close();await mongoose.disconnect();if(mongo)await mongo.stop();});
async function login(identity,path='/login',password='Customer-test!'){
 const agent=request.agent(app);const token=csrf(await agent.get(path));
 const response=await agent.post(path).send({_csrf:token,username:identity,password});
 return {agent,response,token:csrf(await agent.get('/profile'))};
}
test('three repeatable development accounts authenticate by username and email at their portals',async()=>{
 const before=await User.countDocuments();await require('../scripts/seed-portals')();assert.equal(await User.countDocuments(),before);
 for(const [username,prefix] of [['nobiowner','owner'],['nobiadmin','admin'],['host01','host']]){
  const user=await User.findOne({username});
  for(const identity of [username,user.email]){
   const {agent,response}=await login(identity,`/${prefix}/login`,'Audit-2026');
   assert.equal(response.headers.location,`/${prefix}/dashboard`);await agent.get(response.headers.location).expect(200);
  }
 }
 assert.equal(await User.countDocuments({developmentCredential:true}),3);
 assert.equal(await User.countDocuments({username:/^(demo_|guest0|host02)/}),0);
});
test('customer email login, duplicate booking requests, and restricted administrator receipts',async()=>{
 const {agent,token}=await login('CUSTOMER@EXAMPLE.TEST');
 const date=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10);
 const body={_csrf:token,checkIn:date(50),checkOut:date(52),guests:1};
 const results=await Promise.all([agent.post(`/listings/${listing.id}/book`).send(body),agent.post(`/listings/${listing.id}/book`).send(body)]);
 assert.equal(results[0].status,302);assert.equal(results[1].status,302);assert.equal(results[0].headers.location,results[1].headers.location);
 assert.equal(await Booking.countDocuments(),1);
 await User.register(new User({username:'limited',email:'limited@example.test',role:'admin',permissions:['reports']}),'Customer-test!');
 const limited=await login('limited');await limited.agent.get(results[0].headers.location).expect(403);
 await agent.post(results[0].headers.location+'/cancel').send({_csrf:token}).expect(302);
 const retry=await agent.post(`/listings/${listing.id}/book`).send(body).expect(302);assert.notEqual(retry.headers.location,results[0].headers.location);
});
test('catalog migration preserves explicit approvals and quarantines unverified legacy entries',async()=>{
 const old=await Listing.collection.insertOne({title:'Unverified legacy',price:1000});
 await require('../scripts/preserve-catalog')(mongoose.connection);
 assert.equal((await Listing.findById(listing.id)).status,'approved');
 assert.equal((await Listing.findById(old.insertedId)).status,'pending');
});
test('theme respects system preference, persists across public and portal pages, and survives disabled storage',async t=>{
 if(process.env.BROWSER_TESTS!=='true'){t.skip('Enable BROWSER_TESTS');return;}
 const browser=await require('@playwright/test').chromium.launch({headless:true});
 try{
  const page=await browser.newPage({colorScheme:'dark',viewport:{width:390,height:844}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));const base='http://127.0.0.1:'+server.address().port;
  await page.goto(base+'/listings');assert.equal(await page.locator('html').evaluate(el=>el.classList.contains('dark')),true);
  await page.getByRole('button',{name:'Switch to light theme'}).click();await page.reload();assert.equal(await page.locator('html').evaluate(el=>el.classList.contains('dark')),false);
  await page.goto(base+'/owner/login');await page.getByRole('button',{name:'Switch to dark theme'}).click();
  await page.getByLabel('Username or email').fill('nobiowner');await page.getByLabel('Password',{exact:true}).fill('Audit-2026');await page.getByRole('button',{name:'Sign in'}).click();await page.waitForURL('**/owner/dashboard');
  assert.equal(await page.locator('html').evaluate(el=>el.classList.contains('dark')),true);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.screenshot({path:'test-results/audit-owner-dark-mobile.png',fullPage:true});
  await page.addInitScript(()=>{Storage.prototype.getItem=()=>{throw Error('Storage unavailable');};Storage.prototype.setItem=()=>{throw Error('Storage unavailable');};});
  await page.goto(base+'/listings');await page.getByRole('button',{name:'Switch to light theme'}).click();
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});

test('local email recovery expires in fifteen minutes, consumes tokens atomically, and revokes sessions',async()=>{
 const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
 const directory=path.join(__dirname,'../private-mail');
 process.env.LOCAL_EMAIL_OUTBOX='true';
 try{
  const {agent,token}=await login('customer');
  for(const portal of ['owner','admin','host'])await agent.get('/'+portal+'/forgot-password').expect(200);
  const response=await agent.post('/forgot-password').send({_csrf:token,email:'customer@example.test'}).expect(302);
  assert.equal(response.headers.location,'/forgot-password');
  const saved=await User.findOne({username:'customer'}).select('+resetHash +resetExpires');
  assert.ok(saved.resetExpires-Date.now()<=900000 && saved.resetExpires-Date.now()>800000);
  const files=await fs.readdir(directory);let raw;
  for(const file of files){const mail=JSON.parse(await fs.readFile(path.join(directory,file),'utf8'));const match=mail.text.match(/reset-password\/([a-f0-9]{64})/);if(match&&crypto.createHash('sha256').update(match[1]).digest('hex')===saved.resetHash)raw=match[1];}
  assert.ok(raw);assert.ok(!response.text.includes(raw));
  await request(app).get('/private-mail').expect(404);
  const visitor=request.agent(app);const t=csrf(await visitor.get('/reset-password/'+raw));
  const body={_csrf:t,password:'Recovered-customer!',confirmPassword:'Recovered-customer!'};
  const results=await Promise.all([visitor.post('/reset-password/'+raw).send(body),visitor.post('/reset-password/'+raw).send(body)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[302,400]);await agent.get('/profile').expect(302);
  const expired=crypto.randomBytes(32).toString('hex');
  await User.updateOne({_id:saved._id},{$set:{resetHash:crypto.createHash('sha256').update(expired).digest('hex'),resetExpires:new Date(Date.now()-1)}});
  await visitor.post('/reset-password/'+expired).send(body).expect(400);
  const unknown=await visitor.post('/forgot-password').send({_csrf:t,email:'absent@example.test'}).expect(302);
  assert.equal(unknown.headers.location,response.headers.location);
 }finally{delete process.env.LOCAL_EMAIL_OUTBOX;}
});

test('registration rejects privilege selection, missing consent and mismatched passwords',async()=>{
 const agent=request.agent(app);const token=csrf(await agent.get('/signup'));
 const body={_csrf:token,username:'secure_signup',email:'secure@example.test',displayName:'Secure Customer',password:'Customer-new-password!',confirmPassword:'Customer-new-password!',terms:'yes',role:'superadmin'};
 await agent.post('/signup').send({...body,terms:''}).expect(400);
 await agent.post('/signup').send({...body,confirmPassword:'different'}).expect(400);
 await agent.post('/signup').send(body).expect(302);
 assert.equal((await User.findOne({username:body.username})).role,'user');
});
