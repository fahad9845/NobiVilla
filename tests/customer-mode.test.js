const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server');

process.env.NODE_ENV = 'test';
for (const key of ['SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASS', 'EMAIL', 'EMAIL_PASS', 'EMAIL_FROM', 'MAIL_FROM_EMAIL']) process.env[key] = '';
process.env.ENABLE_OWNER_PORTAL = 'false';
process.env.ENABLE_ADMIN_PORTAL = 'true';
process.env.SESSION_SECRET = 'customer-mode-test-session-secret-at-least-32-chars';
process.env.MONGOMS_DOWNLOAD_DIR = path.join(__dirname, '../.cache/mongodb');

const User = require('../models/user');
const Listing = require('../models/listing');
const Booking = require('../models/booking');
const Payment = require('../models/payment');
let mongo, app, property, secondProperty, customer, secondCustomer;
const password = 'Customer-mode-test-password!';
const csrf = response => response.text.match(/name="csrf-token" content="([^"]+)"/)[1];
const date = days => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

async function signIn(username) {
  const agent = request.agent(app);
  const token = csrf(await agent.get('/login').expect(200));
  await agent.post('/login').type('form').send({ _csrf: token, username, password }).expect(302);
  return agent;
}

before(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: '7.0.14' } });
  process.env.MONGODB_URI = mongo.getUri('customer_mode_test');
  await mongoose.connect(process.env.MONGODB_URI);
  app = require('../app').createApp({ test: true });
  await Promise.all(Object.values(mongoose.models).map(model => model.init()));

  await User.register(new User({ username: 'preserved_admin', email: 'admin@example.test', role: 'admin' }), password);
  const propertyOwner = await User.register(new User({ username: 'preserved_owner', email: 'owner@example.test', role: 'user' }), password);
  customer = await User.register(new User({ username: 'customer_one', email: 'customer@example.test' }), password);
  secondCustomer = await User.register(new User({ username: 'customer_two', email: 'customer2@example.test' }), password);
  property = await Listing.create({
    title: 'Preserved approved villa',
    description: 'Existing approved property with its original image and owner.',
    price: 2400,
    location: 'Coorg',
    country: 'India',
    category: 'Farms',
    image: { url: '/images/existing-villa.webp', filename: 'existing-villa.webp' },
    images: [{ url: '/images/existing-villa.webp', filename: 'existing-villa.webp' }],
    status: 'approved',
    owner: propertyOwner._id
  });
  secondProperty = await Listing.create({
    title: 'Second preserved approved villa',
    description: 'Another approved property for repeat customer booking tests.',
    price: 1800,
    location: 'Coorg',
    country: 'India',
    category: 'Farms',
    status: 'approved',
    owner: propertyOwner._id
  });
});

after(async () => {
  if (app) await app.locals.sessionStore.close();
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

test('owner and host access are hidden while administrator access remains available', async () => {
  const publicPage = await request(app).get('/listings').expect(200);
  for (const label of ['Owner Login', 'Host Login', 'Become a Host', '/owner/login', '/host/login', '/become-host']) {
    assert.doesNotMatch(publicPage.text, new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'));
  }
  for (const url of [
    '/owner/login', '/owner/dashboard', '/owner/action/administrators/new',
    '/admin/host-applications',
    '/host/login', '/host/dashboard', '/become-host', '/become-host/documents'
  ]) await request(app).get(url).expect(404);
  await request(app).get('/listings/new').expect(404);

  const customerAgent = await signIn('customer@example.test');
  const dashboard = await customerAgent.get('/dashboard').expect(200);
  await customerAgent.post('/become-host').type('form').send({ _csrf: csrf(dashboard) }).expect(404);
  await customerAgent.post('/listings').type('form').send({ _csrf: csrf(dashboard) }).expect(404);
  await customerAgent.post(`/admin/users/${customer.id}`).type('form').send({ _csrf: csrf(dashboard), action: 'suspend' }).expect(404);

  const adminAgent = request.agent(app);
  const loginPage = await adminAgent.get('/admin/login').expect(200);
  await adminAgent.post('/admin/login').type('form').send({ _csrf: csrf(loginPage), username: 'preserved_admin', password }).expect(302);
  await adminAgent.get('/admin/dashboard').expect(200);
});

test('approved catalog and ownership data remain visible and unchanged', async () => {
  const before = await Listing.findById(property._id).lean();
  const response = await request(app).get('/listings').expect(200);
  assert.match(response.text, /Preserved approved villa/);
  await request(app).get(`/listings/${property.id}`).expect(200);
  const after = await Listing.findById(property._id).lean();
  assert.equal(after.status, 'approved');
  assert.equal(String(after.owner), String(before.owner));
  assert.deepEqual(after.image, before.image);
  assert.deepEqual(after.images, before.images);
  assert.equal(after.price, before.price);
});

test('customers submit demo bookings and manage owned bookings', async () => {
  const agent = await signIn('customer_one');
  const dashboard = await agent.get('/dashboard').expect(200);
  const payload = {
    _csrf: csrf(dashboard), checkIn: date(30), checkOut: date(32), guests: 2, total: 1
  };
  const created = await agent.post(`/listings/${property.id}/book`).set('accept', 'application/json').type('form').send(payload).expect(201);
  const duplicate = await agent.post(`/listings/${property.id}/book`).set('accept', 'application/json').type('form').send(payload).expect(200);
  assert.equal(duplicate.body.bookingId, created.body.bookingId);
  assert.match(duplicate.body.message, /already been processed/);
  assert.equal(await Booking.countDocuments({ user: customer._id, listing: property._id, checkIn: new Date(date(30)), checkOut: new Date(date(32)) }), 1);
  const secondVilla = await agent.post(`/listings/${secondProperty.id}/book`).type('form').send({
    _csrf: csrf(dashboard), checkIn: date(30), checkOut: date(32), guests: 2
  }).expect(302);
  const sameVillaLater = await agent.post(`/listings/${property.id}/book`).type('form').send({
    _csrf: csrf(dashboard), checkIn: date(35), checkOut: date(37), guests: 2
  }).expect(302);
  const id = (await Booking.findOne({ reference: created.body.bookingId })).id;
  let booking = await Booking.findById(id);
  assert.equal(booking.status, 'submitted');
  assert.equal(booking.autoConfirmEligible, false);
  assert.match(booking.reference, /^NV-\d{4}-[A-F0-9]{8}$/);
  assert.equal(await Booking.countDocuments({ user: customer._id }), 3);
  assert.equal(new Set([booking.reference, await Booking.findById(secondVilla.headers.location.split('/').pop()).then(b => b.reference), await Booking.findById(sameVillaLater.headers.location.split('/').pop()).then(b => b.reference)]).size, 3);

  const detail = await agent.get(`/bookings/${id}`).expect(200);
  assert.doesNotMatch(detail.text, /Confirm demo booking/);
  assert.match(detail.text, /Pending Confirmation/);
  assert.match(detail.text, /No real payment has been processed/);
  assert.match(detail.text, /data-copy="[^"]+"/);
  const bookingsPage = await agent.get('/bookings').expect(200);
  assert.match(bookingsPage.text, new RegExp(booking.reference));
  assert.match(await agent.get(`/bookings/${id}`).then(response => response.text), /Pending Confirmation/);

  const manage = await agent.get('/manage-booking').expect(200);
  await agent.post('/manage-booking').type('form').send({ _csrf: csrf(manage), reference: booking.reference.toLowerCase() }).expect(302).expect('Location', `/manage-booking?reference=${encodeURIComponent(booking.reference)}`);
  assert.match((await agent.get(`/manage-booking?reference=${encodeURIComponent(booking.reference)}`).expect(200)).text, /BOOKING TRACKER/);
  const otherAgent = await signIn('customer_two');
  const otherDashboard = await otherAgent.get('/dashboard').expect(200);
  await otherAgent.get(`/bookings/${id}`).expect(404);
  await otherAgent.post(`/bookings/${id}/cancel`).type('form').send({ _csrf: csrf(otherDashboard), reason: 'Not my booking' }).expect(404);

  const confirmation = await agent.get(`/bookings/${id}`).expect(200);
  await agent.get(`/bookings/${id}/receipt`).expect(200).expect('Content-Disposition', /attachment/);
  await agent.post(`/bookings/${id}/cancel`).type('form').send({ _csrf: csrf(confirmation), reason: 'Change of plans' }).expect(302);
  booking = await Booking.findById(id);
  assert.equal(booking.status, 'cancelled');
  assert.deepEqual(booking.history.map(event => event.status), ['submitted', 'cancelled']);
  assert.equal((await Listing.findById(property.id)).reservations.length, 0);
  assert.equal(await Payment.countDocuments({ booking: id }), 0);
  const reopened = await agent.post(`/listings/${property.id}/book`).type('form').send({
    _csrf: csrf(await agent.get('/dashboard').expect(200)), checkIn: date(30), checkOut: date(32), guests: 2
  }).expect(302);
  assert.notEqual(reopened.headers.location, `/bookings/${id}`);
});

test('pre-existing pending bookings are not auto-confirmed', async () => {
  const booking = await Booking.create({
    listing: property._id,
    user: customer._id,
    host: property.owner,
    title: property.title,
    location: 'Coorg, India',
    checkIn: new Date(date(40)),
    checkOut: new Date(date(42)),
    guests: 1,
    status: 'pending',
    pricing: { nights: 2, nightly: 2400, subtotal: 4800, cleaning: 0, service: 0, discount: 0, couponDiscount: 0, tax: 0, total: 4800, taxRate: 0, serviceRate: 0 }
  });
  assert.equal(booking.autoConfirmEligible, false);
  const agent = await signIn('customer_one');
  const page = await agent.get(`/bookings/${booking.id}`).expect(200);
  assert.match(page.text, /will not be automatically confirmed/);
  await agent.post(`/bookings/${booking.id}/confirm`).type('form').send({ _csrf: csrf(page) }).expect(409);
  assert.equal((await Booking.findById(booking.id)).status, 'pending');
});
