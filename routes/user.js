const router = require('express').Router();
const c = require('../controllers/users');
const crypto = require('node:crypto');
const User = require('../models/user');
const ErrorResponse = require('../utils/ExpressError');
const { isloggedIn } = require('../middleware');
const { publicErrorMessage } = require('../utils/request-errors');

async function renderCustomerReset(req, res, rawToken) {
  res.set({ 'Cache-Control': 'no-store, private', 'Referrer-Policy': 'no-referrer' });
  if (typeof rawToken !== 'string' || !/^[a-f0-9]{64}$/.test(rawToken)) {
    throw new ErrorResponse(400, 'Invalid reset link. Request a new one.');
  }
  const resetHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const eligible = await User.exists({ resetHash, resetExpires: { $gt: new Date() }, suspended: false });
  if (!eligible) throw new ErrorResponse(400, 'Reset link has expired or was already used.');
  return res.render('users/recovery', {
    recoveryPath: '/forgot-password',
    reset: true,
    token: rawToken,
    title: 'Reset password · NobiVilla'
  });
}

router.get('/signup', c.renderSignupForm);
router.post('/signup', async (req, res, next) => {
  try {
    await c.signUp(req, res, next);
  } catch (error) {
    next(error);
  }
}, (error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (req.get('accept') === 'application/json') return next(error);
  req.session.signupForm = req.body;
  req.flash('error', publicErrorMessage(error, req));
  res.redirect('/signup');
});
router.get('/login', c.renderLoginForm);
router.post('/login', c.login);
router.post('/logout', c.logout);
router.get('/profile', isloggedIn, (req, res) => res.render('users/profile', { title: 'Account settings · NobiVilla' }));
router.post('/profile', isloggedIn, c.profile);
router.post('/profile/password', isloggedIn, c.changePassword);
router.get(['/forgot-password', '/admin/forgot-password'], (req, res) => {
  res.render('users/recovery', { recoveryPath: req.path, reset: false, token: '', title: 'Password recovery · NobiVilla' });
});
router.post(['/forgot-password', '/admin/forgot-password'], c.forgot);
router.get('/reset-password', (req, res) => renderCustomerReset(req, res, req.query.token));
router.post('/reset-password', (req, res) => {
  req.params.token = req.body.token;
  return c.reset(req, res);
});
router.get('/reset-password/:token', (req, res) => renderCustomerReset(req, res, req.params.token));
router.post('/reset-password/:token', c.reset);
router.get('/verify-email/:token', c.verifyEmail);
router.post('/resend-verification', c.resendVerification);

module.exports = router;
