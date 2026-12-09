const router = require('express').Router();
const mongoose = require('mongoose');
const Joi = require('joi');
const User = require('../models/user');
const Listing = require('../models/listing');
const Booking = require('../models/booking');
const Application = require('../models/application');
const Audit = require('../models/audit');
const Notification = require('../models/notification');
const Complaint = require('../models/complaint');
const Payment = require('../models/payment');
const Settings = require('../models/settings');
const E = require('../utils/ExpressError');
const { validate } = require('../schema');
const {
  sendAdministratorInvitationEmail,
  sendHostApplicationApprovalEmail,
  sendHostApplicationRejectionEmail,
  sendPropertyApprovalEmail,
  sendPropertyRejectionEmail,
  sendBookingRejectionEmail,
  sendPasswordResetConfirmationEmail
} = require('../utils/notify');

const escapeRegex = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const customerRoleFilter = { $or: [{ role: 'user' }, { role: { $exists: false } }, { role: null }] };

const sections = {
  overview: ['Overview', 'reports'],
  applications: ['Host Applications', 'hosts'],
  approvals: ['Property Approvals', 'properties'],
  properties: ['All Properties', 'owner'],
  hosts: ['Manage Hosts', 'owner'],
  administrators: ['Manage Administrators', 'owner'],
  customers: ['Manage Customers', 'users'],
  bookings: ['Manage Bookings', 'bookings'],
  confirmed: ['Confirmed Bookings', 'bookings'],
  cancelled: ['Cancelled Bookings', 'bookings'],
  verification: ['Pending Booking Verification', 'bookings'],
  revenue: ['Revenue and Commission', 'owner'],
  payments: ['Payments', 'owner'],
  commission: ['Commission Settings', 'owner'],
  offers: ['Offers and Discounts', 'owner'],
  analytics: ['Reports and Analytics', 'reports'],
  complaints: ['Complaints', 'reports'],
  suspicious: ['Suspicious Activity', 'reports'],
  notifications: ['Notifications', 'self'],
  logs: ['Activity Logs', 'owner'],
  settings: ['Platform Settings', 'owner'],
  profile: ['Profile Settings', 'self'],
  password: ['Change Password', 'self']
  , 'email-settings': ['Email Settings', 'owner'], security: ['Security', 'owner']
};

const allowed = (user, key) =>
  sections[key] &&
  (key === 'overview' ||
    user.role === 'superadmin' ||
    ['self'].includes(sections[key][1]) ||
    (sections[key][1] !== 'owner' && user.permissions.includes(sections[key][1])));

const audit = (req, action, target, reason = '') =>
  Audit.create({ actor: req.user._id, actorRole:req.user.role, result:'success', action, target: String(target), reason });

const reason = req => {
  const value = String(req.body.reason || '').trim();
  if (!value || value.length > 500) throw new E(400, 'Enter a reason of 1–500 characters.');
  return value;
};

for (const [prefix, role] of [['owner', 'superadmin'], ['admin', 'admin']]) {
  router.get(`/${prefix}/login`, (req, res) =>
    res.render('portals/login', {
      prefix,
      title: prefix === 'owner' ? 'Platform Owner Portal' : 'Administrator Portal'
    })
  );
  router.post(`/${prefix}/login`, async (req, res, next) => {
    const identity = typeof req.body.username === 'string' ? req.body.username.trim() : '';
    if (!identity || typeof req.body.password !== 'string' || req.body.password.length > 128) {
      throw new E(400, 'Enter your username or email and password.');
    }
    const user =
      (await User.findOne({ username: identity, role })) ||
      (await User.findOne({ email: new RegExp(`^${escapeRegex(identity)}$`, 'i'), role }));
    const result = user && (await user.authenticate(req.body.password));
    if (!result?.user) {
      await Audit.create({ actor:user?._id, action: 'failed portal login', result:'failure', target: prefix, reason: 'Invalid credentials or role' });
      req.flash('error', 'Invalid credentials or access to this portal is unavailable.');
      return res.redirect(`/${prefix}/login`);
    }
    if (user.suspended) {
      await Audit.create({ action: 'suspended portal login attempt', result:'failure', target: user.id, reason: 'Account suspended' });
      req.flash('error', 'This account has been suspended. Contact the platform owner.');
      return res.redirect(`/${prefix}/login`);
    }
    req.login(user, async err => {
      if (err) return next(err);
      try {
        req.session.cookie.maxAge = req.body.remember === 'yes' ? 7 * 86400000 : 8 * 3600000;
        req.session.loginAt = new Date().toISOString();
        await User.updateOne({ _id: user._id }, { $set: { lastLogin: new Date() } });
        await audit(req, 'portal login', user.id);
        res.redirect(`/${prefix}/dashboard`);
      } catch (error) {
        next(error);
      }
    });
  });
}

function guard(req, res, next) {
  const prefix = req.path.startsWith('/owner') ? 'owner' : 'admin';
  if (!req.user) return res.redirect(`/${prefix}/login`);
  if (req.user.suspended || (prefix === 'owner' ? req.user.role !== 'superadmin' : !['admin', 'superadmin'].includes(req.user.role))) {
    throw new E(403, 'This portal is not available to your account.');
  }
  req.portal = req.user.role === 'superadmin' ? 'owner' : 'admin';
  next();
}

router.get(['/owner', '/owner/dashboard', '/admin', '/admin/dashboard'], guard, async (req, res) => {
  const section = String(req.query.section || 'overview');
  if (!allowed(req.user, section)) throw new E(403, 'Permission required.');
  const q = String(req.query.q || '').trim().slice(0, 100);
  const regex = new RegExp(escapeRegex(q), 'i');
  const page = Math.max(1, Math.min(10000, parseInt(req.query.page, 10) || 1));
  const period = {};
  for (const [key, op] of [['from', '$gte'], ['to', '$lt']]) {
    if (!req.query[key]) continue;
    const value = require('../utils/pricing').parseDate(req.query[key]);
    period[op] = new Date(+value + (key === 'to' ? 86400000 : 0));
  }
  if (period.$gte && period.$lt && period.$gte >= period.$lt) throw new E(400, 'Choose a valid date range.');
  const dated = filter => Object.keys(period).length ? { $and:[filter, {createdAt:period}] } : filter;
  let rows = [], count = 0, stats = [], charts = [], setting = null, payments = [];

  const fetch = async (Model, filter = {}, populate) => {
    filter = dated(filter);
    let query = Model.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * 30).limit(30);
    if (populate) query = query.populate(populate);
    [rows, count] = await Promise.all([query, Model.countDocuments(filter)]);
  };

  if (['overview', 'analytics', 'revenue'].includes(section)) {
    const owner = req.user.role === 'superadmin';
    const definitions = owner
      ? [
          ['Total customers', User, customerRoleFilter],
          ['Administrators', User, { role: 'admin' }],
          ['Approved hosts', User, { role: 'host', suspended: false }],
          ['Total properties', Listing, {}],
          ['Published properties', Listing, { status: 'approved' }],
          ['Pending host applications', Application, { status: { $in: ['pending', 'under review'] } }],
          ['Pending properties', Listing, { status: { $in: ['pending', 'under review', 'changes requested'] } }],
          ['Total bookings', Booking, {}],
          ['Pending bookings', Booking, { status: { $in: ['pending', 'submitted'] } }],
          ['Confirmed bookings', Booking, { status: { $in: ['confirmed', 'Confirmed'] } }],
          ['Cancelled bookings', Booking, { status: { $in: ['cancelled', 'Cancelled'] } }],
          ['Pending verification', Booking, { status: 'submitted' }]
          , ['Open complaints', Complaint, { status: { $ne: 'resolved' } }]
        ]
      : [
          ...(req.user.permissions.includes('bookings')
            ? [
                ['Pending verification', Booking, { status: 'submitted' }],
                ['Confirmed bookings', Booking, { status: { $in: ['confirmed', 'Confirmed'] } }],
                ['Cancelled bookings', Booking, { status: { $in: ['cancelled', 'Cancelled'] } }]
              ]
            : []),
          ...(req.user.permissions.includes('hosts')
            ? [['Pending host applications', Application, { status: { $in: ['pending', 'under review'] } }]]
            : []),
          ...(req.user.permissions.includes('properties')
            ? [['Pending properties', Listing, { status: { $in: ['pending', 'under review', 'changes requested'] } }]]
            : []),
          ...(req.user.permissions.includes('users') ? [['Total customers', User, customerRoleFilter]] : []),
          ...(req.user.permissions.includes('reports') ? [['Open complaints', Complaint, { status: { $ne: 'resolved' } }]] : [])
        ];

    stats = await Promise.all(definitions.map(async ([label, M, filter]) => ({ label, value: await M.countDocuments(dated(filter)) })));
    const verified = await Booking.aggregate([
      { $match: dated({ paid: true, paymentMode: { $ne: 'demo' }, status: { $in: ['confirmed', 'completed'] } }) },
      { $group: { _id: null, revenue: { $sum: '$pricing.total' }, commission: { $sum: '$commissionAmount' }, host: { $sum: '$hostEarnings' } } }
    ]);
    if (owner) {
      stats.push(
        { label: 'Verified revenue', value: verified[0]?.revenue || 0, money: true },
        { label: 'Platform commission', value: verified[0]?.commission || 0, money: true },
        { label: 'Host earnings', value: verified[0]?.host || 0, money: true }
      );
      const duplicateGroups = await Booking.aggregate([{$match:dated({status:'submitted'})},{$group:{_id:{user:'$user',listing:'$listing',checkIn:'$checkIn',checkOut:'$checkOut'},count:{$sum:1}}},{$match:{count:{$gt:1}}},{$count:'total'}]);
      stats.push({label:'Suspicious booking groups',value:duplicateGroups[0]?.total || 0});
    }

    async function chart(label, M, field, match = {}, sum = 1) {
      const data = await M.aggregate([{ $match: dated(match) }, { $group: { _id: field, value: { $sum: sum } } }, { $sort: { _id: 1 } }, { $limit: 36 }]);
      charts.push({ label, data });
    }
    if (owner || req.user.permissions.includes('bookings')) {
      await chart('Monthly bookings', Booking, { $dateToString: { format: '%Y-%m', date: { $ifNull: ['$createdAt', '$bookedAt'] } } });
      charts.push({
        label: 'Popular destinations',
        data: await Booking.aggregate([
          { $match:dated({}) },
          { $lookup: { from: 'listings', localField: 'listing', foreignField: '_id', as: 'property' } },
          { $group: { _id: { $ifNull: ['$location', { $arrayElemAt: ['$property.location', 0] }] }, value: { $sum: 1 } } },
          { $sort: { value: -1 } },
          { $limit: 20 }
        ])
      });
      await chart('Booking status distribution', Booking, { $toLower: '$status' });
    }
    if (owner) {
      await chart(
        'Monthly verified revenue',
        Booking,
        { $dateToString: { format: '%Y-%m', date: '$createdAt' } },
        { paid: true, paymentMode: { $ne: 'demo' }, status: { $in: ['confirmed', 'completed'] } },
        '$pricing.total'
      );
      await chart('Property categories', Listing, '$category', { status: 'approved' });
      await chart('Customer growth', User, { $dateToString: { format: '%Y-%m', date: '$createdAt' } }, customerRoleFilter);
    }
    if (section === 'revenue') {
      await fetch(Booking, q ? { $or: [{ reference: regex }, { bookingId: regex }, { name: regex }] } : {}, ['user', 'listing']);
      payments = await Payment.find().sort({ createdAt: -1 }).limit(30).populate('booking');
      stats.push(
        { label: 'Pending payments', value: await Booking.countDocuments({ paid: false, status: { $in: ['submitted', 'confirmed'] } }) },
        { label: 'Completed real payments', value: await Booking.countDocuments({ paid: true, paymentMode: { $ne: 'demo' } }) },
        { label: 'Real refunds', value: await Payment.countDocuments({ mode: { $ne: 'demo' }, status: 'refunded' }) }
      );
    }
  } else if (section === 'applications') {
    await fetch(Application, q ? { $or: [{ name: regex }, { email: regex }] } : {});
  } else if (['approvals', 'properties', 'offers'].includes(section)) {
    await fetch(
      Listing,
      {
        ...(section === 'approvals' ? { status: { $in: ['pending', 'under review', 'changes requested'] } } : {}),
        ...(q ? { title: regex } : {}),
        ...(mongoose.isValidObjectId(req.query.host) ? { owner: req.query.host } : {})
      },
      'owner'
    );
  } else if (['hosts', 'administrators', 'customers'].includes(section)) {
    const baseFilter = section === 'customers' ? customerRoleFilter : { role: section === 'hosts' ? 'host' : 'admin' };
    if (['active','suspended'].includes(req.query.status)) baseFilter.suspended = req.query.status === 'suspended';
    const searchFilter = q ? { $or: [{ username: regex }, { email: regex }, { displayName: regex }] } : null;
    await fetch(User, searchFilter ? { $and: [baseFilter, searchFilter] } : baseFilter);
    const counts = await Booking.aggregate([{$match:{user:{$in:rows.map(u=>u._id)}}},{$group:{_id:'$user',count:{$sum:1}}}]);
    for (const row of rows) row.bookingCount = counts.find(c=>String(c._id)===row.id)?.count || 0;
  } else if (['bookings', 'verification', 'confirmed', 'cancelled'].includes(section)) {
    await fetch(
      Booking,
      {
        ...(['confirmed', 'cancelled'].includes(section) ? { status: { $in: [section, section[0].toUpperCase() + section.slice(1)] } } : {}),
        ...(mongoose.isValidObjectId(req.query.user) ? { user: req.query.user } : {}),
        ...(mongoose.isValidObjectId(req.query.host)
          ? { listing: { $in: await Listing.find({ owner: req.query.host }).distinct('_id') } }
          : {}),
        ...(section === 'verification' ? { status: 'submitted' } : {}),
        ...(section === 'bookings' && ['pending','submitted','confirmed','cancelled','rejected','completed'].includes(req.query.status) ? {status:req.query.status} : {}),
        ...(q ? { $or: [{ reference: regex }, { bookingId: regex }, { name: regex }, { title: regex }] } : {})
      },
      ['user', 'listing']
    );
  } else if (section === 'complaints') {
    await fetch(Complaint, q ? { subject: regex } : {}, 'user');
  } else if (section === 'notifications') {
    await fetch(Notification, { user: req.user._id, ...(q ? { message: regex } : {}) });
  } else if (section === 'logs') {
    await fetch(
      Audit,
      q ? { $or: [{ action: regex }, { target: regex }, ...(mongoose.isValidObjectId(q) ? [{ actor: new mongoose.Types.ObjectId(q) }] : [])] } : {},
      'actor'
    );
  } else if (section === 'suspicious') {
    rows = await Booking.aggregate([
      { $match: { status: 'submitted' } },
      { $group: { _id: { user: '$user', listing: '$listing', checkIn: '$checkIn', checkOut: '$checkOut' }, count: { $sum: 1 }, references: { $push: '$reference' } } },
      { $match: { count: { $gt: 1 }, ...(q ? { references: regex } : {}) } },
      { $limit: 100 }
    ]);
    count = rows.length;
  } else if (section === 'settings') {
    setting = { finance: await Settings.findById('finance'), hosting: await Settings.findById('hosting') };
  }

  const historyFilters = {};
  if (typeof req.query.status === 'string') historyFilters.status = req.query.status.slice(0,20);
  for (const key of ['from','to']) if (typeof req.query[key] === 'string') historyFilters[key] = req.query[key];
  for (const key of ['host', 'user']) {
    if (mongoose.isValidObjectId(req.query[key])) historyFilters[key] = String(req.query[key]);
  }
  const destinations = {'Total customers':'customers','Administrators':'administrators','Approved hosts':'hosts','Total properties':'properties','Published properties':'properties','Pending host applications':'applications','Pending properties':'approvals','Total bookings':'bookings','Pending bookings':'verification','Confirmed bookings':'confirmed','Cancelled bookings':'cancelled','Pending verification':'verification','Open complaints':'complaints','Verified revenue':'revenue','Platform commission':'revenue','Host earnings':'revenue','Suspicious booking groups':'suspicious'};
  for (const stat of stats) if (destinations[stat.label]) stat.href=`/${req.portal}/dashboard?section=${destinations[stat.label]}`;
  res.render('portals/dashboard', {
    assignees:section === 'complaints' ? await User.find({role:{$in:['superadmin','admin']},suspended:false}).select('username') : [],
    failedLogins:section === 'suspicious' ? await Audit.aggregate([{$match:{action:'failed portal login',createdAt:{$gte:new Date(Date.now()-86400000)}}},{$group:{_id:'$target',count:{$sum:1}}},{$match:{count:{$gte:5}}}]) : [],
    historyFilters,
    prefix: req.portal,
    section,
    sections: Object.entries(sections).filter(
      ([key]) => allowed(req.user, key) && !(req.user.role === 'superadmin' && ['verification'].includes(key))
    ),
    rows,
    count,
    page,
    q,
    stats,
    charts,
    setting,
    payments,
    title: sections[section][0]
  });
});

router.post(['/owner/action/:section/:id', '/admin/action/:section/:id'], guard, async (req, res, next) => {
  const { section, id } = req.params;
  if (!allowed(req.user, section)) throw new E(403, 'Permission required.');
  const owner = req.user.role === 'superadmin';
  const action = String(req.body.action || '');

  if (section === 'settings') {
    const commissionRate = Number(req.body.commissionRate);
    if (!Number.isFinite(commissionRate) || commissionRate < 0 || commissionRate > 100) {
      throw new E(400, 'Commission must be between 0 and 100.');
    }
    await Settings.updateOne({ _id: 'finance' }, { $set: { commissionRate } }, { upsert: true, runValidators: true });
    await Settings.updateOne({ _id: 'hosting' }, { $set: { acceptApplications: req.body.acceptApplications === 'yes' } }, { upsert: true });
  } else if (section === 'administrators') {
    await require('../utils/owner-reauth')(req);
    const scopes = [].concat(req.body.permissions || []);
    if (scopes.some(x => !['hosts', 'properties', 'bookings', 'users', 'reports'].includes(x))) {
      throw new E(400, 'Invalid permissions.');
    }
    const details = () =>
      validate(
        Joi.object({
          username: Joi.string().pattern(/^[a-zA-Z0-9_-]{3,40}$/).required(),
          email: Joi.string().trim().lowercase().email({ tlds: { allow: false } }).required(),
          displayName: Joi.string().max(100).allow('')
        }),
        { username: req.body.username, email: req.body.email, displayName: req.body.displayName || '' }
      );
    if (action === 'create') {
      require('../utils/password-policy').confirm(req.body);
      const password = validate(Joi.string().min(10).max(128).required(), req.body.password);
      const user = await User.register(
        new User({ ...details(), role: 'admin', permissions: scopes, mustChangePassword: true, suspended: req.body.suspended === 'yes' }),
        password
      );
      await audit(req, 'administrator created', user.id);
      try { await sendAdministratorInvitationEmail(user); } catch { /* Non-fatal notification */ }
    } else {
      const user = await User.findOne({ _id: id, role: 'admin' });
      if (!user) throw new E(404, 'Administrator not found.');
      if (action === 'reset-link') {
        await audit(req, 'administrator password reset requested', user.id);
        req.body.email = user.email;
        return require('../controllers/users').forgot(req, res);
      }
      if (action === 'edit') {
        const data = details();
        if (data.email.trim().toLowerCase() !== user.email) {
          user.emailVerified = false;
          user.verificationHash = undefined;
          user.verificationExpires = undefined;
          user.resetHash = undefined;
          user.resetExpires = undefined;
        }
        Object.assign(user, data, { permissions: scopes });
      } else if (action === 'password') {
        require('../utils/password-policy').confirm(req.body);
        user.mustChangePassword = true;
        await user.setPassword(validate(Joi.string().min(10).max(128).required(), req.body.password));
      } else if (action === 'suspend' || action === 'restore') {
        user.suspended = action === 'suspend';
      } else if (action === 'revoke') {
        user.role = 'user';
      } else {
        throw new E(400, 'Invalid action.');
      }
      user.authVersion++;
      await user.save();
    }
  } else if (['customers', 'hosts'].includes(section)) {
    if (!['suspend', 'restore'].includes(action)) throw new E(400, 'Invalid action.');
    const note = reason(req);
    const roleFilter = section === 'hosts' ? { role: 'host' } : customerRoleFilter;
    const user = await User.findOne({ _id: id, ...roleFilter });
    if (!user) throw new E(404, 'Account not found.');
    user.suspended = action === 'suspend';
    user.authVersion++;
    await user.save();
    if (section === 'hosts' && user.suspended) {
      await Listing.updateMany({ owner: user._id, status: 'approved' }, { $set: { status: 'suspended', moderationReason: note } });
    }
  } else if (section === 'applications') {
    if (!['approved', 'rejected', 'under review', 'information requested'].includes(action) || (!owner && !['under review', 'information requested'].includes(action))) {
      throw new E(403, 'Only the owner may make final decisions.');
    }
    const note = reason(req);
    let applicationDoc;
    await mongoose.connection.transaction(async session => {
      const application = await Application.findById(id).session(session);
      if (!application) throw new E(404, 'Application not found.');
      if (['approved', 'suspended'].includes(application.status)) throw new E(409, 'Manage an existing host through Manage Hosts.');
      application.status = action === 'information requested' ? 'under review' : action;
      application.decision = note;
      await application.save({ session });
      if (action === 'approved') {
        const result = await User.updateOne({ _id: application.user, ...customerRoleFilter, suspended: false }, { $set: { role: 'host' } }, { session });
        if (!result.modifiedCount) throw new E(409, 'Applicant is not eligible.');
      }
      await Notification.create([{ user: application.user, message: `Host application: ${action}. ${note}`, href: '/become-host' }], { session });
      await Audit.create([{ actor: req.user._id, action: 'host ' + action, target: id, reason: note }], { session });
      applicationDoc = application;
    });
    if (applicationDoc && ['approved', 'rejected'].includes(action)) {
      const applicant = await User.findById(applicationDoc.user);
      try {
        if (action === 'approved') await sendHostApplicationApprovalEmail(applicant, applicationDoc, note);
        else await sendHostApplicationRejectionEmail(applicant, applicationDoc, note);
      } catch { /* Non-fatal notification */ }
    }
  } else if (['approvals', 'properties'].includes(section)) {
    const validActions = section === 'properties'
      ? ['approved', 'rejected', 'under review', 'changes requested', 'unpublished', 'suspended', 'archived']
      : ['approved', 'rejected', 'under review', 'changes requested', 'unpublished', 'suspended'];
    if (!validActions.includes(action) || (!owner && !['under review', 'changes requested'].includes(action))) {
      throw new E(403, 'Owner approval required for this decision.');
    }
    const note = reason(req);
    const listing = await Listing.findById(id);
    if (!listing) throw new E(404, 'Property not found.');
    const host = await User.findById(listing.owner);
    if (action === 'approved' && (!host || host.suspended || !['host', 'superadmin'].includes(host.role))) {
      throw new E(409, 'An active approved host is required.');
    }
    listing.status = action;
    listing.moderationReason = note;
    if (action === 'approved') listing.approvedBy = req.user._id;
    await listing.save();
    await Notification.create({ user: listing.owner, message: `${listing.title}: ${action}. ${note}`, href: '/host' });
    if (host && ['approved', 'rejected'].includes(action)) {
      try {
        if (action === 'approved') await sendPropertyApprovalEmail(host, listing, note);
        else await sendPropertyRejectionEmail(host, listing, note);
      } catch { /* Non-fatal notification */ }
    }
  } else if (section === 'offers') {
    const discountPercent = Number(req.body.discountPercent);
    if (!Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent > 90) throw new E(400, 'Discount must be 0–90%.');
    if (!(await Listing.updateOne({ _id: id }, { $set: { discountPercent } }, { runValidators: true })).matchedCount) {
      throw new E(404, 'Property not found.');
    }
  } else if (['bookings', 'verification', 'confirmed', 'cancelled'].includes(section)) {
    req.params.bookingId = id;
    if (action === 'approve') return require('../controllers/booking').confirm(req, res, next);
    if (action === 'cancel') {
      reason(req);
      return require('../controllers/booking').cancel(req, res, next);
    }
    if (action !== 'reject') throw new E(400, 'Invalid decision.');
    const note = reason(req);
    const booking = await Booking.findOneAndUpdate(
      { _id: id, status: 'submitted' },
      {
        $unset: { requestKey: 1 },
        $set: { status: 'rejected', reason: note, reviewedBy: req.user._id, reviewedAt: new Date() },
        $push: { history: { status: 'rejected', reason: note, actor: req.user._id, at: new Date() } }
      },
      { new: true }
    );
    if (!booking) throw new E(409, 'Booking already reviewed.');
    await Notification.create({ user: booking.user, message: 'Booking rejected: ' + note, href: '/bookings/' + id });
    const customer = await User.findById(booking.user);
    try { await sendBookingRejectionEmail(customer, booking, note); } catch { /* Non-fatal notification */ }
  } else if (section === 'complaints') {
    if (!['open', 'investigating', 'resolved'].includes(action)) throw new E(400, 'Invalid status.');
    const response = reason(req);
    let assignedTo;
    if (req.body.assignedTo) {
      if (!mongoose.isValidObjectId(req.body.assignedTo) || !await User.exists({_id:req.body.assignedTo,role:{$in:['superadmin','admin']},suspended:false})) throw new E(400,'Choose an active operator.');
      assignedTo=req.body.assignedTo;
    }
    const complaint = await Complaint.findByIdAndUpdate(id, { $set: { status: action, response, ...(assignedTo ? {assignedTo} : {}) }, $push: { history:{ status:action, response:response+(assignedTo ? ' (Assigned to '+assignedTo+')' : ''), actor:req.user._id, at:new Date() } } }, { new: true });
    if (!complaint) throw new E(404, 'Complaint not found.');
    await Notification.create({ user: complaint.user, message: `Complaint ${action}: ${response}`, href: '/complaints' });
  } else if (section === 'notifications') {
    if (id !== 'all' && !mongoose.isValidObjectId(id)) throw new E(400, 'Invalid notification.');
    await Notification.updateMany({ user: req.user._id, ...(id === 'all' ? {} : { _id:id }) }, { $set: { read: true } });
  } else if (section === 'password') {
    require('../utils/password-policy').confirm(req.body);
    const password = validate(Joi.string().min(10).max(128).required(), req.body.password);
    if (typeof req.body.oldPassword !== 'string' || password === req.body.oldPassword) {
      throw new E(400, 'Enter the current password and a different new password.');
    }
    try { await req.user.changePassword(req.body.oldPassword, password); }
    catch { throw new E(400, 'Current password is incorrect.'); }
    req.user.mustChangePassword = false;
    req.user.resetHash = undefined;
    req.user.resetExpires = undefined;
    req.user.pendingEmail = undefined;
    req.user.verificationHash = undefined;
    req.user.verificationExpires = undefined;
    req.user.authVersion++;
    await req.user.save();
    await audit(req, 'password changed', req.user.id);
    try { await sendPasswordResetConfirmationEmail(req.user); } catch { /* Non-fatal notification */ }
    return require('../utils/password-policy').signOut(req, res, next, '?passwordChanged=1');
  } else if (section === 'profile') {
    const data = validate(
      Joi.object({
        displayName: Joi.string().max(100).allow(''),
        phone:Joi.string().pattern(/^[+0-9 ()-]{7,22}$/).allow(''),
        avatarUrl:Joi.string().uri({scheme:['https']}).max(1000).allow(''),
        email: Joi.string().trim().lowercase().email({ tlds: { allow: false } }).required()
      }),
      { displayName: req.body.displayName || '', email: req.body.email, phone:req.body.phone || '', avatarUrl:req.body.avatarUrl || '' }
    );
    const changed = data.email.trim().toLowerCase() !== req.user.email;
    if (changed && owner) {
      await require('../controllers/users').requestRecoveryEmailChange(req, data.email);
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
  } else {
    throw new E(400, 'Unsupported action.');
  }

  await audit(req, section + ' ' + (action || 'updated'), id, String(req.body.reason || '').slice(0, 500));
  req.flash('success', 'Changes saved.');
  res.redirect(`/${req.portal}/dashboard?section=${section}`);
});

router.get('/complaints', require('../middleware').isloggedIn, async (req, res) =>
  res.render('portals/complaints', { complaints: await Complaint.find({ user: req.user._id }).sort({ createdAt: -1 }).limit(100) })
);

router.post('/complaints', require('../middleware').isloggedIn, async (req, res) => {
  const data = validate(
    Joi.object({
      subject: Joi.string().trim().min(3).max(150).required(),
      message: Joi.string().trim().min(10).max(3000).required()
    }),
    { subject: req.body.subject, message: req.body.message }
  );
  await Complaint.create({ ...data, user: req.user._id });
  req.flash('success', 'Complaint submitted.');
  res.redirect('/complaints');
});

router.post(
  '/become-host/documents',
  require('../middleware').isloggedIn,
  require('multer')({ storage: require('multer').memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } }).single('document'),
  async (req, res) => {
    const file = req.file;
    if (!file) throw new E(400, 'Select a PDF, PNG or JPEG document.');
    const bytes = file.buffer;
    const mime =
      bytes.subarray(0, 5).toString() === '%PDF-'
        ? 'application/pdf'
        : bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
          ? 'image/png'
          : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
            ? 'image/jpeg'
            : null;
    if (!mime) throw new E(400, 'Unsupported document format.');
    const application = await Application.findOne({ user: req.user._id });
    if (!application) throw new E(404, 'Apply to become a host first.');
    if (application.documents.length >= 5) throw new E(400, 'Maximum five documents per application.');
    await Application.updateOne(
      { _id: application._id, 'documents.4': { $exists: false } },
      {
        $push: {
          documents: {
            name: file.originalname.replace(/[^a-zA-Z0-9 ._-]/g, '').slice(0, 100) || 'Verification document',
            mime,
            data: bytes
          }
        }
      }
    );
    req.flash('success', 'Verification document stored privately.');
    res.redirect('/become-host');
  }
);

router.get(['/owner/documents/:application/:document', '/admin/documents/:application/:document'], guard, async (req, res) => {
  if (!allowed(req.user, 'applications')) throw new E(403, 'Host review permission required.');
  const application = await Application.findById(req.params.application).select('+documents.data');
  const document = application?.documents.id(req.params.document);
  if (!document) throw new E(404, 'Document not found.');
  await audit(req, 'verification document viewed', application.id);
  res
    .set({
      'Content-Type': document.mime,
      'Content-Disposition': 'attachment; filename="' + document.name + '"',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    })
    .send(document.data);
});

module.exports = router;
