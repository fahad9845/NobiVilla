const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server');

process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = 'auth-repair-test-session-secret-more-than-32-chars';
process.env.MONGOMS_DOWNLOAD_DIR = path.join(__dirname, '../.cache/mongodb');
for (const key of ['OWNER_SEED_PASSWORD', 'ADMIN_SEED_PASSWORD', 'HOST_SEED_PASSWORD']) {
  process.env[key] = 'Audit-2026';
}

const User = require('../models/user');
const Listing = require('../models/listing');
const Booking = require('../models/booking');
const Application = require('../models/application');
const notify = require('../utils/notify');

let mongo, app, server, hostUser, listing;
const password = 'Repair-test-password-2026!';
const csrf = r => r.text.match(/name="csrf-token" content="([^"]+)"/)[1];
async function ownerLogin() {
  const agent = request.agent(app);
  const token = csrf(await agent.get('/owner/login'));
  await agent.post('/owner/login').send({ _csrf:token, username:'nobiowner', password:'Audit-2026' }).expect(302);
  return agent;
}
const date = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

before(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: '7.0.14' } });
  process.env.MONGODB_URI = mongo.getUri('auth_repair_test');
  await mongoose.connect(process.env.MONGODB_URI);
  await require('../scripts/seed-portals')();
  app = require('../app').createApp({ test: true });
  await Promise.all(Object.values(mongoose.models).map(m => m.init()));
  hostUser = await User.findOne({ username: 'host01' });
  listing = await Listing.create({
    title: 'Repair Test Villa',
    description: 'A verified villa for testing auth and dashboards.',
    location: 'Goa',
    country: 'India',
    price: 3500,
    guests: 4,
    status: 'approved',
    owner: hostUser._id
  });
  server = app.listen(0, '127.0.0.1');
}, { timeout: 600000 });

after(async () => {
  if (server) await new Promise(r => server.close(r));
  if (app) await app.locals.sessionStore.close();
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

test('centralized email service templates, port 465/587 config, and verification helper', async () => {
  const saved = { ...process.env };
  delete process.env.SMTP_HOST;
  delete process.env.SMTP_USER;
  delete process.env.SMTP_PASS;
  delete process.env.LOCAL_EMAIL_OUTBOX;

  assert.deepEqual(await notify.verifyEmailConfig(), { configured: false, mode: 'none', verified: false });

  process.env.LOCAL_EMAIL_OUTBOX = 'true';
  assert.deepEqual(await notify.verifyEmailConfig(), { configured: true, mode: 'local-outbox', verified: true });

  const mailDir = path.join(__dirname, '../private-mail');
  const beforeFiles = new Set(await fs.readdir(mailDir).catch(() => []));
  const sampleUser = { email: 'verify@example.test', username: 'verify_user', displayName: 'Verify User', role: 'user' };
  const sampleBooking = { id: '507f1f77bcf86cd799439011', reference: 'NV-TEST-2026', title: 'Repair Test Villa' };
  const sampleApp = { reference: 'APP-TEST-01' };

  const sentResults = await Promise.all([
    notify.sendWelcomeEmail(sampleUser),
    notify.sendVerificationEmail(sampleUser, 'http://localhost:8080/verify-email/abc'),
    notify.sendForgotPasswordEmail(sampleUser, 'http://localhost:8080/reset-password/abc'),
    notify.sendPasswordResetConfirmationEmail(sampleUser),
    notify.sendBookingRequestConfirmationEmail(sampleUser, sampleBooking),
    notify.sendBookingApprovalEmail(sampleUser, sampleBooking),
    notify.sendBookingRejectionEmail(sampleUser, sampleBooking, 'Dates unavailable'),
    notify.sendBookingCancellationEmail(sampleUser, sampleBooking, 'Guest cancelled'),
    notify.sendHostApplicationSubmissionEmail(sampleUser, sampleApp),
    notify.sendHostApplicationApprovalEmail(sampleUser, sampleApp, 'Approved'),
    notify.sendHostApplicationRejectionEmail(sampleUser, sampleApp, 'Incomplete docs'),
    notify.sendPropertyApprovalEmail(sampleUser, listing, 'Looks great'),
    notify.sendPropertyRejectionEmail(sampleUser, listing, 'Missing photos'),
    notify.sendAdministratorInvitationEmail({ ...sampleUser, role: 'admin' })
  ]);
  assert.equal(sentResults.every(Boolean), true);

  const afterFiles = await fs.readdir(mailDir);
  const created = afterFiles.filter(f => !beforeFiles.has(f));
  assert.equal(created.length, 14);
  for (const file of created) {
    const content = JSON.parse(await fs.readFile(path.join(mailDir, file), 'utf8'));
    assert.ok(content.html.includes('NobiVilla'));
    await fs.unlink(path.join(mailDir, file)).catch(() => {});
  }

  delete process.env.LOCAL_EMAIL_OUTBOX;
  const nodemailer = require('nodemailer');
  const originalCreate = nodemailer.createTransport;
  let capturedOptions, capturedMail;
  nodemailer.createTransport = opts => {
    capturedOptions = opts;
    return {
      verify: async () => true,
      sendMail: async mail => {
        capturedMail = mail;
        return { accepted: [mail.to], rejected: [] };
      }
    };
  };
  try {
    Object.assign(process.env, {
      SMTP_HOST: 'smtp.gmail.com',
      SMTP_PORT: '465',
      SMTP_USER: 'sender@example.test',
      SMTP_PASS: 'app-pass',
      MAIL_FROM_NAME: 'NobiVilla Support',
      MAIL_FROM_EMAIL: 'sender@example.test'
    });
    delete process.env.SMTP_SECURE;
    const status = await notify.verifyEmailConfig();
    assert.deepEqual(status, { configured: true, mode: 'smtp', verified: true });
    assert.equal(capturedOptions.secure, true);
    await notify.sendWelcomeEmail(sampleUser);
    assert.equal(capturedMail.from, '"NobiVilla Support" <sender@example.test>');
  } finally {
    nodemailer.createTransport = originalCreate;
    for (const k of ['SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASS', 'MAIL_FROM_NAME', 'MAIL_FROM_EMAIL', 'LOCAL_EMAIL_OUTBOX']) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
});

test('email verification workflow: signup, unverified gate, resend, single-use verify, and booking access', async () => {
  process.env.LOCAL_EMAIL_OUTBOX = 'true';
  const mailDir = path.join(__dirname, '../private-mail');
  const beforeFiles = new Set(await fs.readdir(mailDir).catch(() => []));
  try {
    const agent = request.agent(app);
    const signupPage = await agent.get('/signup').expect(200);
    const res = await agent.post('/signup').type('form').send({
      _csrf: csrf(signupPage),
      displayName: 'Verified Guest',
      username: 'verified_guest',
      email: 'verified_guest@example.test',
      phone: '+91 9876543210',
      password,
      confirmPassword: password,
      terms: 'yes'
    }).expect(302);
    assert.equal(res.headers.location, '/login');

    const user = await User.findOne({ username: 'verified_guest' }).select('+verificationHash');
    assert.equal(user.emailVerified, false);
    assert.equal(user.phone, '+91 9876543210');
    assert.ok(user.verificationHash);

    // Log in before verifying: browsing works, booking/hosting are gated
    const loginPage = await agent.get('/login').expect(200);
    await agent.post('/login').type('form').send({
      _csrf: csrf(loginPage),
      username: 'verified_guest@example.test',
      password,
      remember: 'yes'
    }).expect(302);

    await agent.get('/listings').expect(200);
    const dash = await agent.get('/dashboard').expect(200);
    assert.match(dash.text, /Verify your email address/);
    const dashToken = csrf(dash);

    const bookGate = await agent.post(`/listings/${listing.id}/book`).type('form').send({
      _csrf: dashToken,
      checkIn: date(15),
      checkOut: date(17),
      guests: 1
    }).expect(302);
    assert.equal(bookGate.headers.location, '/dashboard');

    const hostGate = await agent.post('/become-host').type('form').send({
      _csrf: dashToken,
      name: 'Verified Guest',
      email: 'verified_guest@example.test',
      phone: '9876543210',
      city: 'Goa',
      state: 'Goa',
      propertyType: 'Villa',
      reason: 'Hosting a villa',
      terms: 'yes'
    }).expect(302);
    assert.equal(hostGate.headers.location, '/dashboard');

    // Resend verification email
    await agent.post('/resend-verification').type('form').send({ _csrf: dashToken }).expect(302);
    const updatedUser = await User.findOne({ username: 'verified_guest' }).select('+verificationHash');
    assert.notEqual(updatedUser.verificationHash, user.verificationHash);

    // Find latest token in private-mail
    const files = (await fs.readdir(mailDir)).filter(f => !beforeFiles.has(f));
    let rawToken;
    for (const f of files) {
      const mail = JSON.parse(await fs.readFile(path.join(mailDir, f), 'utf8'));
      const m = mail.text.match(/verify-email\/([a-f0-9]{64})/);
      if (m && crypto.createHash('sha256').update(m[1]).digest('hex') === updatedUser.verificationHash) {
        rawToken = m[1];
      }
      await fs.unlink(path.join(mailDir, f)).catch(() => {});
    }
    assert.ok(rawToken);

    const verifyRes = await agent.get(`/verify-email/${rawToken}`).expect(302);
    assert.equal(verifyRes.headers.location, '/dashboard');
    assert.equal((await User.findById(user._id)).emailVerified, true);

    // Reuse rejected
    await agent.get(`/verify-email/${rawToken}`).expect(400);

    // Now booking succeeds + receipt download works
    const bookOk = await agent.post(`/listings/${listing.id}/book`).type('form').send({
      _csrf: dashToken,
      checkIn: date(20),
      checkOut: date(22),
      guests: 2
    }).expect(302);
    const bookingId = bookOk.headers.location.split('/').pop();
    const receiptRes = await agent.get(`/bookings/${bookingId}/receipt`).expect(200);
    assert.match(receiptRes.headers['content-disposition'], /attachment; filename="NobiVilla-Receipt-/);

    const bookingDoc = await Booking.findById(bookingId);
    const searchDash = await agent.get(`/dashboard?q=${encodeURIComponent(bookingDoc.reference)}`).expect(200);
    assert.match(searchDash.text, new RegExp(bookingDoc.reference));
  } finally {
    delete process.env.LOCAL_EMAIL_OUTBOX;
    const leftover = (await fs.readdir(mailDir).catch(() => [])).filter(f => !beforeFiles.has(f));
    for (const f of leftover) await fs.unlink(path.join(mailDir, f)).catch(() => {});
  }
});

test('host login separates approved hosts, pending applicants, and unauthorized users; owner forgot-password is scoped', async () => {
  await User.register(new User({ username: 'pending_applicant', email: 'pending_applicant@example.test', role: 'user' }), password);
  const pendingUser = await User.findOne({ username: 'pending_applicant' });
  await Application.create({
    user: pendingUser._id,
    name: 'Pending Applicant',
    email: pendingUser.email,
    phone: '9876543210',
    city: 'Goa',
    state: 'Goa',
    propertyType: 'Villa',
    reason: 'Testing host login',
    status: 'pending'
  });

  await User.register(new User({ username: 'regular_only', email: 'regular_only@example.test', role: 'user' }), password);

  // Pending applicant logs in at /host/login -> redirected to /become-host, blocked from /host/dashboard
  const applicantAgent = request.agent(app);
  const t1 = csrf(await applicantAgent.get('/host/login').expect(200));
  const loginRes = await applicantAgent.post('/host/login').type('form').send({
    _csrf: t1,
    username: 'pending_applicant',
    password
  }).expect(302);
  assert.equal(loginRes.headers.location, '/become-host');
  const dashTry = await applicantAgent.get('/host/dashboard').expect(302);
  assert.equal(dashTry.headers.location, '/become-host');

  // Regular customer without application rejected at /host/login
  const regularAgent = request.agent(app);
  const t2 = csrf(await regularAgent.get('/host/login').expect(200));
  const regRes = await regularAgent.post('/host/login').type('form').send({
    _csrf: t2,
    username: 'regular_only',
    password
  }).expect(302);
  assert.equal(regRes.headers.location, '/host/login');

  // Approved host01 accesses /host/dashboard with notifications & sections
  const hostAgent = request.agent(app);
  const t3 = csrf(await hostAgent.get('/host/login').expect(200));
  const hostLogin = await hostAgent.post('/host/login').type('form').send({
    _csrf: t3,
    username: 'host01@nobivilla.example',
    password: 'Audit-2026'
  }).expect(302);
  assert.equal(hostLogin.headers.location, '/host/dashboard');
  const hostDash = await hostAgent.get('/host/dashboard').expect(200);
  assert.match(hostDash.text, /Pending Property Approvals/);
  assert.match(hostDash.text, /Notifications/);

  // /owner/forgot-password does not issue a reset token for a non-superadmin email
  process.env.LOCAL_EMAIL_OUTBOX = 'true';
  try {
    const t4 = csrf(await regularAgent.get('/owner/forgot-password').expect(200));
    await regularAgent.post('/owner/forgot-password').type('form').send({
      _csrf: t4,
      email: 'regular_only@example.test'
    }).expect(302);
    const saved = await User.findOne({ username: 'regular_only' }).select('+resetHash');
    assert.equal(saved.resetHash, undefined);
  } finally {
    delete process.env.LOCAL_EMAIL_OUTBOX;
  }
});

test('browser UI: signup strength & show/hide icon, customer login, host dashboard, and mobile check', { timeout: 60000 }, async t => {
  if (process.env.BROWSER_TESTS !== 'true') {
    t.skip('Set BROWSER_TESTS=true to run Playwright UI checks.');
    return;
  }
  const { chromium } = require('@playwright/test');
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const base = `http://127.0.0.1:${server.address().port}`;

    await page.goto(base + '/signup');
    await page.getByLabel('Full name').fill('Browser Tester');
    await page.getByLabel('Username').fill('browser_tester');
    await page.getByLabel('Email').fill('browser_tester@example.test');
    await page.getByLabel('Password', { exact: true }).fill('Short1');
    assert.match(await page.locator('[data-strength]').textContent(), /at least 10 characters/);
    await page.getByLabel('Password', { exact: true }).fill('Browser-Strong-Passphrase-2026!');
    assert.match(await page.locator('[data-strength]').textContent(), /Strong password/);
    await page.getByLabel('Confirm password').fill('Browser-Strong-Passphrase-2026!');
    await page.locator('input[name="terms"]').check();

    // Test Show/Hide password icon button
    const showButtons = page.getByRole('button', { name: 'Show password' });
    await showButtons.first().click();
    assert.equal(await page.locator('input[name="password"]').getAttribute('type'), 'text');
    await page.getByRole('button', { name: 'Hide password' }).first().click();
    assert.equal(await page.locator('input[name="password"]').getAttribute('type'), 'password');

    await page.getByRole('button', { name: 'Create account' }).click();
    await page.waitForURL('**/dashboard');
    assert.match(await page.locator('h1').textContent(), /Browser Tester/);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(base + '/login');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    assert.ok(await page.getByRole('link', { name: /Back to Homepage/ }).isVisible());

    await page.goto(base + '/owner/login');
    await page.locator('input[name="username"]').fill('nobiowner');
    await page.locator('input[name="password"]').fill('wrong-password');
    await page.locator('button.primary').click();
    await page.waitForSelector('.notice.error .dismiss');
    const dismiss = await page.locator('.notice.error .dismiss').boundingBox();
    const alert = await page.locator('.notice.error').boundingBox();
    assert.ok(dismiss.width <= 26 && dismiss.height <= 26);
    assert.ok(alert.x + alert.width - dismiss.x - dismiss.width <= 10);
    await page.locator('.notice.error .dismiss').click();
    assert.equal(await page.locator('.notice.error').count(), 0);

    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    await browser.close();
  }
});

test('owner tools authorize access, revoke other sessions, protect email and record local diagnostics', async () => {
  const agent = await ownerLogin(), other = await ownerLogin();
  const page = await agent.get('/owner/security').expect(200), token = csrf(page);
  assert.match(page.text, /Active sessions/);
  await request(app).get('/owner/security').expect(302);
  const customer = request.agent(app);
  const login = csrf(await customer.get('/login'));
  await customer.post('/login').send({_csrf:login,username:'regular_only',password}).expect(302);
  await customer.get('/owner/email-settings').expect(403);
  await agent.post('/owner/security').send({_csrf:token,action:'others',currentPassword:'wrong'}).expect(403);
  await agent.post('/owner/security').send({_csrf:token,action:'others',currentPassword:'Audit-2026'}).expect(302);
  await other.get('/owner/dashboard').expect(302);
  await agent.get('/owner/dashboard').expect(200);
  await agent.post('/owner/action/profile/self').send({_csrf:token,email:'attacker@example.test'}).expect(400);
  await agent.post('/profile').send({_csrf:token,email:'attacker@example.test',displayName:'Owner',bio:''}).expect(400);
  process.env.LOCAL_EMAIL_OUTBOX = 'true';
  try {
    await agent.post('/owner/email-settings').send({_csrf:token,action:'verify'}).expect(302);
    const page = await agent.get('/owner/email-settings').expect(200);
    assert.match(page.text, /Local Outbox/);
    await agent.post('/owner/email-settings').send({_csrf:token,action:'send',recipient:'attacker@example.test',currentPassword:'Audit-2026'}).expect(400);
  } finally { delete process.env.LOCAL_EMAIL_OUTBOX; }
  for (const route of ['administrators','hosts','host-applications','properties','property-approvals','customers','bookings','payments','revenue','commission','offers','reports','complaints','suspicious-activity','notifications','activity-logs','profile','settings','change-password']) {
    const result = await agent.get('/owner/' + route).expect(302);
    await agent.get(result.headers.location).expect(200);
  }
  await agent.get('/owner/dashboard?section=bookings&from=invalid').expect(400);
  await agent.get('/owner/dashboard?section=customers&status=active').expect(200);
  const exported = await agent.get('/owner/bookings/export').expect(200);
  assert.match(exported.headers['content-disposition'],/attachment/);
  assert.match(exported.text,/Booking ID/);
  await agent.post('/owner/platform-details').send({_csrf:token,name:'NobiVilla test',logo:'',contactEmail:'support@example.test',supportInfo:'Contact our test support team.',bookingPolicy:'Test additional booking terms.',cancellationPolicy:'Test additional cancellation terms.'}).expect(302);
  assert.match((await agent.get('/terms')).text,/Test additional booking terms/);
  assert.match((await agent.get('/cancellation')).text,/Test additional cancellation terms/);
  await require('../models/settings').deleteOne({_id:'platform'});
  await agent.post('/owner/email-settings').send({_csrf:token,action:'preferences'}).expect(302);
  assert.equal((await User.findOne({username:'nobiowner'})).optionalEmails,false);
});

test('coupon eligibility and concurrency-safe usage limits are enforced at confirmation', async () => {
  const owner = await ownerLogin();
  const token = csrf(await owner.get('/owner/coupons').expect(200));
  await owner.post('/owner/coupons').send({_csrf:token,action:'create',code:'SAVE10',kind:'percentage',amount:10,minimum:100,starts:date(-1),ends:date(90),limit:1}).expect(302);
  const guest = request.agent(app);
  const login = csrf(await guest.get('/login'));
  await guest.post('/login').send({_csrf:login,username:'regular_only',password}).expect(302);
  const guestToken = csrf(await guest.get('/dashboard'));
  const ids = [];
  for (const day of [60,65]) {
    const response = await guest.post(`/listings/${listing.id}/book`).send({_csrf:guestToken,checkIn:date(day),checkOut:date(day+1),guests:1,couponCode:'save10'}).expect(302);
    const id = response.headers.location.split('/').pop(); ids.push(id);
    const booking = await Booking.findById(id);
    assert.equal(booking.pricing.couponDiscount,350);
    assert.equal(booking.pricing.total,3150);
    await guest.post(`/bookings/${id}/confirm`).send({_csrf:guestToken}).expect(302);
  }
  const results = await Promise.all(ids.map(id=>owner.post(`/owner/action/bookings/${id}`).send({_csrf:token,action:'approve',reason:'Coupon concurrency test'})));
  assert.deepEqual(results.map(r=>r.status).sort(),[302,400]);
  assert.equal((await require('../models/offer').findOne({code:'SAVE10'})).used,1);
  assert.equal(await Booking.countDocuments({_id:{$in:ids},status:'confirmed'}),1);
  await guest.post(`/listings/${listing.id}/book`).send({_csrf:guestToken,checkIn:date(70),checkOut:date(71),guests:1,couponCode:'SAVE10'}).expect(400);
});

test('owner recovery requires verified email; dedicated token route consumes once and revokes sessions', async () => {
  process.env.LOCAL_EMAIL_OUTBOX = 'true';
  const directory = path.join(__dirname, '../private-mail');
  const beforeFiles = new Set(await fs.readdir(directory));
  try {
    const owner = await User.findOne({username:'nobiowner'});
    const agent = request.agent(app);
    const token = csrf(await agent.get('/owner/forgot-password'));
    await agent.post('/owner/forgot-password').send({_csrf:token,email:owner.email}).expect(302);
    assert.equal((await User.findById(owner.id).select('+resetHash')).resetHash, undefined);
    assert.match((await agent.get('/owner/forgot-password')).text, /If an eligible account exists, a password reset link will be sent to the registered email address/);
    await User.updateOne({_id:owner._id},{$set:{emailVerified:true}});
    const session = await ownerLogin();
    await agent.post('/owner/forgot-password').send({_csrf:token,email:owner.email}).expect(302);
    const saved = await User.findById(owner.id).select('+resetHash');
    let raw;
    for (const file of (await fs.readdir(directory)).filter(f=>!beforeFiles.has(f))) {
      const email = JSON.parse(await fs.readFile(path.join(directory,file),'utf8'));
      const match = email.text.match(/owner\/reset-password\?token=([a-f0-9]{64})/);
      if (match && crypto.createHash('sha256').update(match[1]).digest('hex') === saved.resetHash) raw = match[1];
    }
    assert.ok(raw);
    const resetPage = await agent.get('/owner/reset-password?token='+raw).expect(200);
    assert.match(resetPage.text, /href="\/owner\/login"/);
    const body = {_csrf:csrf(resetPage),token:raw,password:'New-owner-passphrase-2026!',confirmPassword:'New-owner-passphrase-2026!'};
    const results = await Promise.all([agent.post('/owner/reset-password').send(body),agent.post('/owner/reset-password').send(body)]);
    assert.deepEqual(results.map(r=>r.status).sort(),[302,400]);
    await session.get('/owner/dashboard').expect(302);
    const changed = await User.findById(owner.id);
    assert.equal(Boolean((await changed.authenticate('Audit-2026')).user),false);
    assert.equal(Boolean((await changed.authenticate(body.password)).user),true);
  } finally {
    delete process.env.LOCAL_EMAIL_OUTBOX;
    for (const file of (await fs.readdir(directory)).filter(f=>!beforeFiles.has(f))) await fs.unlink(path.join(directory,file));
  }
});

test('owner recovery email changes require password and proof of the new address', async () => {
  process.env.LOCAL_EMAIL_OUTBOX='true';
  const directory=path.join(__dirname,'../private-mail');
  const beforeFiles=new Set(await fs.readdir(directory));
  try {
    const agent=request.agent(app), token=csrf(await agent.get('/owner/login'));
    await agent.post('/owner/login').send({_csrf:token,username:'nobiowner',password:'New-owner-passphrase-2026!'}).expect(302);
    const formToken=csrf(await agent.get('/owner/dashboard?section=profile'));
    const original=await User.findOne({username:'nobiowner'});
    const body={_csrf:formToken,displayName:'Owner',email:'new-owner@example.test',currentPassword:'wrong'};
    await agent.post('/owner/action/profile/self').send(body).expect(400);
    body.currentPassword='New-owner-passphrase-2026!';
    await agent.post('/owner/action/profile/self').send(body).expect(302);
    const pending=await User.findById(original.id).select('+verificationHash +pendingEmail');
    assert.equal(pending.email,original.email);
    assert.equal(pending.pendingEmail,body.email);
    let raw;
    for(const file of (await fs.readdir(directory)).filter(f=>!beforeFiles.has(f))) {
      const email=JSON.parse(await fs.readFile(path.join(directory,file),'utf8'));
      const match=email.text.match(/verify-email\/([a-f0-9]{64})/);
      if(match&&crypto.createHash('sha256').update(match[1]).digest('hex')===pending.verificationHash) raw=match[1];
    }
    assert.ok(raw);
    await request(app).get('/verify-email/'+raw).expect(302);
    await request(app).get('/verify-email/'+raw).expect(400);
    const updated=await User.findById(original.id).select('+pendingEmail');
    assert.equal(updated.email,body.email);
    assert.equal(updated.emailVerified,true);
    assert.equal(updated.pendingEmail,undefined);
    await agent.get('/owner/dashboard').expect(302);
  } finally {
    delete process.env.LOCAL_EMAIL_OUTBOX;
    for(const file of (await fs.readdir(directory)).filter(f=>!beforeFiles.has(f)))await fs.unlink(path.join(directory,file));
  }
});
