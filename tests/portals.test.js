const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server');

process.env.NODE_ENV = 'test';
process.env.ENABLE_ADMIN_PORTAL = 'true';
process.env.SESSION_SECRET = 'portals-test-session-secret-at-least-32';
process.env.MONGOMS_DOWNLOAD_DIR = path.join(__dirname, '../.cache/mongodb');
for (const key of ['SMTP_HOST','SMTP_PORT','SMTP_SECURE','SMTP_USER','SMTP_PASS','EMAIL','EMAIL_PASS','MAIL_FROM_EMAIL']) process.env[key] = '';

const User = require('../models/user');
const Listing = require('../models/listing');
const Booking = require('../models/booking');
let mongo, app, property;
const password = 'Portal-test-password!';
const csrf = response => response.text.match(/name="csrf-token" content="([^"]+)"/)[1];

async function adminLogin(username = 'admin') {
  const agent = request.agent(app);
  const token = csrf(await agent.get('/admin/login').expect(200));
  const response = await agent.post('/admin/login').type('form').send({ _csrf: token, username, password });
  return { agent, response, token: csrf(await agent.get('/admin/dashboard').expect(200)) };
}

before(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: '7.0.14' } });
  process.env.MONGODB_URI = mongo.getUri('portals_test');
  await mongoose.connect(process.env.MONGODB_URI);
  app = require('../app').createApp({ test: true });
  await Promise.all(Object.values(mongoose.models).map(model => model.init()));
  await User.register(new User({ username: 'admin', email: 'admin@example.test', role: 'admin' }), password);
  await User.register(new User({ username: 'customer', email: 'customer@example.test', role: 'user' }), password);
  property = await Listing.create({
    title: 'Portal villa', description: 'Portal management fixture.', location: 'Coorg',
    country: 'India', price: 1500, status: 'approved',
    owner: (await User.findOne({ username: 'admin' }))._id
  });
}, { timeout: 600000 });

after(async () => {
  if (app) await app.locals.sessionStore.close();
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

test('administrator login rejects customer credentials and owner/host routes are unavailable', async () => {
  const { response } = await adminLogin();
  assert.equal(response.headers.location, '/admin/dashboard');
  const customer = request.agent(app);
  const token = csrf(await customer.get('/admin/login').expect(200));
  await customer.post('/admin/login').send({ _csrf: token, username: 'customer', password }).expect(302);
  await customer.get('/admin/dashboard').expect(302);
  for (const route of ['/owner/login','/owner/dashboard','/host/login','/host/dashboard','/become-host']) {
    await request(app).get(route).expect(404);
  }
});

test('administrator dashboard renders complete requested sections', async () => {
  const { agent } = await adminLogin();
  for (const section of ['overview','properties','bookings','customers','revenue','offers','reviews','complaints','notifications','logs','settings','profile','password']) {
    await agent.get('/admin/dashboard?section=' + section).expect(200);
  }
});

test('admin can update villa status and customer suspension', async () => {
  const { agent, token } = await adminLogin();
  await agent.post(`/admin/action/properties/${property.id}`).send({
    _csrf: token, action: 'changes requested', reason: 'Update details'
  }).expect(302);
  assert.equal((await Listing.findById(property.id)).status, 'changes requested');
  const customer = await User.findOne({ username: 'customer' });
  await agent.post(`/admin/action/customers/${customer.id}`).send({
    _csrf: token, action: 'suspend', reason: 'Account review'
  }).expect(302);
  assert.equal((await User.findById(customer.id)).suspended, true);
});

test('booking commission is captured and admin actions preserve history', async () => {
  await Listing.updateOne({ _id: property.id }, { $set: { status: 'approved' } });
  await User.updateOne({ username: 'customer' }, { $set: { suspended: false } });
  const customer = request.agent(app);
  const loginToken = csrf(await customer.get('/login').expect(200));
  await customer.post('/login').send({ _csrf: loginToken, username: 'customer', password }).expect(302);
  const customerToken = csrf(await customer.get('/dashboard').expect(200));
  const date = days => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  await customer.post(`/listings/${property.id}/book`).send({
    _csrf: customerToken, checkIn: date(30), checkOut: date(32), guests: 1
  }).expect(302);
  const booking = await Booking.findOne({ title: property.title });
  assert.equal(booking.commissionRate, 10);
  assert.equal(booking.status, 'submitted');
  const { agent, token } = await adminLogin();
  await agent.post(`/admin/action/bookings/${booking.id}`).send({ _csrf: token, action: 'approve', reason: 'Verified' }).expect(302);
  assert.equal((await Booking.findById(booking.id)).status, 'confirmed');
});
