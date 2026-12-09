const crypto = require('node:crypto');
const Joi = require('joi');
const passport = require('passport');
const User = require('../models/user');
const Application = require('../models/application');
const Audit = require('../models/audit');
const { validate, signupSchema } = require('../schema');
const {
  notify,
  emailConfigured,
  localMail,
  sendWelcomeEmail,
  sendVerificationEmail,
  sendForgotPasswordEmail,
  sendPasswordResetConfirmationEmail
} = require('../utils/notify');
const config = require('../config');
const ErrorResponse = require('../utils/ExpressError');

const passwordSchema = Joi.string().min(10).max(128).required();
const emailSchema = Joi.string().trim().lowercase().email({ tlds: { allow: false } }).max(254).required();
const escapeRegex = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const findByIdentity = async identity => {
  const byUsername = await User.findOne({ username: identity });
  if (byUsername) return byUsername;
  return User.findOne({ email: new RegExp(`^${escapeRegex(identity)}$`, 'i') });
};

exports.requestRecoveryEmailChange = async (req, address) => {
  if (typeof req.body.currentPassword !== 'string' || req.body.currentPassword.length > 128 || !(await req.user.authenticate(req.body.currentPassword)).user) throw new ErrorResponse(400, 'Enter your current password to change the recovery email.');
  if (!emailConfigured()) throw new ErrorResponse(503, 'Email verification service is unavailable. Your recovery address has not changed.');
  if (await User.exists({email:address,_id:{$ne:req.user._id}})) throw new ErrorResponse(409, 'That email address is unavailable.');
  const token = crypto.randomBytes(32).toString('hex');
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  await User.updateOne({_id:req.user._id},{$set:{pendingEmail:address,verificationHash:hash,verificationExpires:new Date(Date.now()+15*60000)}});
  try { await sendVerificationEmail({username:req.user.username,email:address},`${config.baseUrl}/verify-email/${token}`); }
  catch {
    await User.updateOne({_id:req.user._id,verificationHash:hash},{$unset:{pendingEmail:1,verificationHash:1,verificationExpires:1}});
    throw new ErrorResponse(503, 'Verification delivery failed. Your recovery address has not changed.');
  }
  await Audit.create({actor:req.user._id,actorRole:req.user.role,action:'recovery email change requested',target:req.user.id});
  req.flash('success','Verify the new address using its email link. Your existing recovery address remains active until then.');
};

exports.renderSignupForm = (req, res) => res.render('users/auth', { mode: 'signup', title: 'Join NobiVilla' });
exports.renderLoginForm = (req, res) => res.render('users/auth', { mode: 'login', title: 'Welcome back · NobiVilla' });

exports.signUp = async (req, res, next) => {
  require('../utils/password-policy').confirm(req.body);
  if (req.body.terms !== 'yes') throw new ErrorResponse(400, 'Accept the Terms and Conditions.');
  const displayName = validate(Joi.string().trim().min(2).max(100).required(), req.body.displayName);
  const data = validate(signupSchema, {
    username: req.body.username,
    email: req.body.email,
    phone: typeof req.body.phone === 'string' ? req.body.phone.trim() : '',
    password: req.body.password
  });

  const existingEmail = await User.findOne({ email: new RegExp(`^${escapeRegex(data.email)}$`, 'i') });
  if (existingEmail) throw new ErrorResponse(409, 'An account with this email already exists.');
  const existingUsername = await User.findOne({ username: data.username });
  if (existingUsername) throw new ErrorResponse(409, 'This username is already taken.');

  const user = await User.register(
    new User({
      username: data.username,
      email: data.email,
      displayName,
      ...(data.phone ? { phone: data.phone } : {}),
      role: 'user'
    }),
    data.password
  );

  if (emailConfigured()) {
    const token = crypto.randomBytes(32).toString('hex');
    user.verificationHash = crypto.createHash('sha256').update(token).digest('hex');
    user.verificationExpires = new Date(Date.now() + 86400000);
    await user.save();
    try {
      await sendVerificationEmail(user, `${config.baseUrl}/verify-email/${token}`);
    } catch {
      await User.updateOne({ _id: user._id, verificationHash: user.verificationHash }, { $unset: { verificationHash: 1, verificationExpires: 1 } });
      console.error('Verification delivery failed.');
    }
    await notify(user._id, 'Welcome to NobiVilla. Verify your email address to book stays or apply to host.', '/dashboard');
    req.flash(
      'success',
      localMail()
        ? 'Account created! Local development email testing: open the verification link in private-mail, then log in.'
        : 'Account created! Check your email for a verification link, then log in.'
    );
    return res.redirect('/login');
  }

  await notify(user._id, 'Welcome to NobiVilla. Discover and save your next stay.', '/listings');
  req.login(user, err => {
    if (err) return next(err);
    req.flash('success', 'Welcome to NobiVilla!');
    res.redirect('/dashboard');
  });
};

exports.login = async (req, res, next) => {
  if (typeof req.body.username !== 'string' || typeof req.body.password !== 'string' || req.body.password.length > 128) {
    throw new ErrorResponse(400, 'Enter a username or email and password.');
  }
  const destination = req.session.redirectUrl;
  const identity = req.body.username.trim();
  const isHostPortal = req.path === '/host/login';
  const account = await findByIdentity(identity);
  req.body.username = account?.username || identity;

  passport.authenticate('local', async (err, user) => {
    if (err) return next(err);
    if (!user) {
      req.flash('error', 'Invalid username/email or password.');
      return res.redirect(isHostPortal ? '/host/login' : '/login');
    }
    if (user.suspended) {
      req.flash('error', 'This account has been suspended. Contact support for assistance.');
      return res.redirect(isHostPortal ? '/host/login' : '/login');
    }
    let hostFallback = false;
    if (isHostPortal && user.role !== 'host') {
      if (user.role === 'user' && await Application.exists({ user: user._id })) {
        hostFallback = true;
      } else {
        req.flash('error', 'Host approval required. Apply to become a host or sign in at the customer portal.');
        return res.redirect('/host/login');
      }
    }
    req.login(user, error => {
      if (error) return next(error);
      req.session.cookie.maxAge = req.body.remember === 'yes' ? 7 * 86400000 : 8 * 3600000;
      req.session.loginAt = new Date().toISOString();
      req.flash('success', hostFallback ? 'Signed in. Check your host application status below.' : 'Welcome back.');
      if (hostFallback) return res.redirect('/become-host');
      const dashboard = { superadmin: '/owner/dashboard', admin: '/admin/dashboard', host: '/host/dashboard' }[user.role] || '/dashboard';
      res.redirect(user.role !== 'user' ? dashboard : typeof destination === 'string' && /^\/(?![\\/])/.test(destination) ? destination : dashboard);
    });
  })(req, res, next);
};

exports.logout = (req, res, next) => req.logout(err => {
  if (err) return next(err);
  req.session.destroy(error => {
    if (error) return next(error);
    res.clearCookie('nobivilla.sid');
    res.redirect('/listings');
  });
});

exports.profile = async (req, res) => {
  const data = validate(
    Joi.object({
      displayName: Joi.string().trim().max(100).allow(''),
      phone: Joi.string().trim().pattern(/^[+0-9 ()-]{7,22}$/).allow('').optional(),
      bio: Joi.string().trim().max(1000).allow(''),
      email: emailSchema
    }),
    { displayName: req.body.displayName, phone: typeof req.body.phone === 'string' ? req.body.phone.trim() : '', bio: req.body.bio, email: req.body.email }
  );
  const changed = data.email !== req.user.email;
  if (changed && req.user.role === 'superadmin') {
    await exports.requestRecoveryEmailChange(req, data.email);
    return res.redirect('/owner/profile');
  }
  await User.updateOne(
    { _id: req.user._id },
    {
      $set: { ...data, ...(changed ? { emailVerified: false } : {}) },
      ...(changed ? { $unset: { verificationHash: 1, verificationExpires: 1, resetHash: 1, resetExpires: 1 } } : {})
    },
    { runValidators: true }
  );
  req.flash('success', changed ? 'Profile updated. Please verify your new email address.' : 'Profile updated.');
  res.redirect('/profile');
};

exports.changePassword = async (req, res, next) => {
  require('../utils/password-policy').confirm(req.body);
  const password = validate(passwordSchema, req.body.password);
  if (typeof req.body.oldPassword !== 'string') throw new ErrorResponse(400, 'Enter your current password.');
  if (password === req.body.oldPassword) throw new ErrorResponse(400, 'Choose a different password.');
  try { await req.user.changePassword(req.body.oldPassword, password); }
  catch { throw new ErrorResponse(400, 'Current password is incorrect.'); }
  req.user.mustChangePassword = false;
  req.user.resetHash = undefined;
  req.user.resetExpires = undefined;
  req.user.pendingEmail = undefined;
  req.user.verificationHash = undefined;
  req.user.verificationExpires = undefined;
  req.user.authVersion = (req.user.authVersion || 0) + 1;
  await req.user.save();
  if (['admin', 'superadmin'].includes(req.user.role)) {
    await Audit.create({ actor: req.user._id, action: 'password changed', target: req.user.id });
  }
  try { await sendPasswordResetConfirmationEmail(req.user); } catch { /* Non-fatal notification */ }
  return require('../utils/password-policy').signOut(req, res, next, '?passwordChanged=1');
};

exports.forgot = async (req, res) => {
  const destination = /^\/(owner|admin|host)\/forgot-password$/.test(req.path)
    ? req.path
    : req.portal === 'owner'
      ? '/owner/dashboard?section=administrators'
      : '/forgot-password';
  const address = validate(emailSchema, req.body.email);
  if (!emailConfigured()) {
    req.flash('error', 'Password recovery email is not configured. Contact the site administrator.');
    return res.redirect(destination);
  }

  const roleFilter = req.path === '/owner/forgot-password'
    ? { role: 'superadmin' }
    : req.path === '/admin/forgot-password'
      ? { role: 'admin' }
      : req.path === '/host/forgot-password'
        ? { role: 'host' }
        : {};
  const user = await User.findOne({ email: new RegExp(`^${escapeRegex(address)}$`, 'i'), suspended: false, ...roleFilter });

  if (user && (user.role !== 'superadmin' || user.emailVerified)) {
    const token = crypto.randomBytes(32).toString('hex');
    user.resetHash = crypto.createHash('sha256').update(token).digest('hex');
    user.resetExpires = new Date(Date.now() + 15 * 60000);
    await user.save();
    if (['admin', 'superadmin'].includes(user.role)) {
      await Audit.create({ actor: req.user?._id || user._id, action: 'privileged password reset requested', target: user.id });
    }
    try {
      await sendForgotPasswordEmail(user, ['admin','superadmin'].includes(user.role) ? `${config.baseUrl}/${user.role === 'admin' ? 'admin' : 'owner'}/reset-password?token=${token}` : `${config.baseUrl}/reset-password/${token}`);
    } catch {
      await User.updateOne({ _id: user._id, resetHash: user.resetHash }, { $unset: { resetHash: 1, resetExpires: 1 } });
      console.error('Password recovery email delivery failed.');
    }
  }

  req.flash(
    'success',
    req.path === '/owner/forgot-password'
      ? 'If an eligible account exists, a password reset link will be sent to the registered email address.'
      : 'Recovery request received. If eligible, check your inbox. Delivery is not confirmed; contact support if no message arrives.'
  );
  if (localMail()) req.flash('success', 'Local development email testing: no external email is sent. Check the private-mail folder on the server.');
  res.redirect(destination);
};

exports.reset = async (req, res) => {
  require('../utils/password-policy').confirm(req.body);
  const password = validate(passwordSchema, req.body.password);
  if (!/^[a-f0-9]{64}$/.test(req.params.token)) throw new ErrorResponse(400, 'Invalid reset link.');
  const hash = crypto.createHash('sha256').update(req.params.token).digest('hex');
  // Derive the hash first, then replace credentials and consume the token in one write.
  const credentials = new User();
  await credentials.setPassword(password);
  const user = await User.findOneAndUpdate(
    { resetHash: hash, resetExpires: { $gt: new Date() }, suspended: false, $or:[{role:{$ne:'superadmin'}},{emailVerified:true}], ...(req.path.startsWith('/owner/') ? { role: 'superadmin', emailVerified: true } : req.path.startsWith('/admin/') ? {role:'admin'} : {}) },
    {
      $set: {
        hash: credentials.hash,
        salt: credentials.salt,
        developmentCredential: credentials.developmentCredential,
        mustChangePassword: false
      },
      $unset: { resetHash: 1, resetExpires: 1, pendingEmail:1, verificationHash:1, verificationExpires:1 },
      $inc: { authVersion: 1 }
    },
    { new: true }
  );
  if (!user) throw new ErrorResponse(400, 'Reset link has expired or was already used.');
  if (['admin', 'superadmin'].includes(user.role)) {
    await Audit.create({ actor: user._id, action: 'privileged password reset completed', target: user.id });
  }
  try { await sendPasswordResetConfirmationEmail(user); } catch { /* Non-fatal notification */ }
  req.flash('success', 'Password reset. Please log in.');
  res.redirect(require('../utils/password-policy').loginPath(user));
};

exports.verifyEmail = async (req, res) => {
  if (!/^[a-f0-9]{64}$/.test(req.params.token)) throw new ErrorResponse(400, 'Invalid verification link.');
  const hash = crypto.createHash('sha256').update(req.params.token).digest('hex');
  const pending = await User.findOne({verificationHash:hash,verificationExpires:{$gt:new Date()}}).select('+pendingEmail');
  const user = await User.findOneAndUpdate(
    { verificationHash: hash, verificationExpires: { $gt: new Date() } },
    { $set: { emailVerified: true, ...(pending?.pendingEmail ? {email:pending.pendingEmail} : {}) }, $unset: { verificationHash: 1, verificationExpires: 1, pendingEmail:1, ...(pending?.pendingEmail ? {resetHash:1,resetExpires:1} : {}) }, ...(pending?.pendingEmail ? {$inc:{authVersion:1}} : {}) },
    { new: true }
  );
  if (!user) throw new ErrorResponse(400, 'Verification link expired or already used.');
  if (pending?.pendingEmail) await Audit.create({actor:user._id,actorRole:user.role,action:'recovery email changed after verification',target:user.id});
  try { await sendWelcomeEmail(user); } catch { /* Non-fatal notification */ }
  req.flash('success', 'Email verified successfully.');
  res.redirect(req.user && req.user._id.equals(user._id) ? '/dashboard' : require('../utils/password-policy').loginPath(user));
};

exports.resendVerification = async (req, res) => {
  const destination = req.user ? '/dashboard' : '/login';
  if (!emailConfigured()) {
    req.flash('error', 'Email verification is not configured on this server.');
    return res.redirect(destination);
  }
  const address = req.user ? req.user.email : validate(emailSchema, req.body.email);
  const user = await User.findOne({ email: new RegExp(`^${escapeRegex(address)}$`, 'i'), suspended: false, emailVerified: false });
  if (user) {
    user.pendingEmail = undefined;
    const token = crypto.randomBytes(32).toString('hex');
    user.verificationHash = crypto.createHash('sha256').update(token).digest('hex');
    user.verificationExpires = new Date(Date.now() + 86400000);
    await user.save();
    try {
      await sendVerificationEmail(user, `${config.baseUrl}/verify-email/${token}`);
    } catch {
      await User.updateOne({ _id: user._id, verificationHash: user.verificationHash }, { $unset: { verificationHash: 1, verificationExpires: 1 } });
      console.error('Verification resend delivery failed.');
    }
  }
  req.flash(
    'success',
    localMail()
      ? 'Local development email testing: if an unverified account matches, check the private-mail folder.'
      : 'If an unverified account matches, a new verification link has been sent.'
  );
  res.redirect(destination);
};
