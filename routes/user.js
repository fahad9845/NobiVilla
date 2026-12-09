const router = require('express').Router();
const c = require('../controllers/users');
const { isloggedIn } = require('../middleware');

router.get('/signup', c.renderSignupForm);
router.post('/signup', c.signUp);
router.get('/login', c.renderLoginForm);
router.post('/login', c.login);
router.post('/logout', c.logout);
router.get('/profile', isloggedIn, (req, res) => res.render('users/profile', { title: 'Account settings · NobiVilla' }));
router.post('/profile', isloggedIn, c.profile);
router.post('/profile/password', isloggedIn, c.changePassword);
router.get(['/forgot-password', '/owner/forgot-password', '/admin/forgot-password', '/host/forgot-password'], (req, res) => {
  res.render('users/recovery', { recoveryPath: req.path, reset: false, token: '', title: 'Password recovery · NobiVilla' });
});
router.post(['/forgot-password', '/owner/forgot-password', '/admin/forgot-password', '/host/forgot-password'], c.forgot);
router.get('/reset-password/:token', (req, res) => res.render('users/recovery', { recoveryPath: '/forgot-password', reset: true, token: req.params.token, title: 'Reset password · NobiVilla' }));
router.post('/reset-password/:token', c.reset);
router.get('/host/login', (req, res) => res.render('users/auth', { mode: 'host/login', title: 'Host login · NobiVilla' }));
router.post('/host/login', c.login);
router.get('/verify-email/:token', c.verifyEmail);
router.post('/resend-verification', c.resendVerification);

module.exports = router;
