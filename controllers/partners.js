const crypto = require('node:crypto');
const Joi = require('joi');
const passport = require('passport');
const mongoose = require('mongoose');
const User = require('../models/user');
const PartnerApplication = require('../models/partner-application');
const Listing = require('../models/listing');
const Booking = require('../models/booking');
const Notification = require('../models/notification');
const Audit = require('../models/audit');
const { validate, listingSchema } = require('../schema');
const { saveImages } = require('../utils/uploads');
const { notify, emailConfigured, sendPartnerApplicationEmail, sendPartnerDecisionEmail, sendPartnerPropertyDecisionEmail } = require('../utils/notify');
const ErrorResponse = require('../utils/ExpressError');

const escapeRegex = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const applicationStatuses = ['Pending Approval', 'Under Review', 'Approved', 'Rejected', 'Changes Requested', 'Suspended'];
const businessTypes = ['Hotel', 'Villa', 'Resort', 'Homestay', 'Guest house', 'Holiday rental', 'Other accommodation'];
const applicantRoles = ['Hotel Manager', 'Villa Owner', 'Property Manager', 'Authorized Business Representative'];

const applicationSchema = Joi.object({
  fullName: Joi.string().trim().min(2).max(100).required(),
  username: Joi.string().pattern(/^[a-zA-Z0-9_-]{3,30}$/).required(),
  email: Joi.string().trim().lowercase().email({ tlds: { allow: false } }).max(254).required(),
  phone: Joi.string().trim().pattern(/^[+0-9 ()-]{7,22}$/).required(),
  password: Joi.string().min(10).max(128).required(),
  confirmPassword: Joi.string().valid(Joi.ref('password')).required(),
  businessName: Joi.string().trim().min(2).max(150).required(),
  businessType: Joi.string().valid(...businessTypes).required(),
  applicantRole: Joi.string().valid(...applicantRoles).required(),
  propertyLocation: Joi.string().trim().min(2).max(180).required(),
  city: Joi.string().trim().min(2).max(120).required(),
  state: Joi.string().trim().min(2).max(120).required(),
  businessAddress: Joi.string().trim().min(5).max(500).required(),
  propertyCount: Joi.number().integer().min(0).max(10000).required(),
  businessDescription: Joi.string().trim().min(10).max(3000).required(),
  website: Joi.string().trim().uri({ scheme: ['http', 'https'] }).max(500).allow('').optional(),
  authorized: Joi.valid('yes').required()
});
const applicationEditSchema = applicationSchema.fork(['password', 'confirmPassword'], schema => schema.optional());

function applicationId() {
  const suffix = crypto.randomBytes(4).toString('hex').toUpperCase().slice(0, 5);
  return `NP-${new Date().getUTCFullYear()}-${suffix}`;
}

async function notifyAdministrators(message, href, eventKey) {
  const administrators = await User.find({ role: 'admin', suspended: false }).select('_id');
  await Promise.all(administrators.map(admin => notify(admin._id, message, href, `${eventKey}-${admin.id}`)));
}

async function partnerApplication(req) {
  const application = await PartnerApplication.findOne({ user: req.user._id });
  if (!application) throw new ErrorResponse(404, 'Partner application not found.');
  return application;
}

function partnerAccount(req, res, next) {
  if (!req.isAuthenticated()) {
    if (req.method === 'GET') req.session.redirectUrl = req.originalUrl;
    req.flash('error', 'Please log in to your Partner Portal.');
    return res.redirect('/partner/login');
  }
  if (req.user.role !== 'partner') throw new ErrorResponse(403, 'Property Partner access required.');
  res.set('Cache-Control', 'no-store');
  next();
}

async function approvedPartnerApplication(req, res, next) {
  partnerAccount(req, res, () => {});
  const application = await partnerApplication(req);
  if (req.user.suspended || application.status !== 'Approved') return res.redirect('/partner/application-status');
  req.partnerApplication = application;
  next();
}

async function partnerProperty(req, res, next) {
  const listing = await Listing.findOne({ _id: req.params.id, owner: req.user._id });
  if (!listing) throw new ErrorResponse(404, 'Property not found.');
  req.listing = listing;
  next();
}

function adminOnly(req, res, next) {
  if (!req.user || req.user.role !== 'admin' || req.user.suspended) throw new ErrorResponse(403, 'Administrator access required.');
  res.set('Cache-Control', 'no-store');
  next();
}

function reason(req) {
  const value = String(req.body.reason || '').trim();
  if (!value || value.length > 500) throw new ErrorResponse(400, 'Enter a reason of 1–500 characters.');
  return value;
}

function applicationActivity(application, status, message, actor) {
  application.activity.push({ status, message, actor, at: new Date() });
  application.status = status;
  application.statusUpdatedAt = new Date();
}

exports.renderLanding = (req, res) => res.render('partners/landing', { title: 'List your property · NobiVilla' });
exports.renderRegister = (req, res) => {
  const form = req.session.partnerApplicationForm;
  delete req.session.partnerApplicationForm;
  res.render('partners/register', {
    title: 'Become a Property Partner · NobiVilla',
    businessTypes,
    applicantRoles,
    form,
    editApplication: false
  });
};

exports.register = async (req, res, next) => {
  require('../utils/password-policy').confirm(req.body);
  const { _csrf, ...input } = req.body;
  const data = validate(applicationSchema, {
    ...input,
    propertyCount: input.propertyCount,
    authorized: input.authorized
  });
  const [emailUser, usernameUser, activeApplication] = await Promise.all([
    User.findOne({ email: new RegExp(`^${escapeRegex(data.email)}$`, 'i') }),
    User.findOne({ username: data.username }),
    PartnerApplication.findOne({ email: new RegExp(`^${escapeRegex(data.email)}$`, 'i'), status: { $in: ['Pending Approval', 'Under Review', 'Approved', 'Changes Requested'] } })
  ]);
  if (emailUser || activeApplication) throw new ErrorResponse(409, 'An active partner application or account already exists for this email.');
  if (usernameUser) throw new ErrorResponse(409, 'This username is already taken.');

  let user;
  let application;
  try {
    user = await User.register(new User({
      username: data.username,
      email: data.email,
      displayName: data.fullName,
      phone: data.phone,
      role: 'partner',
      emailVerified: false
    }), data.password);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        application = await PartnerApplication.create({
          applicationId: applicationId(),
          user: user._id,
          fullName: data.fullName,
          username: data.username,
          email: data.email,
          phone: data.phone,
          businessName: data.businessName,
          businessType: data.businessType,
          applicantRole: data.applicantRole,
          propertyLocation: data.propertyLocation,
          city: data.city,
          state: data.state,
          businessAddress: data.businessAddress,
          propertyCount: data.propertyCount,
          businessDescription: data.businessDescription,
          website: data.website || undefined,
          authorized: true,
          status: 'Pending Approval',
          statusUpdatedAt: new Date(),
          activity: [{ status: 'Pending Approval', message: 'Application submitted.', at: new Date() }]
        });
        break;
      } catch (error) {
        if (error?.code !== 11000 || attempt === 4) throw error;
      }
    }
    if (!application) throw new ErrorResponse(500, 'Unable to create a unique application ID.');
    try {
      await notifyAdministrators(`New Property Partner application ${application.applicationId} from ${data.businessName}.`, '/admin/partner-requests', `partner-application-${application.id}`);
      await notify(user._id, `Your application ${application.applicationId} was submitted for review.`, '/partner/application-status', `partner-submitted-${application.id}`);
    } catch {
      console.error('Partner application notification persistence failed.');
    }
    if (emailConfigured()) {
      try { await sendPartnerApplicationEmail(user, application); } catch { console.error('Partner application email delivery failed.'); }
    }
    req.login(user, error => {
      if (error) return next(error);
      req.flash('success', `Your application (${application.applicationId}) has been submitted successfully.`);
      res.redirect('/partner/application-status');
    });
  } catch (error) {
    if (user && !application) await User.deleteOne({ _id: user._id, role: 'partner' });
    next(error);
  }
};

exports.renderLogin = (req, res) => res.render('partners/login', { title: 'Property Partner Login' });
exports.login = async (req, res, next) => {
  if (typeof req.body.username !== 'string' || typeof req.body.password !== 'string' || req.body.password.length > 128) {
    throw new ErrorResponse(400, 'Enter your username or email and password.');
  }
  const identity = req.body.username.trim();
  const account = await User.findOne({ username: identity, role: 'partner' }) ||
    await User.findOne({ email: new RegExp(`^${escapeRegex(identity)}$`, 'i'), role: 'partner' });
  req.body.username = account?.username || identity;
  passport.authenticate('local', async (error, user) => {
    if (error) return next(error);
    if (!user || user.role !== 'partner') {
      req.flash('error', 'Invalid partner credentials.');
      return res.redirect('/partner/login');
    }
    req.login(user, loginError => {
      if (loginError) return next(loginError);
      req.session.cookie.maxAge = req.body.remember === 'yes' ? 7 * 86400000 : 8 * 3600000;
      req.session.loginAt = new Date().toISOString();
      return PartnerApplication.findOne({ user: user._id }).then(application => {
        const destination = req.session.redirectUrl;
        delete req.session.redirectUrl;
        const statusDestination = user.suspended
          ? '/partner/application-status'
          : application?.status === 'Approved'
          ? '/partner/dashboard'
          : application?.status === 'Changes Requested'
            ? '/partner/application/edit'
            : '/partner/application-status';
        res.redirect(typeof destination === 'string' && destination.startsWith('/partner/') && !destination.includes('/partner/login')
          ? destination
          : statusDestination);
      }).catch(loginError => next(loginError));
    });
  })(req, res, next);
};

exports.renderTrack = (req, res) => {
  res.render('partners/track', {
    title: 'Track Partner Application · NobiVilla',
    application: null,
    form: { applicationId: String(req.query.applicationId || '').trim().toUpperCase(), email: String(req.query.email || '').trim().toLowerCase() },
    trackError: null
  });
};

exports.trackApplication = async (req, res) => {
  const applicationIdInput = String(req.body.applicationId || '').trim().toUpperCase();
  const emailInput = String(req.body.email || '').trim().toLowerCase();
  const form = { applicationId: applicationIdInput, email: emailInput };
  if (!/^NP-\d{4}-[A-Z0-9]{5}$/.test(applicationIdInput)) {
    return res.status(400).render('partners/track', {
      title: 'Track Partner Application · NobiVilla',
      application: null,
      form,
      trackError: 'Enter a valid Application ID (for example, NP-2026-1A2B3).'
    });
  }
  if (!emailInput || emailInput.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailInput)) {
    return res.status(400).render('partners/track', {
      title: 'Track Partner Application · NobiVilla',
      application: null,
      form,
      trackError: 'Enter the registered email address used for your application.'
    });
  }
  const application = await PartnerApplication.findOne({ applicationId: applicationIdInput, email: emailInput });
  if (!application) {
    return res.status(404).render('partners/track', {
      title: 'Track Partner Application · NobiVilla',
      application: null,
      form,
      trackError: 'No partner application matched that Application ID and email address. Please check both details and try again.'
    });
  }
  res.render('partners/track', {
    title: 'Track Partner Application · NobiVilla',
    application,
    form,
    trackError: null
  });
};

exports.status = async (req, res) => {
  const application = await partnerApplication(req);
  res.render('partners/status', {
    application,
    notifications: await Notification.find({ user: req.user._id }).sort({ createdAt: -1 }).limit(10),
    title: 'Application status · NobiVilla'
  });
};

exports.applicationStatusJson = async (req, res) => {
  const application = await partnerApplication(req);
  res.set('Cache-Control', 'no-store');
  res.json({
    applicationId: application.applicationId,
    status: application.status,
    statusUpdatedAt: application.statusUpdatedAt,
    decisionReason: application.decisionReason || '',
    activity: application.activity
  });
};

exports.renderApplicationEdit = async (req, res) => {
  const application = await partnerApplication(req);
  if (application.status !== 'Changes Requested') throw new ErrorResponse(403, 'This application is not currently open for changes.');
  res.render('partners/register', {
    title: 'Update partner application · NobiVilla',
    businessTypes,
    applicantRoles,
    form: application,
    editApplication: true
  });
};

exports.resubmitApplication = async (req, res, next) => {
  const application = await partnerApplication(req);
  if (application.status !== 'Changes Requested') throw new ErrorResponse(403, 'This application is not currently open for changes.');
  const { _csrf, ...input } = req.body;
  const data = validate(applicationEditSchema, { ...input, propertyCount: input.propertyCount, authorized: input.authorized });
  if (data.username !== application.username || data.email !== application.email) {
    throw new ErrorResponse(400, 'Username and email cannot be changed after submission.');
  }
  const fields = ['fullName', 'phone', 'businessName', 'businessType', 'applicantRole', 'propertyLocation', 'city', 'state', 'businessAddress', 'propertyCount', 'businessDescription', 'website'];
  fields.forEach(field => { application[field] = data[field] || undefined; });
  application.authorized = true;
  application.decisionReason = '';
  application.reviewedBy = undefined;
  application.reviewedAt = undefined;
  applicationActivity(application, 'Pending Approval', 'Application updated and resubmitted.', req.user._id);
  await application.save();
  try {
    await notifyAdministrators(`Partner application ${application.applicationId} was resubmitted.`, '/admin/partner-requests', `partner-resubmitted-${application.id}`);
    await notify(req.user._id, `Your application ${application.applicationId} was resubmitted.`, '/partner/application-status', `partner-resubmitted-notice-${application.id}`);
  } catch {
    console.error('Partner resubmission notification persistence failed.');
  }
  req.flash('success', 'Your application was resubmitted for review.');
  res.redirect('/partner/application-status');
};

exports.dashboard = async (req, res) => {
  await require('../utils/booking-maintenance').completeStays();
  const section = ['overview', 'properties', 'bookings', 'availability', 'notifications', 'profile', 'password', 'application-status'].includes(req.query.section)
    ? req.query.section
    : 'overview';
  const [listings, bookings, notifications] = await Promise.all([
    Listing.find({ owner: req.user._id }).sort({ createdAt: -1 }),
    Booking.find({ host: req.user._id }).sort({ createdAt: -1 })
      .populate('listing', 'title location image')
      .populate('user', 'username displayName email phone'),
    Notification.find({ user: req.user._id }).sort({ createdAt: -1 }).limit(50)
  ]);
  const approved = listings.filter(item => item.status === 'approved');
  const pending = listings.filter(item => ['pending', 'under review', 'changes requested'].includes(item.status));
  const rejected = listings.filter(item => ['rejected', 'suspended', 'unpublished', 'archived'].includes(item.status));
  const upcoming = bookings.filter(item => item.status === 'confirmed' && item.checkIn >= new Date());
  const confirmed = bookings.filter(item => item.status === 'confirmed');
  const bookingPending = bookings.filter(item => ['pending', 'submitted'].includes(item.status));
  const bookingRejected = bookings.filter(item => item.status === 'rejected');
  const bookingCancelled = bookings.filter(item => item.status === 'cancelled');
  const bookingCompleted = bookings.filter(item => item.status === 'completed');
  res.render('partners/dashboard', {
    section,
    application: req.partnerApplication,
    listings,
    bookings,
    notifications,
    stats: {
      total: listings.length,
      published: approved.length,
      pending: pending.length,
      rejected: rejected.length,
      reservations: bookings.length,
      bookingPending: bookingPending.length,
      bookingRejected: bookingRejected.length,
      bookingCancelled: bookingCancelled.length,
      bookingCompleted: bookingCompleted.length,
      upcoming: upcoming.length,
      confirmed: confirmed.length
    },
    title: 'Property Partner Dashboard'
  });
};

exports.renderPropertyForm = (req, res) => res.render('partners/property-form', {
  listing: req.listing || null,
  formAction: req.listing ? `/partner/properties/${req.listing.id}` : '/partner/properties/new',
  title: req.listing ? 'Edit property · NobiVilla' : 'Add property · NobiVilla'
});

exports.saveProperty = async (req, res) => {
  const data = validate(listingSchema, req.body.listing);
  const images = await saveImages(req.files);
  const coverIndex = Number(req.body.coverImage);
  if (Number.isInteger(coverIndex) && coverIndex >= 0 && coverIndex < images.length) {
    images.unshift(...images.splice(coverIndex, 1));
  }
  const intent = ['draft', 'preview', 'submit'].includes(req.body.intent) ? req.body.intent : 'submit';
  const existing = req.listing;
  if (intent !== 'draft' && intent !== 'preview' && !images.length && !existing?.images?.length) {
    throw new ErrorResponse(400, 'Add at least one property image before submitting.');
  }
  const status = intent === 'draft' ? 'draft' : intent === 'preview' ? (existing?.status || 'draft') : 'pending';
  const update = {
    ...data,
    ...(images.length ? { images, image: images[0] } : {}),
    status,
    ...(status === 'pending' ? { moderationReason: undefined, approvedBy: undefined } : {})
  };
  let listing;
  if (existing) {
    Object.assign(existing, update);
    listing = await existing.save();
  } else {
    listing = await Listing.create({ ...update, owner: req.user._id, catalogVersion: 2 });
  }
  if (status === 'pending') {
    listing.moderationActivity.push({
      status: 'Submitted',
      reason: 'Submitted for administrator approval.',
      actor: req.user._id,
      at: new Date()
    });
    await listing.save();
  }
  if (status === 'pending') {
    try {
      await notifyAdministrators(`Property ${listing.title} was submitted by ${req.user.username}.`, '/admin/partner-property-requests', `partner-property-${listing.id}`);
      await notify(req.user._id, `${listing.title} was submitted for administrator approval.`, `/partner/dashboard?section=properties`, `partner-property-submitted-${listing.id}`);
    } catch {
      console.error('Partner property notification persistence failed.');
    }
  }
  req.flash('success', status === 'pending' ? 'Property submitted for approval.' : 'Property draft saved.');
  res.redirect(intent === 'preview' ? `/partner/properties/${listing.id}/preview` : '/partner/dashboard?section=properties');
};

exports.previewProperty = async (req, res) => {
  res.render('partners/property-preview', { listing: req.listing, title: `${req.listing.title} preview` });
};

exports.requestUnpublication = async (req, res) => {
  const listing = req.listing;
  if (listing.status !== 'approved') throw new ErrorResponse(409, 'Only published properties can be unpublished.');
  listing.status = 'unpublished';
  listing.moderationReason = reason(req);
  await listing.save();
  await notify(req.user._id, `${listing.title} was unpublished. Booking history was preserved.`, '/partner/dashboard?section=properties');
  req.flash('success', 'Property unpublished. Existing bookings remain available.');
  res.redirect('/partner/dashboard?section=properties');
};

exports.updateAvailability = async (req, res) => {
  const listing = req.listing;
  const data = validate(Joi.object({
    availableFrom: Joi.date().iso().allow('').empty(''),
    availableUntil: Joi.date().iso().greater(Joi.ref('availableFrom')).allow('').empty('')
  }).and('availableFrom', 'availableUntil'), req.body);
  const conflicts = await Booking.find({
    listing: listing._id,
    status: 'confirmed',
    checkOut: { $gt: new Date() }
  }).select('checkIn checkOut');
  if (data.availableFrom && conflicts.some(booking => booking.checkIn < data.availableFrom || booking.checkOut > data.availableUntil)) {
    throw new ErrorResponse(409, 'Availability changes conflict with a confirmed reservation.');
  }
  listing.availableFrom = data.availableFrom || undefined;
  listing.availableUntil = data.availableUntil || undefined;
  await listing.save();
  req.flash('success', 'Availability updated.');
  res.redirect('/partner/dashboard?section=availability');
};

exports.markNotificationsRead = async (req, res) => {
  await Notification.updateMany({ user: req.user._id, read: false }, { $set: { read: true } });
  req.flash('success', 'Notifications marked read.');
  res.redirect('/partner/dashboard?section=notifications');
};

exports.updateProfile = async (req, res) => {
  const data = validate(Joi.object({
    displayName: Joi.string().trim().max(100).allow(''),
    phone: Joi.string().trim().pattern(/^[+0-9 ()-]{7,22}$/).allow('')
  }), req.body);
  await User.updateOne({ _id: req.user._id }, { $set: data }, { runValidators: true });
  req.flash('success', 'Profile saved.');
  res.redirect('/partner/dashboard?section=profile');
};

exports.renderForgotPassword = (req, res) => res.render('users/recovery', {
  recoveryPath: '/partner/forgot-password',
  reset: false,
  token: '',
  title: 'Property Partner password recovery'
});

exports.renderResetPassword = async (req, res) => {
  const token = req.query.token;
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw new ErrorResponse(400, 'Invalid reset link. Request a new one.');
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  const eligible = await User.exists({ resetHash: hash, resetExpires: { $gt: new Date() }, role: 'partner', suspended: false });
  if (!eligible) throw new ErrorResponse(400, 'Reset link has expired or was already used.');
  res.render('users/recovery', {
    recoveryPath: '/partner/forgot-password',
    reset: true,
    token,
    title: 'Reset partner password'
  });
};

exports.adminRequests = async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 100);
  const filter = {};
  if (req.query.status && applicationStatuses.includes(req.query.status)) filter.status = req.query.status;
  if (q) {
    const regex = new RegExp(escapeRegex(q), 'i');
    filter.$or = [{ applicationId: regex }, { fullName: regex }, { businessName: regex }, { email: regex }];
  }
  const applications = await PartnerApplication.find(filter).sort({ createdAt: -1 }).limit(100);
  res.render('partners/admin-requests', { applications, q, status: req.query.status || '', title: 'Partner Requests' });
};

exports.adminApplicationAction = async (req, res) => {
  const action = String(req.body.action || '');
  if (!['under review', 'approve', 'reject', 'changes requested'].includes(action)) throw new ErrorResponse(400, 'Invalid application action.');
  const application = await PartnerApplication.findById(req.params.id);
  if (!application) throw new ErrorResponse(404, 'Partner application not found.');
  if (application.status === 'Approved' && action !== 'approve') throw new ErrorResponse(409, 'Approved applications cannot be changed from this screen.');
  const decisionReason = action === 'under review' ? String(req.body.reason || '').slice(0, 500) : action === 'approve' ? String(req.body.reason || '').slice(0, 500) : reason(req);
  const nextStatus = action === 'under review' ? 'Under Review' : action === 'approve' ? 'Approved' : action === 'reject' ? 'Rejected' : 'Changes Requested';
  const message = action === 'under review'
    ? 'Administrator started reviewing the application.'
    : action === 'approve'
      ? 'Application approved.'
      : action === 'reject'
        ? 'Application rejected.'
        : 'Additional information requested.';
  applicationActivity(application, nextStatus, message, req.user._id);
  application.decisionReason = decisionReason;
  application.reviewedBy = req.user._id;
  application.reviewedAt = new Date();
  await application.save();
  const partner = await User.findById(application.user);
  if (partner) {
    if (action === 'approve') {
      partner.role = 'partner';
      partner.suspended = false;
      await partner.save();
    } else {
      partner.suspended = false;
      await partner.save();
    }
    await notify(partner._id, `Your partner application was ${application.status.toLowerCase()}.`, '/partner/application-status', `partner-decision-${application.id}-${application.status}`);
  }
  await Audit.create({ actor: req.user._id, actorRole: 'admin', action: `partner application ${application.status.toLowerCase()}`, target: application.applicationId, reason: decisionReason });
  if (partner && emailConfigured()) {
    try { await sendPartnerDecisionEmail(partner, application); } catch { console.error('Partner decision email delivery failed.'); }
  }
  req.flash('success', 'Partner application updated.');
  res.redirect('/admin/partner-requests');
};

exports.adminPartners = async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 100);
  const filter = { status: { $in: ['Approved', 'Suspended'] } };
  if (q) {
    const regex = new RegExp(escapeRegex(q), 'i');
    filter.$or = [{ applicationId: regex }, { fullName: regex }, { businessName: regex }, { email: regex }];
  }
  const applications = await PartnerApplication.find(filter).sort({ createdAt: -1 }).limit(100).populate('user', 'username email displayName suspended lastLogin');
  const propertyCounts = await Listing.aggregate([{ $match: { owner: { $in: applications.map(item => item.user?._id).filter(Boolean) } } }, { $group: { _id: '$owner', count: { $sum: 1 } } }]);
  applications.forEach(application => {
    application.propertyCountActual = propertyCounts.find(item => item._id.equals(application.user?._id))?.count || 0;
  });
  res.render('partners/admin-partners', { applications, q, title: 'Property Partners' });
};

exports.adminPartnerAction = async (req, res) => {
  const action = String(req.body.action || '');
  if (!['suspend', 'reactivate'].includes(action)) throw new ErrorResponse(400, 'Invalid partner action.');
  const application = await PartnerApplication.findById(req.params.id);
  if (!application) throw new ErrorResponse(404, 'Partner application not found.');
  const partner = await User.findById(application.user);
  if (!partner || partner.role !== 'partner') throw new ErrorResponse(404, 'Partner account not found.');
  application.status = action === 'suspend' ? 'Suspended' : 'Approved';
  application.decisionReason = action === 'suspend' ? reason(req) : '';
  application.reviewedBy = req.user._id;
  application.reviewedAt = new Date();
  partner.suspended = action === 'suspend';
  partner.authVersion = (partner.authVersion || 0) + 1;
  await Promise.all([application.save(), partner.save()]);
  await Audit.create({ actor: req.user._id, actorRole: 'admin', action: `partner ${action}d`, target: application.applicationId, reason: application.decisionReason });
  await notify(partner._id, `Your partner account was ${action === 'suspend' ? 'suspended' : 'reactivated'}.`, '/partner/status', `partner-account-${application.id}-${action}`);
  req.flash('success', `Partner ${action === 'suspend' ? 'suspended' : 'reactivated'}.`);
  res.redirect('/admin/partners');
};

exports.adminPropertyRequests = async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 100);
  const partnerIds = await User.find({ role: 'partner' }).distinct('_id');
  const filter = { owner: { $in: partnerIds }, status: { $in: ['pending', 'under review', 'changes requested'] } };
  if (q) {
    const regex = new RegExp(escapeRegex(q), 'i');
    filter.$or = [{ title: regex }, { location: regex }];
  }
  const listings = await Listing.find(filter).sort({ createdAt: -1 }).limit(100).populate('owner', 'username email displayName');
  const ownerIds = listings.map(listing => listing.owner?._id).filter(Boolean);
  const applications = await PartnerApplication.find({ user: { $in: ownerIds }, status: 'Approved' });
  listings.forEach(listing => {
    listing.partnerApplication = applications.find(application => application.user.equals(listing.owner?._id));
  });
  res.render('partners/admin-properties', { listings, q, title: 'Partner Property Approvals' });
};

exports.adminPropertyAction = async (req, res) => {
  const action = String(req.body.action || '');
  if (!['under review', 'approve', 'reject', 'changes requested'].includes(action)) throw new ErrorResponse(400, 'Invalid property action.');
  const listing = await Listing.findById(req.params.id).populate('owner', 'username email displayName role');
  if (!listing || listing.owner?.role !== 'partner') throw new ErrorResponse(404, 'Partner property not found.');
  if (!await PartnerApplication.exists({ user: listing.owner._id, status: 'Approved' })) {
    throw new ErrorResponse(403, 'This partner is not currently approved.');
  }
  const decisionReason = action === 'approve' ? String(req.body.reason || '').slice(0, 500) : reason(req);
  listing.status = action === 'under review' ? 'under review' : action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'changes requested';
  listing.moderationReason = decisionReason;
  listing.moderationActivity.push({
    status: action === 'under review' ? 'Under Review' : action === 'approve' ? 'Approved' : action === 'reject' ? 'Rejected' : 'Changes Requested',
    reason: decisionReason,
    actor: req.user._id,
    at: new Date()
  });
  if (action === 'approve') listing.approvedBy = req.user._id;
  await listing.save();
  await notify(listing.owner._id, `${listing.title} was ${listing.status}.`, '/partner/dashboard?section=properties', `partner-property-decision-${listing.id}-${listing.status}`);
  await Audit.create({ actor: req.user._id, actorRole: 'admin', action: `partner property ${listing.status}`, target: listing.id, reason: decisionReason });
  if (emailConfigured()) {
    try { await sendPartnerPropertyDecisionEmail(listing.owner, listing); } catch { console.error('Partner property decision email delivery failed.'); }
  }
  req.flash('success', 'Partner property updated.');
  res.redirect('/admin/partner-property-requests');
};

exports.middleware = {
  approvedPartnerApplication,
  partnerAccount,
  partnerProperty,
  adminOnly
};
