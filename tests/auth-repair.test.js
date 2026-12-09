const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server');

process.env.NODE_ENV = 'test';
process.env.ENABLE_ADMIN_PORTAL = 'true';
process.env.SESSION_SECRET = 'admin-repair-test-session-secret-at-least-32';
process.env.MONGOMS_DOWNLOAD_DIR = path.join(__dirname, '../.cache/mongodb');
for (const key of ['SMTP_HOST','SMTP_PORT','SMTP_SECURE','SMTP_USER','SMTP_PASS','EMAIL','EMAIL_PASS','MAIL_FROM_EMAIL']) process.env[key] = '';
process.env.ADMIN_SEED_PASSWORD = 'Admin-2026';
process.env.CUSTOMER_SEED_PASSWORD = 'Cust-20261';

const User = require('../models/user');
const Listing = require('../models/listing');
const Booking = require('../models/booking');
const Complaint = require('../models/complaint');
const Offer = require('../models/offer');
let mongo, app, property;
const password = 'Admin-2026';
let adminPassword = password;
const csrf = response => response.text.match(/name="csrf-token" content="([^"]+)"/)[1];
const date = days => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

async function login(username, portal = 'admin', pass = adminPassword) {
  const agent = request.agent(app);
  const route = portal === 'admin' ? '/admin/login' : '/login';
  const token = csrf(await agent.get(route).expect(200));
  const response = await agent.post(route).type('form').send({ _csrf: token, username, password: pass });
  return { agent, response, token: csrf(await agent.get(portal === 'admin' ? '/admin/dashboard' : '/dashboard').expect(200)) };
}

before(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: '7.0.14' } });
  process.env.MONGODB_URI = mongo.getUri('admin_repair_test');
  await mongoose.connect(process.env.MONGODB_URI);
  await require('../scripts/seed-portals')();
  app = require('../app').createApp({ test: true });
  await Promise.all(Object.values(mongoose.models).map(model => model.init()));
  await User.register(new User({ username: 'customer', email: 'customer@example.test', role: 'user' }), 'Customer-test!');
  property = await Listing.create({
    title: 'Administrator villa', description: 'A villa managed by the administrator.',
    location: 'Coorg', country: 'India', price: 2000, status: 'approved',
    owner: (await User.findOne({ username: 'nobiadmin' }))._id
  });
}, { timeout: 600000 });

after(async () => {
  if (app) await app.locals.sessionStore.close();
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

test('only administrator and customer roles authenticate at their dedicated portals', async () => {
  const admin = await login('nobiadmin');
  assert.equal(admin.response.headers.location, '/admin/dashboard');
  await admin.agent.get('/admin/dashboard').expect(200);
  const customer = await login('customer', 'customer', 'Customer-test!');
  assert.equal(customer.response.headers.location, '/dashboard');
  await customer.agent.get('/dashboard').expect(200);
  await request(app).get('/owner/login').expect(404);
  await request(app).get('/host/login').expect(404);
  await request(app).get('/become-host').expect(404);
  assert.deepEqual(await User.distinct('role'), ['admin', 'user']);
});

test('role migration preserves accounts and removes the obsolete owner index', async () => {
  const legacy = await User.collection.insertMany([
    { username: 'legacy_owner', email: 'legacy_owner@example.test', role: 'superadmin' },
    { username: 'legacy_host', email: 'legacy_host@example.test', role: 'host' },
    { username: 'legacy_missing', email: 'legacy_missing@example.test' }
  ]);
  await User.collection.createIndex({ role: 1 }, { unique: true, partialFilterExpression: { role: 'superadmin' }, name: 'single_platform_owner' });
  await require('../scripts/migrate-roles')(User);
  assert.equal((await User.findById(legacy.insertedIds[0])).role, 'admin');
  assert.equal((await User.findById(legacy.insertedIds[1])).role, 'user');
  assert.equal((await User.findById(legacy.insertedIds[2])).role, 'user');
  assert.equal((await User.collection.indexes()).some(index => index.name === 'single_platform_owner'), false);
});

test('administrator dashboard exposes all requested management sections', async () => {
  const { agent } = await login('nobiadmin');
  for (const section of ['overview','properties','bookings','pending','confirmed','cancelled','completed','customers','revenue','offers','reviews','complaints','notifications','logs','settings','profile','password']) {
    await agent.get('/admin/dashboard?section=' + section).expect(200);
  }
  await agent.get('/admin/security').expect(200);
  await agent.get('/admin/email-settings').expect(200);
  await agent.get('/admin/coupons').expect(200);
});

test('administrator manages villas, customers, bookings, reviews and complaints', async () => {
  const { agent, token } = await login('nobiadmin');
  const customer = await User.findOne({ username: 'customer' });
  await agent.post(`/admin/action/properties/${property.id}`).send({ _csrf: token, action: 'suspended', reason: 'Maintenance' }).expect(302);
  assert.equal((await Listing.findById(property.id)).status, 'suspended');
  await agent.post(`/admin/action/properties/${property.id}`).send({ _csrf: token, action: 'approved', reason: 'Ready again' }).expect(302);
  await agent.post(`/admin/action/customers/${customer.id}`).send({ _csrf: token, action: 'suspend', reason: 'Review account' }).expect(302);
  assert.equal((await User.findById(customer.id)).suspended, true);
  await agent.post(`/admin/action/customers/${customer.id}`).send({ _csrf: token, action: 'restore', reason: 'Review complete' }).expect(302);

  const customerLogin = await login('customer', 'customer', 'Customer-test!');
  const bookingResponse = await customerLogin.agent.post(`/listings/${property.id}/book`).type('form').send({
    _csrf: customerLogin.token, checkIn: date(20), checkOut: date(22), guests: 2
  }).expect(302);
  const booking = await Booking.findById(bookingResponse.headers.location.split('/').pop());
  assert.equal(booking.status, 'submitted');
  await agent.post(`/admin/action/bookings/${booking.id}`).send({ _csrf: token, action: 'approve', reason: 'Verified' }).expect(302);
  assert.equal((await Booking.findById(booking.id)).status, 'confirmed');
  await Booking.updateOne({ _id: booking.id }, { $set: { status: 'completed', checkIn: new Date(Date.now() - 3 * 86400000), checkOut: new Date(Date.now() - 86400000) } });

  await customerLogin.agent.post(`/listings/${property.id}/reviews`).type('form').send({
    _csrf: customerLogin.token, booking: booking.id, 'review[rating]': 5, 'review[comment]': 'Excellent villa.'
  }).expect(302);
  const review = await require('../models/review').findOne({ booking: booking.id });
  await agent.post(`/admin/action/reviews/${review.id}`).send({ _csrf: token, action: 'delete' }).expect(302);
  assert.equal(await require('../models/review').countDocuments({ _id: review.id }), 0);

  await customerLogin.agent.post('/complaints').send({ _csrf: customerLogin.token, subject: 'Stay question', message: 'Please help with my upcoming stay.' }).expect(302);
  const complaint = await Complaint.findOne({ user: customer.id });
  await agent.post(`/admin/action/complaints/${complaint.id}`).send({ _csrf: token, action: 'resolved', reason: 'Question answered' }).expect(302);
  assert.equal((await Complaint.findById(complaint.id)).status, 'resolved');
});

test('admin password changes and security actions revoke sessions', async () => {
  const first = await login('nobiadmin');
  const second = await login('nobiadmin');
  await first.agent.post('/admin/action/password/self').send({
    _csrf: first.token, oldPassword: password, password: 'Changed-admin-password!', confirmPassword: 'Changed-admin-password!'
  }).expect(302);
  adminPassword = 'Changed-admin-password!';
  await second.agent.get('/admin/dashboard').expect(302);
  const changed = await login('nobiadmin', 'admin', 'Changed-admin-password!');
  const security = await changed.agent.get('/admin/security').expect(200);
  await changed.agent.post('/admin/security').send({ _csrf: csrf(security), action: 'others', currentPassword: 'Changed-admin-password!' }).expect(302);
});

test('administrator can create and deactivate coupons', async () => {
  const { agent, token } = await login('nobiadmin');
  await agent.post('/admin/coupons').send({
    _csrf: token, action: 'create', code: 'SAVE10', kind: 'percentage', amount: 10,
    minimum: 100, starts: date(-1), ends: date(30), limit: 5
  }).expect(302);
  const offer = await Offer.findOne({ code: 'SAVE10' });
  assert.ok(offer);
  await agent.post('/admin/coupons').send({ _csrf: token, action: 'toggle', id: offer.id, active: 'no' }).expect(302);
  assert.equal((await Offer.findById(offer.id)).active, false);
});

test('administrator recovery is scoped and consumes a one-time token', async () => {
  process.env.LOCAL_EMAIL_OUTBOX = 'true';
  try {
    const admin = await User.findOne({ username: 'nobiadmin' });
    const agent = request.agent(app);
    const page = await agent.get('/admin/forgot-password').expect(200);
    await agent.post('/admin/forgot-password').send({ _csrf: csrf(page), email: admin.email }).expect(302);
    const saved = await User.findById(admin.id).select('+resetHash');
    assert.ok(saved.resetHash);
    const files = await require('node:fs/promises').readdir(path.join(__dirname, '../private-mail'));
    let raw;
    for (const file of files) {
      const message = JSON.parse(await require('node:fs/promises').readFile(path.join(__dirname, '../private-mail', file), 'utf8'));
      const match = message.text.match(/admin\/reset-password\?token=([a-f0-9]{64})/);
      if (match && crypto.createHash('sha256').update(match[1]).digest('hex') === saved.resetHash) raw = match[1];
    }
    assert.ok(raw);
    const reset = await agent.get('/admin/reset-password?token=' + raw).expect(200);
    await agent.post('/admin/reset-password').send({
      _csrf: csrf(reset), token: raw, password: 'Recovered-admin-password!', confirmPassword: 'Recovered-admin-password!'
    }).expect(302);
    await agent.get('/admin/reset-password?token=' + raw).expect(400);
  } finally {
    delete process.env.LOCAL_EMAIL_OUTBOX;
  }
});

test('customer signup and booking do not require email verification and recovery remains available', async () => {
  const agent = request.agent(app);
  const signup = await agent.get('/signup').expect(200);
  await agent.post('/signup').send({
    _csrf: csrf(signup), username: 'unverified', email: 'unverified@example.test', displayName: 'Unverified Customer',
    password: 'Unverified-password!', confirmPassword: 'Unverified-password!', terms: 'yes'
  }).expect(302);
  const user = await User.findOne({ username: 'unverified' });
  assert.equal(user.emailVerified, false);
  const booking = await agent.post(`/listings/${property.id}/book`).type('form').send({
    _csrf: csrf(await agent.get('/dashboard').expect(200)), checkIn: date(30), checkOut: date(32), guests: 1
  }).expect(302);
  assert.ok(booking.headers.location.startsWith('/bookings/'));
  const recovery = await agent.get('/forgot-password').expect(200);
  await agent.post('/forgot-password').send({ _csrf: csrf(recovery), email: user.email }).expect(302);
});
