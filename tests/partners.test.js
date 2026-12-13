const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const mongoose = require('mongoose');
const request = require('supertest');
const sharp = require('sharp');
const { MongoMemoryReplSet } = require('mongodb-memory-server');

process.env.NODE_ENV = 'test';
process.env.ENABLE_ADMIN_PORTAL = 'true';
process.env.SESSION_SECRET = 'partner-test-session-secret-at-least-32';
process.env.MONGOMS_DOWNLOAD_DIR = path.join(__dirname, '../.cache/mongodb');
for (const key of ['SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASS', 'EMAIL', 'EMAIL_PASS', 'MAIL_FROM_EMAIL']) process.env[key] = '';

const User = require('../models/user');
const PartnerApplication = require('../models/partner-application');
const Listing = require('../models/listing');
const Booking = require('../models/booking');
const Notification = require('../models/notification');

let mongo;
let app;
let server;
let partner;
let partnerToken;
let admin;
let adminToken;
let property;
const password = 'Partner-test-password!';
const csrf = response => {
  const match = response.text.match(/name="csrf-token" content="([^"]+)"/);
  assert.ok(match, response.text.slice(0, 300));
  return match[1];
};
const date = days => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
const application = overrides => ({
  fullName: 'Mira Sharma',
  username: 'mira_partner',
  email: 'mira@example.test',
  phone: '+91 98765 43210',
  password,
  confirmPassword: password,
  businessName: 'Mira Villas',
  businessType: 'Villa',
  applicantRole: 'Villa Owner',
  propertyLocation: 'Kasauli',
  city: 'Kasauli',
  state: 'Himachal Pradesh',
  businessAddress: '12 Orchard Road, Kasauli',
  propertyCount: 2,
  businessDescription: 'A small collection of thoughtfully managed mountain villas.',
  website: 'https://example.test',
  authorized: 'yes',
  ...overrides
});

async function login(agent, route, username, destination) {
  const token = csrf(await agent.get(route).expect(200));
  await agent.post(route).type('form').send({ _csrf: token, username, password }).expect(302);
  return csrf(await agent.get(destination).expect(200));
}

before(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: '7.0.14' } });
  process.env.MONGODB_URI = mongo.getUri('partner_tests');
  await mongoose.connect(process.env.MONGODB_URI);
  app = require('../app').createApp({ test: true });
  server = app.listen(0, '127.0.0.1');
  await Promise.all(Object.values(mongoose.models).map(model => model.init()));
  await User.register(new User({ username: 'admin', email: 'admin@example.test', role: 'admin' }), password);
  await User.register(new User({ username: 'customer', email: 'customer@example.test', role: 'user' }), password);
  admin = request.agent(app);
  adminToken = await login(admin, '/admin/login', 'admin', '/admin/dashboard');
}, { timeout: 600000 });

after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  if (app) await app.locals.sessionStore.close();
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

test('partner registration creates a pending application and prevents duplicate active applications', async () => {
  partner = request.agent(app);
  const token = csrf(await partner.get('/partner/register').expect(200));
  await partner.post('/partner/register').type('form').send({ _csrf: token, ...application() }).expect(302);
  const record = await PartnerApplication.findOne({ email: 'mira@example.test' });
  assert.ok(record);
  assert.match(record.applicationId, /^NP-\d{4}-[A-F0-9]{5}$/);
  assert.equal(record.status, 'Pending Approval');
  assert.equal((await User.findById(record.user)).role, 'partner');

  await request(app).get('/partner/application-status').expect(302).expect('Location', '/partner/login');
  const customer = request.agent(app);
  await login(customer, '/login', 'customer', '/dashboard');
  await customer.get('/partner/application-status').expect(403);
  const pendingLogin = request.agent(app);
  await login(pendingLogin, '/partner/login', 'mira_partner', '/partner/application-status');
  await partner.get('/partner/status').expect(200);
  await partner.get('/partner/dashboard').expect(302).expect('Location', '/partner/application-status');
  await partner.get('/partner/properties/new').expect(302).expect('Location', '/partner/application-status');

  const duplicate = request.agent(app);
  const duplicateToken = csrf(await duplicate.get('/partner/register').expect(200));
  await duplicate.post('/partner/register').type('form').send({ _csrf: duplicateToken, ...application({ username: 'other_partner' }) }).expect(409);
});

test('application tracking reflects administrator review, changes and resubmission', async () => {
  const record = await PartnerApplication.findOne({ email: 'mira@example.test' });
  await admin.post(`/admin/partner-requests/${record.id}`).type('form').send({
    _csrf: adminToken,
    action: 'under review',
    reason: 'We are reviewing the business information.'
  }).expect(302);
  assert.equal((await PartnerApplication.findById(record.id)).status, 'Under Review');
  const statusPage = await partner.get('/partner/application-status').expect(200);
  assert.match(statusPage.text, /Under Review/);
  assert.match(statusPage.text, /APPLICATION ACTIVITY/);

  await admin.post(`/admin/partner-requests/${record.id}`).type('form').send({
    _csrf: adminToken,
    action: 'changes requested',
    reason: 'Please add a verified business address.'
  }).expect(302);
  const editToken = csrf(await partner.get('/partner/application/edit').expect(200));
  await partner.post('/partner/application/edit').type('form').send({
    _csrf: editToken,
    ...application({ businessAddress: '12 Orchard Road, Kasauli, Himachal Pradesh' })
  }).expect(302);
  const updated = await PartnerApplication.findById(record.id);
  assert.equal(updated.status, 'Pending Approval');
  assert.ok(updated.activity.some(item => item.status === 'Pending Approval' && item.message === 'Application updated and resubmitted.'));
  const statusData = await partner.get('/partner/application-status/data').expect(200);
  assert.equal(statusData.body.applicationId, updated.applicationId);
  assert.equal(statusData.body.status, 'Pending Approval');
  assert.ok(statusData.body.activity.every(item => item.at));
  assert.match((await partner.get('/partner/application-status')).text, /Pending Approval/);

  await admin.post(`/admin/partner-requests/${record.id}`).type('form').send({
    _csrf: adminToken,
    action: 'under review'
  }).expect(302);
});

test('administrator approves the application and partner access is unlocked', async () => {
  const record = await PartnerApplication.findOne({ email: 'mira@example.test' });
  await admin.post(`/admin/partner-requests/${record.id}`).type('form').send({ _csrf: adminToken, action: 'approve' }).expect(302);
  assert.equal((await PartnerApplication.findById(record.id)).status, 'Approved');
  await partner.get('/partner/dashboard').expect(200);

  const loginAgent = request.agent(app);
  await login(loginAgent, '/partner/login', 'mira_partner', '/partner/dashboard');
  await loginAgent.get('/partner/dashboard').expect(200);
  partnerToken = csrf(await loginAgent.get('/partner/dashboard').expect(200));
  partner = loginAgent;
});

test('partner property submission stays hidden until administrator approval', async () => {
  const png = await sharp({ create: { width: 30, height: 20, channels: 3, background: '#f0eadf' } }).png().toBuffer();
  const fields = {
    'listing[title]': 'Kasauli Cedar Villa',
    'listing[description]': 'A quiet cedar villa with sweeping mountain views.',
    'listing[category]': 'Mountains',
    'listing[price]': '3200',
    'listing[address]': '18 Orchard Road',
    'listing[location]': 'Kasauli',
    'listing[state]': 'Himachal Pradesh',
    'listing[country]': 'India',
    'listing[guests]': '4',
    'listing[bedrooms]': '2',
    'listing[bathrooms]': '2',
    'listing[beds]': '2',
    'listing[checkInTime]': '14:00',
    'listing[checkOutTime]': '11:00',
    'listing[houseRules]': 'No smoking indoors.',
    'listing[cancellationPolicy]': 'Free cancellation up to 48 hours before check-in.'
  };
  let upload = partner.post('/partner/properties/new').field('_csrf', partnerToken).field('intent', 'submit');
  for (const [key, value] of Object.entries(fields)) upload = upload.field(key, value);
  await upload.attach('image', png, { filename: 'villa.png', contentType: 'image/png' }).expect(302);
  property = await Listing.findOne({ title: 'Kasauli Cedar Villa' });
  assert.equal(property.status, 'pending');
  assert.equal(property.owner.toString(), (await User.findOne({ username: 'mira_partner' })).id);
  await request(app).get(`/listings/${property.id}`).expect(404);
  await partner.get(`/partner/properties/${property.id}/preview`).expect(200);

  await admin.get('/admin/partner-property-requests').expect(200);
  await admin.post(`/admin/partner-property-requests/${property.id}`).type('form').send({
    _csrf: adminToken,
    action: 'under review',
    reason: 'Property details are being verified.'
  }).expect(302);
  assert.equal((await Listing.findById(property.id)).status, 'under review');
  assert.ok((await Listing.findById(property.id)).moderationActivity.some(item => item.status === 'Under Review'));
  await admin.post(`/admin/partner-property-requests/${property.id}`).type('form').send({ _csrf: adminToken, action: 'approve' }).expect(302);
  assert.equal((await Listing.findById(property.id)).status, 'approved');
  await request(app).get(`/listings/${property.id}`).expect(200);
});

test('customer booking appears only in the owning partner dashboard', async () => {
  const customer = request.agent(app);
  await login(customer, '/login', 'customer', '/dashboard');
  const customerToken = csrf(await customer.get('/dashboard').expect(200));
  await customer.post(`/listings/${property.id}/book`).type('form').send({
    _csrf: customerToken,
    checkIn: date(20),
    checkOut: date(22),
    guests: 2
  }).expect(302);
  const booking = await Booking.findOne({ listing: property._id });
  assert.equal(booking.host.toString(), property.owner.toString());
  const dashboard = await partner.get('/partner/dashboard?section=bookings').expect(200);
  assert.match(dashboard.text, new RegExp(booking.reference));
  assert.match(dashboard.text, /customer@example\.test/);
  assert.match(dashboard.text, /Pending Confirmation/);
  await customer.post(`/partner/bookings/${booking.id}/approve`).type('form').send({ _csrf: customerToken }).expect(403);
  await customer.get('/manage-booking').expect(200);
  const tracker = await customer.get('/manage-booking').expect(200);
  assert.match(tracker.text, /Booking ID from your confirmation|Enter your Booking ID/);
  await customer.post('/manage-booking').type('form').send({ _csrf: customerToken, reference: booking.reference }).expect(302)
    .expect('Location', `/manage-booking?reference=${encodeURIComponent(booking.reference)}`);
  const customerTracker = await customer.get(`/manage-booking?reference=${encodeURIComponent(booking.reference)}`).expect(200);
  assert.match(customerTracker.text, /Booking Requested/);
  assert.match(customerTracker.text, /Pending Confirmation/);
  await partner.post(`/partner/bookings/${booking.id}/approve`).type('form').send({ _csrf: partnerToken }).expect(302);
  assert.equal((await Booking.findById(booking.id)).status, 'confirmed');
  assert.match((await customer.get(`/manage-booking?reference=${encodeURIComponent(booking.reference)}`).expect(200)).text, /Confirmed/);

  const otherPartner = request.agent(app);
  const otherToken = csrf(await otherPartner.get('/partner/register').expect(200));
  await otherPartner.post('/partner/register').type('form').send({
    _csrf: otherToken,
    ...application({
      fullName: 'Arun Patel',
      username: 'arun_partner',
      email: 'arun@example.test',
      businessName: 'Arun Retreats'
    })
  }).expect(302);
  const otherApplication = await PartnerApplication.findOne({ email: 'arun@example.test' });
  await admin.post(`/admin/partner-requests/${otherApplication.id}`).type('form').send({ _csrf: adminToken, action: 'approve' }).expect(302);
  await login(otherPartner, '/partner/login', 'arun_partner', '/partner/dashboard');
  await otherPartner.get(`/partner/properties/${property.id}/edit`).expect(404);
  await otherPartner.get('/partner/dashboard?section=bookings').expect(200).then(response => assert.doesNotMatch(response.text, new RegExp(booking.reference)));
  const otherDashboardToken = csrf(await otherPartner.get('/partner/dashboard').expect(200));
  await otherPartner.post(`/partner/bookings/${booking.id}/cancel`).type('form')
    .send({ _csrf: otherDashboardToken, reason: 'Unauthorized partner attempt' }).expect(404);

  const rejectedResponse = await customer.post(`/listings/${property.id}/book`).type('form').send({
    _csrf: customerToken, checkIn: date(25), checkOut: date(27), guests: 2
  }).expect(302);
  const rejectedId = rejectedResponse.headers.location.split('/').pop();
  const rejected = await Booking.findById(rejectedId);
  const partnerDashboardToken = csrf(await partner.get('/partner/dashboard?section=bookings').expect(200));
  await partner.post(`/partner/bookings/${rejectedId}/reject`).type('form')
    .send({ _csrf: partnerDashboardToken }).expect(400);
  await partner.post(`/partner/bookings/${rejectedId}/reject`).type('form')
    .send({ _csrf: partnerDashboardToken, reason: 'Property maintenance is scheduled.' }).expect(302);
  assert.equal((await Booking.findById(rejectedId)).status, 'rejected');
  assert.match((await customer.get(`/bookings/${rejectedId}`).expect(200)).text, /Property maintenance is scheduled/);

  const cancelResponse = await customer.post(`/listings/${property.id}/book`).type('form').send({
    _csrf: customerToken, checkIn: date(30), checkOut: date(32), guests: 2
  }).expect(302);
  const cancelId = cancelResponse.headers.location.split('/').pop();
  const cancelBooking = await Booking.findById(cancelId);
  await partner.post(`/partner/bookings/${cancelId}/approve`).type('form')
    .send({ _csrf: partnerDashboardToken }).expect(302);
  await customer.post(`/bookings/${cancelId}/cancel`).type('form').send({
    _csrf: customerToken, reason: 'Our travel plans changed.'
  }).expect(302);
  await customer.post(`/bookings/${cancelId}/cancel`).type('form').send({
    _csrf: customerToken, reason: 'Retry of the same cancellation.'
  }).expect(302);
  const cancelled = await Booking.findById(cancelId);
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.history.filter(event => event.status === 'cancelled').length, 1);
  assert.ok(cancelled.history.some(event => event.reason === 'Our travel plans changed.'));
  assert.equal((await Listing.findById(property.id)).reservations.some(item => item.booking.equals(cancelBooking._id)), false);
  assert.ok(await Notification.exists({ user: property.owner, eventKey: `cancel-host-${cancelId}` }));
});

test('rejected and suspended partners cannot access protected property management', async () => {
  const rejectedAgent = request.agent(app);
  const rejectedToken = csrf(await rejectedAgent.get('/partner/register').expect(200));
  await rejectedAgent.post('/partner/register').type('form').send({
    _csrf: rejectedToken,
    ...application({
      fullName: 'Nina Rao',
      username: 'nina_partner',
      email: 'nina@example.test',
      businessName: 'Nina Stays'
    })
  }).expect(302);
  const rejectedApplication = await PartnerApplication.findOne({ email: 'nina@example.test' });
  await admin.post(`/admin/partner-requests/${rejectedApplication.id}`).type('form').send({
    _csrf: adminToken,
    action: 'reject',
    reason: 'Please provide a verified business registration.'
  }).expect(302);
  await login(rejectedAgent, '/partner/login', 'nina_partner', '/partner/status');
  await rejectedAgent.get('/partner/status').expect(200).then(response => {
    assert.match(response.text, /Please provide a verified business registration/);
  });
  await rejectedAgent.get('/partner/dashboard').expect(302).expect('Location', '/partner/application-status');

  const applicationRecord = await PartnerApplication.findOne({ email: 'mira@example.test' });
  await admin.post(`/admin/partners/${applicationRecord.id}`).type('form').send({
    _csrf: adminToken,
    action: 'suspend',
    reason: 'Account review'
  }).expect(302);
  await partner.get('/partner/dashboard').expect(302);
  await login(partner, '/partner/login', 'mira_partner', '/partner/application-status');
  await partner.get('/partner/application-status').expect(200).then(response => {
    assert.match(response.text, /Suspended/);
    assert.match(response.text, /currently suspended/);
  });
  await admin.post(`/admin/partners/${applicationRecord.id}`).type('form').send({
    _csrf: adminToken,
    action: 'reactivate'
  }).expect(302);
  await login(partner, '/partner/login', 'mira_partner', '/partner/dashboard');
  await partner.get('/partner/dashboard').expect(200);
});

test('partner portal is responsive and readable in light and dark modes', { timeout: 60000 }, async t => {
  if (process.env.BROWSER_TESTS !== 'true') {
    t.skip('Set BROWSER_TESTS=true after installing Playwright Chromium.');
    return;
  }
  const { chromium } = require('@playwright/test');
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const base = `http://127.0.0.1:${server.address().port}`;
    await page.goto(`${base}/partner`);
    await page.evaluate(() => localStorage.setItem('nv-theme', 'light'));
    await page.reload();
    assert.match(await page.locator('h1').textContent(), /Your Property\. New Possibilities\./);
    assert.ok(await page.getByRole('link', { name: 'Track Application' }).first().isVisible());
    assert.equal(await page.locator('.partner-public').evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(250, 243, 233)');
    assert.equal(await page.locator('.partner-hero h1').evaluate(element => getComputedStyle(element).color), 'rgb(20, 43, 69)');
    assert.equal(await page.locator('.partner-hero-description').evaluate(element => getComputedStyle(element).color), 'rgb(71, 85, 105)');
    assert.equal(await page.locator('.partner-hero-card').evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(8, 107, 117)');
    assert.equal(await page.locator('.partner-steps article').first().evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(255, 255, 255)');
    assert.equal(await page.locator('.partner-hero .button').nth(0).evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(233, 79, 55)');
    assert.equal(await page.locator('.partner-hero .button').nth(1).evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(8, 126, 139)');
    assert.equal(await page.locator('.partner-hero .button').nth(2).evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(8, 126, 139)');
    await page.locator('.theme-toggle').click();
    assert.equal(await page.locator('.partner-public').evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(15, 23, 42)');
    assert.equal(await page.locator('.partner-hero h1').evaluate(element => getComputedStyle(element).color), 'rgb(248, 250, 252)');
    assert.equal(await page.locator('.partner-steps article').first().evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(30, 41, 59)');
    await page.locator('.theme-toggle').click();
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    assert.equal(await page.locator('.partner-hero').evaluate(element => getComputedStyle(element).display), 'grid');

    await page.goto(`${base}/partner/register`);
    assert.ok(await page.locator('[data-register-step="1"]').isVisible());
    assert.equal(await page.locator('[data-register-step="2"]').isVisible(), false);
    await page.locator('[name="fullName"]').fill('Browser Partner');
    await page.locator('[name="phone"]').fill('+91 98765 43210');
    await page.locator('[data-register-next]').click();
    assert.equal(await page.locator('[data-register-step="1"]').isVisible(), false);
    assert.ok(await page.locator('[data-register-step="2"]').isVisible());
    await page.locator('[name="businessName"]').fill('Browser Partner Villas');
    await page.locator('[name="businessType"]').selectOption('Villa');
    await page.locator('[name="applicantRole"]').selectOption('Villa Owner');
    await page.locator('[name="propertyLocation"]').fill('Panchgani');
    await page.locator('[name="city"]').fill('Panchgani');
    await page.locator('[name="state"]').fill('Maharashtra');
    await page.locator('[name="businessAddress"]').fill('10 Hillside Road, Panchgani');
    await page.locator('[name="propertyCount"]').fill('1');
    await page.locator('[name="businessDescription"]').fill('A small collection of managed hillside villas.');
    await page.locator('[data-register-next]').click();
    await page.locator('[name="username"]').fill('browser_partner');
    await page.locator('[name="email"]').fill('browser.partner@example.test');
    await page.locator('[name="password"]').fill(password);
    await page.locator('[name="confirmPassword"]').fill(password);
    await page.locator('[data-register-next]').click();
    await page.locator('[name="authorized"]').check();
    await page.getByRole('button', { name: 'Submit application' }).click();
    await page.waitForURL(/\/partner\/application-status$/);
    assert.match(await page.locator('.status-pill').textContent(), /Pending Approval/);

    await page.goto(`${base}/partner/login`);
    await page.locator('[name="username"]').fill('mira_partner');
    await page.locator('[name="password"]').fill(password);
    await page.getByRole('button', { name: 'Sign In' }).click();
    await page.waitForURL(`${base}/partner/dashboard`);
    await page.goto(`${base}/partner/application-status`);
    assert.ok(await page.locator('.application-tracker').isVisible());
    await page.locator('.theme-toggle').click();
    assert.ok(await page.locator('html').evaluate(element => element.classList.contains('dark')));
    assert.equal(await page.locator('.status-pill').evaluate(element => getComputedStyle(element).color), 'rgb(223, 244, 231)');

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${base}/partner/application-status`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    assert.ok(await page.locator('.application-tracker').isVisible());
    await page.goto(`${base}/partner/dashboard`);
    assert.ok(await page.locator('.portal-sidebar').isVisible() === false);
    await page.locator('.mobile-toggle').click();
    assert.ok(await page.locator('.portal-sidebar').isVisible());
  } finally {
    await browser.close();
  }
});

test('administrator can add and edit a villa with multipart images, remove/add images, and see updates publicly', async () => {
  const pngA = await sharp({ create: { width: 32, height: 32, channels: 3, background: { r: 20, g: 120, b: 80 } } }).png().toBuffer();
  const pngB = await sharp({ create: { width: 32, height: 32, channels: 3, background: { r: 80, g: 40, b: 140 } } }).png().toBuffer();
  const pngC = await sharp({ create: { width: 32, height: 32, channels: 3, background: { r: 200, g: 90, b: 30 } } }).png().toBuffer();

  const newPage = await admin.get('/admin/villas/new').expect(200);
  const newCsrf = csrf(newPage);
  await admin.post('/admin/villas/new')
    .field('_csrf', newCsrf)
    .field('listing[title]', 'Admin Crest Villa')
    .field('listing[description]', 'A serene hillside villa managed by NobiVilla administrators.')
    .field('listing[category]', 'Mountains')
    .field('listing[price]', '9500')
    .field('listing[location]', 'Manali')
    .field('listing[address]', '14 Pine Lane')
    .field('listing[state]', 'Himachal Pradesh')
    .field('listing[country]', 'India')
    .field('listing[guests]', '6')
    .field('listing[bedrooms]', '3')
    .field('listing[bathrooms]', '2')
    .field('listing[beds]', '3')
    .field('listing[cleaningFee]', '500')
    .field('listing[additionalCharges]', '0')
    .field('listing[discountPercent]', '10')
    .field('listing[amenities]', 'Wi-Fi')
    .field('listing[houseRules]', 'No smoking indoors.')
    .field('listing[cancellationPolicy]', 'Flexible 48h cancellation.')
    .attach('image', pngA, 'villa-a.png')
    .attach('image', pngB, 'villa-b.png')
    .expect(302);

  const created = await Listing.findOne({ title: 'Admin Crest Villa' });
  assert.ok(created);
  assert.equal(created.images.length, 2);
  const imgAUrl = created.images[0].url;
  const imgBUrl = created.images[1].url;

  const editPage = await admin.get(`/admin/villas/${created.id}/edit`).expect(200);
  assert.match(editPage.text, /Admin Crest Villa/);
  assert.match(editPage.text, /name="existingCover"/);
  assert.match(editPage.text, /name="removeImages"/);
  const editCsrf = csrf(editPage);

  await admin.post(`/admin/villas/${created.id}`)
    .field('_csrf', editCsrf)
    .field('listing[title]', 'Admin Crest Villa Updated')
    .field('listing[description]', 'Updated serene hillside villa with mountain views and fireplace.')
    .field('listing[category]', 'Mountains')
    .field('listing[price]', '11200')
    .field('listing[location]', 'Manali')
    .field('listing[address]', '14A Upper Pine Lane')
    .field('listing[state]', 'Himachal Pradesh')
    .field('listing[country]', 'India')
    .field('listing[guests]', '8')
    .field('listing[bedrooms]', '4')
    .field('listing[bathrooms]', '3')
    .field('listing[beds]', '4')
    .field('listing[cleaningFee]', '750')
    .field('listing[additionalCharges]', '250')
    .field('listing[discountPercent]', '15')
    .field('listing[amenities]', 'Wi-Fi')
    .field('listing[amenities]', 'Parking')
    .field('listing[houseRules]', 'Quiet hours after 10 PM.')
    .field('listing[cancellationPolicy]', 'Moderate 5-day cancellation.')
    .field('removeImages', imgAUrl)
    .field('existingCover', imgBUrl)
    .attach('image', pngC, 'villa-c.png')
    .expect(302);

  const updated = await Listing.findById(created._id);
  assert.equal(updated.title, 'Admin Crest Villa Updated');
  assert.equal(updated.price, 11200);
  assert.equal(updated.guests, 8);
  assert.equal(updated.status, 'approved');
  assert.equal(updated.images.length, 2);
  assert.equal(updated.image.url, imgBUrl);
  assert.ok(!updated.images.some(img => img.url === imgAUrl));

  const homePage = await request(app).get('/listings').expect(200);
  assert.match(homePage.text, /Admin Crest Villa Updated/);
  const detailPage = await request(app).get(`/listings/${created.id}`).expect(200);
  assert.match(detailPage.text, /Admin Crest Villa Updated/);
  assert.match(detailPage.text, /Quiet hours after 10 PM/);
  const searchPage = await request(app).get('/listings?q=Crest+Villa+Updated').expect(200);
  assert.match(searchPage.text, /Admin Crest Villa Updated/);

  const listingEditPage = await admin.get(`/listings/${created.id}/edit`).expect(200);
  assert.match(listingEditPage.text, /\?_method=PUT/);
});

test('partner application tracking by application ID and email reflects admin decisions and blocks unauthorized access', async () => {
  const applicant = request.agent(app);
  const regToken = csrf(await applicant.get('/partner/register').expect(200));
  await applicant.post('/partner/register').type('form').send({
    _csrf: regToken,
    ...application({
      username: 'tara_partner',
      email: 'tara@example.test',
      fullName: 'Tara Nair',
      businessName: 'Tara Heritage Stays'
    })
  }).expect(302);

  const record = await PartnerApplication.findOne({ email: 'tara@example.test' });
  assert.ok(record);

  const tracker = request.agent(app);
  const trackToken = csrf(await tracker.get('/partner/track').expect(200));

  await tracker.post('/partner/track').type('form').send({
    _csrf: trackToken,
    applicationId: 'BAD-ID',
    email: 'tara@example.test'
  }).expect(400).then(res => {
    assert.match(res.text, /valid Application ID/i);
  });

  await tracker.post('/partner/track').type('form').send({
    _csrf: trackToken,
    applicationId: record.applicationId,
    email: 'intruder@example.test'
  }).expect(404).then(res => {
    assert.match(res.text, /No partner application matched/i);
  });

  await tracker.post('/partner/track').type('form').send({
    _csrf: trackToken,
    applicationId: record.applicationId,
    email: 'tara@example.test'
  }).expect(200).then(res => {
    assert.match(res.text, new RegExp(record.applicationId));
    assert.match(res.text, /Submitted \(Pending Approval\)/);
  });

  await admin.post(`/admin/partner-requests/${record.id}`).type('form').send({
    _csrf: adminToken,
    action: 'changes requested',
    reason: 'Upload property ownership proof.'
  }).expect(302);

  await tracker.post('/partner/track').type('form').send({
    _csrf: trackToken,
    applicationId: record.applicationId,
    email: 'tara@example.test'
  }).expect(200).then(res => {
    assert.match(res.text, /Additional Information Required/);
    assert.match(res.text, /Upload property ownership proof/);
  });

  await admin.post(`/admin/partner-requests/${record.id}`).type('form').send({
    _csrf: adminToken,
    action: 'approve',
    reason: 'Verified documents.'
  }).expect(302);

  await tracker.post('/partner/track').type('form').send({
    _csrf: trackToken,
    applicationId: record.applicationId,
    email: 'tara@example.test'
  }).expect(200).then(res => {
    assert.match(res.text, /Approved/);
    assert.match(res.text, /Verified documents/);
  });
});
