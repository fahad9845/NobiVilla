const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const mongoose=require('mongoose');
const request=require('supertest');
const {MongoMemoryReplSet}=require('mongodb-memory-server');
process.env.NODE_ENV='test';
for(const key of ['SMTP_HOST','SMTP_PORT','SMTP_SECURE','SMTP_USER','SMTP_PASS','EMAIL','EMAIL_PASS','EMAIL_FROM','MAIL_FROM_EMAIL'])process.env[key]='';
process.env.ENABLE_ADMIN_PORTAL='true';
process.env.SESSION_SECRET='audit-test-session-secret-at-least-32-characters';
process.env.MONGOMS_DOWNLOAD_DIR=require('node:path').join(__dirname,'../.cache/mongodb');
process.env.ADMIN_SEED_PASSWORD='Audit-2026';
process.env.CUSTOMER_SEED_PASSWORD='Cust-20261';
const User=require('../models/user'),Listing=require('../models/listing'),Booking=require('../models/booking');
let mongo,app,server,listing;
const csrf=r=>r.text.match(/name="csrf-token" content="([^"]+)"/)[1];
before(async()=>{
 mongo=await MongoMemoryReplSet.create({replSet:{count:1},binary:{version:'7.0.14'}});
 process.env.MONGODB_URI=mongo.getUri('audit_test');await mongoose.connect(process.env.MONGODB_URI);
 await require('../scripts/seed-portals')();app=require('../app').createApp({test:true});
 await Promise.all(Object.values(mongoose.models).map(model=>model.init()));
 await User.register(new User({username:'customer',email:'customer@example.test'}),'Customer-test!');
 listing=await Listing.create({title:'Audit villa',description:'A real test record',location:'Coorg',country:'India',price:1800,status:'approved',owner:(await User.findOne({username:'nobiadmin'}))._id});
 server=app.listen(0,'127.0.0.1');
},{timeout:600000});
after(async()=>{if(server)await new Promise(r=>server.close(r));if(app)await app.locals.sessionStore.close();await mongoose.disconnect();if(mongo)await mongo.stop();});
async function login(identity,path='/login',password='Customer-test!'){
 const agent=request.agent(app);const token=csrf(await agent.get(path));
 const response=await agent.post(path).send({_csrf:token,username:identity,password});
 return {agent,response,token:csrf(await agent.get('/profile'))};
}
test('two repeatable development accounts authenticate by username and email at their portals',async()=>{
 const before=await User.countDocuments();await require('../scripts/seed-portals')();assert.equal(await User.countDocuments(),before);
 for(const [username,prefix,seedPassword] of [['nobiadmin','admin','Audit-2026'],['nobicustomer','login','Cust-20261']]){
  const user=await User.findOne({username});
  for(const identity of [username,user.email]){
   const path=prefix==='admin'?'/admin/login':'/login';
   const {agent,response}=await login(identity,path,seedPassword);
   assert.equal(response.headers.location,prefix==='admin'?'/admin/dashboard':'/dashboard');await agent.get(response.headers.location).expect(200);
  }
 }
 assert.equal(await User.countDocuments({developmentCredential:true}),2);
 assert.equal(await User.countDocuments({username:/^(demo_|guest0|host02)/}),0);
});
test('customer email login, duplicate booking requests, and restricted administrator receipts',async()=>{
 const {agent,token}=await login('CUSTOMER@EXAMPLE.TEST');
 const date=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10);
 const body={_csrf:token,checkIn:date(50),checkOut:date(52),guests:1};
 const results=await Promise.all([agent.post(`/listings/${listing.id}/book`).send(body),agent.post(`/listings/${listing.id}/book`).send(body)]);
 assert.equal(results[0].status,302);assert.equal(results[1].status,302);assert.equal(results[0].headers.location,results[1].headers.location);
 assert.equal(await Booking.countDocuments(),1);
 await User.register(new User({username:'administrator',email:'administrator@example.test',role:'admin'}),'Customer-test!');
 const administrator=await login('administrator','/admin/login','Customer-test!');
 await administrator.agent.get(results[0].headers.location).expect(200);
 await agent.post(results[0].headers.location+'/cancel').send({_csrf:token,reason:'Plans changed'}).expect(302);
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
  await page.goto(base+'/admin/login');await page.getByRole('button',{name:'Switch to dark theme'}).click();
  await page.getByLabel('Username or email').fill('nobiadmin');await page.getByLabel('Password',{exact:true}).fill('Audit-2026');await page.getByRole('button',{name:'Sign in'}).click();await page.waitForURL('**/admin/dashboard');
  assert.equal(await page.locator('html').evaluate(el=>el.classList.contains('dark')),true);
  await page.goto(base+'/admin/villas/new');
  await page.locator('[data-image-picker]').setInputFiles([
   {name:'cover.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+Gq7uAAAAAElFTkSuQmCC','base64')},
   {name:'second.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+Gq7uAAAAAElFTkSuQmCC','base64')}
  ]);
  assert.equal(await page.locator('[data-image-preview] .image-preview-item').count(),2);
  await page.locator('[data-image-preview] button').first().click();
  assert.equal(await page.locator('[data-image-preview] .image-preview-item').count(),1);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.screenshot({path:'test-results/audit-admin-dark-mobile.png',fullPage:true});
  await page.addInitScript(()=>{Storage.prototype.getItem=()=>{throw Error('Storage unavailable');};Storage.prototype.setItem=()=>{throw Error('Storage unavailable');};});
  await page.goto(base+'/listings');await page.getByRole('button',{name:'Switch to light theme'}).click();
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});

test('local email recovery expires in fifteen minutes, consumes tokens atomically, and revokes sessions',async()=>{
 const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
 const directory=path.join(__dirname,'../private-mail');
 const beforeFiles=new Set(await fs.readdir(directory).catch(()=>[]));
 process.env.LOCAL_EMAIL_OUTBOX='true';
 try{
  const {agent,token}=await login('customer');
  await agent.get('/admin/forgot-password').expect(200);
  const response=await agent.post('/forgot-password').send({_csrf:token,email:'customer@example.test'}).expect(302);
  assert.equal(response.headers.location,'/forgot-password');
  const saved=await User.findOne({username:'customer'}).select('+resetHash +resetExpires');
  assert.ok(saved.resetExpires-Date.now()<=900000 && saved.resetExpires-Date.now()>800000);
  const files=await fs.readdir(directory);let raw,mailContent;
  for(const file of files){
   const mail=JSON.parse(await fs.readFile(path.join(directory,file),'utf8'));
   const match=mail.text.match(/reset-password\?token=([a-f0-9]{64})/);
   if(match&&crypto.createHash('sha256').update(match[1]).digest('hex')===saved.resetHash){raw=match[1];mailContent=mail;}
  }
  assert.ok(raw);assert.ok(!response.text.includes(raw));
  assert.match(mailContent.subject,/reset/i);
  assert.match(mailContent.html,/Reset Your Password/);
  assert.match(mailContent.html,/Reset My Password/);
  assert.match(mailContent.html,/15 minutes/);
  assert.match(mailContent.html,/If you did not request a password reset/);
  await request(app).get('/private-mail').expect(404);
  const visitor=request.agent(app);
  const resetPage=await visitor.get('/reset-password?token='+raw).expect(200).expect('Referrer-Policy','no-referrer');
  assert.match(resetPage.headers['cache-control'],/no-store/);
  const t=csrf(resetPage);
  const body={_csrf:t,token:raw,password:'Recovered-customer!',confirmPassword:'Recovered-customer!'};
  const results=await Promise.all([visitor.post('/reset-password').send(body),visitor.post('/reset-password').send(body)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[302,400]);
  await visitor.get('/reset-password?token='+raw).expect(400);
  await agent.get('/profile').expect(302);
  const oldLogin=request.agent(app),oldCsrf=csrf(await oldLogin.get('/login'));
  await oldLogin.post('/login').send({_csrf:oldCsrf,username:'customer',password:'Customer-test!'}).expect(302);
  await oldLogin.get('/profile').expect(302);
  const newLogin=request.agent(app),newCsrf=csrf(await newLogin.get('/login'));
  await newLogin.post('/login').send({_csrf:newCsrf,username:'customer',password:'Recovered-customer!'}).expect(302);
  await newLogin.get('/profile').expect(200);
  const expired=crypto.randomBytes(32).toString('hex');
  await User.updateOne({_id:saved._id},{$set:{resetHash:crypto.createHash('sha256').update(expired).digest('hex'),resetExpires:new Date(Date.now()-1)}});
  await visitor.get('/reset-password?token='+expired).expect(400);
  await visitor.post('/reset-password').send({...body,token:expired}).expect(400);
  const knownAgent=request.agent(app),knownCsrf=csrf(await knownAgent.get('/forgot-password'));
  await knownAgent.post('/forgot-password').send({_csrf:knownCsrf,email:'customer@example.test'}).expect(302);
  const knownPage=await knownAgent.get('/forgot-password');
  const unknownAgent=request.agent(app),unknownCsrf=csrf(await unknownAgent.get('/forgot-password'));
  await unknownAgent.post('/forgot-password').send({_csrf:unknownCsrf,email:'absent@example.test'}).expect(302);
  const unknownPage=await unknownAgent.get('/forgot-password');
  const generic='If an eligible account exists, recovery instructions may be sent to its registered email address. Delivery is not confirmed here.';
  assert.ok(knownPage.text.includes(generic));assert.ok(unknownPage.text.includes(generic));
  const administrator=await User.findOne({username:'nobiadmin'}).select('+resetHash');
  const administratorHash=administrator.resetHash;
  const publicRecovery=request.agent(app),publicCsrf=csrf(await publicRecovery.get('/forgot-password'));
  await publicRecovery.post('/forgot-password').send({_csrf:publicCsrf,email:administrator.email}).expect(302);
  assert.equal((await User.findById(administrator._id).select('+resetHash')).resetHash,administratorHash);
 }finally{
  delete process.env.LOCAL_EMAIL_OUTBOX;
  const created=(await fs.readdir(directory).catch(()=>[])).filter(file=>!beforeFiles.has(file));
  for(const file of created)await fs.unlink(path.join(directory,file)).catch(()=>{});
 }
});

test('registration rejects privilege selection, missing consent and mismatched passwords',async()=>{
 const agent=request.agent(app);const token=csrf(await agent.get('/signup'));
 const body={_csrf:token,username:'secure_signup',email:'secure@example.test',displayName:'Secure Customer',password:'Customer-new-password!',confirmPassword:'Customer-new-password!',terms:'yes',role:'admin'};
 await agent.post('/signup').set('accept','application/json').send({...body,terms:''}).expect(400);
 await agent.post('/signup').set('accept','application/json').send({...body,confirmPassword:'different'}).expect(400);
 await agent.post('/signup').send(body).expect(302);
 assert.equal((await User.findOne({username:body.username})).role,'user');
});
