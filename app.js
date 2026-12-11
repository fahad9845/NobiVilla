const config = require('./config');
const express = require('express');
const mongoose = require('mongoose');
const path = require('node:path');
const session = require('express-session');
const MongoStore = require('connect-mongo');
const passport = require('passport');
const LocalStrategy = require('passport-local');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const User = require('./models/user');
const { csrf } = require('./middleware');
const { today } = require('./utils/pricing');
const { publicErrorMessage } = require('./utils/request-errors');

function createApp(options = {}) {
  const app = express();
  app.locals.voiceLive = require('./utils/voice-live').createLiveService();
  app.disable('x-powered-by');
  if (config.production) app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS || 1));
  app.engine('ejs', require('ejs-mate'));
  app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, 'views'));
  app.use(helmet({ contentSecurityPolicy: { directives: {
    defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'"], imgSrc: ["'self'", 'data:', 'https:'],
    connectSrc: ["'self'", 'ws:', 'wss:'],
    objectSrc: ["'none'"], frameAncestors: ["'none'"], upgradeInsecureRequests: config.production ? [] : null
  } } }));
  app.use(express.static(path.join(__dirname, 'public'), { maxAge: config.production ? '1d' : 0 }));
  app.use(express.urlencoded({ extended: true, limit: '64kb' })); app.use(express.json({ limit: '64kb' }));
  app.use(require('method-override')('_method', { methods: ['POST'] }));
  // Bind sessions to the already connected application database. Test runners and
  // local bootstrap commands may select that connection after config is loaded.
  const store = options.store || MongoStore.create({ client: mongoose.connection.getClient(), dbName: mongoose.connection.name, crypto: { secret: config.secret } });
  store.on('error', () => console.error('Session store unavailable.'));
  app.locals.sessionStore = store;
  app.use(session({ name: 'nobivilla.sid', store, secret: config.secret, resave: false, saveUninitialized: false, cookie: { httpOnly: true, secure: config.production, sameSite: 'lax', maxAge: 604800000 } }));
  app.use(require('connect-flash')());
  passport.use(new LocalStrategy(User.authenticate()));
  passport.serializeUser((user, done) => done(null, { id: user.id, version: user.authVersion || 0 }));
  passport.deserializeUser(async (stored, done) => {
    try {
      const user = await User.findById(stored.id);
      const sessionValid = user && (user.role === 'partner' || !user.suspended) && (user.authVersion || 0) === stored.version;
      done(null, sessionValid ? user : false);
    } catch (err) { done(err); }
  });
  app.use(passport.initialize()); app.use(passport.session());
  app.use((req, res, next) => {
    Object.assign(res.locals, { currUser: req.user, success: req.flash('success'), error: req.flash('error'), title: 'NobiVilla · Find your next stay', csrfToken: '', config, portalFeatures: config.portals, today: today(),
      currentPath: req.path,
      emailConfigured: require('./utils/notify').emailConfigured(),
      money: value => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(value || 0),
      date: value => value ? new Date(value).toISOString().slice(0, 10) : '', query: req.query });
    next();
  });
  app.use(async (req,res,next) => {
    res.locals.platform = await require('./models/settings').findById('platform').lean() || {};
    res.locals.unread = req.user ? await require('./models/notification').countDocuments({user:req.user._id,read:false}) : 0;
    next();
  });
  app.use(csrf);
  app.use((req, res, next) => {
    const pathname = req.path.toLowerCase();
    const portal = pathname.match(/^\/(owner|admin|host)(?:\/|$)/)?.[1];
    const hostApplication = pathname === '/become-host' || pathname.startsWith('/become-host/');
    const listingManagement =
      pathname === '/listings/new' ||
      (pathname === '/listings' && req.method === 'POST') ||
      (/^\/listings\/[^/]+\/edit$/.test(pathname) && req.method === 'GET') ||
      (/^\/listings\/[^/]+$/.test(pathname) && ['PUT', 'PATCH', 'DELETE'].includes(req.method));
    const administratorListingManagement = listingManagement && req.user?.role === 'admin';
    const disabled =
      (portal && !config.portals[portal]) ||
      (hostApplication || (listingManagement && !administratorListingManagement));
    if (!disabled) return next();
    res.set('Cache-Control', 'no-store');
    return res.status(404).render('error', { err: { message: 'Page not found.' } });
  });
  app.use((req,res,next)=>{
    if(req.user?.mustChangePassword && !['/logout','/profile/password'].includes(req.path) && !(req.method==='GET'&&req.path==='/profile'))return res.redirect('/profile');
    next();
  });
  const authLimiter = rateLimit({ windowMs: 15 * 60000, limit: options.test ? 1000 : 30, standardHeaders: 'draft-7', legacyHeaders: false, message: 'Too many attempts. Try again in 15 minutes.' });
  app.use(['/login', '/partner/login', '/partner/register', '/admin/login', '/signup', '/admin/reset-password', '/admin/security', '/admin/email-settings', '/admin/forgot-password', '/partner/forgot-password', '/partner/reset-password', '/forgot-password', '/reset-password', '/resend-verification', '/verify-email'], authLimiter);
  app.use(rateLimit({ windowMs: 60000, limit: options.test ? 5000 : 240, standardHeaders: 'draft-7', legacyHeaders: false }));
  app.get('/health', (req, res) => res.status(mongoose.connection.readyState === 1 ? 200 : 503).json({ status: mongoose.connection.readyState === 1 ? 'ok' : 'unavailable' }));
  app.get('/', (req, res) => res.redirect('/listings'));
  app.use('/listings/:id/book', require('./routes/booking'));
  app.use('/listings/:id/reviews', require('./routes/review'));
  app.use('/listings', require('./routes/listing'));
  app.use('/', require('./routes/owner-tools'));
  app.use('/', require('./routes/partners'));
  app.use('/', require('./routes/portals'));
  app.use('/', require('./routes/user'));
  app.use('/planner', require('./routes/planner'));
  app.use('/', require('./routes/dashboard'));
  app.use('/', require('./routes/voice-assistant'));
  app.use('/', require('./routes/pages'));
  app.use((req, res) => res.status(404).render('error', { err: { message: 'Page not found.' } }));
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    let status = err.statusCode || 500;
    if (err.code === 11000) status = 409;
    if (err.name === 'CastError' || err.name === 'ValidationError' || err.name === 'MulterError') status = 400;
    let message = publicErrorMessage(err, req);
    if (status >= 500) { console.error('Request failed:', err.name, err.code || ''); message = 'Something went wrong. Please try again.'; }
    if (req.get('accept') === 'application/json') return res.status(status).json({ error: message });
    res.status(status).render('error', { err: { message } });
  });
  return app;
}
async function start() {
  await mongoose.connect(config.mongoUrl, { serverSelectionTimeoutMS: 10000 });
  await require('./utils/production-guard')();
  const app = createApp();
  const server = app.listen(Number(process.env.PORT || 8080), () => console.log(`NobiVilla running at ${config.baseUrl}`));
  app.locals.voiceLive.attach(server);
  const close = () => { app.locals.voiceLive.close(); server.close(async () => { await app.locals.sessionStore.close(); await mongoose.disconnect(); process.exit(0); }); };
  process.on('SIGTERM', close); process.on('SIGINT', close);
  return server;
}
if (require.main === module) start().catch(err => {
  const detail = String(err?.message || err || '').replace(/mongodb(?:\+srv)?:\/\/\S+/gi, '[database]');
  console.error('Startup failed:', detail || 'Check MongoDB connectivity and environment configuration.');
  process.exitCode = 1;
});
module.exports = { createApp, start };
