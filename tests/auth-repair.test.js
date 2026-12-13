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

test('Brevo HTTPS email delivery, verification, booking confirmation details, and failure resilience', async () => {
  const notify = require('../utils/notify');
  const savedEnv = { ...process.env };
  const originalFetch = global.fetch;
  const requests = [];
  let failSend = false;

  global.fetch = async (url, opts = {}) => {
    requests.push({ url: String(url), method: opts.method || 'GET', headers: opts.headers, body: opts.body ? JSON.parse(opts.body) : null });
    if (String(url).endsWith('/v3/account')) {
      return { ok: true, status: 200, json: async () => ({ email: 'sender@nobivilla.test' }) };
    }
    if (String(url).endsWith('/v3/smtp/email')) {
      if (failSend) return { ok: false, status: 500, json: async () => ({ message: 'Provider error' }) };
      return { ok: true, status: 201, json: async () => ({ messageId: '<msg-brevo-test-1>' }) };
    }
    return originalFetch(url, opts);
  };

  try {
    process.env.EMAIL_PROVIDER = 'brevo';
    process.env.BREVO_API_KEY = 'xkeysib-test-key';
    process.env.EMAIL_FROM = 'noreply@nobivilla.test';
    process.env.EMAIL_FROM_NAME = 'NobiVilla';
    delete process.env.LOCAL_EMAIL_OUTBOX;

    assert.equal(notify.emailConfigured(), true);
    const verified = await notify.verifyEmailConfig();
    assert.deepEqual(verified, { configured: true, mode: 'brevo', verified: true });

    const { agent: adminAgent } = await login('nobiadmin', 'admin', 'Recovered-admin-password!');
    const { agent: customerAgent } = await login('unverified', 'customer', 'Unverified-password!');
    const bookingRes = await customerAgent.post(`/listings/${property.id}/book`).type('form').send({
      _csrf: csrf(await customerAgent.get('/dashboard')),
      checkIn: date(40),
      checkOut: date(42),
      guests: 2
    }).expect(302);
    const bookingPath = bookingRes.headers.location;
    const bookingId = bookingPath.split('/').pop();

    // Admin approves booking -> Brevo email includes Booking ID, property, customer, dates, and total
    await adminAgent.post(`/admin/action/bookings/${bookingId}`).type('form').send({
      _csrf: csrf(await adminAgent.get('/admin/dashboard?section=bookings')),
      action: 'approve'
    }).expect(302);

    const requestMail = requests.find(r => r.url.endsWith('/v3/smtp/email') && r.body.subject.includes('request submitted'));
    assert.ok(requestMail);
    assert.ok(!requestMail.body.textContent.includes('is confirmed'));
    const mailCall = requests.find(r => r.url.endsWith('/v3/smtp/email') && r.body.subject.includes('booking confirmation'));
    assert.ok(mailCall);
    assert.equal(mailCall.headers['api-key'], 'xkeysib-test-key');
    assert.equal(mailCall.body.sender.email, 'noreply@nobivilla.test');
    assert.equal(mailCall.body.sender.name, 'NobiVilla');
    assert.equal(mailCall.body.to[0].email, 'unverified@example.test');
    const savedBooking = await Booking.findById(bookingId);
    assert.equal(savedBooking.status, 'confirmed');
    assert.ok(mailCall.body.textContent.includes(savedBooking.reference));
    assert.ok(mailCall.body.textContent.includes(property.title));
    assert.ok(mailCall.body.textContent.includes('Unverified Customer'));
    assert.ok(mailCall.body.textContent.includes(date(40)));
    assert.ok(mailCall.body.textContent.includes(date(42)));
    await adminAgent.get(`/bookings/${bookingId}`).expect(200);

    // Booking still succeeds and never duplicates if Brevo fails
    failSend = true;
    const bookingRes2 = await customerAgent.post(`/listings/${property.id}/book`).type('form').send({
      _csrf: csrf(await customerAgent.get('/dashboard')),
      checkIn: date(45),
      checkOut: date(47),
      guests: 1
    }).expect(302);
    const bookingPath2 = bookingRes2.headers.location;
    const bookingId2 = bookingPath2.split('/').pop();
    const approvalResponse = await adminAgent.post(`/admin/action/bookings/${bookingId2}`).type('form').send({
      _csrf: csrf(await adminAgent.get('/admin/dashboard?section=bookings')),
      action: 'approve'
    }).expect(302);
    const saved2 = await Booking.findById(bookingId2);
    assert.equal(saved2.status, 'confirmed');
    const detailPage = await adminAgent.get(approvalResponse.headers.location).expect(200);
    assert.match(detailPage.text, /confirmation email could not be sent/);
  } finally {
    global.fetch = originalFetch;
    for (const k of ['EMAIL_PROVIDER', 'BREVO_API_KEY', 'EMAIL_FROM', 'EMAIL_FROM_NAME', 'LOCAL_EMAIL_OUTBOX']) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  }
});

test('mobile bottom navigation, voice button, themes, and desktop layout across viewports', { timeout: 60000 }, async t => {
  if (process.env.BROWSER_TESTS !== 'true') {
    t.skip('Set BROWSER_TESTS=true to run viewport checks.');
    return;
  }
  const { chromium } = require('@playwright/test');
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    for (const width of [320, 360, 375, 390, 430]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${base}/listings`);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      assert.equal(overflow, false, `Horizontal overflow at ${width}px`);

      const navInfo = await page.locator('.bottom-links').evaluate(el => {
        const rect = el.getBoundingClientRect();
        const links = [...el.querySelectorAll('a')].map(a => ({
          label: a.getAttribute('aria-label'),
          text: a.textContent.trim(),
          active: a.classList.contains('active'),
          current: a.getAttribute('aria-current'),
          h: a.getBoundingClientRect().height
        }));
        return { display: getComputedStyle(el).display, height: rect.height, links };
      });
      assert.equal(navInfo.display, 'grid');
      assert.ok(navInfo.height >= 54, `Bottom nav height ${navInfo.height} < 54`);
      assert.deepEqual(navInfo.links.map(l => l.label), ['Explore', 'Wishlist', 'Trips', 'Profile']);
      assert.ok(navInfo.links.every(l => l.text === '' && l.h >= 44));
      assert.equal(navInfo.links[0].active, true);
      assert.equal(navInfo.links[0].current, 'page');

      const voiceBox = await page.locator('#nobi-voice-toggle').boundingBox();
      const navBox = await page.locator('.bottom-links').boundingBox();
      assert.equal(Math.round(voiceBox.width), 48, `Mobile voice button width ${voiceBox.width}`);
      assert.equal(Math.round(voiceBox.height), 48, `Mobile voice button height ${voiceBox.height}`);
      assert.ok(navBox.y - (voiceBox.y + voiceBox.height) >= 16, `Gap above bottom nav ${navBox.y - (voiceBox.y + voiceBox.height)} < 16`);
      const svgCheck = await page.locator('.bottom-links svg').evaluateAll(els => els.map(s => ({ w: Math.round(s.getBoundingClientRect().width), h: Math.round(s.getBoundingClientRect().height), fill: getComputedStyle(s).fill })));
      assert.ok(svgCheck.every(s => s.w === 24 && s.h === 24 && s.fill === 'none'));
      const linkLayout = await page.locator('.bottom-links a').evaluateAll(els => els.map(a => getComputedStyle(a).textDecorationLine));
      assert.ok(linkLayout.every(dec => dec === 'none'));

      // Bottom navigation stays fixed at the bottom while scrolling
      await page.evaluate(() => window.scrollTo(0, 600));
      const navAfterScroll = await page.locator('.bottom-links').boundingBox();
      assert.equal(Math.round(navAfterScroll.y + navAfterScroll.height), 844, `Bottom nav moved after scroll at ${width}px`);
    }

    // Profile page has no verification badge/resend notice and fits cleanly on mobile
    await page.setViewportSize({ width: 375, height: 812 });
    const loginPage = await page.goto(`${base}/login`);
    assert.ok(loginPage.ok());
    await page.getByLabel('Username or email').fill('unverified');
    await page.getByLabel('Password', { exact: true }).fill('Unverified-password!');
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
    await page.waitForURL('**/dashboard');
    await page.goto(`${base}/profile`);
    const profileText = await page.locator('main').innerText();
    assert.doesNotMatch(profileText, /Email unverified|Resend verification|Verify your email address/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);

    // Dark theme check on mobile
    await page.setViewportSize({ width: 375, height: 812 });
    await page.getByRole('button', { name: 'Switch to dark theme' }).click();
    assert.equal(await page.locator('html').evaluate(el => el.classList.contains('dark')), true);

    // Desktop viewports hide mobile bottom navigation and preserve 58px voice button
    for (const width of [1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${base}/listings`);
      assert.equal(await page.locator('.bottom-links').isVisible(), false, `Bottom nav visible at ${width}px`);
      const voiceBox = await page.locator('#nobi-voice-toggle').boundingBox();
      assert.equal(Math.round(voiceBox.width), 58);
    }

    // Admin login & dashboard never show mobile bottom nav
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`${base}/admin/login`);
    assert.equal(await page.locator('.bottom-links').count(), 0);

    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    await browser.close();
    await new Promise(r => server.close(r));
  }
});
