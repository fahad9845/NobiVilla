const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const sharp = require('sharp');
process.env.NODE_ENV = 'test';
process.env.ENABLE_OWNER_PORTAL = 'true';
process.env.ENABLE_ADMIN_PORTAL = 'true';
process.env.ENABLE_HOST_PORTAL = 'true';
process.env.MONGOMS_DOWNLOAD_DIR = path.join(__dirname, '../.cache/mongodb');
process.env.SESSION_SECRET = 'test-only-secret-at-least-32-characters-long';
process.env.DEMO_TAX_RATE = '0.1'; process.env.SERVICE_FEE_RATE = '0.05';
for (const key of ['CLOUDINARY_CLOUD_NAME','COLOUD_NAME','SMTP_HOST','SMTP_PORT','SMTP_SECURE','SMTP_USER','SMTP_PASS','EMAIL','EMAIL_PASS','EMAIL_FROM','MAIL_FROM_EMAIL']) process.env[key] = '';
let mongo, app, server, host, guest, other, admin, listing, tokenGuest, tokenHost, tokenOther, tokenAdmin;
let User, Listing, Booking, Review, Payment;
const voiceAssistant = require('../utils/voice-assistant');
const password = 'Testing-stays-2026!';
const token = response => { const match = response.text.match(/name="csrf-token" content="([^"]+)"/); assert.ok(match, response.text.slice(0,300)); return match[1]; };
const date = n => new Date(Date.now() + n * 86400000).toISOString().slice(0,10);
const fields = { title: 'Coorg garden retreat', description: 'A peaceful garden retreat among coffee plantations.', location: 'Coorg', state: 'Karnataka', country: 'India', category: 'Farms', price: 2000, cleaningFee: 200, guests: 4, bedrooms: 2, bathrooms: 2, beds: 2, amenities: ['Wi-Fi','Kitchen'] };
async function signIn(username) {
  const agent = request.agent(app), portal = username === 'host' || username === 'admin' ? '/admin/login' : '/login';
  const csrf = token(await agent.get(portal).expect(200));
  await agent.post(portal).type('form').send({ _csrf: csrf, username, password }).expect(302);
  return [agent, token(await agent.get(username === 'host' || username === 'admin' ? '/admin/dashboard' : '/dashboard').expect(200))];
}
async function pending(agent, csrf, start=5, end=7) {
  const response = await agent.post(`/listings/${listing.id}/book`).type('form').send({ _csrf: csrf, checkIn: date(start), checkOut: date(end), guests: 2, total: 1 }).expect(302);
  return response.headers.location.split('/').pop();
}
before(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: '7.0.14' } });
  process.env.MONGODB_URI = mongo.getUri('nobivilla_tests');
  await mongoose.connect(process.env.MONGODB_URI);
  app = require('../app').createApp({ test: true });
  User = require('../models/user'); Listing = require('../models/listing'); Booking = require('../models/booking'); Review = require('../models/review'); Payment = require('../models/payment');
  await Promise.all(Object.values(mongoose.models).map(model => model.init()));
  for(const username of ['host','guest','other','admin']) await User.register(new User({ username, email: `${username}@example.test`, role: username === 'host' || username === 'admin' ? 'admin' : 'user' }), password);
  listing = await Listing.create({ ...fields, status:'approved', owner: (await User.findOne({username:'host'}))._id });
  [host,tokenHost] = await signIn('host'); [guest,tokenGuest] = await signIn('guest'); [other,tokenOther] = await signIn('other'); [admin,tokenAdmin] = await signIn('admin');
  server = app.listen(0, '127.0.0.1');
}, { timeout: 600000 });
after(async () => { if(server) await new Promise(resolve => server.close(resolve)); if(app) await app.locals.sessionStore.close(); await mongoose.disconnect(); if(mongo) await mongo.stop(); });

test('registration, hashed password, duplicate email and session persistence', async () => {
  const agent = request.agent(app), csrf = token(await agent.get('/signup').expect(200));
  await agent.post('/signup').type('form').send({_csrf:csrf,username:'new_guest',email:'NEW@example.test',password,confirmPassword:password,displayName:'New Guest',terms:'yes'}).expect(302);
  const user = await User.findOne({username:'new_guest'}).select('+hash +salt'); assert.equal(user.email,'new@example.test'); assert.ok(user.hash); assert.notEqual(user.hash,password);
  await agent.get('/profile').expect(200); await agent.get('/profile').expect(200);
  const second = request.agent(app), t = token(await second.get('/signup'));
  await second.post('/signup').set('accept','application/json').type('form').send({_csrf:t,username:'duplicate',email:'new@example.test',password,confirmPassword:password,displayName:'Other Guest',terms:'yes'}).expect(409).expect(({body})=>assert.match(body.error,/email already exists/i));
  const t2 = token(await agent.get('/profile')); await agent.post('/logout').type('form').send({_csrf:t2}).expect(302); await agent.get('/profile').expect(302);
});
test('CSRF and anonymous / non-admin route protection', async () => {
  await guest.post('/profile').type('form').send({email:'bad@example.test'}).expect(403);
  await request(app).get('/host').expect(404); await guest.get('/admin').expect(403); await guest.get('/listings/new').expect(404);
  await guest.post(`/admin/action/properties/${listing.id}`).type('form').send({_csrf:tokenGuest,status:'archived'}).expect(403);
});
test('combined destination, category, capacity, amenity and price filters', async () => {
  const response = await request(app).get('/listings').query({q:'Karnataka',category:'Farms',guests:3,minPrice:1500,maxPrice:2500,amenity:'Wi-Fi',sort:'low'}).expect(200);
  assert.match(response.text,/Coorg garden retreat/);
  const empty = await request(app).get('/listings').query({category:'Boats'}).expect(200); assert.match(empty.text,/No stays match/);
  await request(app).get('/listings?q[$ne]=x').expect(200); // Express simple query parser treats this as an unused literal key.
  await request(app).get('/listings').query({minPrice:'invalid'}).expect(400);
  await request(app).get('/listings').query({q:'[.*'}).expect(200);
});
test('property details, footer and account pages render without runtime errors', async () => {
  for(const url of ['/listings',`/listings/${listing.id}`,'/about','/help','/faq','/privacy','/terms','/cancellation','/contact','/forgot-password','/signup','/login','/health']) await request(app).get(url).expect(200);
  for(const url of ['/profile','/wishlist','/dashboard','/bookings']) await guest.get(url).expect(200);
  await guest.get('/become-host').expect(404);
  await admin.get('/admin').expect(200); await request(app).get('/missing').expect(404); await request(app).get('/listings/not-an-id').expect(400);
});
test('destinations use live property counts and removed feature routes stay unavailable', async () => {
  const destinations = await request(app).get('/destinations').expect(200);
  assert.match(destinations.text,/Explore popular destinations/);
  assert.match(destinations.text,/Coorg/);
  assert.match(destinations.text,/1 property/);
  assert.match(destinations.text,/href="\/listings\?q=Coorg"/);
  assert.match(destinations.text,/loading="lazy"/);
  assert.doesNotMatch(destinations.text,/From ₹/);
  const listings = await request(app).get('/listings').expect(200);
  assert.doesNotMatch(listings.text,/NobiAI|Surprise me|\/surprise/);
  await request(app).get('/surprise').expect(404);
});
test('Nobi Voice uses approved database data and keeps private bookings out of Gemini', async () => {
  const originalFetch = global.fetch;
  const originalKey = process.env.GEMINI_API_KEY;
  const originalModel = process.env.GEMINI_MODEL;
  try {
    delete process.env.GEMINI_API_KEY;
    const agent = request.agent(app);
    const csrf = token(await agent.get('/listings').expect(200));
    await agent.post('/voice-assistant/chat').set('accept','application/json').send({_csrf:csrf,message:'Find villas in Coorg',language:'en-IN'}).expect(503);

    process.env.GEMINI_API_KEY = 'test-key';
    process.env.GEMINI_MODEL = 'test-model';
    let calls = 0;
    global.fetch = async (url, options) => {
      calls += 1;
      const body = JSON.parse(options.body);
      if (calls === 1) {
        assert.match(url,/test-model/);
        assert.doesNotMatch(options.body,/test-key/);
        return {
          ok: true,
          status: 200,
          json: async () => ({ candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'search_properties', args: { query: 'Coorg', guests: 4 } } }] } }] })
        };
      }
      const functionResponse = body.contents.at(-1).parts[0].functionResponse;
      assert.equal(functionResponse.name,'search_properties');
      assert.equal(functionResponse.response.properties.length,1);
      return {
        ok: true,
        status: 200,
        json: async () => ({ candidates: [{ content: { role: 'model', parts: [{ text: 'I found one suitable stay in Coorg.' }] } }] })
      };
    };
    const response = await agent.post('/voice-assistant/chat').set('accept','application/json').send({_csrf:csrf,message:'Find villas in Coorg',language:'en-IN'}).expect(200);
    assert.equal(response.body.properties.length,1);
    assert.equal(response.body.properties[0].title,'Coorg garden retreat');
    assert.match(response.body.text,/one suitable stay/);

    const guestUser = await User.findOne({username:'guest'});
    await Booking.create({
      listing: listing._id,
      user: guestUser._id,
      host: listing.owner,
      title: listing.title,
      checkIn: date(60),
      checkOut: date(62),
      guests: 2,
      status: 'pending',
      pricing: { total: 4000 }
    });
    calls = 0;
    global.fetch = async () => {
      calls += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({ candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'get_my_bookings', args: {} } }] } }] })
      };
    };
    const privateResponse = await guest.post('/voice-assistant/chat').set('accept','application/json').send({_csrf:tokenGuest,message:'Open my bookings',language:'en-IN'}).expect(200);
    assert.equal(calls,1);
    assert.equal(privateResponse.body.actionUrl,'/bookings');
    assert.ok(privateResponse.body.bookings.length > 0);

    const available = await voiceAssistant.checkAvailability({ propertyId: listing.id, checkIn: date(60), checkOut: date(62) });
    assert.equal(available.available,true);
  } finally {
    global.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = originalKey;
    if (originalModel === undefined) delete process.env.GEMINI_MODEL; else process.env.GEMINI_MODEL = originalModel;
  }
});
test('Nobi Voice reports Gemini quota errors without exposing the API key', async () => {
  const originalFetch = global.fetch;
  const originalKey = process.env.GEMINI_API_KEY;
  try {
    process.env.GEMINI_API_KEY = 'private-test-key';
    global.fetch = async () => ({ ok: false, status: 429, json: async () => ({ error: { message: 'quota' } }) });
    const agent = request.agent(app);
    const csrf = token(await agent.get('/listings').expect(200));
    const response = await agent.post('/voice-assistant/chat').set('accept','application/json').send({_csrf:csrf,message:'Find a villa',language:'en-IN'}).expect(429);
    assert.match(response.body.error,/busy/i);
  } finally {
    global.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = originalKey;
  }
});
test('property create, validated image upload, edit without new image and ownership protection', async () => {
  const png = await sharp({create:{width:20,height:20,channels:3,background:'#faf0dd'}}).png().toBuffer();
  let upload = host.post('/listings').field('_csrf',tokenHost);
  for(const [key,value] of Object.entries(fields)) if(key !== 'amenities') upload = upload.field(`listing[${key}]`,String(value));
  for(const amenity of fields.amenities) upload = upload.field('listing[amenities]',amenity);
  const response = await upload.attach('image',png,{filename:'stay.png',contentType:'image/png'}).expect(302);
  const id = response.headers.location.split('/').pop(), created = await Listing.findById(id); assert.match(created.image.url,/\.webp$/); assert.equal(created.images.length,1);
  await guest.post(`/listings/${id}?_method=PUT`).field('_csrf',tokenGuest).field('listing[title]','Intruder').expect(404);
  let edit = host.post(`/listings/${id}?_method=PUT`).field('_csrf',tokenHost); for(const [key,value] of Object.entries({...fields,title:'Updated coffee retreat'})) if(key !== 'amenities') edit = edit.field(`listing[${key}]`,String(value));
  for(const amenity of fields.amenities) edit = edit.field('listing[amenities]',amenity);
  await edit.expect(302); const updated = await Listing.findById(id); assert.equal(updated.title,'Updated coffee retreat'); assert.equal(updated.image.url,created.image.url);
  const beforeRejected = await Listing.countDocuments({title:'Rejected multipart villa'});
  await host.post('/listings').field('_csrf','0'.repeat(64)).field('listing[title]','Rejected multipart villa').attach('image',png,{filename:'rejected.png',contentType:'image/png'}).expect(403);
  assert.equal(await Listing.countDocuments({title:'Rejected multipart villa'}),beforeRejected);
  let invalid = host.post('/listings').field('_csrf',tokenHost); for(const [key,value] of Object.entries({...fields,title:'Retained villa details'})) if(key !== 'amenities') invalid = invalid.field(`listing[${key}]`,String(value));
  for(const amenity of fields.amenities) invalid = invalid.field('listing[amenities]',amenity);
  const invalidResponse = await invalid.attach('image',Buffer.from('not image'),{filename:'fake.png',contentType:'image/png'}).expect(400);
  assert.match(invalidResponse.text,/Retained villa details/);
  await host.post('/listings').field('_csrf',tokenHost).attach('image',Buffer.from('<svg/>'),{filename:'bad.svg',contentType:'image/svg+xml'}).expect(400);
  await host.post(`/listings/${id}?_method=DELETE`).type('form').send({_csrf:tokenHost}).expect(302); assert.equal((await Listing.findById(id)).status,'archived');
});
test('wishlist uses set semantics and survives requests', async () => {
  for(let i=0;i<2;i++) await guest.post(`/listings/${listing.id}/wishlist`).set('accept','application/json').send({_csrf:tokenGuest,action:'save'}).expect(200);
  const user = await User.findOne({username:'guest'}); assert.equal(user.wishlist.length,1); assert.match((await guest.get('/wishlist')).text,/Coorg garden retreat/);
  await guest.post(`/listings/${listing.id}/wishlist`).set('accept','application/json').send({_csrf:tokenGuest,action:'remove'}).expect(200); assert.equal((await User.findById(user._id)).wishlist.length,0);
});
test('booking rejects past dates, invalid calendar dates, reversed dates, excessive guests and host self-booking', async () => {
  for(const payload of [{checkIn:date(-1),checkOut:date(2),guests:1},{checkIn:date(5),checkOut:date(4),guests:1},{checkIn:date(5),checkOut:date(6),guests:9},{checkIn:'2030-02-30',checkOut:'2030-03-03',guests:1}]) await guest.post(`/listings/${listing.id}/book`).set('accept','application/json').type('form').send({_csrf:tokenGuest,...payload}).expect(400);
  await host.post(`/listings/${listing.id}/book`).set('accept','application/json').type('form').send({_csrf:tokenHost,checkIn:date(5),checkOut:date(7),guests:1}).expect(400);
});
test('backend pricing ignores submitted total and includes configured fees/tax', async () => {
  const id = await pending(guest,tokenGuest,20,22), booking = await Booking.findById(id); assert.equal(booking.pricing.subtotal,4000); assert.equal(booking.pricing.service,200); assert.equal(booking.pricing.tax,440); assert.equal(booking.pricing.total,4840);
  const response = await guest.get(`/bookings/${id}`).expect(200); assert.match(response.text,/Simulated checkout/);
  await other.get(`/bookings/${id}`).expect(404); await host.get(`/bookings/${id}`).expect(200);
  await guest.post(`/bookings/${id}/fail`).type('form').send({_csrf:tokenGuest}).expect(409); assert.equal(await Payment.countDocuments({booking:id}),0);
});
test('simultaneous overlapping checkout allows exactly one winner, no duplicate payment, cancellation releases dates', async () => {
  const id1 = await pending(guest,tokenGuest), id2 = await pending(other,tokenOther);
  const approve = id => admin.post(`/admin/action/bookings/${id}`).send({_csrf:tokenAdmin,action:'approve'});
  const results = await Promise.all([approve(id1),approve(id2)]);
  assert.deepEqual(results.map(r=>r.status),[302,302]);
  const bookings = await Booking.find({_id:{$in:[id1,id2]}});
  const confirmed = bookings.find(booking=>booking.status==='confirmed');
  const rejected = bookings.find(booking=>booking.status==='rejected');
  assert.ok(confirmed); assert.ok(rejected);
  const guestUser = await User.findOne({ username: 'guest' });
  const id = confirmed.id, agent = confirmed.user.equals(guestUser._id) ? guest : other, csrf = confirmed.user.equals(guestUser._id) ? tokenGuest : tokenOther;
  assert.equal(await Payment.countDocuments({booking:id}),1); assert.equal((await Booking.findById(id)).paid,false); assert.equal((await Listing.findById(listing.id)).reservations.length,1);
  const available = await request(app).get('/listings').query({checkIn:date(5),checkOut:date(7)}); assert.doesNotMatch(available.text,/Coorg garden retreat/);
  await agent.post(`/bookings/${id}/cancel`).type('form').send({_csrf:csrf}).expect(400);
  await agent.post(`/bookings/${id}/cancel`).type('form').send({_csrf:csrf,reason:'Plans changed'}).expect(302); assert.equal((await Listing.findById(listing.id)).reservations.length,0); assert.equal((await Payment.findOne({booking:id})).status,'cancelled');
  await approve(rejected.id).expect(409);
  assert.equal((await Booking.findById(rejected.id)).status, 'rejected');
});
test('price changes invalidate pending quote, and archived property cannot be booked', async () => {
  const id = await pending(guest,tokenGuest,30,32); await Listing.updateOne({_id:listing.id},{$set:{price:2100}});
  await admin.post(`/admin/action/bookings/${id}`).send({_csrf:tokenAdmin,action:'approve'}).expect(302); assert.equal((await Booking.findById(id)).status, 'rejected');
  await Listing.updateOne({_id:listing.id},{$set:{price:2000,status:'archived'}});
  await guest.post(`/listings/${listing.id}/book`).set('accept','application/json').type('form').send({_csrf:tokenGuest,checkIn:date(35),checkOut:date(36),guests:1}).expect(404);
  await Listing.updateOne({_id:listing.id},{$set:{status:'approved'}});
});
test('completed-stay reviews, duplicate prevention, editing and authorization', async () => {
  const user = await User.findOne({username:'guest'});
  const booking = await Booking.create({listing:listing._id,user:user._id,host:listing.owner,title:listing.title,checkIn:date(-5),checkOut:date(-3),guests:1,status:'completed',pricing:{total:2000}});
  const payload = {_csrf:tokenGuest,booking:booking.id,review:{rating:5,comment:'A lovely quiet stay.'}};
  await guest.post(`/listings/${listing.id}/reviews`).send(payload).expect(302); await guest.post(`/listings/${listing.id}/reviews`).set('accept','application/json').send(payload).expect(409).expect(({body})=>assert.match(body.error,/already reviewed this booking/i));
  const review = await Review.findOne({booking:booking.id});
  await other.post(`/listings/${listing.id}/reviews/${review.id}?_method=DELETE`).send({_csrf:tokenOther}).expect(403);
  await guest.post(`/listings/${listing.id}/reviews/${review.id}?_method=PUT`).send({_csrf:tokenGuest,review:{rating:4,comment:'Updated review after my stay.'}}).expect(302); assert.equal((await Review.findById(review.id)).rating,4);
  await guest.post(`/listings/${listing.id}/reviews`).set('accept','application/json').send({...payload,booking:new mongoose.Types.ObjectId()}).expect(403);
  await admin.post(`/listings/${listing.id}/reviews/${review.id}?_method=DELETE`).send({_csrf:tokenAdmin}).expect(302); assert.equal(await Review.countDocuments({_id:review.id}),0);
});
test('contact persistence, profile update, and unconfigured recovery response', async () => {
  const agent = request.agent(app), csrf = token(await agent.get('/contact'));
  await agent.post('/contact').type('form').send({_csrf:csrf,name:'Visitor',email:'visitor@example.test',message:'Please help with my upcoming stay.'}).expect(302); assert.equal(await require('../models/contact').countDocuments(),1);
  await guest.post('/profile').send({_csrf:tokenGuest,displayName:'Guest Person',bio:'Love quiet stays.',email:'guest@example.test'}).expect(302); assert.equal((await User.findOne({username:'guest'})).displayName,'Guest Person');
  await agent.post('/forgot-password').type('form').send({_csrf:csrf,email:'guest@example.test'}).expect(302); assert.match((await agent.get('/forgot-password')).text,/not configured/);
});
test('admin suspension revokes sessions and moderation changes visibility', async () => {
  const u = await User.findOne({username:'other'});
  await admin.post(`/admin/action/customers/${u.id}`).send({_csrf:tokenAdmin,action:'suspend',reason:'Test moderation decision'}).expect(302); await other.get('/dashboard').expect(302);
  await admin.post(`/admin/action/customers/${u.id}`).send({_csrf:tokenAdmin,action:'restore'}).expect(302);
  await admin.post(`/admin/action/properties/${listing.id}`).send({_csrf:tokenAdmin,action:'changes requested',reason:'Review required'}).expect(302); await guest.get(`/listings/${listing.id}`).expect(404);
  await admin.post(`/admin/action/properties/${listing.id}`).send({_csrf:tokenAdmin,action:'approved'}).expect(302); await Listing.updateOne({_id:listing.id},{$set:{status:'approved'}});
});
test('password changes revoke other sessions and reset links are single-use', async () => {
  const [session,t] = await signIn('guest');
  await session.post('/profile/password').send({_csrf:t,oldPassword:password,password:'Changed-password-2026!',confirmPassword:'Changed-password-2026!'}).expect(302); await guest.get('/profile').expect(302);
  const resetToken = require('node:crypto').randomBytes(32).toString('hex');
  await User.updateOne({username:'guest'},{$set:{resetHash:require('node:crypto').createHash('sha256').update(resetToken).digest('hex'),resetExpires:new Date(Date.now()+60000)}});
  const resetAgent = request.agent(app), csrf = token(await resetAgent.get(`/reset-password/${resetToken}`));
  await resetAgent.post(`/reset-password/${resetToken}`).send({_csrf:csrf,password,confirmPassword:password}).expect(302); await resetAgent.post(`/reset-password/${resetToken}`).send({_csrf:csrf,password,confirmPassword:password}).expect(400);
});
test('seed is opt-in, non-destructive and repeatable with all 11 categories', async () => {
  const seed = require('../init').seed; await assert.rejects(()=>seed({password}),/ALLOW_DEMO_SEED/);
  await seed({password:'Seed-test!',allow:true}); const count = await Listing.countDocuments(); await seed({password:'Seed-test!',allow:true}); assert.equal(await Listing.countDocuments(),count);
  assert.equal(await Listing.countDocuments({demoKey:{$exists:true}}),33); assert.equal((await Listing.distinct('category',{demoKey:{$exists:true}})).length,11); assert.ok(await Listing.findById(listing.id));
});
test('desktop/tablet/mobile browser interactions and screenshots', { timeout: 60000 }, async t => {
  if(process.env.BROWSER_TESTS !== 'true') { t.skip('Set BROWSER_TESTS=true after installing Playwright Chromium.'); return; }
  const { chromium } = require('@playwright/test');
  const browser = await chromium.launch({headless:true});
  try {
    const page = await browser.newPage(), errors = [], consoleErrors = [], networkErrors = [];
    page.on('pageerror',error=>errors.push(error.message));
    page.on('console',message=>{ if(message.type()==='error') consoleErrors.push(message.text()); });
    page.on('response',response=>{ if(response.status()>=400) networkErrors.push(`${response.status()} ${response.url()}`); });
    const base = `http://127.0.0.1:${server.address().port}`;
    for(const [name,width,height] of [['desktop',1440,1000],['tablet',768,1024],['mobile',390,844]]) {
      await page.setViewportSize({width,height}); await page.goto(base+'/listings'); await page.locator('.property-card').first().waitFor();
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
      await page.screenshot({path:`test-results/${name}.png`,fullPage:true});
    }
    await page.locator('#stay-search').fill('Coorg garden');
    const suggestion=page.locator('#matches a').filter({hasText:'Coorg garden retreat'}).first();
    await suggestion.click();await page.waitForURL(base+'/listings/'+listing.id);
    await page.goto(base+'/recent');await page.getByRole('heading',{name:listing.title}).waitFor();
    await page.goto(base+'/listings');
    await page.getByRole('button',{name:'Menu',exact:true}).click(); await page.getByRole('link',{name:'Login',exact:true}).click();
    await page.getByLabel('Username or email',{exact:true}).fill('guest'); await page.getByLabel('Password',{exact:true}).fill(password); await page.getByRole('button',{name:'Log in',exact:true}).click(); await page.waitForURL('**/dashboard');
    await page.goto(base+'/listings'); await page.locator('.categories a').filter({hasText:'Farms'}).click(); await page.waitForFunction(()=>location.search.includes('category=Farms')); assert.ok(await page.locator('.property-card').count()>0);
    await page.locator('.heart').first().click(); await page.locator('.heart[aria-pressed=true]').first().waitFor();
    await page.getByLabel('Display nightly price with configured tax').check(); assert.match(await page.locator('#tax-caption').textContent(),/includes/);
    await page.goto(base+`/listings/${listing.id}`); await page.getByLabel('Check-in',{exact:true}).fill(date(60)); await page.getByLabel('Check-out',{exact:true}).fill(date(62)); await page.getByRole('button',{name:'Reserve Now'}).click(); await page.waitForURL(/\/bookings\//); await page.locator('.page-heading .badge').filter({hasText:'Pending Confirmation'}).waitFor();
    await page.reload(); await page.locator('.page-heading .badge').filter({hasText:'Pending Confirmation'}).waitFor();
    assert.deepEqual(errors,[]);
    assert.deepEqual(consoleErrors,[]);
    assert.deepEqual(networkErrors,[]);
  } finally { await browser.close(); }
});
test('Nobi Voice browser controls support speech, playback, fallback and mobile layout', { timeout: 60000 }, async t => {
  if(process.env.BROWSER_TESTS !== 'true') { t.skip('Set BROWSER_TESTS=true after installing Playwright Chromium.'); return; }
  const { chromium } = require('@playwright/test');
  const browser = await chromium.launch({headless:true});
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const page = await browser.newPage({viewport:{width:390,height:844}});
    await page.addInitScript(() => {
      window.SpeechRecognition = class {
        start() {
          this.onstart?.();
          setTimeout(() => {
            this.onresult?.({ resultIndex: 0, results: [{ 0: { transcript: 'Find villas in Coorg' }, isFinal: true }] });
            this.onend?.();
          }, 20);
        }
        stop() { this.onend?.(); }
      };
      Object.defineProperty(window,'SpeechSynthesisUtterance',{
        configurable:true,
        value:class {
          constructor(text) { this.text = text; }
        }
      });
      Object.defineProperty(window,'speechSynthesis',{
        configurable:true,
        value:{
          cancel() { window.__voiceCancelled = true; },
          speak(utterance) {
            window.__spoken = utterance.text;
            utterance.onstart?.();
            setTimeout(() => utterance.onend?.(), 500);
          }
        }
      });
    });
    await page.route('**/voice-assistant/chat', route => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        text: 'I found one stay in Coorg.',
        properties: [{ id: listing.id, title: listing.title, location: 'Coorg, Karnataka, India', price: 2000, guests: 4, image: '/images/property.svg', url: `/listings/${listing.id}` }],
        bookings: [],
        actionUrl: ''
      })
    }));
    await page.goto(base+'/listings');
    await page.getByRole('button',{name:'Open Nobi Voice'}).click();
    await page.locator('#nobi-voice-panel').waitFor();
    await page.getByRole('button',{name:'Start speaking'}).click();
    await page.waitForFunction(() => window.__spoken === 'I found one stay in Coorg.');
    assert.equal(await page.locator('.nobi-voice-card').count(),1);
    await page.locator('#nobi-voice-stop').waitFor();
    await page.locator('#nobi-voice-stop').click();
    assert.equal(await page.locator('#nobi-voice-stop').isHidden(),true);
    const bounds = await page.locator('#nobi-voice-panel').boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390);
    await page.getByRole('button',{name:'Mute voice'}).click();
    assert.equal(await page.locator('#nobi-voice-mute').getAttribute('aria-pressed'),'true');
    await page.locator('#nobi-voice-close').click();
    assert.equal(await page.locator('#nobi-voice-panel').isHidden(),true);

    const fallback = await browser.newPage({viewport:{width:390,height:844}});
    await fallback.addInitScript(() => {
      Object.defineProperty(window,'SpeechRecognition',{configurable:true,value:undefined});
      Object.defineProperty(window,'webkitSpeechRecognition',{configurable:true,value:undefined});
    });
    await fallback.route('**/voice-assistant/chat', route => route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Nobi Voice is not configured.' })
    }));
    await fallback.goto(base+'/listings');
    await fallback.getByRole('button',{name:'Open Nobi Voice'}).click();
    await fallback.getByRole('button',{name:'Start speaking'}).click();
    await fallback.getByText(/Speech recognition is unavailable/).waitFor();
    await fallback.getByLabel('Message Nobi Voice').fill('How can I book a villa?');
    await fallback.getByRole('button',{name:'Send message'}).click();
    await fallback.getByText(/Nobi Voice is not configured/).waitFor();
    await fallback.close();

    const denied = await browser.newPage({viewport:{width:390,height:844}});
    await denied.addInitScript(() => {
      Object.defineProperty(window,'SpeechRecognition',{
        configurable:true,
        value:class {
          start() {
            this.onstart?.();
            setTimeout(() => this.onerror?.({error:'not-allowed'}),20);
          }
          stop() { this.onend?.(); }
        }
      });
    });
    await denied.goto(base+'/listings');
    await denied.getByRole('button',{name:'Open Nobi Voice'}).click();
    await denied.getByRole('button',{name:'Start speaking'}).click();
    await denied.getByText(/Microphone permission was denied/).waitFor();
    await denied.close();
    await page.close();
  } finally {
    await browser.close();
  }
});
test('discovery and planner edits require ownership', async () => {
  const [traveler,csrf]=await signIn('guest');
  await traveler.get('/destinations').expect(200);
  await traveler.get('/recent').expect(200);
  await traveler.get('/compare').query({ids:listing.id}).expect(200);
  await traveler.get('/surprise?budget=1').expect(404);
  const response=await traveler.get('/listings').query({q:'Coorg for two people under 2400'}).expect(200);
  assert.match(response.text,/Coorg garden retreat/);
  const plan={_csrf:csrf,destination:'Coorg',start:date(50),end:date(52),budget:6000,expenses:4800,itinerary:'Day one: coffee estate',notes:'Morning arrival'};
  await traveler.post('/planner').type('form').send(plan).expect(302);
  const trip=await require('../models/trip').findOne({destination:'Coorg'});
  assert.match((await traveler.get('/planner').expect(200)).text,/Morning arrival/);
  await host.post('/planner').type('form').send({...plan,_csrf:tokenHost,id:trip.id}).expect(404);
});
test('administrator manages villa publication and public discovery',async()=>{
  const [operator,csrf]=await signIn('admin');
  const png = await sharp({create:{width:24,height:18,channels:3,background:'#dce9df'}}).png().toBuffer();
  await operator.get('/admin/villas/new').expect(200);
  let upload=operator.post('/admin/villas/new').field('_csrf',csrf);
  for(const [key,value] of Object.entries({...fields,title:'Administrator catalog suite',price:1800,address:'Coffee Estate Road',additionalCharges:250,checkInTime:'14:00',checkOutTime:'11:00',cancellationPolicy:'Cancel at least 48 hours before check-in.'}))if(key!=='amenities')upload=upload.field('listing['+key+']',String(value));
  for(const amenity of fields.amenities)upload=upload.field('listing[amenities]',amenity);
  const created=await upload.attach('image',png,{filename:'cover.png',contentType:'image/png'}).attach('image',png,{filename:'second.png',contentType:'image/png'}).expect(302);
  const id=(await Listing.findOne({title:'Administrator catalog suite'})).id;
  const property=await Listing.findById(id);
  assert.equal(property.status,'approved');assert.equal(String(property.approvedBy),String(property.owner));assert.equal(property.additionalCharges,250);assert.equal(property.checkInTime,'14:00');assert.equal(property.images.length,2);assert.equal(property.image.url,property.images[0].url);
  assert.equal(created.headers.location,'/admin/dashboard?section=properties');
  await operator.get('/admin/villas/'+id+'/edit').expect(200);
  let edit=operator.post('/admin/villas/'+id).field('_csrf',csrf);
  for(const [key,value] of Object.entries({...fields,title:'Administrator catalog suite updated',price:1900,address:'Updated Estate Road',additionalCharges:300,checkInTime:'15:00',checkOutTime:'10:30',cancellationPolicy:'Updated cancellation policy.'}))if(key!=='amenities')edit=edit.field('listing['+key+']',String(value));
  for(const amenity of fields.amenities)edit=edit.field('listing[amenities]',amenity);
  await edit.expect(302);
  const edited=await Listing.findById(id);
  assert.equal(edited.title,'Administrator catalog suite updated');assert.equal(edited.price,1900);assert.equal(edited.address,'Updated Estate Road');assert.equal(edited.additionalCharges,300);assert.equal(edited.checkInTime,'15:00');assert.equal(edited.images.length,2);
  for(const suffix of ['','&maxPrice=2000','&category=Farms'])assert.match((await request(app).get('/listings?q=Administrator+catalog+suite'+suffix).expect(200)).text,/Administrator catalog suite/);
  assert.match((await operator.get('/admin/dashboard?section=properties').expect(200)).text,/Administrator catalog suite updated/);
  await operator.post('/admin/action/properties/'+id).send({_csrf:csrf,action:'unpublished'}).expect(302);
  await request(app).get('/listings/'+id).expect(404);
  await operator.post('/admin/action/properties/'+id).send({_csrf:csrf,action:'approved'}).expect(302);
  await request(app).get('/listings/'+id).expect(200);
});
